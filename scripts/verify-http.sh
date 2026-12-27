#!/usr/bin/env bash
set -euo pipefail
# Fresh local process, never Supabase or remote AI. Restaurant clock pinned at noon IST.
export TWIGGY_DATA_MODE=memory TWIGGY_TEST_NOW=2026-12-26T12:00:00+05:30
export EVAL_TOKEN_BURST=200
unset CLOUDFLARE_API_TOKEN GROQ_API_KEY GOOGLE_GENERATIVE_AI_API_KEY GEMINI_API_KEY
export SMOKE_URL=http://127.0.0.1:3100
npm run start -- --hostname 127.0.0.1 --port 3100 > /tmp/twiggy-http-server.log 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
for i in $(seq 1 45); do
  if curl -fsS "$SMOKE_URL" >/dev/null; then break; fi
  sleep 1
done
node evals/http-smoke.mjs
node evals/checkout.mjs "$SMOKE_URL"
if [[ "${RUN_BROWSER_SMOKE:-0}" == "1" ]]; then
  python tests/browser_smoke.py
  python tests/voice_browser.py
fi
if [[ "${RUN_FULL_EVAL:-0}" == "1" ]]; then
  node evals/run.mjs --mode mcp --base-url "$SMOKE_URL" --delay-ms 0
  node evals/run.mjs --mode rest --base-url "$SMOKE_URL" --delay-ms 0
fi
