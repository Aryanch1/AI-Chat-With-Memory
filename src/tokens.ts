import type { PromptMessage } from "./types";

/**
 * Rough token estimate with no tokenizer dependency.
 * English text averages about 4 characters per token; short words and
 * punctuation push the count up, so we blend a character estimate with a
 * word estimate and take the larger of the two. Good enough for budgeting.
 */
export function estimateTokens(text: string): number {
  if (text.length === 0) return 0;
  const byChars = Math.ceil(text.length / 4);
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const byWords = Math.ceil(words * 1.33);
  return Math.max(byChars, byWords);
}

/** Estimate for a whole prompt, including a small per message overhead. */
export function estimatePromptTokens(prompt: PromptMessage[]): number {
  return prompt.reduce((sum, m) => sum + estimateTokens(m.content) + 4, 0);
}
