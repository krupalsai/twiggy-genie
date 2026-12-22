import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const NAMES = ["MCP", "Agent", "Commerce", "Guardrails"] as const;
const page = readFileSync(new URL("../src/app/page.tsx", import.meta.url), "utf8");
const readme = readFileSync(new URL("../README.md", import.meta.url), "utf8");

test("website first screen shows exact asked listing names", () => {
  for (const name of NAMES) assert.match(page, new RegExp(`<strong>${name}</strong>`));
  assert.doesNotMatch(page, /something nice|what you crave/);
});

test("GitHub README shows same exact asked listing names", () => {
  assert.match(readme, /## What AccioJob asked for/);
  for (const name of NAMES) assert.match(readme, new RegExp(`\\| \\*\\*${name}\\*\\* \\|`));
  assert.doesNotMatch(readme, /Live app/);
});
