import type { Fact, PromptMessage, Session } from "./types";
import { factsBlock } from "./memory";
import { estimatePromptTokens, estimateTokens } from "./tokens";

export const DEFAULT_SYSTEM_PROMPT =
  "You are a helpful assistant with long term memory. " +
  "Use the remembered facts and the conversation summary naturally, " +
  "the way a person who knows the user would. Never claim to remember " +
  "something that is not in the facts, the summary, or the conversation.";

export interface ContextOptions {
  windowSize: number;
  tokenBudget: number;
  systemPrompt?: string;
}

/**
 * Assemble the prompt in a fixed order:
 *   1. system prompt + remembered facts + long term summary
 *   2. the short term window (most recent messages, verbatim)
 * then trim the oldest window messages until the estimated token count
 * fits the budget. The newest message is never trimmed.
 */
export function assembleContext(
  session: Session,
  facts: Fact[],
  options: ContextOptions,
): PromptMessage[] {
  const systemParts = [options.systemPrompt ?? DEFAULT_SYSTEM_PROMPT];
  const remembered = factsBlock(facts);
  if (remembered) systemParts.push(remembered);
  if (session.summary.trim().length > 0) {
    systemParts.push(`Summary of the earlier conversation:\n${session.summary.trim()}`);
  }
  const system: PromptMessage = { role: "system", content: systemParts.join("\n\n") };

  const unsummarized = session.messages.slice(session.summarizedUpTo);
  let window = unsummarized.slice(-options.windowSize);
  let prompt: PromptMessage[] = [
    system,
    ...window.map((m) => ({ role: m.role, content: m.content }) as PromptMessage),
  ];

  while (window.length > 1 && estimatePromptTokens(prompt) > options.tokenBudget) {
    window = window.slice(1);
    prompt = [
      system,
      ...window.map((m) => ({ role: m.role, content: m.content }) as PromptMessage),
    ];
  }
  return prompt;
}

/** Token estimate of just the system part (facts + summary + instructions). */
export function systemTokens(session: Session, facts: Fact[]): number {
  const prompt = assembleContext(session, facts, { windowSize: 0, tokenBudget: 0 });
  return estimateTokens(prompt[0]?.content ?? "");
}
