import { parseSearch } from "../../src/lib/ai/gemini.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { nightlySummary } from "../../src/lib/nightly.ts";

test("summary counts what was done and what was missed", () => {
  const s = nightlySummary({ date: "2026-12-01", completed: ["A", "B"], stillOpen: [{ title: "C" }], habits: [{ name: "Fajr", done: true }, { name: "Plank", done: false }], kpis: [{ name: "Daily push-ups", value: 35, target: 30, unit: "reps" }], dueToday: 3 });
  assert.equal(s.title, "Yesterday: 2 tasks done, 1/2 habits, 1 still open");
  assert.match(s.body, /Habits missed: Plank/);
  assert.match(s.body, /Daily push-ups: 35 reps \(target 30\)/);
  assert.match(s.body, /Today: 3 tasks due\./);
});
test("an empty day says so instead of inventing numbers", () => {
  const s = nightlySummary({ date: "2026-12-01", completed: [], stillOpen: [], habits: [], kpis: [], dueToday: 0 });
  assert.match(s.body, /Nothing was logged/);
  assert.equal(s.title, "Yesterday: 0 tasks done");
});

test("search answers keep text and unique sources, drop thoughts", () => {
  const r = parseSearch({ candidates: [{ content: { parts: [{ text: "hidden", thought: true }, { text: "Eggs cost 400 PKR/dozen." }] }, groundingMetadata: { groundingChunks: [{ web: { uri: "https://a.pk", title: "A" } }, { web: { uri: "https://a.pk", title: "A" } }, { web: { uri: "https://b.pk" } }] } }] });
  assert.ok("answer" in r && r.answer === "Eggs cost 400 PKR/dozen." && r.sources.length === 2);
  assert.ok("error" in parseSearch({ candidates: [] }));
});
