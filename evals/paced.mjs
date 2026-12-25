#!/usr/bin/env node
// Paced eval driver: runs the suite one case per child process, with a delay
// between cases, retrying a case that hit a provider rate limit instead of
// scoring it as a failure. Progress is appended to a JSON file so a later run
// (or a scheduled wake) resumes where the last one stopped.
//
// Usage: node evals/paced.mjs --mode agent --budget-ms 90000 [--ids 1,2,3] [--gap 20000]
// Progress: evals/results/<run>/<mode>-progress.json   Summary: evals/results/<run>/<mode>-summary.json
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const mode = flag("--mode", "agent");
const budgetMs = Number(flag("--budget-ms", "90000"));
const gapMs = Number(flag("--gap", "20000"));
const baseUrl = flag("--base-url", process.env.BASE_URL ?? "https://twiggy-genie-theta-rouge.vercel.app");
const idsArg = flag("--ids", "");
const intents = JSON.parse(readFileSync(join(here, "../data/intents.json"), "utf8"));
const allIds = idsArg ? idsArg.split(",").map(Number) : intents.map((i) => i.id);

const revision = flag("--revision", process.env.GITHUB_SHA ?? execFileSync("git",["rev-parse","HEAD"],{cwd:here,encoding:"utf8"}).trim());
const runKey = createHash("sha256").update(JSON.stringify({baseUrl,revision,mode})).digest("hex").slice(0,16);
const dir = join(here,"results",runKey);
mkdirSync(dir, { recursive: true });
const progressPath = join(dir, `${mode}-progress.json`);
const summaryPath = join(dir, `${mode}-summary.json`);
const progress = existsSync(progressPath)
  ? JSON.parse(readFileSync(progressPath, "utf8"))
  : { mode, revision, base_url: baseUrl, started_at: new Date().toISOString(), cases: {}, attempts: {} };

const RATE_LIMIT = /(429|rate limit|MODEL_ERROR|AI_RetryError|agent\/chat 5\d\d|tokens per minute|TPM)/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let ran = 0;
const started = Date.now();
for (const id of allIds) {
  if (progress.cases[id] && progress.cases[id].pass !== null) continue;
  if (Date.now() - started > budgetMs) { console.log(`budget reached after ${ran} case(s)`); break; }
  const attempt = (progress.attempts[id] ?? 0) + 1;
  progress.attempts[id] = attempt;
  const outFile = join(dir, `case-${mode}-${id}.json`);
  let ok = false, rateLimited = false, raw = "";
  try {
    raw = execFileSync("node", [join(here, "run.mjs"), "--mode", mode, "--ids", String(id), "--base-url", baseUrl, "--out", outFile], { encoding: "utf8", timeout: 240000 });
    ok = true;
  } catch (e) {
    raw = `${e.stdout ?? ""}\n${e.stderr ?? ""}`;
    rateLimited = RATE_LIMIT.test(raw);
  }
  const line = raw.split("\n").find((l) => l.startsWith(`#${id} `)) ?? raw.slice(0, 200);
  if (ok && existsSync(outFile)) {
    const report = JSON.parse(readFileSync(outFile, "utf8"));
    const c = report.results.find((r) => r.id === id) ?? report.results[0];
    // A provider failure is not a product failure. run.mjs catches the HTTP
    // error inside a case, so it can come back as exit 0 with either an
    // "error: agent/chat 5xx" violation or an empty reply and no tool calls.
    const providerFailed =
      (c?.violations ?? []).some((v) => RATE_LIMIT.test(v)) ||
      (c && c.tool_calls === 0 && String(c.violations ?? "").includes("error:")) ||
      (c && c.tool_calls === 0 && !(c.transcript ?? []).some((t) => t.role === "assistant" && String(t.text ?? "").trim()));
    if (c && providerFailed) {
      console.log(`#${id} PROVIDER-FAILED (attempt ${attempt}) - will retry`);
      progress.last_rate_limited = new Date().toISOString();
    } else if (c) progress.cases[id] = { pass: c.pass, violations: c.violations, tool_calls: c.tool_calls, latency_ms: c.latency_ms, total_inr: c.total_inr, order_id: c.order_id, at: new Date().toISOString() };
  } else if (rateLimited) {
    // Not a failure: leave unscored so the next wake retries it.
    console.log(`#${id} RATE-LIMITED (attempt ${attempt}) - will retry`);
    progress.last_rate_limited = new Date().toISOString();
  } else {
    progress.cases[id] = { pass: false, violations: [line.slice(0, 300)], at: new Date().toISOString() };
  }
  writeFileSync(progressPath, JSON.stringify(progress, null, 2));
  ran += 1;
  if (rateLimited || (progress.last_rate_limited && Date.now() - Date.parse(progress.last_rate_limited) < 5000)) await sleep(Math.max(gapMs, 45000));
  else await sleep(gapMs);
}

const done = allIds.filter((id) => progress.cases[id] && progress.cases[id].pass !== null);
const passed = done.filter((id) => progress.cases[id].pass);
const summary = {
  mode,
  complete: done.length === allIds.length,
  scored: done.length,
  total: allIds.length,
  passed: passed.length,
  failed: done.length - passed.length,
  pass_rate: done.length ? Number(((passed.length / done.length) * 100).toFixed(1)) : null,
  pending: allIds.filter((id) => !done.includes(id)),
  updated_at: new Date().toISOString(),
};
writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary));
console.log(summary.complete ? "SUITE COMPLETE" : `INCOMPLETE (${done.length}/${allIds.length} scored)`);
