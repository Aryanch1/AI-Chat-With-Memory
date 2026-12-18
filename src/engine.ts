import type { ChatProvider, EngineOptions, Fact, Session } from "./types";
import { ChatStore } from "./store";
import { extractFacts } from "./memory";
import { maybeSummarize } from "./summary";
import { assembleContext } from "./context";

/**
 * The chat engine ties the pieces together:
 *   user message -> extract facts -> assemble context (facts + summary +
 *   short term window, inside the token budget) -> stream the reply ->
 *   persist everything -> fold old messages into the summary if needed.
 */
export class ChatEngine {
  readonly store: ChatStore;
  readonly provider: ChatProvider;
  private readonly windowSize: number;
  private readonly summaryThreshold: number;
  private readonly tokenBudget: number;
  private readonly systemPrompt: string | undefined;

  constructor(store: ChatStore, provider: ChatProvider, options: EngineOptions = {}) {
    this.store = store;
    this.provider = provider;
    this.windowSize = options.windowSize ?? 12;
    this.summaryThreshold = options.summaryThreshold ?? 16;
    this.tokenBudget = options.tokenBudget ?? 4000;
    this.systemPrompt = options.systemPrompt;
  }

  createSession(title?: string): Session {
    return this.store.createSession(title);
  }

  listSessions(): Session[] {
    return this.store.listSessions();
  }

  deleteSession(id: string): boolean {
    return this.store.deleteSession(id);
  }

  getFacts(): Fact[] {
    return this.store.getFacts();
  }

  clearFacts(): void {
    this.store.clearFacts();
  }

  /**
   * Send one user message and stream the assistant reply chunk by chunk.
   * Facts in the message are learned before the reply is generated, so
   * "my name is Aryan" is already remembered in the very next answer.
   */
  async *send(sessionId: string, text: string): AsyncGenerator<string, void, unknown> {
    const session = this.store.getSession(sessionId);
    if (!session) throw new Error(`Session not found: ${sessionId}`);
    const trimmed = text.trim();
    if (trimmed.length === 0) throw new Error("Message is empty.");

    this.store.addFacts(extractFacts(trimmed));
    this.store.appendMessage(sessionId, "user", trimmed);

    const prompt = assembleContext(session, this.store.getFacts(), {
      windowSize: this.windowSize,
      tokenBudget: this.tokenBudget,
      ...(this.systemPrompt !== undefined ? { systemPrompt: this.systemPrompt } : {}),
    });

    let reply = "";
    for await (const chunk of this.provider.stream(prompt)) {
      reply += chunk;
      yield chunk;
    }

    this.store.appendMessage(sessionId, "assistant", reply);
    if (maybeSummarize(session, this.windowSize, this.summaryThreshold)) {
      this.store.touchSession(sessionId);
    }
  }

  /** Convenience wrapper that collects the full streamed reply. */
  async sendAndCollect(sessionId: string, text: string): Promise<string> {
    let reply = "";
    for await (const chunk of this.send(sessionId, text)) reply += chunk;
    return reply;
  }
}
