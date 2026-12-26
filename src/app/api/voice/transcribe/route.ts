import { NextResponse } from "next/server";
export const maxDuration = 30;
// Open-source Whisper, hosted free: Cloudflare Workers AI free neurons
// (@cf/openai/whisper-large-v3-turbo) first, existing Groq key fallback.
// Keys stay server-side in Vercel env; never sent to the browser.
export async function POST(req: Request) {
  const audio = await req.arrayBuffer();
  if (!audio.byteLength || audio.byteLength > 3_000_000)
    return NextResponse.json({ error: "audio size" }, { status: 400 });
  const cfAccount = (process.env.CLOUDFLARE_ACCOUNT_ID ?? "").trim();
  const cfToken = (process.env.CLOUDFLARE_API_TOKEN ?? "").trim();
  if (cfAccount && cfToken) {
    try {
      const r = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/run/@cf/openai/whisper-large-v3-turbo`,
        { method: "POST", headers: { Authorization: `Bearer ${cfToken}`, "Content-Type": "application/octet-stream" }, body: audio });
      const j = await r.json().catch(() => null) as { result?: { text?: string } } | null;
      const text = j?.result?.text?.trim();
      if (r.ok && text) return NextResponse.json({ text, provider: "cloudflare-whisper" });
    } catch { /* fall through to Groq */ }
  }
  const groq = (process.env.GROQ_API_KEY ?? "").trim();
  if (groq) {
    const form = new FormData();
    form.append("file", new Blob([audio], { type: req.headers.get("content-type") ?? "audio/webm" }), "voice.webm");
    form.append("model", "whisper-large-v3-turbo");
    form.append("prompt", "Food order in English or Hinglish: dosa, biryani, paneer, rupees, under 300.");
    const r = await fetch("https://api.groq.com/openai/v1/audio/transcriptions",
      { method: "POST", headers: { Authorization: `Bearer ${groq}` }, body: form });
    const j = await r.json().catch(() => null) as { text?: string } | null;
    if (r.ok && j?.text?.trim()) return NextResponse.json({ text: j.text.trim(), provider: "groq-whisper" });
  }
  return NextResponse.json({ error: "transcribe failed" }, { status: 502 });
}
