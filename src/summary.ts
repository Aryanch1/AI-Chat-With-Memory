import type { Message, Session } from "./types";

/**
 * Extractive long term summary.
 *
 * When a conversation outgrows the short term window, the older messages
 * are folded into a compact summary instead of being dropped. The summary
 * is extractive (real sentences from the conversation, scored by keyword
 * overlap with the whole history) so it works offline with no model call
 * and never invents details. With a real provider configured you could
 * swap this for an abstractive summary; the interface stays the same.
 */

const STOPWORDS = new Set(
  ("the a an and or but if then else of at by for with about into through " +
    "is are was were be been being i you he she it we they me him her us them " +
    "my your his its our their this that these those to from in on as do does " +
    "did have has had will would can could should not no yes so very just")
    .split(" "),
);

function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/u)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12);
}

function keywords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/gu, " ")
    .split(/\s+/u)
    .filter((w) => w.length > 3 && !STOPWORDS.has(w));
}

/**
 * Summarize messages into at most `maxChars` characters of key sentences,
 * in original conversation order. User sentences are weighted higher,
 * because what the user said is what memory needs to keep.
 */
export function summarizeMessages(messages: Message[], maxChars = 900): string {
  if (messages.length === 0) return "";
  const frequency = new Map<string, number>();
  for (const message of messages) {
    for (const word of keywords(message.content)) {
      frequency.set(word, (frequency.get(word) ?? 0) + 1);
    }
  }

  interface Candidate { text: string; score: number; order: number }
  const candidates: Candidate[] = [];
  let order = 0;
  for (const message of messages) {
    for (const sentence of sentencesOf(message.content)) {
      const words = keywords(sentence);
      if (words.length === 0) continue;
      const score =
        words.reduce((sum, w) => sum + (frequency.get(w) ?? 0), 0) /
        Math.sqrt(words.length);
      candidates.push({
        text: sentence,
        score: message.role === "user" ? score * 1.5 : score,
        order: order++,
      });
    }
  }
  if (candidates.length === 0) return "";

  const picked: Candidate[] = [];
  let used = 0;
  for (const candidate of [...candidates].sort((a, b) => b.score - a.score)) {
    const cost = candidate.text.length + 1;
    if (used + cost > maxChars && picked.length > 0) continue;
    picked.push(candidate);
    used += cost;
    if (used >= maxChars) break;
  }
  return picked
    .sort((a, b) => a.order - b.order)
    .map((c) => c.text)
    .join(" ");
}

/**
 * Fold messages older than the short term window into the session summary.
 * Returns true when a summary update happened. Idempotent: messages that
 * are already summarized are never summarized twice.
 */
export function maybeSummarize(
  session: Session,
  windowSize: number,
  summaryThreshold: number,
): boolean {
  const total = session.messages.length;
  if (total <= summaryThreshold) return false;
  const foldUpTo = total - windowSize;
  if (foldUpTo <= session.summarizedUpTo) return false;
  const toFold = session.messages.slice(session.summarizedUpTo, foldUpTo);
  const fresh = summarizeMessages(toFold);
  session.summary = session.summary ? `${session.summary} ${fresh}`.trim() : fresh;
  // Keep the stored summary bounded even in very long conversations.
  if (session.summary.length > 2400) {
    session.summary = session.summary.slice(session.summary.length - 2400);
  }
  session.summarizedUpTo = foldUpTo;
  return true;
}
