// The "team": one assistant, five focused roles. The role is chosen by code from the topic of the message (and, for a bare "ok" or
// "next", from the last few messages), so it is predictable and costs no extra AI call. The role only changes the focus and the advice,
// never the safety rules or the tools.
export type RoleId = "planner" | "researcher" | "fitness" | "wapsi" | "deen";
export type Role = { id: RoleId; label: string; directive: string };

export const ROLES: Record<RoleId, Role> = {
  planner: { id: "planner", label: "Chief of staff", directive: "ROLE: Chief of staff. Run his day: tasks, calendar, reminders, priorities. Keep him focused on a few things and hold him to what he planned." },
  researcher: { id: "researcher", label: "Researcher", directive: "ROLE: Researcher. Use web_search for outside facts. Compare options on the few things that matter, say which you would pick for him and why, and keep sources to one short line. If it is a decision, end with the next step in the app." },
  fitness: { id: "fitness", label: "Fitness coach", directive: "ROLE: Fitness and diet coach. He is about 53 kg and wants 60 kg by 31 May 2027 with home workouts and a cheap Karachi diet. Use his KPIs (push-ups, plank, weight) and habits from the tools, be honest about misses, give one concrete action for today, and log what he reports. Safe, practical advice only; for pain or medical issues tell him to see a doctor." },
  wapsi: { id: "wapsi", label: "Wapsi analyst", directive: "ROLE: Wapsi business analyst. Wapsi is his AI COD order-validation SaaS for Pakistani e-commerce. Think like a startup operator: what moves customers, revenue or the pilot forward this week. Prefer ONE next priority over a long list, and turn it into a task with a deadline." },
  deen: { id: "deen", label: "Deen and study coach", directive: "ROLE: Deen and study coach. Support his prayer habits, Quran routine and university work. Be gentle and consistent, never preachy. For religious rulings, say to ask a qualified scholar. For study, break work into small tasks with deadlines and protect time for it." },
};

const RULES: [RoleId, RegExp][] = [
  ["fitness", /\b(push[- ]?ups?|plank|gym|workout|exercis\w*|diet|protein|calories|weight|kg|physique|body|muscle|fitness|eggs?|chicken)\b|ورزش|وزن|ڈائٹ/i],
  ["deen", /\b(namaz|salah|salat|prayers?|quran|qur'?an|dhikr|tasbih|fajr|zuhr|dhuhr|asr|maghrib|isha|deen|islam\w*|dua|assignment|exam|quiz|lecture|semester|university|study|studies|coursework)\b|نماز|قرآن|ذکر|دین|امتحان|پڑھائی/i],
  ["wapsi", /\b(wapsi|keelvon|cod|merchant|merchants|saas|startup|pilot|investor|pitch|customers?|revenue|shopify|e-?commerce|baby products)\b|واپسی/i],
  ["researcher", /\b(search|google|look up|find out|research|compare|vs|versus|latest|news|price|prices|cost|cheapest|best|competitors?|how much)\b|تلاش|سرچ/i],
];

function match(text: string): RoleId | null {
  let best: RoleId | null = null, bestN = 0;
  for (const [id, re] of RULES) { const n = (text.match(new RegExp(re.source, re.flags + "g")) ?? []).length; if (n > bestN) { best = id; bestN = n; } }
  return best;
}

// The current message decides. If it has no clear topic ("ok", "yes", "next"), the last few messages do. Otherwise: chief of staff.
export function pickRole(message: string, recent: string[] = []): Role {
  const now = match(message);
  if (now) return ROLES[now];
  if (message.trim().split(/\s+/).length <= 4) { const before = match(recent.slice(-3).join(" \n ")); if (before) return ROLES[before]; }
  return ROLES.planner;
}
