"use client";
// Genie chat, docked rather than a page: a bottom sheet on phones and a side
// panel on desktop, so the conversation (and the pending preview) survives
// moving between home, a menu and the cart. Chat state lives in the page
// component; this file is presentation only.
import { useEffect, useRef, useState } from "react";
import { renderRich } from "@/components/RichText";
import type { UiEntry } from "@/lib/ui-state";

const QUICK_PROMPTS = ["spicy biryani under \u20b9300", "something nice", "jain lunch under \u20b9250"];

export function ChatDock({
  entries,
  prompts = QUICK_PROMPTS,
  busy,
  working,
  input,
  error,
  open,
  onToggle,
  onInput,
  onSend,
}: {
  entries: UiEntry[];
  /** Quick-prompt chips; the page passes profile-aware ones. */
  prompts?: string[];
  busy: boolean;
  /** Show the typing row: busy, but not once a preview or order is already on screen. */
  working: boolean;
  input: string;
  error: string | null;
  open: boolean;
  onToggle: () => void;
  onInput: (value: string) => void;
  onSend: (text: string) => void;
}) {
  const logRef = useRef<HTMLDivElement>(null);
  // Voice ordering (bonus): browser built-in speech recognition, no key,
  // no dependency. Transcript lands in the input for review — never
  // auto-sent, so a misheard "yes" can never place an order.
  const [listening, setListening] = useState(false);
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const recogRef = useRef<{ stop: () => void } | null>(null);
  // Voice: record -> open-source Whisper on server (Cloudflare free quota,
  // Groq fallback) -> transcript in input for review, never auto-sent.
  // Browser speech recognition is only the fallback if recording/Whisper fails.
  const recRef = useRef<{ stop: () => void } | null>(null);
  async function toggleVoice() {
    if (listening) { recRef.current?.stop(); return; }
    setVoiceNote(null);
    let stream: MediaStream | null = null;
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
        throw new DOMException("Recording needs HTTPS in Chrome or Edge.", "NotSupportedError");
      }
      // Permissions-Policy is decided when the document loads. A tab opened
      // before the microphone=(self) header shipped still carries
      // microphone=() and Chrome rejects getUserMedia with NotAllowedError
      // and no prompt, even though the live header is now correct and the
      // browser mic setting says "Ask first". Detect that stale document
      // and reload it once so it picks up the current header.
      const policy = (document as Document & {
        permissionsPolicy?: { allowsFeature: (feature: string) => boolean };
        featurePolicy?: { allowsFeature: (feature: string) => boolean };
      }).permissionsPolicy ?? (document as Document & {
        featurePolicy?: { allowsFeature: (feature: string) => boolean };
      }).featurePolicy;
      if (policy && !policy.allowsFeature("microphone")) {
        if (!sessionStorage.getItem("twiggy-mic-policy-reload")) {
          sessionStorage.setItem("twiggy-mic-policy-reload", "1");
          setVoiceNote("Updating voice permission — reloading once…");
          window.location.reload();
          return;
        }
        throw new DOMException("Microphone is disabled for this page by its Permissions-Policy header.", "SecurityError");
      }
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      sessionStorage.removeItem("twiggy-mic-policy-reload");
      const activeStream = stream;
      const mr = new MediaRecorder(activeStream);
      const chunks: Blob[] = [];
      mr.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      mr.onstop = async () => {
        activeStream.getTracks().forEach((t) => t.stop());
        setListening(false); setVoiceNote("Whisper transcribing…");
        try {
          const blob = new Blob(chunks, { type: mr.mimeType || "audio/webm" });
          const r = await fetch("/api/voice/transcribe", { method: "POST", headers: { "Content-Type": blob.type }, body: blob });
          const j = await r.json().catch(() => null) as { text?: string } | null;
          if (r.ok && j?.text) { onInput(j.text); setVoiceNote(null); return; }
          throw new Error("whisper");
        } catch { setVoiceNote("Whisper failed — tap Speak again or type."); }
      };
      recRef.current = mr; setListening(true);
      setVoiceNote("Recording — speak, then tap Stop.");
      mr.start();
      setTimeout(() => { if (mr.state === "recording") mr.stop(); }, 10000);
    } catch (err) {
      stream?.getTracks().forEach((t) => t.stop());
      setListening(false);
      const name = err instanceof DOMException ? err.name : "UnknownError";
      // NotAllowedError is overloaded: a stored site "Block", the OS denying
      // the browser app itself, and a Permissions-Policy block all share it.
      // Ask the Permissions API which one this is instead of guessing, and
      // keep the instructions device-neutral (this runs on Android too).
      let micState = "";
      if (name === "NotAllowedError") {
        try {
          micState = (await navigator.permissions.query({ name: "microphone" as PermissionName })).state;
        } catch { /* Permissions API unavailable; fall through to generic text */ }
      }
      setVoiceNote(
        name === "SecurityError"
          ? "Mic is disabled for this page — close this tab, reopen the site, then tap Speak."
          : name === "NotAllowedError" && micState === "denied"
            ? "Mic blocked for this site — tap the tune/lock icon in the address bar > Permissions > Microphone > Allow, reload the page, then tap Speak."
            : name === "NotAllowedError"
              ? "Mic blocked before the prompt — allow Microphone for Chrome itself in your device Settings > Apps > Chrome > Permissions (on Windows: Settings > Privacy > Microphone), reload the page, then tap Speak."
              : name === "NotFoundError" || name === "OverconstrainedError"
                ? "No microphone found — check your device sound/input settings and the mic driver, then tap Speak again."
                : name === "NotReadableError" || name === "AbortError"
                  ? "Microphone could not start — close other apps using the mic (including screen recording), then tap Speak again."
                  : name === "NotSupportedError"
                    ? "Voice recording is not supported here — open the HTTPS site in Chrome or Edge, or type your order."
                    : `Voice could not start (${name}) — tap Speak again or type your order.`,
      );
    }
  }

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" });
  }, [entries, open]);

  return (
    <div className={`dock${open ? " open" : " closed"}`}>
      <button
        className="dock-scrim"
        aria-label="Close Genie chat"
        tabIndex={-1}
        onClick={onToggle}
      />
      <button
        className="dock-fab"
        aria-expanded={open}
        aria-controls="genie-dock-panel"
        onClick={onToggle}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
          <path
            d="M12 2.5l1.9 4.6 4.6 1.9-4.6 1.9L12 15.5l-1.9-4.6L5.5 9l4.6-1.9z"
            fill="currentColor"
          />
          <path d="M18.5 15l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z" fill="currentColor" opacity="0.8" />
        </svg>
        <span>Ask Genie</span>
        {busy && <i className="dock-dot" aria-hidden="true" />}
      </button>

      <section className="dock-panel" id="genie-dock-panel" aria-label="Chat with Genie">
        <header className="dock-head">
          <div className="dock-title">
            <b>Genie</b>
          </div>
          <button className="dock-close" onClick={onToggle} aria-label="Close chat">
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
              <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
          </button>
        </header>

        <div className="chatlog" ref={logRef} aria-live="polite">
          {entries.map((entry, i) => entry.kind === "msg" ? (
            <div key={i} className={`msg ${entry.role}`}>
              {entry.role === "assistant" ? renderRich(entry.text) : entry.text}
            </div>
          ) : (
            <div key={i} className={`trace${entry.error ? " error" : ""}`}>
              <span className="trace-dot" aria-hidden="true" />
              <div className="trace-body">
                <b>{entry.name}</b>
                <span className="trace-summary">{entry.summary}</span>
              </div>
            </div>
          ))}
          {working && (
            <div className="msg assistant working">
              <span className="pulse-dot" aria-hidden="true" />
              Genie is working…
            </div>
          )}
        </div>

        <div className="chips" aria-label="Quick prompts">
          {prompts.map((s) => (
            <button key={s} className="chip" disabled={busy} onClick={() => onSend(s)}>{s}</button>
          ))}
        </div>

        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault();
            onSend(input);
          }}
        >
          <input
            value={input}
            onChange={(e) => onInput(e.target.value)}
            placeholder="e.g. biryani under ₹250"
            aria-label="Message Genie"
            disabled={busy}
          />
          <button className={`btn sm mic${listening ? " listening" : ""}`} type="button"
            disabled={busy} onClick={toggleVoice}
            aria-label={listening ? "Stop voice input" : "Speak your order"}
            aria-pressed={listening}>{listening ? "● Stop" : "🎤 Speak"}</button>
          <button className="btn sm" type="submit" disabled={busy || !input.trim()}>Send</button>
        </form>
        {voiceNote && <p className="dock-error" role="status">{voiceNote}</p>}
        {error && <p className="error dock-error" role="alert">{error}</p>}
      </section>
    </div>
  );
}
