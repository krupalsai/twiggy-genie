import assert from "node:assert/strict";
import test from "node:test";
import { MAX_VOICE_BYTES, transcribeVoice, voiceFormat } from "../src/lib/voice-transcribe.ts";

const audio = Uint8Array.from([12, 34, 56, 78]).buffer;
const cf = { CLOUDFLARE_ACCOUNT_ID: "test-account", CLOUDFLARE_API_TOKEN: "test-placeholder" };
const groq = { GROQ_API_KEY: "test-placeholder" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const unreachable: typeof fetch = async () => { throw new Error("Unexpected provider request"); };

test("voice: Cloudflare Whisper receives the actual documented base64 JSON schema", async () => {
  const mock: typeof fetch = async (url, init) => {
    assert.match(String(url), /whisper-large-v3-turbo$/);
    assert.equal(new Headers(init?.headers).get("content-type"), "application/json");
    assert.deepEqual(JSON.parse(String(init?.body)), { audio: "DCI4Tg==", task: "transcribe", vad_filter: true });
    assert.ok(init?.signal);
    return json({ success: true, result: { text: "  dosa under 300  " } });
  };
  assert.deepEqual(await transcribeVoice(audio, "audio/webm;codecs=opus", cf, mock),
    { text: "dosa under 300", provider: "cloudflare-whisper" });
});

test("voice: failed Cloudflare request falls back to Groq with correct Safari MP4 filename", async () => {
  let calls = 0;
  const mock: typeof fetch = async (_url, init) => {
    if (++calls === 1) return json({ success: false, errors: ["unavailable"] }, 400);
    const file = (init?.body as FormData).get("file") as File;
    assert.equal(file.name, "voice.mp4");
    assert.equal(file.type, "audio/mp4");
    assert.deepEqual(new Uint8Array(await file.arrayBuffer()), new Uint8Array(audio));
    assert.equal((init?.body as FormData).get("model"), "whisper-large-v3-turbo");
    return json({ text: "एक डोसा" });
  };
  assert.deepEqual(await transcribeVoice(audio, "audio/mp4;codecs=mp4a.40.2", {...cf,...groq}, mock),
    { text: "एक डोसा", provider: "groq-whisper" });
  assert.equal(calls, 2);
});

test("voice: Firefox Ogg and Android WebM preserve file type; incompatible uploads are rejected", async () => {
  assert.deepEqual(voiceFormat("audio/ogg;codecs=opus"), { mime: "audio/ogg", filename: "voice.ogg" });
  assert.deepEqual(voiceFormat("audio/webm"), { mime: "audio/webm", filename: "voice.webm" });
  assert.equal(voiceFormat("image/png"), null);
  assert.equal(voiceFormat("constructor"), null);
  assert.equal((await transcribeVoice(audio, "image/png", cf, unreachable) as {status:number}).status, 415);
  assert.equal((await transcribeVoice(new ArrayBuffer(0), "audio/webm", cf, unreachable) as {status:number}).status, 400);
  assert.equal((await transcribeVoice(new ArrayBuffer(MAX_VOICE_BYTES + 1), "audio/webm", cf, unreachable) as {status:number}).status, 400);
});

test("voice: missing provider, failed requests, and silent audio return actionable bounded errors", async () => {
  assert.equal((await transcribeVoice(audio, "audio/webm", {}, unreachable) as {status:number}).status, 503);
  const failure = await transcribeVoice(audio, "audio/webm", {...cf,...groq}, unreachable);
  assert.equal((failure as {status:number}).status, 502);
  assert.doesNotMatch(JSON.stringify(failure), /test-placeholder|Unexpected provider request/);
  assert.equal((await transcribeVoice(audio, "audio/webm", groq, async () => json({ text: " " })) as {status:number}).status, 422);
  assert.equal((await transcribeVoice(audio, "audio/webm", cf, async () => json({ success: false, result: { text: "fake" } })) as {status:number}).status, 502);
});
