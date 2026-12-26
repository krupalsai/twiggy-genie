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
  function toggleVoice() {
    if (listening) { recogRef.current?.stop(); return; }
    const w = window as unknown as Record<string, unknown>;
    const Ctor = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as
      (new () => Record<string, unknown>) | undefined;
    if (!Ctor) { setVoiceNote("Voice not supported in this browser — please type."); return; }
    // Android Chrome: hi-IN fails (language-not-supported / no-speech) when
    // the Hindi voice pack is absent, and the old handler hid e.error behind
    // one generic note. Start en-IN (food words + roman Hinglish), auto-retry
    // once on no-speech/language errors, and name the real error.
    let attempt = 0;
    let gotText = false;
    const startRec = (lang: string) => {
      const rec = new Ctor() as unknown as {
        lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number;
        onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
        onerror: ((e: { error?: string }) => void) | null;
        onstart: (() => void) | null; onend: (() => void) | null;
        start: () => void; stop: () => void;
      };
      rec.lang = lang; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
      rec.onstart = () => { setListening(true); setVoiceNote("Listening — speak now, e.g. dosa under 300."); };
      rec.onresult = (e) => {
        const text = Array.from(e.results).map((r) => r[0]?.transcript ?? "").join(" ").trim();
        if (text) { gotText = true; onInput(text); setVoiceNote(null); }
      };
      rec.onerror = (e) => {
        const err = e?.error ?? "";
        if (gotText || err === "aborted") return;
        if ((err === "no-speech" || err === "language-not-supported") && attempt < 1) {
          attempt += 1; setVoiceNote("Listening again — speak now."); startRec("en-IN"); return;
        }
        setListening(false);
        setVoiceNote(
          err === "not-allowed" || err === "service-not-allowed"
            ? "Mic blocked — tap the lock icon in the address bar, allow Microphone, then Speak again."
            : err === "audio-capture" ? "No microphone found — please type."
            : err === "network" ? "Voice needs internet — check connection or type."
            : err === "no-speech" ? "No voice heard — tap Speak and say it right away."
            : `Voice error (${err || "unknown"}) — please type or retry.`);
      };
      rec.onend = () => { if (recogRef.current === rec) setListening(false); };
      recogRef.current = rec;
      try { rec.start(); } catch { setListening(false); setVoiceNote("Voice could not start — please type."); }
    };
    setVoiceNote("Starting mic…");
    startRec("en-IN");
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
            aria-pressed={listening}>{listening ? "● Listening…" : "🎤 Speak"}</button>
          <button className="btn sm" type="submit" disabled={busy || !input.trim()}>Send</button>
        </form>
        {voiceNote && <p className="dock-error" role="status">{voiceNote}</p>}
        {error && <p className="error dock-error" role="alert">{error}</p>}
      </section>
    </div>
  );
}
