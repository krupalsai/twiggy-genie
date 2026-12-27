// Read-only discovery helpers. A family plan or approximate restaurant name
// never authorizes a substitution, cart mutation, or checkout.
import type { ChatMessage } from "./agent-core.ts";
import { budgetUpdate } from "./request.ts";

const GROUP = /\b(?:family\s+(?:pack|meal|dinner|lunch|feast)|meal\s+for\s+(?:a\s+)?(?:family|group)|group\s+(?:meal|dinner|lunch))\b/i;
const NUM = "(?:\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)";
function groupSize(text: string): number | null {
  const value = text.match(new RegExp("\\b(?:for|family of)\\s+(" + NUM + ")\\s*(?:people|persons|adults|servings|portions)?(?=\\s|[,.!?]|$)", "i"))?.[1]
    ?? text.match(new RegExp("\\b(" + NUM + ")\\s+(?:people|persons|adults|servings|portions)\\b", "i"))?.[1]
    ?? text.trim().match(new RegExp("^(" + NUM + ")[.! ]*$", "i"))?.[1];
  if (!value) return null;
  const n = /^\d+$/.test(value) ? Number(value) : ["zero","one","two","three","four","five","six","seven","eight","nine","ten"].indexOf(value.toLowerCase());
  return n >= 1 && n <= 50 ? n : null;
}

// Continue only an immediately preceding, explicit planning question. History
// is used solely for narrowing a read-only search, not for approvals.
export function familyPlan(messages: ChatMessage[]): { text: string; size: number | null } | null {
  const latest = messages.at(-1)?.content.trim() ?? "";
  if (GROUP.test(latest)) return { text: latest, size: groupSize(latest) };
  const answer = /^(?:(?:for\s+)?(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)(?:\s+(?:people|persons|adults|servings|portions))?(?:\s*[,;]?\s*(?:under|within|budget(?: of)?|up to)\s*(?:₹|rs\.?|inr)?\s*\d+)?|(?:under|within|budget(?: of)?|up to)\s*(?:₹|rs\.?|inr)?\s*\d+|₹\s*\d+)[.! ]*$/i;
  const isBudgetUpdate = budgetUpdate(latest) !== null;
  const planningAnswer = (text: string) => answer.test(text) || budgetUpdate(text) !== null;
  if (!planningAnswer(latest)) return null;
  const previous = messages.at(-2);
  if (previous?.role !== "assistant" || (!isBudgetUpdate && !/How many people are eating|What total budget should I use for your family meal/i.test(previous.content))) return null;
  const recent = messages.slice(-7).filter(m => m.role === "user");
  const start = recent.findLastIndex(m => GROUP.test(m.content));
  if (start < 0) return null;
  const turns = recent.slice(start).map(m => m.content.trim());
  if (turns.slice(1).some(t => !planningAnswer(t))) return null;
  const legal = turns.map(t => /^₹\s*\d+[.! ]*$/.test(t) ? "budget " + t : t);
  return { text: legal.join(", "), size: turns.map(groupSize).filter((n): n is number => n !== null).at(-1) ?? null };
}

function editDistance(a: string, b: string): number {
  let prev = Array.from({length:b.length+1},(_,j)=>j);
  for (let i=1;i<=a.length;i++) {
    const next = [i];
    for (let j=1;j<=b.length;j++) next[j] = Math.min(next[j-1]+1,prev[j]+1,prev[j-1]+(a[i-1]===b[j-1]?0:1));
    prev=next;
  }
  return prev[b.length];
}

export function similarNames<T extends {name:string}>(typed: string, rows: T[]): T[] {
  const norm = (value:string) => value.toLowerCase().replace(/\s+/g," ").trim();
  const q = norm(typed);
  if (q.length < 4 || q.length > 100) return [];
  const number = q.match(/\d+$/)?.[0];
  return rows.map(row=>{
    const name=norm(row.name);
    const core = number ? name : name.replace(/\s+\d+$/, "");
    if (number && name.match(/\d+$/)?.[0] !== number) return {row, score:Infinity};
    const distance=editDistance(q,core);
    const prefix = core.startsWith(q) || q.startsWith(core);
    const shared = q.split(" ").some(word => word.length>=4 && core.split(" ").includes(word));
    const score=distance / Math.max(q.length,core.length);
    return {row,score:prefix ? 0 : (shared ? score <= .36 : score <= .22) ? score : Infinity};
  }).filter(x=>Number.isFinite(x.score)).sort((a,b)=>a.score-b.score || a.row.name.localeCompare(b.row.name)).slice(0,3).map(x=>x.row);
}
