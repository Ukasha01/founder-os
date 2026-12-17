import { test } from "node:test";
import assert from "node:assert/strict";
import { routeTools } from "../../src/lib/ai/tools.ts";
import { routingText, providerOrder } from "../../src/lib/ai/llm.ts";
import { claimsAction } from "../../src/lib/ai/multipart.ts";

test("a bare 'ok' still gets the habit/kpi/goal tools the conversation is about", () => {
  const msgs = [{ role: "assistant" as const, text: "I'll add a KPI and a habit for your goal.", calls: [] }, { role: "user" as const, text: "ok" }];
  const names = routeTools(routingText(msgs, "ok"));
  for (const n of ["create_kpi", "create_habit", "create_goal"]) assert.ok(names.includes(n), n);
  assert.ok(!routeTools("ok").includes("create_kpi"));
});
test("promise-only replies are caught, questions and plain answers are not", () => {
  assert.ok(claimsAction("I'll set up three KPIs now."));
  assert.ok(claimsAction("Let me create that for you."));
  assert.ok(!claimsAction("Should I create it now?"));
  assert.ok(!claimsAction("You have 4 open tasks."));
});
test("typed turns prefer gemini, voice keeps the fast order", () => {
  const env = { GEMINI_API_KEY: "g", GROQ_API_KEY: "q" };
  assert.deepEqual(providerOrder(env, false, true), ["gemini", "groq"]);
  assert.deepEqual(providerOrder(env, false, false), ["groq", "gemini"]);
});
test("note tools exist and are always offered", async () => {
  const { TOOLS } = await import("../../src/lib/ai/tools.ts");
  assert.ok("remember_note" in TOOLS && "forget_note" in TOOLS);
  assert.ok(routeTools("hello").includes("remember_note"));
});

import { pickRole } from "../../src/lib/ai/roles.ts";
test("the right team member is picked from the topic", () => {
  assert.equal(pickRole("I did 35 push-ups and my weight is 53.5").id, "fitness");
  assert.equal(pickRole("Fajr aur zuhr habit add karo").id, "deen");
  assert.equal(pickRole("what should I do about Wapsi merchants this week").id, "wapsi");
  assert.equal(pickRole("search the internet for cheapest laptops").id, "researcher");
  assert.equal(pickRole("add a task to call Ali tomorrow").id, "planner");
  assert.equal(pickRole("ok", ["let's plan your plank and push-ups", "sure"]).id, "fitness");   // a bare "ok" keeps the topic
  assert.equal(pickRole("add a task to call Ali tomorrow", ["push-ups"]).id, "planner");        // a clear new topic wins
});

test("failureMessage names every provider that failed", async () => {
  const { failureMessage } = await import("../../src/lib/ai/llm.ts");
  const both = failureMessage([{ name: "gemini", reason: "quota" }, { name: "groq", reason: "quota" }]);
  assert.match(both, /Gemini and Groq have all hit their free limits/);
  const mixed = failureMessage([{ name: "gemini", reason: "unavailable" }, { name: "groq", reason: "quota" }]);
  assert.match(mixed, /Gemini is not responding, Groq hit its free limit/);
});

test("retryDelayMs reads Gemini's short wait and ignores bodies without one", async () => {
  const { retryDelayMs } = await import("../../src/lib/ai/gemini.ts");
  assert.equal(retryDelayMs('{"error":{"details":[{"retryDelay":"4s"}]}}'), 4300);
  assert.equal(retryDelayMs('{"error":{"message":"quota exceeded"}}'), null);
});
