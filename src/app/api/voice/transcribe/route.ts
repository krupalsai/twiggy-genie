import { NextResponse } from "next/server";
import { resolveProfile } from "@/lib/auth";
import { fail, getRepo } from "@/lib/http";
import { RateLimiter } from "@/lib/rate-limit";
import { MAX_VOICE_BYTES, transcribeVoice, voiceFormat } from "@/lib/voice-transcribe";

export const maxDuration = 30;
const limiter = new RateLimiter(12, 60_000);

export async function POST(req: Request) {
  try {
    const profile = await resolveProfile(getRepo(), req.headers.get("authorization"));
    if (!voiceFormat(req.headers.get("content-type")))
      return NextResponse.json({ error: "Unsupported recording format." }, { status: 415 });
    if (Number(req.headers.get("content-length")) > MAX_VOICE_BYTES)
      return NextResponse.json({ error: "Recording too large." }, { status: 413 });
    if (!limiter.allow(profile.id))
      return NextResponse.json({ error: "Too many recordings. Wait a minute or type your question." }, { status: 429 });
    const audio = await req.arrayBuffer();
    const result = await transcribeVoice(audio, req.headers.get("content-type"));
    if ("status" in result) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json(result);
  } catch (error) {
    return fail(error);
  }
}
