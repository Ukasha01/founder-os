// Automatic early warnings for task deadlines: 3 days before, 1 day before and 3 hours before.
// Planned a few days ahead (so Google Calendar can hold the alarm on the phone) and cancelled again the moment the task
// is done, deleted or moved, so a finished task never reminds you.
import { addDays, zonedToUtc } from "./time.ts";

export type LeadTask = { id: string; title: string; current_deadline: string; due_time: string | null };
export type LeadDraft = { dedupe_key: string; title: string; remind_at: string };

export const LEAD_PREFIX = "custom:lead:";
const HOUR = 3_600_000;
export const DAY_REMINDER_HOUR = "09:00";   // 3-day and 1-day reminders arrive at 09:00 local
export const DATE_ONLY_DEADLINE = "23:59";  // a deadline with no time is due at the end of that day

/** The moment a task is due (UTC). */
export const dueMoment = (t: LeadTask, tz: string) => zonedToUtc(`${t.current_deadline}T${(t.due_time ?? DATE_ONLY_DEADLINE).slice(0, 5)}`, tz);

export const leadKey = (t: LeadTask, lead: "3d" | "1d" | "3h") => `${LEAD_PREFIX}${t.id}:${t.current_deadline}:${(t.due_time ?? "day").slice(0, 5)}:${lead}`;
export const taskIdOfLeadKey = (key: string) => key.startsWith(LEAD_PREFIX) ? key.slice(LEAD_PREFIX.length).split(":")[0] : null;

/** Reminders still ahead of `now` and within `horizonDays` for these (open) tasks. */
export function deadlineLeads(tasks: LeadTask[], now: Date, tz: string, horizonDays = 8): LeadDraft[] {
  const out: LeadDraft[] = [];
  const limit = now.getTime() + horizonDays * 24 * HOUR;
  for (const t of tasks) {
    if (!t.current_deadline) continue;
    const due = dueMoment(t, tz).getTime();
    const slots: [LeadDraft["dedupe_key"], Date, string][] = [
      [leadKey(t, "3d"), zonedToUtc(`${addDays(t.current_deadline, -3)}T${DAY_REMINDER_HOUR}`, tz), `Due in 3 days: ${t.title}`],
      [leadKey(t, "1d"), zonedToUtc(`${addDays(t.current_deadline, -1)}T${DAY_REMINDER_HOUR}`, tz), `Due tomorrow: ${t.title}`],
      [leadKey(t, "3h"), new Date(due - 3 * HOUR), `Due in 3 hours: ${t.title}`],
    ];
    for (const [key, at, title] of slots) {
      const ms = at.getTime();
      if (ms <= now.getTime() || ms > limit || ms >= due) continue;
      out.push({ dedupe_key: key, title, remind_at: at.toISOString() });
    }
  }
  return out;
}

/** Pending lead reminders whose task is no longer open or whose deadline changed: these must be cancelled. */
export function staleLeadKeys(pendingKeys: string[], openTasks: LeadTask[]): string[] {
  const valid = new Set(openTasks.flatMap((t) => (["3d", "1d", "3h"] as const).map((l) => leadKey(t, l))));
  return pendingKeys.filter((k) => k.startsWith(LEAD_PREFIX) && !valid.has(k));
}
