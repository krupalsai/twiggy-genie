// Decide when to stop a recording from sampled microphone loudness (RMS).
// This does not recognize words or send any message.
export type SilenceVerdict = "continue" | "done" | "no-speech";

export const SILENCE_MS = 1500;
export const NO_SPEECH_MS = 6000;
export const MAX_MS = 15000;

export function createSilenceDetector() {
  let floor = 0.01;
  let loud = 0;
  let heard = false;
  let lastVoice = 0;
  return (rms: number, elapsedMs: number): SilenceVerdict => {
    const isLoud = rms > Math.max(0.02, floor * 2.5);
    if (!isLoud) floor = floor * 0.9 + rms * 0.1;
    loud = isLoud ? loud + 1 : 0;
    if (loud >= 3) heard = true;
    if (heard && isLoud) lastVoice = elapsedMs;
    if (heard && (elapsedMs - lastVoice >= SILENCE_MS || elapsedMs >= MAX_MS)) return "done";
    if (!heard && elapsedMs >= NO_SPEECH_MS) return "no-speech";
    return "continue";
  };
}
