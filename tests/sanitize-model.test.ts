// Model-output sanitizer: Harmony channel tokens must never reach users.
import assert from "node:assert";
import test from "node:test";
import {
  ModelTextStreamSanitizer,
  sanitizeModelText,
} from "../src/lib/sanitize.ts";

test("screenshot leak sanitizes to empty", () => {
  assert.equal(
    sanitizeModelText("<|start|>assistant<|channel|>commentary to=functions"),
    "",
  );
});

test("final channel text is kept, commentary dropped", () => {
  const raw =
    "<|start|>assistant<|channel|>commentary to=functions.search_dishes<|message|>looking" +
    "<|start|>assistant<|channel|>final<|message|>Masala Dosa x1 — ₹228. Shall I place the order?<|end|>";
  assert.equal(
    sanitizeModelText(raw),
    "Masala Dosa x1 — ₹228. Shall I place the order?",
  );
});

test("plain text and stray tokens", () => {
  assert.equal(sanitizeModelText("Dosa added.<|end|>"), "Dosa added.");
  assert.equal(sanitizeModelText("commentary to=functions"), "");
  assert.equal(sanitizeModelText(""), "");
});

test("streaming split markers never leak", () => {
  const s = new ModelTextStreamSanitizer();
  let out = "";
  for (const chunk of ["<|sta", "rt|>assistant<|chan", "nel|>commentary to=func", "tions"]) {
    out += s.push(chunk);
  }
  out += s.flush();
  assert.equal(out, "");
  assert.equal(s.text, "");
});

test("streaming normal reply passes through", () => {
  const s = new ModelTextStreamSanitizer();
  let out = s.push("Masala Dosa x1 — ₹228. ");
  out += s.push("Shall I place the order?");
  out += s.flush();
  assert.equal(out, "Masala Dosa x1 — ₹228. Shall I place the order?");
});
