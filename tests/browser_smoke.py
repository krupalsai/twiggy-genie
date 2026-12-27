"""Browser smoke against the disposable local production server (no live AI)."""
import os
import re
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect

base = os.getenv("SMOKE_URL", "http://127.0.0.1:3100")
assert urlparse(base).hostname in {"127.0.0.1", "localhost", "::1"}
capture = Path(os.environ["DEMO_CAPTURE_DIR"]) if os.environ.get("DEMO_CAPTURE_DIR") else None
if capture:
    capture.mkdir(parents=True, exist_ok=True)

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH") or None, args=["--no-sandbox"])
    for width, height in [(1280, 800), (390, 844)]:
        context = browser.new_context(
            viewport={"width": width, "height": height},
            **({"record_video_dir": str(capture / "raw"), "record_video_size": {"width": width, "height": height}} if capture else {})
        )
        page = context.new_page()

        def checkpoint(name, target=None):
            if not capture:
                return
            if target:
                target.scroll_into_view_if_needed()
            page.wait_for_timeout(300)
            page.screenshot(path=str(capture / f"{width}-{name}.png"), animations="disabled")
            page.wait_for_timeout(1400)
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(base)
        page.get_by_role("link", name=re.compile("Connect MCP")).click()
        expect(page.get_by_role("heading", name="Connect Twiggy Genie", exact=True)).to_be_visible()
        expect(page.get_by_text(base + "/mcp", exact=True)).to_be_visible()
        expect(page.get_by_role("button", name="Copy MCP URL")).to_be_enabled()
        page.get_by_role("link", name="← Back to Twiggy Genie").click()
        page.get_by_label("Budget ₹ (optional)").fill("1500")
        checkpoint("01-profile")
        page.get_by_role("button", name="Start ordering").click()
        expect(page.get_by_role("button", name="Orders", exact=True)).to_be_visible()
        assert "Plus Jakarta Sans" in page.evaluate("getComputedStyle(document.body).fontFamily"), "font fallback regression"
        expect(page.get_by_role("heading", name=re.compile(r"Good food.*Made effortless", re.S))).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth + 1"), "store horizontal overflow"
        if width < 1024:
            page.get_by_role("button", name="Ask Genie", exact=True).click()
        composer = page.get_by_role("textbox", name="Message Genie")
        expect(composer).to_be_visible()
        expect(page.get_by_role("button", name="Speak your order")).to_be_visible()
        expect(page.get_by_role("button", name="Send", exact=True)).to_be_visible()
        assert composer.bounding_box()["width"] >= 100, "composer input too narrow"
        checkpoint("01b-genie")
        if width < 1024:
            page.get_by_role("button", name="Close chat", exact=True).click()

        page.get_by_role("button", name="Orders", exact=True).click()
        expect(page.get_by_text("No orders yet.", exact=False)).to_be_visible()
        page.get_by_role("button", name="Orders", exact=True).click()
        # The first addition is a real UI interaction, not a prefilled basket.
        page.get_by_role("searchbox", name="Search restaurants").fill("Chaat Hub 1")
        page.get_by_role("button", name="Open Chaat Hub 1 menu").click()
        dosa = page.locator("article.dcard").filter(has=page.get_by_role("heading", name="Mysore Masala Dosa", exact=True))
        expect(dosa.get_by_role("button", name="Add", exact=True)).to_be_enabled()
        checkpoint("02-menu", dosa)
        dosa.get_by_role("button", name="Add", exact=True).click()
        expect(page.get_by_role("button", name="Cart, 1 item")).to_be_visible()
        # Exercise preview, confirmation, order history and cancellation in UI.
        token = page.evaluate("localStorage.getItem('twiggy-token')")
        headers = {"Authorization": "Bearer " + token}
        page.get_by_role("button", name="Cart, 1 item").click()
        pairings = page.get_by_role("region", name="Meal recommendations")
        expect(pairings.get_by_role("heading", name="Complete your meal")).to_be_visible()
        suggestion = pairings.get_by_role("button", name="Add recommended", exact=False).first
        expect(suggestion).to_be_enabled()
        checkpoint("03-pairings", pairings.get_by_role("heading", name="Complete your meal"))
        assert page.request.get(base+"/api/cart", headers=headers).json()["cart"]["items"][0]["qty"] == 1
        suggestion.click()
        expect(page.get_by_role("button", name="Cart, 2 items")).to_be_visible()
        checkpoint("04-cart", page.get_by_role("heading", name="Your cart"))
        assert page.request.get(base+"/api/orders", headers=headers).json()["orders"] == []
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"), "pairings horizontal overflow"
        page.get_by_role("button", name="Review & place order").click()
        expect(page.get_by_text("Preview — confirm?")).to_be_visible()
        checkpoint("05-preview", page.get_by_text("Preview — confirm?"))
        assert page.request.get(base+"/api/orders", headers=headers).json()["orders"] == []
        page.get_by_role("button", name="Yes, place order", exact=True).click()
        expect(page.get_by_role("button", name="Track order", exact=True)).to_be_visible()
        page.get_by_role("button", name="Track order", exact=True).click()
        expect(page.get_by_role("heading", name="Your orders")).to_be_visible()
        expect(page.get_by_role("list", name="Order status: PLACED")).to_be_visible()
        checkpoint("06-tracking", page.get_by_role("list", name="Order status: PLACED"))
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"), "horizontal overflow"
        page.once("dialog", lambda dialog: dialog.accept())
        page.get_by_role("button", name="Cancel order", exact=True).click()
        expect(page.get_by_text("Cancelled", exact=True)).to_be_visible()
        # The separate photo-browser page uses the same live pairing service.
        response = page.request.post(base + "/api/cart/items", headers=headers, data={"dish_id": "D0001", "qty": 1})
        assert response.ok, response.text()
        page.goto(base + "/browse")
        expect(page.get_by_role("region", name="Meal recommendations").get_by_role("heading", name="Complete your meal")).to_be_visible()
        page.get_by_role("button", name="Open live cart").click()
        browse_rec = page.get_by_role("region", name="Meal recommendations").get_by_role("button", name="Add recommended", exact=False).first
        expect(browse_rec).to_be_enabled()
        checkpoint("07-browse", browse_rec)
        browse_rec.click()
        expect(page.get_by_role("button", name="Open live cart")).to_contain_text("2 items")
        assert len(page.request.get(base+"/api/orders", headers=headers).json()["orders"]) == 1
        assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1"), "browse horizontal overflow"
        assert not errors, errors
        print(f"PASS browser {width}px: setup, pairings, preview, consent, tracking, cancellation, no overflow")
        recording = page.video
        page.close()
        context.close()
        if capture and recording:
            recording.save_as(str(capture / f"{width}-walkthrough.webm"))
            recording.delete()
    browser.close()
