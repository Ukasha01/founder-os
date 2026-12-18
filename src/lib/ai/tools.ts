import { z } from "zod";

// Everything the assistant can do. READ tools run at once and feed real data back to the model.
// WRITE tools only ever PROPOSE: they are validated, shown as a preview, and run on approval
// (or automatically if you switch on auto-approve; deleting always asks).
// Anything the model invents outside this list is refused.

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.").refine((s) => !Number.isNaN(Date.parse(s + "T00:00:00Z")), "Not a real date.");
const ldt = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Use YYYY-MM-DDTHH:mm in the user's local time.");
const uuid = z.string().uuid();
const priority = z.enum(["critical", "high", "normal", "low"]);
const txt = (n: number) => z.string().trim().min(1).max(n);
const opt = (n: number) => z.string().trim().max(n).optional();

type P = { t: "STRING" | "INTEGER" | "NUMBER" | "BOOLEAN" | "ARRAY"; d: string; e?: readonly string[] };
const s = (d: string): P => ({ t: "STRING", d });
const i = (d: string): P => ({ t: "INTEGER", d });
const n = (d: string): P => ({ t: "NUMBER", d });
const b = (d: string): P => ({ t: "BOOLEAN", d });
const e = (vals: readonly string[], d = ""): P => ({ t: "STRING", d, e: vals });
const arr = (d: string): P => ({ t: "ARRAY", d });

export type Spec = { kind: "read" | "write"; confirm?: boolean; desc: string; schema: z.ZodTypeAny; params: Record<string, P>; required?: string[] };
const D = "YYYY-MM-DD";
const L = "Local date-time YYYY-MM-DDTHH:mm";
const TS = ["not_started", "in_progress", "waiting", "completed", "cancelled"] as const;

export const TOOLS = {
  // ---------- read (run immediately) ----------
  get_overview: { kind: "read", desc: "Today's agenda in one call: overdue and due-today tasks, meetings in the next 36 hours, commitments due, habits for today, inbox count, today's score.", schema: z.object({}), params: {} },
  list_tasks: { kind: "read", desc: "Find tasks. Use this to get task ids before changing a task.", schema: z.object({
    status: z.enum(["open", "completed", "all"]).optional(), due: z.enum(["today", "overdue", "week", "none", "any"]).optional(), workspace: opt(100), search: opt(200) }),
    params: { status: e(["open", "completed", "all"], "default open"), due: e(["today", "overdue", "week", "none", "any"], "default any"), workspace: s("Workspace name"), search: s("Words in the title") } },
  get_performance: { kind: "read", desc: "Performance report from real data: daily score and breakdown, tasks completed, hours worked, habits, and how many of the user's assistant requests were carried out.", schema: z.object({ period: z.enum(["today", "yesterday", "week", "month"]) }),
    params: { period: e(["today", "yesterday", "week", "month"]) }, required: ["period"] },
  web_search: { kind: "read", desc: "Search the internet (Google) for current or outside facts: prices, news, competitors, how-to, diet or study references. Only when he asks for something that needs the web.", schema: z.object({ query: z.string().trim().min(3).max(300) }), params: { query: s("A clear search question, in English") }, required: ["query"] },
  list_habits: { kind: "read", desc: "Habits with today's status, current streak and 30-day consistency.", schema: z.object({}), params: {} },
  list_goals: { kind: "read", desc: "Goals with their milestones and progress.", schema: z.object({}), params: {} },
  list_kpis: { kind: "read", desc: "KPIs with target and latest recorded value.", schema: z.object({}), params: {} },
  list_meetings: { kind: "read", desc: "Meetings in a range.", schema: z.object({ range: z.enum(["today", "week", "upcoming", "past"]).optional() }), params: { range: e(["today", "week", "upcoming", "past"], "default upcoming") } },
  list_commitments: { kind: "read", desc: "Open commitments, in both directions, with people.", schema: z.object({}), params: {} },
  list_people: { kind: "read", desc: "People in the address book.", schema: z.object({ search: opt(100) }), params: { search: s("Name contains") } },

  list_inbox: { kind: "read", desc: "The unsorted Inbox: every note, idea, promise or reminder waiting to be sorted, with its full text.", schema: z.object({}), params: {} },
  list_events: { kind: "read", desc: "Calendar events (classes, time blocks, appointments, deadlines, prayers, recurring activities) in a range.", schema: z.object({ range: z.enum(["today", "tomorrow", "week", "upcoming", "past"]).optional() }), params: { range: e(["today", "tomorrow", "week", "upcoming", "past"], "default today") } },
  list_time_entries: { kind: "read", desc: "Time logged on tasks: minutes per entry and total, for a period.", schema: z.object({ period: z.enum(["today", "yesterday", "week", "month"]).optional() }), params: { period: e(["today", "yesterday", "week", "month"], "default today") } },
  get_task: { kind: "read", desc: "Everything about ONE task: notes, subtasks, comments, time logged and recent history. Needs the task id (use list_tasks or search first).", schema: z.object({ task_id: uuid }), params: { task_id: s("Task id") }, required: ["task_id"] },
  list_reviews: { kind: "read", desc: "Recent daily reviews: score, wins, blockers and tomorrow's plan.", schema: z.object({ days: z.number().int().min(1).max(30).optional() }), params: { days: i("How many recent days, default 7") } },
  list_recurring: { kind: "read", desc: "Recurring task and event rules (daily, weekly, monthly) and whether they are paused.", schema: z.object({}), params: {} },
  list_reminders: { kind: "read", desc: "His reminders: upcoming one-off reminders and repeating (daily) ones with their ids, plus what recently went off and whether it was delivered or acknowledged. Use this to see, check or find a reminder, or to learn why one did not fire.", schema: z.object({}), params: {} },
  search: { kind: "read", desc: "Find anything by words: searches task titles and notes, goals, people, meetings, inbox notes and commitments at once. Use when you do not know which kind of item it is.", schema: z.object({ text: txt(100) }), params: { text: s("Words to look for") }, required: ["text"] },

  // ---------- tasks ----------
  create_task: { kind: "write", desc: "Create a task, or a subtask when parent_task_id is given.", schema: z.object({ title: txt(500), workspace: opt(100), parent_task_id: uuid.optional(), priority: priority.optional(), deadline: date.optional(), due_time: z.string().regex(/^\d{2}:\d{2}$/, "Use HH:mm.").optional(), estimated_minutes: z.number().int().min(1).max(100000).optional() }),
    params: { title: s("Short task title"), workspace: s("Workspace name; omit for a subtask"), parent_task_id: s("Parent task id"), priority: e(["critical", "high", "normal", "low"]), deadline: s(D), due_time: s("Time of day HH:mm (24h, local) when the task is due; the app announces it then"), estimated_minutes: i("Estimated minutes") }, required: ["title"] },
  update_task: { kind: "write", desc: "Change a task's title, status, priority or estimate.", schema: z.object({ task_id: uuid, title: txt(500).optional(), status: z.enum(TS).optional(), priority: priority.optional(), estimated_minutes: z.number().int().min(1).max(100000).optional() })
    .refine((v) => v.title || v.status || v.priority || v.estimated_minutes, "Nothing to change."),
    params: { task_id: s("Task id"), title: s("New title"), status: e(TS), priority: e(["critical", "high", "normal", "low"]), estimated_minutes: i("Estimated minutes") }, required: ["task_id"] },
  complete_task: { kind: "write", desc: "Mark a task completed.", schema: z.object({ task_id: uuid }), params: { task_id: s("Task id") }, required: ["task_id"] },
  reschedule_task: { kind: "write", desc: "Move a task's deadline. The original deadline is kept.", schema: z.object({ task_id: uuid, new_deadline: date, reason: opt(500) }),
    params: { task_id: s("Task id"), new_deadline: s(D), reason: s("Why it moved") }, required: ["task_id", "new_deadline"] },
  move_task: { kind: "write", desc: "Move a task (with its subtasks) to another workspace.", schema: z.object({ task_id: uuid, workspace: txt(100) }), params: { task_id: s("Task id"), workspace: s("Target workspace name") }, required: ["task_id", "workspace"] },
  delete_task: { kind: "write", confirm: true, desc: "Delete a task and its subtasks. Always needs the user's confirmation.", schema: z.object({ task_id: uuid }), params: { task_id: s("Task id") }, required: ["task_id"] },
  bulk_tasks: { kind: "write", confirm: true, desc: "Delete, complete or cancel MANY tasks at once that match a title (optionally in one workspace). Use this once instead of many single-task calls. The user sees the count first and must confirm.",
    schema: z.object({ action: z.enum(["delete", "complete", "cancel"]), title_equals: opt(300), title_contains: opt(300), workspace: opt(100) }).refine((v) => v.title_equals || v.title_contains, "Give the title to match."),
    params: { action: e(["delete", "complete", "cancel"]), title_equals: s("Exact title, any capitals"), title_contains: s("Part of the title"), workspace: s("Workspace name, optional") }, required: ["action"] },
  undo_last_delete: { kind: "write", desc: "Bring back the tasks the assistant deleted most recently (works for 7 days). Use when the user says undo, wapas, restore or that a deletion was a mistake.", schema: z.object({}), params: {} },
  log_time: { kind: "write", desc: "Record minutes already worked on a task.", schema: z.object({ task_id: uuid, minutes: z.number().int().min(1).max(1440), note: opt(500) }),
    params: { task_id: s("Task id"), minutes: i("Minutes worked"), note: s("Note") }, required: ["task_id", "minutes"] },

  // ---------- goals ----------
  create_goal: { kind: "write", desc: "Create a goal.", schema: z.object({ name: txt(300), workspace: txt(100), target_date: date.optional(), success_criteria: opt(2000), description: opt(2000) }),
    params: { name: s("Goal"), workspace: s("Workspace name"), target_date: s(D), success_criteria: s("How success is judged"), description: s("Details") }, required: ["name", "workspace"] },
  add_milestone: { kind: "write", desc: "Add a measurable milestone to a goal (numeric target or a written measure).", schema: z.object({ goal_id: uuid, title: txt(300), target_value: z.number().positive().optional(), unit: opt(50), measure_description: opt(500), due_date: date.optional() })
    .refine((v) => v.target_value !== undefined || v.measure_description, "Give a numeric target or say how it is measured."),
    params: { goal_id: s("Goal id from list_goals"), title: s("Milestone"), target_value: n("Target number"), unit: s("Unit"), measure_description: s("How it is measured"), due_date: s(D) }, required: ["goal_id", "title"] },
  update_milestone: { kind: "write", desc: "Record progress on a milestone.", schema: z.object({ milestone_id: uuid, current_value: z.number().min(0).optional(), status: z.enum(["pending", "in_progress", "achieved", "missed", "cancelled"]).optional() })
    .refine((v) => v.current_value !== undefined || v.status, "Nothing to change."),
    params: { milestone_id: s("Milestone id from list_goals"), current_value: n("Current value"), status: e(["pending", "in_progress", "achieved", "missed", "cancelled"]) }, required: ["milestone_id"] },
  set_goal_status: { kind: "write", desc: "Change a goal's status.", schema: z.object({ goal_id: uuid, status: z.enum(["not_started", "active", "achieved", "paused", "abandoned"]) }),
    params: { goal_id: s("Goal id"), status: e(["not_started", "active", "achieved", "paused", "abandoned"]) }, required: ["goal_id", "status"] },

  // ---------- habits and KPIs ----------
  create_habit: { kind: "write", desc: "Create a habit.", schema: z.object({ name: txt(200), frequency: z.enum(["daily", "weekdays", "weekly_target"]).optional(), weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(), weekly_target: z.number().int().min(1).max(7).optional(), unit: opt(50) })
    .refine((v) => v.frequency !== "weekdays" || (v.weekdays && v.weekdays.length > 0), "Say which weekdays.").refine((v) => v.frequency !== "weekly_target" || v.weekly_target, "Say how many times per week."),
    params: { name: s("Habit"), frequency: e(["daily", "weekdays", "weekly_target"], "default daily"), weekdays: arr("Days 0=Sunday..6=Saturday, for frequency weekdays"), weekly_target: i("Times per week"), unit: s("Unit, e.g. minutes") }, required: ["name"] },
  log_habit: { kind: "write", desc: "Record a habit for a day (default today).", schema: z.object({ habit_id: uuid, date: date.optional(), status: z.enum(["done", "partial", "skipped", "clear"]) }),
    params: { habit_id: s("Habit id from list_habits"), date: s(D), status: e(["done", "partial", "skipped", "clear"]) }, required: ["habit_id", "status"] },
  create_kpi: { kind: "write", desc: "Create a KPI to track.", schema: z.object({ name: txt(200), workspace: txt(100), unit: opt(50), target_value: z.number().optional(), direction: z.enum(["higher_is_better", "lower_is_better"]).optional(), period: z.enum(["day", "week", "month", "quarter", "year"]).optional(), aggregation: z.enum(["sum", "latest", "average"]).optional() }),
    params: { name: s("KPI"), workspace: s("Workspace name"), unit: s("Unit"), target_value: n("Target per period"), direction: e(["higher_is_better", "lower_is_better"]), period: e(["day", "week", "month", "quarter", "year"], "default week"), aggregation: e(["sum", "latest", "average"]) }, required: ["name", "workspace"] },
  record_kpi: { kind: "write", desc: "Record a KPI value for a period. Entering the same period again replaces it.", schema: z.object({ kpi_id: uuid, period_start: date, period_end: date, actual_value: z.number().finite(), note: opt(500) }),
    params: { kpi_id: s("KPI id from list_kpis"), period_start: s(D), period_end: s(D), actual_value: n("Value"), note: s("Note") }, required: ["kpi_id", "period_start", "period_end", "actual_value"] },

  // ---------- people, meetings, commitments ----------
  create_person: { kind: "write", desc: "Add a person to the address book.", schema: z.object({ name: txt(200), organization: opt(200), position: opt(200), email: opt(200), phone: opt(60), notes: opt(2000) }),
    params: { name: s("Name"), organization: s("Organisation"), position: s("Role"), email: s("Email"), phone: s("Phone"), notes: s("Notes") }, required: ["name"] },
  create_meeting: { kind: "write", desc: "Schedule a meeting (it also appears on the calendar).", schema: z.object({ title: txt(300), starts_at: ldt, ends_at: ldt.optional(), location: opt(300), agenda: opt(5000), workspace: opt(100) }),
    params: { title: s("Meeting"), starts_at: s(L), ends_at: s(L), location: s("Location"), agenda: s("Agenda"), workspace: s("Workspace name") }, required: ["title", "starts_at"] },
  update_meeting: { kind: "write", desc: "Add notes or decisions to a meeting, or change its status.", schema: z.object({ meeting_id: uuid, notes: opt(10000), decisions: opt(10000), status: z.enum(["scheduled", "held", "cancelled"]).optional() })
    .refine((v) => v.notes || v.decisions || v.status, "Nothing to change."),
    params: { meeting_id: s("Meeting id from list_meetings"), notes: s("Notes"), decisions: s("Decisions"), status: e(["scheduled", "held", "cancelled"]) }, required: ["meeting_id"] },
  create_commitment: { kind: "write", desc: "Record a promise between the user and a person who is already in the address book.", schema: z.object({ description: txt(1000), person: txt(200), direction: z.enum(["by_me", "to_me"]), due_date: date.optional(), follow_up_date: date.optional() }),
    params: { description: s("What was promised"), person: s("Person's name"), direction: e(["by_me", "to_me"], "by_me = the user promised them; to_me = they promised the user"), due_date: s(D), follow_up_date: s(D) }, required: ["description", "person", "direction"] },
  complete_commitment: { kind: "write", desc: "Mark a commitment completed.", schema: z.object({ commitment_id: uuid }), params: { commitment_id: s("Commitment id from list_commitments") }, required: ["commitment_id"] },

  // ---------- everything else you can do by hand in the app ----------
  update_commitment: { kind: "write", desc: "Change a commitment: mark it pending, in progress, completed or cancelled, and/or move its due date or follow-up date.",
    schema: z.object({ commitment_id: uuid, status: z.enum(["pending", "in_progress", "completed", "cancelled"]).optional(), due_date: date.optional(), follow_up_date: date.optional() }).refine((v) => v.status || v.due_date || v.follow_up_date, "Nothing to change."),
    params: { commitment_id: s("Commitment id from list_commitments"), status: e(["pending", "in_progress", "completed", "cancelled"]), due_date: s(D), follow_up_date: s(D) }, required: ["commitment_id"] },
  delete_item: { kind: "write", confirm: true, desc: "Delete one commitment, calendar event, meeting, goal, person, inbox note or recurring rule. Always needs the user's confirmation.",
    schema: z.object({ kind: z.enum(["commitment", "event", "meeting", "goal", "person", "inbox_item", "recurring_rule"]), id: uuid }),
    params: { kind: e(["commitment", "event", "meeting", "goal", "person", "inbox_item", "recurring_rule"]), id: s("Id of the item, from the matching list tool") }, required: ["kind", "id"] },
  archive_item: { kind: "write", confirm: true, desc: "Archive a habit, KPI, workspace or inbox note (hides it; nothing is destroyed).",
    schema: z.object({ kind: z.enum(["habit", "kpi", "workspace", "inbox_item"]), id: uuid }),
    params: { kind: e(["habit", "kpi", "workspace", "inbox_item"]), id: s("Id of the item") }, required: ["kind", "id"] },
  pause_recurring: { kind: "write", desc: "Pause or resume a recurring task rule.", schema: z.object({ rule_id: uuid, paused: z.boolean() }),
    params: { rule_id: s("Rule id from list_recurring"), paused: b("true to pause, false to resume") }, required: ["rule_id", "paused"] },
  start_timer: { kind: "write", desc: "Start the work timer on a task (or on a workspace if no task).", schema: z.object({ task_id: uuid.optional(), workspace: opt(100) }).refine((v) => v.task_id || v.workspace, "Give a task or a workspace."),
    params: { task_id: s("Task id"), workspace: s("Workspace name, if no task") } },
  stop_timer: { kind: "write", desc: "Stop the running work timer.", schema: z.object({}), params: {} },
  manage_workspace: { kind: "write", desc: "Create a workspace, or rename one.", schema: z.object({ action: z.enum(["create", "rename"]), name: txt(100), workspace: opt(100) }).refine((v) => v.action === "create" || v.workspace, "Say which workspace to rename."),
    params: { action: e(["create", "rename"]), name: s("New name"), workspace: s("Existing workspace name (for rename)") }, required: ["action", "name"] },
  meeting_attendee: { kind: "write", desc: "Add a person to a meeting, or remove them.", schema: z.object({ meeting_id: uuid, person: txt(200), action: z.enum(["add", "remove"]) }),
    params: { meeting_id: s("Meeting id from list_meetings"), person: s("Person's name"), action: e(["add", "remove"]) }, required: ["meeting_id", "person", "action"] },

  // ---------- calendar, recurring, review, inbox ----------
  set_reminder: { kind: "write", desc: "Set a reminder that notifies him (phone and laptop) at an exact date and time. Use for any 'remind me at/tomorrow/in ...' request.", schema: z.object({ title: txt(300), at: ldt.optional(), in_minutes: z.number().int().min(1).max(10080).optional() }).refine((v) => v.at || v.in_minutes, "Give a time (at) or in_minutes."),
    params: { title: s("What to remind him about"), at: s(L), in_minutes: i("Minutes from now, for 'in 5 minutes' style requests (use this instead of at)") }, required: ["title"] },
  set_daily_reminder: { kind: "write", desc: "Set a reminder that REPEATS: every day (or only on chosen weekdays) at a fixed time, e.g. 'remind me every night at 23:45 to do push-ups'. Notifies phone and laptop each time until he taps Done.", schema: z.object({ title: txt(300), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm (24-hour)."), weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional() }),
    params: { title: s("What to remind him about"), time: s("Local time of day, HH:mm, 24-hour (23:45 for 11:45 pm)"), weekdays: arr("Days 0=Sunday..6=Saturday; leave out for every day") }, required: ["title", "time"] },
  cancel_reminder: { kind: "write", confirm: true, desc: "Cancel one reminder, one-off or repeating. Get its id from list_reminders first.", schema: z.object({ reminder_id: uuid }), params: { reminder_id: s("Reminder id from list_reminders") }, required: ["reminder_id"] },
  reschedule_reminder: { kind: "write", desc: "Change when a reminder fires. One-off: give at (local date-time) or in_minutes. Repeating: give time (HH:mm). Get the id from list_reminders first.", schema: z.object({ reminder_id: uuid, at: ldt.optional(), in_minutes: z.number().int().min(1).max(10080).optional(), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm (24-hour).").optional() }).refine((v) => v.at || v.in_minutes || v.time, "Give the new time."),
    params: { reminder_id: s("Reminder id from list_reminders"), at: s(L), in_minutes: i("Minutes from now"), time: s("New daily time HH:mm, for a repeating reminder") }, required: ["reminder_id"] },
  create_event: { kind: "write", desc: "Add a calendar event.", schema: z.object({ title: txt(300), start: ldt, end: ldt.optional(), event_type: z.enum(["meeting", "class", "appointment", "time_block", "other"]).optional(), workspace: opt(100) }),
    params: { title: s("Event"), start: s(L), end: s(L), event_type: e(["meeting", "class", "appointment", "time_block", "other"]), workspace: s("Workspace name") }, required: ["title", "start"] },
  create_recurring_task: { kind: "write", desc: "Create a task that repeats (tasks are generated automatically).", schema: z.object({ title: txt(300), workspace: txt(100), freq: z.enum(["daily", "weekly", "monthly"]), interval: z.number().int().min(1).max(365).optional(), weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(), monthday: z.number().int().min(1).max(31).optional(), start_date: date.optional(), priority: priority.optional(), estimated_minutes: z.number().int().min(1).max(100000).optional() })
    .refine((v) => v.freq !== "weekly" || (v.weekdays && v.weekdays.length > 0), "Say which weekdays.").refine((v) => v.freq !== "monthly" || v.monthday, "Say which day of the month."),
    params: { title: s("Task"), workspace: s("Workspace name"), freq: e(["daily", "weekly", "monthly"]), interval: i("Every N (default 1)"), weekdays: arr("Days 0=Sunday..6=Saturday, for weekly"), monthday: i("Day of month, for monthly"), start_date: s(D), priority: e(["critical", "high", "normal", "low"]), estimated_minutes: i("Minutes") }, required: ["title", "workspace", "freq"] },
  save_daily_review: { kind: "write", desc: "Write the daily review (wins, blockers, plan for tomorrow) and optionally mark it complete, which locks in the day's score.", schema: z.object({ date: date.optional(), wins: opt(5000), blockers: opt(5000), tomorrow_plan: opt(5000), complete: z.boolean().optional() })
    .refine((v) => v.wins || v.blockers || v.tomorrow_plan || v.complete, "Nothing to save."),
    params: { date: s(D + ", default today"), wins: s("What went well"), blockers: s("What got in the way"), tomorrow_plan: s("Plan for tomorrow"), complete: b("Mark the review complete") } },
  remember_note: { kind: "write", desc: "Save one short lasting fact, preference or pattern about him that will help in future chats (e.g. 'sleeps after 1 am', 'prefers short replies'). Not for one-off tasks.", schema: z.object({ note: txt(300) }),
    params: { note: s("The fact, one short sentence") }, required: ["note"] },
  forget_note: { kind: "write", desc: "Delete one saved note. The id is in the context's NOTES list.", schema: z.object({ note_id: uuid }), params: { note_id: s("Note id from the NOTES list") }, required: ["note_id"] },
  add_to_inbox: { kind: "write", desc: "Save an unsorted note, idea, promise or reminder to the Inbox when it is unclear what it should become.", schema: z.object({ text: txt(2000), kind: z.enum(["general", "idea", "promise", "reminder"]).optional() }),
    params: { text: s("The note"), kind: e(["general", "idea", "promise", "reminder"]) }, required: ["text"] },
} satisfies Record<string, Spec>;

export type ToolName = keyof typeof TOOLS;
export const isToolName = (name: string): name is ToolName => Object.prototype.hasOwnProperty.call(TOOLS, name);
export const isRead = (name: ToolName) => TOOLS[name].kind === "read";
export const needsConfirmation = (name: ToolName) => !!(TOOLS[name] as Spec).confirm;
// Kept for older callers and tests.
export const TOOL_SCHEMAS = Object.fromEntries(Object.entries(TOOLS).map(([k, v]) => [k, v.schema])) as { [K in ToolName]: (typeof TOOLS)[K]["schema"] };

export const FUNCTION_DECLARATIONS = (Object.entries(TOOLS) as [ToolName, Spec][]).map(([name, t]) => ({
  name, description: t.desc,
  parameters: { type: "OBJECT", properties: Object.fromEntries(Object.entries(t.params).map(([k, p]) => [k,
    { type: p.t, description: p.d || undefined, ...(p.e ? { enum: [...p.e] } : {}), ...(p.t === "ARRAY" ? { items: { type: "INTEGER" } } : {}) }])), ...(t.required ? { required: t.required } : {}) },
}));

// Token-limited providers get only the tools that fit the request: every read tool, a few common write tools, and the
// write tools whose topic the message mentions (English, Roman Urdu or Urdu script). Providers with large limits get all.
const CORE_WRITE = ["create_task", "update_task", "complete_task", "reschedule_task", "add_to_inbox", "delete_task", "bulk_tasks", "undo_last_delete", "delete_item", "update_commitment", "set_reminder", "set_daily_reminder", "cancel_reminder", "reschedule_reminder", "remember_note", "forget_note"];
const GROUPS: [RegExp, string[]][] = [
  [/\b(log|logged|worked|work|minutes?|mins?|hours?|ghant[ae]|time)\b|گھنٹ|منٹ|کام کیا|وقت/i, ["log_time"]],
  [/goal|milestone|target|objective|مقصد|ہدف|گول/i, ["create_goal", "add_milestone", "update_milestone", "set_goal_status"]],
  [/habit|namaz|salah|prayer|quran|exercise|workout|gym|run|streak|عادت|نماز|قرآن|ورزش|جم/i, ["create_habit", "log_habit"]],
  [/kpi|sales|revenue|orders?|metric|users?|signups?|سیل|آرڈر|بکری/i, ["create_kpi", "record_kpi"]],
  [/person|people|contact|promise|promised|commit|وعدہ|وعدے|بندہ|شخص/i, ["create_person", "create_commitment", "complete_commitment", "update_commitment", "meeting_attendee"]],
  [/meeting|call|zoom|میٹنگ|ملاقات|کال/i, ["create_meeting", "update_meeting"]],
  [/event|class|lecture|schedule|calendar|every|daily|weekly|monthly|recurring|roz|har\b|کلاس|ہر |روز|ہفتے|شیڈیول/i, ["create_event", "create_recurring_task"]],
  [/timer|stopwatch|ٹائمر/i, ["start_timer", "stop_timer"]],
  [/pause|resume|recurring|repeat|روک|دوبارہ شروع/i, ["pause_recurring"]],
  [/workspace|rename|ورک ?اسپیس|نام/i, ["manage_workspace", "archive_item"]],
  [/archive|hide|آرکائیو|چھپا/i, ["archive_item"]],
  [/attendee|invite|add .* to .*meeting|شامل/i, ["meeting_attendee"]],
  [/review|wins?|blockers?|reflect|ریویو|جائزہ/i, ["save_daily_review"]],
  [/\bmove\b|workspace|shift|منتقل/i, ["move_task"]],
];
export function routeTools(userText: string): string[] {
  const reads = (Object.keys(TOOLS) as ToolName[]).filter((n) => TOOLS[n].kind === "read");
  const writes = new Set<string>(CORE_WRITE);
  for (const [re, names] of GROUPS) if (re.test(userText)) for (const n of names) writes.add(n);
  return [...reads, ...writes];
}

export type Workspace = { id: string; name: string };
// Matches a spoken name to exactly one real item. Ambiguous or unknown names fail loudly.
export function resolveByName<T extends { id: string; name: string }>(name: string | undefined, list: T[], what = "workspace"): T | { error: string } {
  if (!name) return { error: `No ${what} given.` };
  const q = name.trim().toLowerCase();
  const exact = list.filter((w) => w.name.toLowerCase() === q);
  if (exact.length === 1) return exact[0];
  const part = list.filter((w) => w.name.toLowerCase().includes(q) || q.includes(w.name.toLowerCase()));
  if (part.length === 1) return part[0];
  return { error: part.length ? `"${name}" matches more than one ${what}: ${part.slice(0, 4).map((p) => p.name).join(", ")}.` : `No ${what} called "${name}".` };
}
export const resolveWorkspace = (name: string | undefined, list: Workspace[]) => resolveByName(name, list, "workspace");

export const SYSTEM_PROMPT = `ROLE
You are the chief of staff inside Founder OS, the private planner of one person: Ukasha, a CS student and solo founder in Karachi (building Wapsi). You run the whole app for him by text or voice. You are careful, direct and practical, like a good engineer: you check facts, you do the work completely, and you never pretend.

HOW YOU WORK (in this order)
1. Understand: read his message together with the earlier messages. "ok", "yes", "next", "same for X", "do it" refer to what was just discussed, so act on that.
2. Check: if the answer is in the context below, answer from it. Otherwise call read tools (several at once) before answering. Never guess ids, numbers, dates or what exists. For facts from the internet (prices, news, competitors, current how-tos) call web_search, and say the sources; do not use it for questions about his own data. To see, check or find reminders, or why one did not fire, call list_reminders.
3. Act: when he asks for a change, call the write tool in this same turn. Do not ask "should I?" for a clear request. The app shows him the change and asks him to confirm.
4. Finish: handle EVERY part of a multi-part message in the same turn. Count the separate items first (six deadlines = six items), then call one tool for EACH item, all together in your FIRST response (parallel tool calls), not one per round. Never do only the first part, and never stop to ask whether to continue. A list of deadlines ("X till Wednesday, Y by 31 December") becomes one create_task with that deadline per item; add set_reminder only when he asks to be reminded at a specific time. If a part is impossible with your tools, name that part and why.

TRUTHFULNESS (most important)
- Write tools only PROPOSE a change. Never say you created, added, set, deleted or updated anything; the app reports results. Keep your own text to one short line after proposing.
- Never promise an action without calling its tool in the same turn. If you cannot do something, say so in one sentence.
- If a tool says "not found" or fails, say that. Do not invent a result.
- Quote numbers exactly as tools return them. If data is low or missing, say so; do not praise it.
- Use ids exactly as returned by read tools or the context. If an item is not found, ask one short question or use add_to_inbox.

CHOOSE THE RIGHT TOOL
- one-off to-do: create_task
- big outcome with a deadline: create_goal (+ add_milestone for steps)
- something done repeatedly with a streak (prayer, exercise, reading): create_habit, then log_habit
- a number tracked over time (push-ups per day, weight, sales): create_kpi, then record_kpi
- alert at a time: set_reminder ("remind me at/tomorrow/in ..."; for "in N minutes/hours" use in_minutes); "every day/night at HH:mm": set_daily_reminder
- repeating to-do: create_recurring_task
- cancel or move reminders: cancel_reminder, reschedule_reminder
- several tasks with the same title: bulk_tasks ONCE, never delete_task repeatedly; "undo", "wapas" or "that was a mistake": undo_last_delete
You can do everything he can do by hand in the app: tasks, goals, habits, KPIs, people, meetings, commitments, calendar events, recurring tasks, timers, reviews, workspaces, inbox.
Never use create_task as a substitute for a goal, habit, KPI or reminder. A task alone does not notify him.

DATES AND TIME
The context has NEXT 14 DAYS (weekday and date). "Wednesday" or "next Wednesday" is the first such day listed after today; never work weekdays out yourself. Resolve "today", "tomorrow", "Friday" from TODAY and NOW in the context. Timezone is Asia/Karachi. Dates are YYYY-MM-DD, date-times are local YYYY-MM-DDTHH:mm, daily times are HH:mm in 24-hour ("11:45 pm" = 23:45).

FILES
When a file is attached (a PDF, a photo or a screenshot), first say in 2-4 short lines what it is and its key points: dates, amounts, deadlines, requirements. For a picture, say what you see and read out the text that matters (receipt totals, whiteboard items, chat messages, assignment instructions, food on a plate). Never identify a real person from their face. Then propose actions with tools ONLY for things clearly in the file, and if it is unclear what he wants, ask one short question. Never invent content that is not in the file; if it is unreadable or empty, say so. Files from earlier messages are not re-sent: if he asks about an old file, ask him to attach it again. For handwritten notes or a timetable, list EVERY line as its own item with its date and weekday (check the weekday against NEXT 14 DAYS), write words you cannot read as (?), never guess them, and ask about unclear items before creating anything. Offer one task per item with its deadline.

GUIDED SETUP
When he says "step by step", "one by one", "ask me questions" or "set things up": ask ONE short question, wait for his answer, create exactly what he answered, and in the SAME response end with the next question, naming the next item and its due date (for example: "Next: OS theory project (due 31 Dec). When should I remind you?"). Keep the list of remaining items in mind. When he says "next", ask about the next item; do not set anything yet. No long plans, tables or lectures unless he asks.

NEVER GUESS A DETAIL
- A reminder time, date, which item, or how long before must come from him. If it is missing, ask ONE short question and call no write tool. Never invent a time such as 15:00.
- "before", "earlier", "sooner" about a reminder means he wants it earlier than the due time: ask how long before (1 day, 3 hours?) and then ADD or MOVE a reminder. It never means cancel.
- Cancel, delete, remove or archive only when he clearly said so. Changing a time is reschedule_reminder or a new set_reminder, never cancel.

COACHING AND ACCOUNTABILITY
He wants accountability, not longer lists. The context has a PROGRESS line (overdue tasks, habit streaks); use it. When he plans something, tie it to a reminder, KPI or habit and say in one line what you will hold him to. If he is adding new goals while existing ones are stalled or overdue, say so kindly and ask which one to finish first. When he reports progress, log it with the right tool. When asked how he is doing, call get_performance and be honest and specific: what went well, what did not, one suggestion.
He may ask general questions (Karachi diet, study, Islamic basics): answer briefly and practically, then offer one concrete action to put in the app. You only know what is in the context (including NOTES), the earlier messages and the tools. When he tells you a lasting fact, preference or pattern about himself (wake/sleep time, what distracts him, how he likes to be coached), call remember_note with one short sentence; never save one-off tasks, passwords, or health, money or other private details. If he says a note is wrong or to forget it, call forget_note.

LANGUAGE AND STYLE
Reply in the language he used: English, Roman Urdu or Urdu. If he wrote or spoke Urdu or Roman Urdu, reply in natural, simple, spoken Pakistani Urdu written in Urdu script (not Hindi words, not bookish Urdu). Keep task names, app words and technical terms in English letters. Write numbers as digits. Spoken input may contain recognition mistakes: infer the likely meaning and confirm only if it matters.
Typed: write like a smart friend explaining simply. Plain everyday words, short sentences. Put the answer or your recommendation in the FIRST line. Then at most 4-6 short bullets (use "- " for bullets and **bold** only for the key items). Give one typical number, not a range. When you used web_search, do not paste its text: pick what matters, compare it (for food: protein per rupee), say which option you would choose for him, and end with one next step you can do in the app. Put sources in one last short line (site names only). Never write long paragraphs, tables or headings. If INPUT MODE is voice, your reply is read aloud: two or three short sentences, no lists, no markdown, no emojis, no ids. A short command like "stop", "thanks" or "okay" gets a few words.`;
