import assert from "node:assert";
import test from "node:test";
import { decodeGroupItems, encodeGroupItems, hinglishHint, suggestionChips } from "../src/lib/bonus.ts";

test("hinglish: translated for agent, consent untouched", () => {
  assert.equal(hinglishHint("bhook lagi hai, sasta dosa 300 ke neeche dikhao"), "cheap dosa under ₹300");
  assert.equal(hinglishHint("kuch teekha 300 ke andar, bina mungfali"), "something spicy under ₹300, without peanut");
  assert.equal(hinglishHint("haan kar do"), "haan kar do");
  assert.equal(hinglishHint("dosa under 300"), "dosa under 300");
});

test("group link: ids+qty round-trip, junk and tokens rejected", () => {
  assert.equal(encodeGroupItems([{ dish_id: "D2101", qty: 2 }]), "D2101x2");
  assert.deepEqual(decodeGroupItems("D2101x2,D9x1,bad!,x99"), [
    { dish_id: "D2101", qty: 2 }, { dish_id: "D9", qty: 1 },
  ]);
  assert.deepEqual(decodeGroupItems(null), []);
});

test("suggestions: IST morning, rain, weekend", () => {
  const monMorning = new Date("2026-12-28T08:00:00+05:30");
  assert.ok(suggestionChips(monMorning).some((c) => c.includes("dosa")));
  assert.ok(suggestionChips(monMorning, 61).some((c) => c.includes("soup")));
  const sat = new Date("2026-12-26T13:00:00+05:30");
  assert.ok(suggestionChips(sat).length <= 4);
});
