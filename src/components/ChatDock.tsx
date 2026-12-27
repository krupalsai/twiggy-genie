"use client";
// Docked voice/chat presentation. The model, server cart, and confirmation
// gates are unchanged; catalogue cards are read-only links to actual menus.
import { Fragment, useEffect, useRef } from "react";
import { useVoiceInput } from "@/hooks/useVoiceInput";
import { renderRich } from "@/components/RichText";
import { dishImage, restaurantImage } from "@/lib/food-images";
import { toolTitle, type ChatCard } from "@/lib/chat-cards";
import type { UiEntry } from "@/lib/ui-state";

const QUICK_PROMPTS = ["spicy biryani under ₹300", "something nice", "jain lunch under ₹250"];

export function GenieMark() {
  return <span className="genie-mark" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="m12 2 2.7 7.3L22 12l-7.3 2.7L12 22l-2.7-7.3L2 12l7.3-2.7L12 2Z"/><path d="m20 1 1 3 3 1-3 1-1 3-1-3-3-1 3-1Z" opacity=".6"/></svg></span>;
}

export function VoiceIcon({ recording }: { recording: boolean }) {
  return recording ? <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg> : <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11v1a7 7 0 0 0 14 0v-1M12 19v3m-3 0h6"/></svg>;
}

export function SendIcon() {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20V4m-7 7 7-7 7 7"/></svg>;
}

function MenuCards({ cards, onOpenMenu, busy }: { cards: ChatCard[]; onOpenMenu: (id: string) => void; busy: boolean }) {
  return <div className="genie-results" aria-label="Catalogue results">
    <span className="genie-results-label">FROM THE LIVE CATALOGUE</span>
    {cards.map(card => <article className="genie-result" key={card.id}>
      <img src={card.kind === "dish" ? dishImage(card.name) : restaurantImage(card.name, card.subtitle)} alt="" width={62} height={62} />
      <div className="genie-result-copy"><strong>{card.name}</strong>{card.subtitle && <small>{card.subtitle}</small>}
        <div className="genie-result-meta">
          {card.price !== null && <b>{card.kind === "restaurant" ? "From " : ""}₹{card.price}</b>}
          {card.open && card.eta !== null && <span>· ~{card.eta} min</span>}
          {!card.open && <span className="genie-closed">Availability not confirmed</span>}
        </div>
      </div>
      <button className="genie-menu-link" disabled={busy} onClick={() => onOpenMenu(card.restaurantId)} aria-label={`View menu for ${card.name}`}>Menu <span aria-hidden="true">↗</span></button>
    </article>)}
  </div>;
}

export function ChatDock({
  token, entries, prompts = QUICK_PROMPTS, busy, working, input, error, open,
  cartCount, cartTotal, confirmationPending, modelNote, onViewCart, onOpenMenu, onToggle, onInput, onSend,
}: {
  token: string;
  entries: UiEntry[];
  prompts?: string[];
  busy: boolean;
  working: boolean;
  input: string;
  error: string | null;
  open: boolean;
  cartCount: number;
  cartTotal: number;
  confirmationPending: boolean;
  modelNote?: string | null;
  onViewCart: () => void;
  onOpenMenu: (id: string) => void;
  onToggle: () => void;
  onInput: (value: string) => void;
  onSend: (text: string) => void;
}) {
  const logRef = useRef<HTMLDivElement>(null);
  const voice = useVoiceInput(token, onInput, open && !busy);
  const interacting = busy || voice.active;

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight, behavior: "smooth" });
  }, [entries, open]);

  return (
    <div className={`dock${open ? " open" : " closed"}`}>
      <button className="dock-scrim" aria-label="Close Genie chat" tabIndex={-1} onClick={onToggle} />
      <button className="dock-fab" aria-expanded={open} aria-controls="genie-dock-panel" onClick={onToggle}>
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="currentColor"><path d="m12 2 2.7 7.3L22 12l-7.3 2.7L12 22l-2.7-7.3L2 12l7.3-2.7L12 2Z"/></svg>
        <span>Ask Genie</span>{busy && <i className="dock-dot" aria-hidden="true" />}
      </button>
      <section className="dock-panel" id="genie-dock-panel" aria-label="Chat with Genie" inert={!open} aria-hidden={!open}>
        <header className="dock-head">
          <div className="dock-title"><GenieMark /><div><b>Genie</b><small>Your personal food guide</small></div></div>
          <span className="genie-safe"><span aria-hidden="true">●</span> Guardrails on</span>
          <button className="dock-close" onClick={onToggle} aria-label="Close chat">
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
          </button>
        </header>
        <div className="chatlog" ref={logRef} aria-live="polite">
          {entries.map((entry, i) => entry.kind === "msg" ? (
            <div key={i} className={`msg ${entry.role}`}>{entry.role === "assistant" ? <><span className="genie-message-label">✦ Genie</span>{renderRich(entry.text)}</> : entry.text}</div>
          ) : (
            <Fragment key={i}>
              <details className={`trace genie-trace${entry.error ? " error" : ""}`}>
                <summary><span className="trace-dot" aria-hidden="true" /><span className="genie-trace-title">{toolTitle(entry.name)}{entry.error && " · blocked"}<small>{entry.summary}</small></span><span className="trace-chevron" aria-hidden="true">⌄</span></summary>
                <div className="genie-trace-detail"><code>{entry.name}</code><span>{entry.summary}</span></div>
              </details>
              {!!entry.cards?.length && <MenuCards cards={entry.cards} onOpenMenu={onOpenMenu} busy={interacting} />}
            </Fragment>
          ))}
          {working && <div className="msg assistant working"><span className="pulse-dot" aria-hidden="true" />Finding the right options…</div>}
        </div>
        <footer className="genie-footer">
          {(cartCount > 0 || confirmationPending) && <button className="genie-cart-strip" onClick={onViewCart} disabled={interacting}>
            <span><b>{confirmationPending ? "Review order" : `${cartCount} ${cartCount === 1 ? "item" : "items"} in your cart`}</b><small>{confirmationPending ? "Your approval is required" : "View your basket"}</small></span>
            <strong>₹{cartTotal} <span aria-hidden="true">→</span></strong></button>}
          <details className="prompt-drawer" open={entries.length <= 1}>
            <summary>Quick ideas <span aria-hidden="true">⌄</span></summary>
            <div className="chips" aria-label="Quick prompts">
              {prompts.map(s => <button key={s} className="chip" disabled={interacting} onClick={() => onSend(s)}>{s}</button>)}
            </div>
          </details>
          {voice.note && <p className="dock-error genie-voice-note" role="status">{voice.note}</p>}
          {error && <p className="error dock-error" role="alert">{error}</p>}
          <form className="composer genie-composer" onSubmit={e => { e.preventDefault(); if (!voice.active) onSend(input); }}>
            <input value={input} onChange={e => onInput(e.target.value)} placeholder="Ask for any dish…" aria-label="Message Genie" disabled={interacting} />
            <button className={`btn sm mic${voice.listening ? " listening" : ""}`} type="button" disabled={busy} onClick={() => void voice.toggle()} aria-label={voice.ariaLabel} aria-pressed={voice.listening}><VoiceIcon recording={voice.listening}/><span>{voice.listening ? "Stop" : voice.active ? "Cancel" : voice.label.includes("Dictate") ? "Dictate" : "Speak"}</span></button>
            <button className="btn sm genie-send" type="submit" disabled={interacting || !input.trim()} aria-label="Send"><SendIcon /></button>
          </form>
          <small className="genie-footer-note">{modelNote && <><b>{modelNote}</b> · </>}You approve each order</small>
        </footer>
      </section>
    </div>);
}
