// The 12 am summary of the day that just ended. Built from the data by code (no AI call), so it always arrives and never invents numbers.
export type NightlyInput = {
  date: string;                         // the day being summarised, YYYY-MM-DD
  completed: string[];                  // titles of tasks finished that day
  stillOpen: { title: string }[];       // tasks due that day (or earlier) that are still open
  habits: { name: string; done: boolean }[];
  kpis: { name: string; value: number; target: number | null; unit: string | null }[];
  dueToday: number;                     // tasks due on the new day
};
const list = (a: string[], n = 3) => a.slice(0, n).join(", ") + (a.length > n ? ` +${a.length - n} more` : "");

export function nightlySummary(i: NightlyInput): { title: string; body: string } {
  const hDone = i.habits.filter((h) => h.done).length;
  const parts = [`${i.completed.length} task${i.completed.length === 1 ? "" : "s"} done`];
  if (i.habits.length) parts.push(`${hDone}/${i.habits.length} habits`);
  if (i.stillOpen.length) parts.push(`${i.stillOpen.length} still open`);
  const lines: string[] = [];
  if (i.completed.length) lines.push(`Done: ${list(i.completed)}`);
  if (i.stillOpen.length) lines.push(`Not finished: ${list(i.stillOpen.map((t) => t.title))}`);
  const missed = i.habits.filter((h) => !h.done).map((h) => h.name);
  if (missed.length) lines.push(`Habits missed: ${list(missed, 4)}`);
  for (const k of i.kpis.slice(0, 4)) lines.push(`${k.name}: ${k.value}${k.unit ? ` ${k.unit}` : ""}${k.target != null ? ` (target ${k.target})` : ""}`);
  if (!i.completed.length && !i.habits.length && !i.kpis.length && !i.stillOpen.length) lines.push("Nothing was logged yesterday. Log today as you go so tonight's summary is real.");
  lines.push(i.dueToday ? `Today: ${i.dueToday} task${i.dueToday === 1 ? "" : "s"} due.` : "Today: nothing due yet. Plan your day.");
  return { title: `Yesterday: ${parts.join(", ")}`, body: lines.join("\n") };
}
