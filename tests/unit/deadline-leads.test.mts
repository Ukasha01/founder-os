import { test } from "node:test";
import assert from "node:assert/strict";
import { deadlineLeads, staleLeadKeys, leadKey, taskIdOfLeadKey } from "../../src/lib/deadline-leads.ts";
import { naggable } from "../../src/lib/reminders.ts";

const TZ = "Asia/Karachi";
const now = new Date("2026-12-18T06:50:00Z");   // Fri 18 Dec 11:50 Karachi
const t = (id: string, deadline: string, due_time: string | null = null) => ({ id, title: `Task ${id}`, current_deadline: deadline, due_time });

test("a task due 25 Dec gets 3 day, 1 day and 3 hour warnings at the right local times", () => {
  const d = deadlineLeads([t("a", "2026-12-25")], now, TZ);
  assert.deepEqual(d.map((x) => x.title), ["Due in 3 days: Task a", "Due tomorrow: Task a", "Due in 3 hours: Task a"]);
  assert.equal(d[0].remind_at, "2026-12-22T04:00:00.000Z");   // 22 Dec 09:00 Karachi
  assert.equal(d[1].remind_at, "2026-12-24T04:00:00.000Z");   // 24 Dec 09:00
  assert.equal(d[2].remind_at, "2026-12-25T15:59:00.000Z");   // 25 Dec 20:59 (23:59 minus 3 h)
});

test("past warnings and ones beyond the horizon are not planned", () => {
  const d = deadlineLeads([t("b", "2026-12-19"), t("far", "2027-01-30")], now, TZ);
  assert.deepEqual(d.map((x) => x.title), ["Due in 3 hours: Task b"]);   // 3d and 1d are already in the past; 'far' is out of reach
});

test("a task with a due time warns 3 hours before that time", () => {
  const d = deadlineLeads([t("c", "2026-12-20", "15:00")], now, TZ);
  assert.equal(d.find((x) => x.title.startsWith("Due in 3 hours"))!.remind_at, "2026-12-20T07:00:00.000Z");   // 12:00 Karachi (15:00 minus 3 h)
});

test("done, deleted or moved tasks make their pending warnings stale", () => {
  const open = [t("a", "2026-12-25")];
  const pending = [leadKey(t("a", "2026-12-25"), "1d"), leadKey(t("done", "2026-12-25"), "3d"), leadKey(t("a", "2026-12-26"), "3h")];
  assert.deepEqual(staleLeadKeys(pending, open), [leadKey(t("done", "2026-12-25"), "3d"), leadKey(t("a", "2026-12-26"), "3h")]);
  assert.equal(taskIdOfLeadKey(leadKey(t("a", "2026-12-25", "15:00"), "3h")), "a");
});

test("only the 3 hour warning keeps nagging until acknowledged", () => {
  assert.equal(naggable("custom", "Due in 3 days: X"), false);
  assert.equal(naggable("custom", "Due tomorrow: X"), false);
  assert.equal(naggable("custom", "Due in 3 hours: X"), true);
});
