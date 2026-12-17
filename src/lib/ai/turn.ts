import { claimsAction, looksMultiPart } from "./multipart.ts";
import type { SupabaseClient } from "@supabase/supabase-js";
import { askLlm, type Msg, type ToolResult } from "./llm";
import { isToolName, isRead, needsConfirmation, type ToolName, type Workspace } from "./tools";
import { runRead, validateWrite, executeWrite, type Ctx } from "./registry";
import { addDays, dateInTz, rangeUtc, timeInTz } from "../time";
import { classifyDecision } from "../voice-commands";
import { composeReply, localize } from "./reply";
import { pickRole } from "./roles";
import { DEFAULT_FILE_MESSAGE, FILE_BUCKET, MAX_FILES, MAX_FILE_BYTES, fileLabel, mimeOf, validFilePath } from "./files";
import { detectLang, isEcho, languageDirective } from "./lang";
import { destructiveIntent, followUpQuestion, isDestructive, upcomingDays } from "./guard";

// One assistant turn, shared by the typed form (redirect-based server action) and the live voice endpoint (JSON).
export async function currentConversation(supabase: SupabaseClient): Promise<string> {
  const { data } = await supabase.from("ai_conversations").select("id").is("archived_at", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (data) return data.id;
  const { data: created, error } = await supabase.from("ai_conversations").insert({ title: "Assistant" }).select("id").single();
  if (error || !created) throw new Error(error?.message ?? "Could not start a conversation.");
  return created.id;
}

// An approval request nobody answered within a day is stale: the situation has moved on, so it is cancelled rather than left to be run later.
export const APPROVAL_TTL_MS = 24 * 3600_000;
export const approvalCutoff = (now = new Date()) => new Date(now.getTime() - APPROVAL_TTL_MS).toISOString();
export async function expireStaleApprovals(supabase: SupabaseClient, now = new Date()): Promise<void> {
  await supabase.from("ai_action_logs").update({ status: "cancelled", error: "Expired: not approved within a day." })
    .eq("status", "awaiting_approval").lt("created_at", approvalCutoff(now));
}

export async function makeCtx(supabase: SupabaseClient): Promise<Ctx> {
  await expireStaleApprovals(supabase);
  const [{ data: settings }, { data: ws }] = await Promise.all([
    supabase.from("user_settings").select("timezone").maybeSingle(),
    supabase.from("workspaces").select("id, name").is("archived_at", null).order("sort_order"),
  ]);
  const tz = settings?.timezone ?? "Asia/Karachi";
  return { supabase, tz, today: dateInTz(new Date(), tz), workspaces: (ws ?? []) as Workspace[] };
}

// Approval is a lock: only an action still "awaiting_approval" can move to "executing", so a double click
// or a replay can never run it twice. "Executed" is recorded only if the change is read back from the database.
export async function runLog(c: Ctx, logId: string): Promise<boolean> {
  const { data: log } = await c.supabase.from("ai_action_logs")
    .update({ status: "executing", approved_at: new Date().toISOString() })
    .eq("id", logId).eq("status", "awaiting_approval").gte("created_at", approvalCutoff()).select("id, tool_name, validated_input").maybeSingle();
  if (!log || !isToolName(log.tool_name) || !log.validated_input) return false;
  try {
    const done = await executeWrite(c, log.tool_name, log.validated_input as Record<string, unknown>, log.id);
    await c.supabase.from("ai_action_logs").update(done.verified
      ? { status: "executed", write_verified: true, affected_entity_type: done.type, affected_entity_ids: done.ids, executed_at: new Date().toISOString(), result: { ok: true } }
      : { status: "failed", write_verified: false, error: "The change could not be confirmed in the database.", affected_entity_type: done.type, affected_entity_ids: done.ids }).eq("id", log.id);
    return done.verified;
  } catch (e) {
    await c.supabase.from("ai_action_logs").update({ status: "failed", error: e instanceof Error ? e.message.slice(0, 300) : "Failed." }).eq("id", log.id);
    return false;
  }
}

// "Yes" / "no" answers to a pending confirmation are handled here, before the model, so they are instant and always
// consistent. Only actions proposed in the latest assistant message (within 10 minutes) are affected.
async function handleDecision(c: Ctx, conversationId: string, decision: "yes" | "no", urdu: boolean): Promise<TurnResult | null> {
  const { data: last } = await c.supabase.from("ai_messages").select("id, created_at").eq("conversation_id", conversationId).eq("role", "assistant").order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!last || Date.now() - new Date(last.created_at).getTime() > 10 * 60_000) return null;
  const { data: logs } = await c.supabase.from("ai_action_logs").select("id, preview, tool_name, validated_input").eq("message_id", last.id).eq("tool_kind", "write").eq("status", "awaiting_approval").order("created_at");
  if (!logs?.length) return null;
  const text = async (reply: string, extra: Partial<Extract<TurnResult, { ok: true }>>): Promise<TurnResult> => {
    await c.supabase.from("ai_messages").insert({ conversation_id: conversationId, role: "assistant", content: reply, model: "app" });
    return { ok: true, reply, pending: 0, executed: 0, refused: 0, ...extra };
  };
  if (decision === "no") {
    await c.supabase.from("ai_action_logs").update({ status: "rejected" }).in("id", logs.map((l) => l.id)).eq("status", "awaiting_approval");
    return text(composeReply({ urdu, modelText: "", done: [], waiting: [], errors: [], skipped: logs.length }), {});
  }
  const done: string[] = [], errors: string[] = [];
  for (const l of logs) {
    const label = localize(l.tool_name, l.validated_input as Record<string, unknown> | null ?? undefined, (l.preview as { text?: string } | null)?.text ?? "action", urdu);
    if (await runLog(c, l.id)) done.push(label);
    else {
      const { data: row } = await c.supabase.from("ai_action_logs").select("error").eq("id", l.id).maybeSingle();
      errors.push(`${label}${row?.error ? ` (${row.error})` : ""}`);
    }
  }
  return text(composeReply({ urdu, modelText: "", done, waiting: [], errors }), { executed: done.length, refused: errors.length });
}

type Proposal = { name: string; args: Record<string, unknown> };
const MAX_PROPOSALS = 20;

export type TurnResult =
  | { ok: false; error: string }
  | { ok: true; reply: string; pending: number; executed: number; refused: number; warning?: string; timing?: { llmMs: number; rounds: number; model: string; totalMs: number } };

export async function runTurn(supabase: SupabaseClient, rawText: string, voice: boolean, filePaths: string[] = []): Promise<TurnResult> {
  const message = rawText.trim() || (filePaths.length ? DEFAULT_FILE_MESSAGE : "");
  if (!message) return { ok: false, error: "Write a message first." };
  if (message.length > 2000) return { ok: false, error: "Keep it under 2,000 characters." };
  const c = await makeCtx(supabase);

  // Attached files: only from his own folder, small, and PDF. Read here, sent to Gemini with this one message.
  const files: { mime: string; data: string; name: string }[] = [];
  if (filePaths.length) {
    const { data: cl } = await supabase.auth.getClaims();
    const uid = String(cl?.claims?.sub ?? "");
    if (!uid || filePaths.length > MAX_FILES || !filePaths.every((p) => validFilePath(p, uid))) return { ok: false, error: "That file can't be used. Attach a picture or PDF up to 8 MB." };
    let total = 0;
    for (const path of filePaths) {
      const { data: blob, error } = await supabase.storage.from(FILE_BUCKET).download(path);
      if (error || !blob) return { ok: false, error: "I could not open the attached file. Attach it again." };
      total += blob.size;
      if (blob.size > MAX_FILE_BYTES || total > 10 * 1024 * 1024) return { ok: false, error: "The files are too big together (10 MB at most)." };
      files.push({ mime: mimeOf(path), data: Buffer.from(await blob.arrayBuffer()).toString("base64"), name: fileLabel(path) });
    }
  }

  // Your own daily cap, so you reach it before Google's limit does.
  const cap = Number(process.env.AI_DAILY_REQUEST_CAP || 100);
  const { start, end } = rangeUtc(c.today, c.today, c.tz);
  const { count } = await supabase.from("ai_messages").select("id", { count: "exact", head: true }).eq("role", "user")
    .gte("created_at", start.toISOString()).lt("created_at", end.toISOString());
  if ((count ?? 0) >= cap) return { ok: false, error: `Daily assistant limit reached (${cap}). Use the Inbox for notes; it resets tomorrow.` };

  const conversationId = await currentConversation(supabase);
  // Voice: if this is just the assistant's own last reply coming back through the microphone, drop it before anything
  // happens (it must never become a request, and it must never be able to answer "yes" to its own confirmation).
  if (voice) {
    const { data: lastA } = await supabase.from("ai_messages").select("content, created_at").eq("conversation_id", conversationId).eq("role", "assistant").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (lastA?.content && Date.now() - new Date(lastA.created_at).getTime() < 90_000 && !classifyDecision(message) && isEcho(message, lastA.content)) return { ok: true, reply: "", pending: 0, executed: 0, refused: 0 };
  }
  const { data: userMsg, error: e1 } = await supabase.from("ai_messages")
    .insert({ conversation_id: conversationId, role: "user", content: files.length ? `${message}\n📎 ${files.map((f) => f.name).join(", ")}` : message, input_mode: voice ? "voice" : "text" }).select("id").single();
  if (e1 || !userMsg) return { ok: false, error: e1?.message ?? "Could not save your message." };

  const lang = detectLang(message);
  const urdu = lang === "ur";
  const decision = classifyDecision(message);
  if (decision) {
    const handled = await handleDecision(c, conversationId, decision, urdu);
    if (handled) return handled;
  }

  const todayRange = rangeUtc(c.today, c.today, c.tz);
  const [{ data: tasks }, { data: past }, { data: st }, { data: inbox }, { data: events }, { data: meets }] = await Promise.all([
    supabase.from("task_overview").select("id, title, priority, current_deadline, workspace_id").in("status", ["not_started", "in_progress", "waiting"]).order("current_deadline", { nullsFirst: false }).limit(25),
    supabase.from("ai_messages").select("role, content").eq("conversation_id", conversationId).in("role", ["user", "assistant"]).order("created_at", { ascending: false }).limit(20),
    supabase.from("user_settings").select("ai_auto_approve").maybeSingle(),
    supabase.from("quick_capture").select("id, raw_text").eq("status", "inbox").order("captured_at", { ascending: false }).limit(12),
    supabase.from("calendar_events").select("title, start_at, end_at, all_day").is("deleted_at", null).neq("status", "cancelled").gte("start_at", todayRange.start.toISOString()).lt("start_at", todayRange.end.toISOString()).order("start_at").limit(15),
    supabase.from("meetings").select("title, starts_at").is("deleted_at", null).eq("status", "scheduled").gte("starts_at", todayRange.start.toISOString()).lt("starts_at", todayRange.end.toISOString()).order("starts_at").limit(10),
  ]);
  // A short progress snapshot, so he can be held to account without a tool call on every message.
  let notes = "";
  try { const { data: nn } = await supabase.from("assistant_notes").select("id, note").order("created_at", { ascending: false }).limit(25); notes = nn?.length ? `NOTES ABOUT HIM (id | note): ${nn.map((x) => `${x.id} | ${x.note}`).join(" || ")}\n` : "NOTES ABOUT HIM: none yet\n"; } catch { /* optional */ }
  let progress = "";
  try {
    const hb = await runRead(c, "list_habits", {}) as { habits?: { name: string; today: string; streak: number }[] };
    const overdue = (tasks ?? []).filter((t) => t.current_deadline && String(t.current_deadline).slice(0, 10) < c.today);
    progress = `PROGRESS: ${overdue.length} overdue task(s)${overdue.length ? ` (${overdue.slice(0, 3).map((t) => t.title).join("; ")})` : ""}; habits today: ${(hb.habits ?? []).map((h) => `${h.name} ${h.today === "not logged" ? "not logged" : h.today}, streak ${h.streak}`).join(" | ") || "none yet"}\n`;
  } catch { /* the snapshot is a bonus; the assistant still works without it */ }
  const wsName = new Map(c.workspaces.map((w) => [w.id, w.name]));
  const hm = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: c.tz });
  const schedule = [...(events ?? []).map((e) => `${e.all_day ? "all day" : hm.format(new Date(e.start_at))} ${e.title}`), ...(meets ?? []).map((m) => `${hm.format(new Date(m.starts_at))} meeting: ${m.title}`)].join("; ");
  // past is newest first and starts with this very message, so the earlier context is what follows it.
  const prevAssistant = ((past ?? []).slice(1, 6).find((m) => m.role === "assistant")?.content as string | undefined) ?? "";
  const role = pickRole(message, (past ?? []).slice(1, 5).map((m) => (m.content as string | null) ?? ""));
  const context = `${languageDirective(lang)}\n${role.directive}\nTODAY: ${c.today}, NOW: ${timeInTz(new Date(), c.tz)} (${c.tz}); tomorrow is ${addDays(c.today, 1)}\nNEXT 14 DAYS: ${upcomingDays(c.today, c.tz)}\nINPUT MODE: ${voice ? "voice (spoken; your reply will be read aloud, so keep it short and conversational)" : "typed"}\nWORKSPACES: ${c.workspaces.map((w) => w.name).join(", ")}\nTODAY'S SCHEDULE: ${schedule || "nothing scheduled"}\n` +
    `INBOX (${inbox?.length ?? 0} unsorted; id | text): ${(inbox ?? []).map((x) => `${x.id} | ${x.raw_text}`).join(" || ") || "empty"}\n` +
    `${progress}${notes}SOME OPEN TASKS (id | title | workspace | priority | deadline; use list_tasks for more):\n` +
    ((tasks ?? []).map((t) => `${t.id} | ${t.title} | ${wsName.get(t.workspace_id)} | ${t.priority} | ${t.current_deadline ?? "none"}`).join("\n") || "(none)");
  const msgs: Msg[] = (past ?? []).reverse().filter((m) => m.content).map((m): Msg => m.role === "user" ? { role: "user", text: m.content as string } : { role: "assistant", text: m.content as string, calls: [] });

  // The file goes with this one message only (history keeps just its name), so old files are never re-sent.
  if (files.length) { const last = msgs[msgs.length - 1]; if (last?.role === "user") last.files = files; }
  const proposals: Proposal[] = [];
  const readLog: { tool_name: string; input: Record<string, unknown> }[] = [];
  let finalText = "", model = "", failure: string | null = null;
  const t0 = Date.now(); let llmMs = 0, rounds = 0;
  const MAX_ROUNDS = 6;
  let nudged = false;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const tl = Date.now(); rounds++;
    const r = await askLlm(msgs, context, { voice, userText: message, urdu, needsGemini: files.length > 0 });
    llmMs += Date.now() - tl;
    if (!r.ok) { failure = r.message; break; }
    model = `${r.provider}:${r.model}`;
    const reads = r.calls.filter((x) => isToolName(x.name) && isRead(x.name));
    for (const x of r.calls) if (!(isToolName(x.name) && isRead(x.name))) proposals.push({ name: x.name, args: x.args });
    // The model said it would do something but called no tool: that is a hallucinated action. Make it act, once.
    if (!r.calls.length && !proposals.length && !nudged && claimsAction(r.text)) {
      nudged = true;
      msgs.push({ role: "assistant", text: r.text, calls: [], raw: r.raw, provider: r.provider }, { role: "user", text: "SYSTEM: You said you would do this but called no tool, so nothing happened. Call the needed tools now. If you truly cannot do it with your tools, say so plainly. Do not ask for permission; the app confirms writes." });
      continue;
    }
    // Nothing left to do: finished. After only writes, take one more look when the message has several parts, so the
    // second and third parts are not dropped: the model sees what was queued and either adds the rest or says it is done.
    if (!r.calls.length || (!reads.length && (!looksMultiPart(message) || round >= MAX_ROUNDS - 1))) { finalText = r.text; break; }
    // Answer every call the model made, in order: reads with real data (all at once), writes with "queued".
    const results: ToolResult[] = await Promise.all(r.calls.map(async (x): Promise<ToolResult> => {
      if (isToolName(x.name) && isRead(x.name)) {
        let out: Record<string, unknown>;
        try { out = await runRead(c, x.name, x.args); } catch (e) { out = { error: e instanceof Error ? e.message.slice(0, 200) : "Could not read that." }; }
        readLog.push({ tool_name: x.name, input: x.args });
        return { id: x.id, name: x.name, output: out };
      }
      return { id: x.id, name: x.name, output: { status: "queued: shown to the user for approval" } };
    }));
    msgs.push({ role: "assistant", text: r.text, calls: r.calls, raw: r.raw, provider: r.provider }, { role: "tool", results });
    if (round === MAX_ROUNDS - 1) finalText = r.text || "I looked up your data but ran out of steps. Please ask again, more specifically.";
  }

  if (failure && !proposals.length) {
    await supabase.from("ai_messages").insert({ conversation_id: conversationId, role: "system", content: failure });
    return { ok: false, error: failure };
  }
  const { data: aMsg } = await supabase.from("ai_messages").insert({
    conversation_id: conversationId, role: "assistant", model,
    content: finalText || (proposals.length ? "…" : failure ?? "…"),
    tool_calls: proposals.length ? proposals : null,
  }).select("id").single();

  for (const [i, x] of readLog.entries()) {
    await supabase.from("ai_action_logs").insert({ conversation_id: conversationId, message_id: aMsg?.id ?? null, tool_name: x.tool_name.slice(0, 60), tool_kind: "read",
      proposed_input: x.input, status: "executed", model, idempotency_key: `${aMsg?.id ?? userMsg.id}:r${i}`, executed_at: new Date().toISOString() });
  }
  const auto = !!st?.ai_auto_approve;
  let pending = 0, executed = 0, refused = 0;
  const done: string[] = [], waiting: string[] = [], errors: string[] = [];
  for (const [i, x] of proposals.slice(0, MAX_PROPOSALS).entries()) {
    const known = isToolName(x.name);
    if (isDestructive(x.name) && !destructiveIntent(message, prevAssistant)) {
      refused++; errors.push(urdu ? "میں نے کچھ منسوخ یا حذف نہیں کیا، کیونکہ آپ نے یہ نہیں کہا تھا۔" : "I did not cancel or delete anything, because you did not ask for that."); continue;
    }
    const v = known ? await validateWrite(c, x.name as ToolName, x.args) : ({ ok: false, error: `Unknown action "${x.name}" was refused.` } as const);
    const confirm = known && needsConfirmation(x.name as ToolName);
    const { data: row } = await supabase.from("ai_action_logs").insert({
      conversation_id: conversationId, message_id: aMsg?.id ?? null, tool_name: x.name.slice(0, 60), tool_kind: "write", requires_confirmation: confirm,
      proposed_input: x.args, validated_input: v.ok ? v.input : null, preview: v.ok ? { text: v.preview } : null,
      status: v.ok ? "awaiting_approval" : "failed", error: v.ok ? null : v.error, model, idempotency_key: `${aMsg?.id ?? userMsg.id}:${i}`,
    }).select("id").single();
    if (!v.ok) { refused++; errors.push(v.error); continue; }
    if (auto && !confirm && row) { if (await runLog(c, row.id)) { executed++; done.push(localize(x.name, v.input as Record<string, unknown>, v.preview, urdu)); } else { refused++; errors.push(localize(x.name, v.input as Record<string, unknown>, v.preview, urdu)); } } else { pending++; waiting.push(localize(x.name, v.input as Record<string, unknown>, v.preview, urdu)); }
  }
  if (failure) await supabase.from("ai_messages").insert({ conversation_id: conversationId, role: "system", content: failure });
  // When changes were proposed or made, the reply is built from what really happened, not from the model's wording.
  let reply = composeReply({ urdu, modelText: proposals.length ? "" : finalText, question: proposals.length ? followUpQuestion(finalText) : undefined, done, waiting, errors, dropped: Math.max(0, proposals.length - MAX_PROPOSALS), heard: voice ? message : undefined, plain: voice });
  // A plain typed answer from a specialist says who is answering (a task or a confirmation does not need a label).
  if (!voice && role.id !== "planner" && !proposals.length && finalText && !failure) reply = `**${role.label}**\n${reply}`;
  // A later round failed (limit, outage) after some actions were already proposed: say exactly what is missing, so a
  // half-finished multi-part request is never mistaken for a finished one.
  if (failure && proposals.length) reply += urdu ? " ⚠️ باقی کام اے آئی کی حد کی وجہ سے رک گئے۔ مکمل کرنے کے لیے “جاری رکھو” لکھیں۔" : ` ⚠️ I stopped after ${proposals.length} of your items because the AI hit a limit. Say "continue" and I will do the rest.`;
  if (aMsg && (proposals.length || reply !== finalText)) await supabase.from("ai_messages").update({ content: reply }).eq("id", aMsg.id);
  const timing = { llmMs, rounds, model, totalMs: Date.now() - t0 };
  console.log(`[timing] turn llm=${llmMs}ms rounds=${rounds} model=${model || "none"} total=${timing.totalMs}ms`);
  return { ok: true, reply, pending, executed, refused, warning: failure ?? undefined, timing };
}

