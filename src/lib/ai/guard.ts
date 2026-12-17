// Code-side guards for what the model proposes, so a vague message can never turn into a destructive action.

const DESTRUCTIVE_TOOLS = new Set(["delete_task", "bulk_tasks", "delete_item", "archive_item", "cancel_reminder"]);
const INTENT = /(\bdelete|\bremove|\bcancel|\bclear\b|\bdiscard|\barchive|\bundo\b|get rid|\bdrop\b|\bhata|\bmita|\bnikal|\bkhatam|\bstop\b|ہٹا|مٹا|منسوخ|ختم)/i;
const BARE_YES = /^\W*(yes|yeah|yep|yup|ok|okay|sure|do it|go ahead|confirm|haan|han|ji|ہاں|جی)\b/i;

export const isDestructive = (tool: string) => DESTRUCTIVE_TOOLS.has(tool);

/**
 * Did he actually ask to cancel/delete/remove? "I want reminder before" must never cancel anything.
 * A bare "yes" counts only when the assistant's previous message offered to cancel/delete.
 */
export function destructiveIntent(message: string, previousAssistant = ""): boolean {
  if (INTENT.test(message)) return true;
  return message.trim().split(/\s+/).length <= 5 && BARE_YES.test(message) && INTENT.test(previousAssistant);
}

/** The questions in a model's text (sentences ending in ? or ؟), kept after actions so a guided flow can go on. */
export function followUpQuestion(text: string): string {
  const parts = text.replace(/\s+/g, " ").match(/[^.!?؟۔]*[?؟]/g) ?? [];
  return parts.map((p) => p.trim()).filter((p) => p.length > 5 && !/\bdone\b/i.test(p)).slice(-2).join(" ");
}

/** Weekday-to-date table computed by code, so "next Wednesday" is never guessed by the model. */
export function upcomingDays(today: string, tz: string): string {
  const fmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: tz });
  const base = new Date(`${today}T12:00:00Z`).getTime();
  return Array.from({ length: 14 }, (_, i) => {
    const d = new Date(base + i * 86_400_000);
    return `${fmt.format(d)} ${d.toISOString().slice(0, 10)}`;
  }).join(", ");
}
