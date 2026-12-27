"""Use Chromium's synthetic audio device; mock transcription, never call live AI."""
import os
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

base = os.getenv("SMOKE_URL", "http://127.0.0.1:3100")
assert urlparse(base).hostname in {"127.0.0.1", "localhost", "::1"}

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH") or None,
        args=["--no-sandbox", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"])
    for width, height in [(1280, 800), (390, 844)]:
        context = browser.new_context(viewport={"width": width, "height": height}, permissions=["microphone"])
        page = context.new_page()
        # Deterministic browser dictation fallback (the real Chrome recognition
        # service may be unavailable in CI). Success/error flow exercised in UI.
        page.add_init_script("""
          class TestRecognition {
            start() {
              setTimeout(() => this.onresult?.({results:[[{transcript:'veg dosa under 300'}]]}), 200);
            }
            stop() { this.onend?.(); }
            abort() {}
          }
          const originalGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
          window.__voiceStreams = [];
          // Keep the real synthetic MediaRecorder stream; control only the
          // analyser amplitude so the silence transition is deterministic.
          window.__voiceRms = 0.1;
          AnalyserNode.prototype.getFloatTimeDomainData = function(samples) {
            samples.fill(window.__voiceRms);
          };
          navigator.mediaDevices.getUserMedia = async (...args) => {
            const stream = await originalGetUserMedia(...args);
            window.__voiceStreams.push(stream);
            return stream;
          };
          window.SpeechRecognition = TestRecognition;
          window.webkitSpeechRecognition = TestRecognition;
        """)
        page.goto(base)
        page.get_by_role("button", name="Start ordering").click()
        if width < 1024:
            page.get_by_role("button", name="Ask Genie").click()
        message = page.get_by_role("textbox", name="Message Genie")
        mic = page.get_by_role("button", name="Speak your order")
        expect(mic).to_be_enabled()

        sent = []
        chat_requests = []
        page.on("request", lambda request: chat_requests.append(request.url)
            if "/api/agent/chat" in request.url else None)
        fail = [False]
        def transcribe(route):
            request = route.request
            assert request.headers["authorization"].startswith("Bearer twg_")
            assert request.headers["content-type"].startswith(("audio/webm", "audio/mp4", "audio/ogg"))
            assert len(request.post_data_buffer or b"") > 0
            sent.append(len(request.post_data_buffer))
            if fail[0]:
                route.fulfill(status=502, json={"error": "Transcription is temporarily unavailable. Try browser dictation or type."})
            else:
                route.fulfill(status=200, json={"text": "Mysore masala dosa under 300"})
        page.route("**/api/voice/transcribe", transcribe)

        def record():
            mic.click()
            expect(page.get_by_role("button", name="Stop voice input")).to_be_visible()
            page.wait_for_timeout(850)  # real MediaRecorder needs samples
            page.get_by_role("button", name="Stop voice input").click()

        record()
        expect(message).to_have_value("Mysore masala dosa under 300")
        expect(page.get_by_role("button", name="Send", exact=True)).to_be_enabled()
        token = page.evaluate("localStorage.getItem('twiggy-token')")
        headers = {"Authorization": "Bearer " + token}
        assert page.request.get(base+"/api/cart", headers=headers).json()["cart"]["items"] == []
        assert page.request.get(base+"/api/orders", headers=headers).json()["orders"] == []

        # Speech followed by silence automatically stops, but only fills input.
        message.fill("")
        mic.click()
        expect(page.get_by_role("button", name="Stop voice input")).to_be_visible()
        page.wait_for_timeout(650)
        page.evaluate("window.__voiceRms = 0.001")
        expect(message).to_have_value("Mysore masala dosa under 300", timeout=5000)
        expect(page.get_by_role("button", name="Send", exact=True)).to_be_enabled()
        assert len(sent) == 2 and not chat_requests
        assert page.evaluate("window.__voiceStreams.every(s => s.getTracks().every(t => t.readyState === 'ended'))")

        # A completely quiet recording ends without hitting transcription.
        message.fill("")
        mic.click()
        expect(page.get_by_role("status").filter(has_text="No speech detected")).to_be_visible(timeout=9000)
        expect(message).to_have_value("")
        assert len(sent) == 2 and not chat_requests
        page.evaluate("window.__voiceRms = 0.1")

        # Simulate provider outage; the next click starts actual fallback UI.
        fail[0] = True
        message.fill("")
        record()
        expect(page.get_by_role("button", name="Try browser dictation")).to_be_visible()
        page.get_by_role("button", name="Try browser dictation").click()
        expect(message).to_have_value("veg dosa under 300")
        assert len(sent) == 3

        # Close the dock mid-recording: track release, no background upload.
        page.reload()
        if width < 1024:
            page.get_by_role("button", name="Ask Genie").click()
        page.get_by_role("button", name="Speak your order").click()
        expect(page.get_by_role("button", name="Stop voice input")).to_be_visible()
        page.get_by_role("button", name="Close chat", exact=True).click()
        page.wait_for_timeout(200)
        assert len(sent) == 3
        assert page.evaluate("window.__voiceStreams.every(s => s.getTracks().every(t => t.readyState === 'ended'))")
        expect(page.get_by_role("button", name="Ask Genie")).to_be_visible()
        page.get_by_role("button", name="Ask Genie").click()
        expect(page.get_by_role("button", name="Speak your order")).to_be_enabled()

        # A stale document policy is distinct from a device permission denial.
        page.evaluate("""() => {
          Object.defineProperty(document, 'permissionsPolicy', {
            configurable: true, value: {allowsFeature: () => false}
          });
        }""")
        message.fill("keep my draft")
        page.get_by_role("button", name="Speak your order").click()
        expect(page.get_by_role("status").filter(has_text="Microphone is disabled for this page")).to_be_visible()
        expect(message).to_have_value("keep my draft")
        page.evaluate("delete document.permissionsPolicy")
        assert len(sent) == 3

        # A real denial has a different status from a provider failure.
        page.evaluate("""() => {
          navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('blocked', 'NotAllowedError'); };
        }""")
        page.get_by_role("button", name="Speak your order").click()
        expect(page.get_by_role("status").filter(has_text="Microphone permission denied")).to_be_visible()
        assert len(sent) == 3
        # Browse has the same voice control and uses the same API.
        fail[0] = False
        page.goto(base + "/browse")
        page.get_by_role("button", name="Open live cart").click()
        expect(page.get_by_role("button", name="Speak your order")).to_be_enabled()
        record()
        expect(page.get_by_role("textbox", name="Message Genie")).to_have_value("Mysore masala dosa under 300")
        assert len(sent) == 4 and not chat_requests
        assert page.request.get(base+"/api/orders", headers=headers).json()["orders"] == []
        print(f"PASS voice {width}px: synthetic mic capture, silence stop, no-speech rejection, review-only transcript, outage fallback, cancellation, permission denial, Browse")
        context.close()
    browser.close()
