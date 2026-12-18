import type { Fact } from "./types";

/**
 * Rule based fact extraction.
 *
 * Deliberately simple and transparent: a small set of high precision
 * patterns for the things people actually tell a chat assistant
 * (name, home, likes, favorites, work, goals). Anything the user states
 * with "remember that ..." is stored verbatim as a note.
 *
 * Facts are keyed, so telling the assistant something new about the same
 * key replaces the old value instead of piling up contradictions.
 */

interface Pattern {
  key: string | ((m: RegExpMatchArray) => string);
  regex: RegExp;
  clean?: (value: string) => string;
}

function tidy(value: string): string {
  return value
    .trim()
    .replace(/[.!?,;]+$/u, "")
    .replace(/\s+/gu, " ")
    .trim();
}

/** Cut a capture at a trailing clause: "building apps and I prefer TS". */
function clauseCut(value: string): string {
  return tidy(value.split(/\s+and\s+(?:i|my)\s+/iu)[0] ?? value);
}

function titleCaseName(value: string): string {
  return tidy(value)
    .split(" ")
    .map((w) => (w.length > 0 ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/** Words that look like a name capture but are really a state or role. */
const NOT_A_NAME = new Set([
  "a", "an", "the", "not", "so", "very", "really", "just", "here", "there",
  "happy", "sad", "tired", "fine", "good", "okay", "ok", "sorry", "sure",
  "glad", "ready", "busy", "new", "from", "in", "on", "at", "looking",
  "trying", "learning", "working", "going", "interested",
]);

const PATTERNS: Pattern[] = [
  { key: "name", regex: /\bmy name is ([A-Za-z][A-Za-z' -]{0,40})/iu, clean: titleCaseName },
  { key: "name", regex: /\bcall me ([A-Za-z][A-Za-z' -]{0,40})/iu, clean: titleCaseName },
  {
    key: "name",
    regex: /\b[Ii](?:'m| am) ([A-Z][a-z]+(?: [A-Z][a-z]+)?)\b/u,
    clean: titleCaseName,
  },
  {
    key: "location",
    regex: /\bi live in ([A-Za-z][^.!?,;]{1,40}(?:, [A-Za-z][^.!?,;]{1,30})?)/iu,
    clean: tidy,
  },
  {
    key: "location",
    regex: /\bi(?:'m| am) from ([A-Za-z][^.!?,;]{1,40}(?:, [A-Za-z][^.!?,;]{1,30})?)/iu,
    clean: tidy,
  },
  { key: "likes", regex: /\bi (?:really )?(?:like|love|enjoy) ([^.!?,;]{2,80})/iu, clean: clauseCut },
  { key: "dislikes", regex: /\bi (?:really )?(?:dislike|hate) ([^.!?,;]{2,80})/iu, clean: clauseCut },
  { key: "preference", regex: /\bi prefer ([^.!?,;]{2,80})/iu, clean: clauseCut },
  {
    key: (m) => `favorite:${tidy(m[1] ?? "").toLowerCase()}`,
    regex: /\bmy favou?rite ([A-Za-z][A-Za-z ]{0,30}?) is ([^.!?,;]{1,60})/iu,
    clean: tidy,
  },
  { key: "job", regex: /\bi work as an? ([^.!?,;]{2,60})/iu, clean: tidy },
  { key: "job", regex: /\bmy job is ([^.!?,;]{2,60})/iu, clean: tidy },
  { key: "goal", regex: /\bmy goal is to ([^.!?,;]{2,100})/iu, clean: tidy },
  { key: "goal", regex: /\bi want to (?:become|learn|build|start) ([^.!?,;]{2,100})/iu, clean: tidy },
  { key: "learning", regex: /\bi(?:'m| am) learning ([^.!?,;]{2,60})/iu, clean: tidy },
  { key: "learning", regex: /\bi study ([^.!?,;]{2,60})/iu, clean: tidy },
  { key: "note", regex: /\bremember that ([^.!?]{3,160})/iu, clean: tidy },
  { key: "note", regex: /\bremember:?\s+([^.!?]{3,160})/iu, clean: tidy },
];

/** Extract facts from one user message. Returns [] when nothing matches. */
export function extractFacts(text: string, now: Date = new Date()): Fact[] {
  const facts: Fact[] = [];
  const seenKeys = new Set<string>();
  for (const pattern of PATTERNS) {
    const match = text.match(pattern.regex);
    if (!match) continue;
    const key = typeof pattern.key === "function" ? pattern.key(match) : pattern.key;
    if (seenKeys.has(key)) continue;
    // The favorite pattern captures the value in group 2, others in group 1.
    const rawValue = key.startsWith("favorite:") ? match[2] : match[1];
    if (rawValue === undefined) continue;
    let value = pattern.clean ? pattern.clean(rawValue) : tidy(rawValue);
    if (key === "name") {
      const firstWord = value.split(" ")[0]?.toLowerCase() ?? "";
      if (NOT_A_NAME.has(firstWord)) continue;
      // A name capture that swallowed a trailing clause ("Aryan and I
      // like ...") gets cut at the conjunction, then capped at 3 words.
      value = value.split(/\s+(?:and|but|from)\s+/iu)[0] ?? value;
      value = value.split(" ").slice(0, 3).join(" ");
    }
    if (value.length === 0) continue;
    // "I want to learn X" is captured without the verb; keep it readable.
    if (key === "goal" && /i want to/iu.test(match[0])) {
      const verb = match[0].match(/i want to (become|learn|build|start)/iu)?.[1];
      if (verb) value = `${verb.toLowerCase()} ${value}`;
    }
    seenKeys.add(key);
    facts.push({ key, value, source: text.trim(), ts: now.toISOString() });
  }
  return facts;
}

/**
 * Merge newly extracted facts into the stored set.
 * Same key replaces the old value; list like keys (likes/dislikes) append
 * new items instead of replacing, so "I like tea" then "I like coffee"
 * remembers both.
 */
export function mergeFacts(existing: Fact[], incoming: Fact[]): Fact[] {
  const byKey = new Map(existing.map((f) => [f.key, { ...f }]));
  for (const fact of incoming) {
    const current = byKey.get(fact.key);
    if (current && (fact.key === "likes" || fact.key === "dislikes")) {
      const items = current.value.split(", ").map((s) => s.toLowerCase());
      if (!items.includes(fact.value.toLowerCase())) {
        current.value = `${current.value}, ${fact.value}`;
      }
      current.source = fact.source;
      current.ts = fact.ts;
    } else {
      byKey.set(fact.key, { ...fact });
    }
  }
  return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/** Human readable one line per fact, used in prompts and the CLI. */
export function describeFact(fact: Fact): string {
  if (fact.key.startsWith("favorite:")) {
    return `favorite ${fact.key.slice("favorite:".length)}: ${fact.value}`;
  }
  return `${fact.key}: ${fact.value}`;
}

export function factsBlock(facts: Fact[]): string {
  if (facts.length === 0) return "";
  const lines = facts.map((f) => `- ${describeFact(f)}`);
  return `Things you remember about the user:\n${lines.join("\n")}`;
}
