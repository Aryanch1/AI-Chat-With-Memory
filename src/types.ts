export type Role = "system" | "user" | "assistant";

export interface Message {
  id: string;
  role: Exclude<Role, "system">;
  content: string;
  /** ISO 8601 timestamp */
  ts: string;
}

/** A single remembered fact about the user, extracted from conversation. */
export interface Fact {
  /** Stable key, e.g. "name", "likes", "favorite:color", "goal". */
  key: string;
  value: string;
  /** The user sentence the fact was extracted from. */
  source: string;
  /** ISO 8601 timestamp of first capture / last update. */
  ts: string;
}

export interface Session {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messages: Message[];
  /** Extractive summary of messages older than the short term window. */
  summary: string;
  /** How many leading messages are already folded into `summary`. */
  summarizedUpTo: number;
}

export interface StoreData {
  version: 1;
  sessions: Session[];
  /** Long term facts, shared across every session. */
  facts: Fact[];
}

/** One message in the assembled prompt sent to a provider. */
export interface PromptMessage {
  role: Role;
  content: string;
}

export interface ChatProvider {
  readonly name: string;
  /** Stream the reply for an assembled prompt, chunk by chunk. */
  stream(prompt: PromptMessage[]): AsyncGenerator<string, void, unknown>;
}

export interface EngineOptions {
  /** Messages kept verbatim in the short term window. Default 12. */
  windowSize?: number;
  /** Summarize older messages once history grows past this. Default 16. */
  summaryThreshold?: number;
  /** Approximate token budget for the whole assembled prompt. Default 4000. */
  tokenBudget?: number;
  systemPrompt?: string;
}
