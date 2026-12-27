import assert from "node:assert/strict";
import test from "node:test";
import { createSilenceDetector } from "../src/lib/silence.ts";

function run(levels: [number, number][]) {
  const detect = createSilenceDetector();
  let t = 0;
  for (const [rms, ms] of levels) {
    for (let end = t + ms; t < end;) {
      const v = detect(rms, (t += 100));
      if (v !== "continue") return { v, t };
    }
  }
  return { v: "continue", t };
}

test("stops 1.5s after speech ends", () => {
  assert.deepEqual(run([[0.005, 500], [0.2, 2000], [0.005, 5000]]), { v: "done", t: 4000 });
});
test("short pauses do not cut the sentence", () => {
  assert.equal(run([[0.2, 1000], [0.005, 1000], [0.2, 1000]]).v, "continue");
});
test("silence or one click is not speech", () => {
  assert.deepEqual(run([[0.005, 1000], [0.5, 100], [0.005, 9000]]), { v: "no-speech", t: 6000 });
});
test("constant speech hits the cap", () => {
  assert.deepEqual(run([[0.2, 20000]]), { v: "done", t: 15000 });
});
