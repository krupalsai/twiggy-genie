"use client";

import { useEffect, useRef, useState } from "react";
import { createSilenceDetector, MAX_MS } from "@/lib/silence";

type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void; stop(): void; abort(): void;
};
type RecognitionCtor = new () => Recognition;
function browserRecognition(): RecognitionCtor | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as Window & { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

type Phase = "idle" | "requesting" | "recording" | "transcribing" | "dictating";
type Job = { stream?: MediaStream; recorder?: MediaRecorder; recognition?: Recognition;
  timer?: ReturnType<typeof setTimeout>; controller?: AbortController;
  silenceTimer?: ReturnType<typeof setInterval>; audioContext?: AudioContext; noSpeech?: boolean };

function stopSilenceMonitor(job: Job) {
  clearInterval(job.silenceTimer);
  job.silenceTimer = undefined;
  const audio = job.audioContext;
  job.audioContext = undefined;
  if (audio && audio.state !== "closed") void audio.close().catch(() => {});
}

function release(job: Job) {
  clearTimeout(job.timer);
  stopSilenceMonitor(job);
  job.controller?.abort();
  if (job.recorder && job.recorder.state !== "inactive") {
    try { job.recorder.stop(); } catch { /* already stopped */ }
  }
  job.stream?.getTracks().forEach(track => track.stop());
  try { job.recognition?.abort(); } catch { /* already ended */ }
}

function micError(error: unknown) {
  const name = error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError")
    return "Microphone permission denied. Allow microphone access in browser and device settings, then try again.";
  if (name === "NotFoundError" || name === "DevicesNotFoundError")
    return "No microphone detected. Connect a microphone and try again.";
  if (name === "NotReadableError" || name === "TrackStartError")
    return "Microphone is busy or unavailable. Close other recording apps and try again.";
  return "Could not start the microphone. Try browser dictation or type.";
}

/** Recording and browser recognition only populate the compose field; never send. */
export function useVoiceInput(token: string | null, onInput: (text: string) => void, enabled: boolean) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [note, setNote] = useState<string | null>(null);
  const [preferBrowser, setPreferBrowser] = useState(false);
  const current = useRef<Job | null>(null);
  const inputRef = useRef(onInput);
  inputRef.current = onInput;

  useEffect(() => {
    if (!enabled) {
      setPhase("idle"); setNote(null);
    }
    return () => {
      const job = current.current;
      current.current = null;
      if (job) release(job);
    };
  }, [enabled, token]);

  function finish(job: Job, message: string | null, text?: string, browserFallback = false) {
    if (current.current !== job) return;
    current.current = null;
    release(job);
    if (text) inputRef.current(text);
    setPhase("idle"); setNote(message);
    if (browserFallback && browserRecognition()) setPreferBrowser(true);
  }

  function dictate(job: Job, Ctor: RecognitionCtor) {
    try {
      const recognition = new Ctor();
      job.recognition = recognition;
      recognition.lang = "en-IN";
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.onresult = e => {
        const text = Array.from(e.results, result => result[0]?.transcript ?? "").join(" ").trim();
        if (text) finish(job, "Review the transcript, then tap Send.", text);
      };
      recognition.onerror = e => {
        if (current.current !== job) return;
        const msg = e.error === "not-allowed" || e.error === "service-not-allowed"
          ? "Browser dictation permission denied. Allow microphone access or type."
          : e.error === "no-speech"
            ? "No speech detected. Tap Speak and try again."
            : "Browser dictation is unavailable. Try recording again or type.";
        setPreferBrowser(false);
        finish(job, msg);
      };
      recognition.onend = () => finish(job, "No speech detected. Tap Speak and try again.");
      setPhase("dictating"); setNote("Listening via browser dictation. Pause when done, or tap Stop.");
      recognition.start();
      job.timer = setTimeout(() => {
        if (current.current === job) {
          recognition.stop();
          job.timer = setTimeout(() => finish(job, "No speech detected. Try again."), 5000);
        }
      }, 12_000);
    } catch {
      setPreferBrowser(false);
      finish(job, "Browser dictation could not start. Try recording again or type.");
    }
  }

  async function toggle() {
    if (!enabled || !token) return;
    const active = current.current;
    if (active) {
      if (phase === "recording" && active.recorder?.state === "recording") {
        clearTimeout(active.timer); active.recorder.stop();
        setPhase("transcribing"); setNote("Transcribing…");
      } else if (phase === "dictating" && active.recognition) {
        setPhase("transcribing"); setNote("Finishing dictation…");
        active.recognition.stop();
        clearTimeout(active.timer);
        active.timer = setTimeout(() => finish(active, "No speech detected. Try again."), 5000);
      } else {
        finish(active, "Voice input cancelled.");
      }
      return;
    }
    const job: Job = {};
    current.current = job;
    // Policy belongs to the loaded document; an old tab may still have
    // the previous microphone=() header. Do not reload automatically and
    // discard the user's draft or conversation.
    const doc = document as Document & {
      permissionsPolicy?: { allowsFeature(feature: string): boolean };
      featurePolicy?: { allowsFeature(feature: string): boolean };
    };
    const policy = doc.permissionsPolicy ?? doc.featurePolicy;
    if (policy && !policy.allowsFeature("microphone")) {
      finish(job, "Microphone is disabled for this page. Refresh or reopen the HTTPS site, then tap Speak.");
      return;
    }
    const Ctor = browserRecognition();
    const canRecord = window.isSecureContext && typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
    if ((preferBrowser || !canRecord) && Ctor) { dictate(job, Ctor); return; }
    if (!canRecord) {
      finish(job, "This browser cannot access voice input. Open the HTTPS site in Chrome, Edge or Safari, or type.");
      return;
    }

    setPhase("requesting"); setNote("Allow microphone access when prompted. Audio is used for transcription only.");
    try {
      // Resume Web Audio during the original tap; if unavailable, keep manual Stop.
      try {
        const Audio = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (Audio) {
          job.audioContext = new Audio();
          void job.audioContext.resume().catch(() => {});
        }
      } catch { /* Audio analysis is optional; recording still works. */ }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (current.current !== job) { stream.getTracks().forEach(t => t.stop()); return; }
      job.stream = stream;
      const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"]
        .find(type => MediaRecorder.isTypeSupported?.(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      job.recorder = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = e => { if (current.current === job && e.data.size) chunks.push(e.data); };
      recorder.onerror = () => finish(job, "Recording failed. Try browser dictation or type.", undefined, true);
      recorder.onstop = async () => {
        clearTimeout(job.timer);
        stopSilenceMonitor(job);
        stream.getTracks().forEach(track => track.stop());
        if (current.current !== job) return;
        if (job.noSpeech) { finish(job, "No speech detected. Tap Speak and try again."); return; }
        setPhase("transcribing"); setNote("Transcribing…");
        const audio = new Blob(chunks, { type: recorder.mimeType || chunks[0]?.type || mimeType || "" });
        if (!audio.size) { finish(job, "No audio recorded. Speak for a few seconds and try again.", undefined, true); return; }
        const controller = new AbortController();
        job.controller = controller;
        job.timer = setTimeout(() => controller.abort(), 27_000);
        try {
          const r = await fetch("/api/voice/transcribe", { method: "POST",
            headers: { "Content-Type": audio.type, Authorization: `Bearer ${token}` },
            body: audio, signal: controller.signal });
          const data = await r.json().catch(() => null);
          const text = typeof data?.text === "string" ? data.text.trim() : "";
          if (r.ok && text) { finish(job, "Review the transcript, then tap Send.", text); return; }
          const message = typeof data?.error === "string" ? data.error
            : r.status === 401 ? "Your session expired. Restart your profile and try again."
            : "Transcription failed. Try browser dictation or type.";
          finish(job, message, undefined, r.status !== 401 && r.status !== 422);
        } catch {
          finish(job, "Transcription could not finish. Try browser dictation or type.", undefined, true);
        }
      };
      recorder.start();
      setPhase("recording");
      let monitoring = false;
      try {
        const audio = job.audioContext;
        if (audio) {
          const analyser = audio.createAnalyser();
          const source = audio.createMediaStreamSource(stream);
          source.connect(analyser);
          const samples = new Float32Array(analyser.fftSize);
          const detect = createSilenceDetector();
          let firstSample: number | undefined;
          job.silenceTimer = setInterval(() => {
            if (current.current !== job || recorder.state !== "recording" || audio.state !== "running") return;
            const now = performance.now();
            firstSample ??= now;
            try {
              analyser.getFloatTimeDomainData(samples);
              let sum = 0;
              for (const sample of samples) sum += sample * sample;
              const verdict = detect(Math.sqrt(sum / samples.length), now - firstSample);
              if (verdict === "continue") return;
              job.noSpeech = verdict === "no-speech";
              recorder.stop();
            } catch {
              stopSilenceMonitor(job); // Keep the manual Stop and hard cap.
            }
          }, 100);
          monitoring = true;
        }
      } catch { stopSilenceMonitor(job); }
      setNote(monitoring ? "Listening — pause when you are done, or tap Stop." : "Recording — tap Stop when done. Stops automatically after 15 seconds.");
      job.timer = setTimeout(() => {
        if (current.current === job && recorder.state === "recording") recorder.stop();
      }, MAX_MS);
    } catch (error) {
      finish(job, micError(error), undefined, !["NotAllowedError", "SecurityError", "NotFoundError", "NotReadableError"].includes(error instanceof Error ? error.name : ""));
    }
  }

  const listening = phase === "recording" || phase === "dictating";
  return { toggle, active: phase !== "idle", listening, note,
    label: listening ? "● Stop" : phase !== "idle" ? "Cancel" : preferBrowser ? "🎤 Dictate" : "🎤 Speak",
    ariaLabel: listening ? "Stop voice input" : phase !== "idle" ? "Cancel voice input" : preferBrowser ? "Try browser dictation" : "Speak your order" };
}
