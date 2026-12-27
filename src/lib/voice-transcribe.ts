// Match the actual browser recording format to a file extension accepted by Whisper.
const FORMATS: Record<string, string> = {
  "audio/webm": "webm", "video/webm": "webm", "audio/ogg": "ogg",
  "audio/mp4": "mp4", "video/mp4": "mp4", "audio/m4a": "m4a", "audio/x-m4a": "m4a",
  "audio/wav": "wav", "audio/x-wav": "wav", "audio/wave": "wav",
  "audio/mpeg": "mp3", "audio/flac": "flac",
};

export const MAX_VOICE_BYTES = 3_000_000;
export function voiceFormat(contentType: string | null) {
  const mime = contentType?.split(";")[0].trim().toLowerCase() ?? "";
  return Object.hasOwn(FORMATS, mime) ? { mime, filename: `voice.${FORMATS[mime]}` } : null;
}

export type VoiceResult = { text: string; provider: "cloudflare-whisper" | "groq-whisper" }
  | { error: string; status: number };

function transcript(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, 2000) : "";
}

/** No provider tokens, audio content or vendor error bodies leave this module. */
export async function transcribeVoice(
  audio: ArrayBuffer, contentType: string | null,
  env: NodeJS.ProcessEnv = process.env, request: typeof fetch = fetch,
): Promise<VoiceResult> {
  const format = voiceFormat(contentType);
  if (!format) return { error: "Unsupported recording format. Try browser dictation.", status: 415 };
  if (!audio.byteLength || audio.byteLength > MAX_VOICE_BYTES)
    return { error: "Empty or oversized recording. Speak for a few seconds and try again.", status: 400 };

  const cfAccount = (env.CLOUDFLARE_ACCOUNT_ID ?? "").trim();
  const cfToken = (env.CLOUDFLARE_API_TOKEN ?? "").trim();
  const groq = (env.GROQ_API_KEY ?? "").trim();
  if (!(cfAccount && cfToken) && !groq)
    return { error: "Server transcription is not configured. Try browser dictation or type.", status: 503 };

  let emptySpeech = false;
  if (cfAccount && cfToken) {
    try {
      // Whisper v3 turbo takes JSON {audio: base64}, not a binary request body.
      const r = await request(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(cfAccount)}/ai/run/@cf/openai/whisper-large-v3-turbo`,
        { method: "POST", headers: { Authorization: `Bearer ${cfToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ audio: Buffer.from(audio).toString("base64"), task: "transcribe", vad_filter: true }),
          signal: AbortSignal.timeout(9000) });
      const j = await r.json().catch(() => null) as { success?: boolean; result?: { text?: unknown } } | null;
      if (r.ok && j?.success !== false) {
        const text = transcript(j?.result?.text);
        if (text) return { text, provider: "cloudflare-whisper" };
        emptySpeech = true;
      }
    } catch { /* bounded fallback to Groq */ }
  }
  if (groq) {
    try {
      const form = new FormData();
      form.append("file", new Blob([audio], { type: format.mime }), format.filename);
      form.append("model", "whisper-large-v3-turbo");
      form.append("response_format", "json");
      const r = await request("https://api.groq.com/openai/v1/audio/transcriptions",
        { method: "POST", headers: { Authorization: `Bearer ${groq}` }, body: form,
          signal: AbortSignal.timeout(12000) });
      const j = await r.json().catch(() => null) as { text?: unknown } | null;
      if (r.ok) {
        const text = transcript(j?.text);
        if (text) return { text, provider: "groq-whisper" };
        emptySpeech = true;
      }
    } catch { /* return a safe, actionable error, not a vendor response */ }
  }
  return emptySpeech
    ? { error: "No clear speech detected. Speak for a few seconds and try again.", status: 422 }
    : { error: "Transcription is temporarily unavailable. Try browser dictation or type.", status: 502 };
}
