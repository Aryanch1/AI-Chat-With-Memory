import type { ChatProvider, PromptMessage } from "./types";

/**
 * Providers turn an assembled prompt into a streamed reply.
 * Two implementations ship in the box:
 *  - DemoProvider: fully offline, answers from the remembered facts that
 *    the context assembler injected into the system prompt. Zero keys.
 *  - OpenAICompatibleProvider: any OpenAI style /chat/completions API
 *    (OpenAI, Gemini's OpenAI compatible endpoint, Groq, Ollama, ...)
 *    with real server sent events streaming.
 */

function parseFacts(prompt: PromptMessage[]): Map<string, string> {
  const facts = new Map<string, string>();
  const system = prompt.find((m) => m.role === "system")?.content ?? "";
  const block = system.split("Things you remember about the user:")[1];
  if (!block) return facts;
  for (const line of block.split("\n")) {
    const match = line.match(/^- ([^:]+): (.+)$/u);
    if (match && match[1] && match[2]) facts.set(match[1].trim(), match[2].trim());
  }
  return facts;
}

export class DemoProvider implements ChatProvider {
  readonly name = "demo (offline)";
  private readonly delayMs: number;

  constructor(delayMs = 12) {
    this.delayMs = delayMs;
  }

  async *stream(prompt: PromptMessage[]): AsyncGenerator<string, void, unknown> {
    const reply = this.reply(prompt);
    // Stream word by word, the way a real model streams tokens.
    for (const chunk of reply.split(/(?<=\s)/u)) {
      if (this.delayMs > 0) await new Promise((r) => setTimeout(r, this.delayMs));
      yield chunk;
    }
  }

  private reply(prompt: PromptMessage[]): string {
    const facts = parseFacts(prompt);
    const lastUser = [...prompt].reverse().find((m) => m.role === "user")?.content ?? "";
    const text = lastUser.toLowerCase();
    const name = facts.get("name");
    const greeting = name ? `, ${name.split(" ")[0]}` : "";

    const asks = (...phrases: string[]) => phrases.some((p) => text.includes(p));

    if (asks("what is my name", "what's my name", "do you know my name", "who am i")) {
      return name
        ? `Of course${greeting}. Your name is ${name}. I remember it from our earlier conversation, even across sessions.`
        : "You have not told me your name yet. Tell me with \"my name is ...\" and I will remember it in every future session.";
    }
    if (asks("where do i live", "where am i from", "my location", "my city")) {
      const location = facts.get("location");
      return location
        ? `You told me you are in ${location}${greeting}. I kept that in long term memory.`
        : "You have not told me where you live yet. Say \"I live in ...\" and I will remember it.";
    }
    if (asks("what do i like", "my likes", "what i like", "my preferences", "what do i prefer")) {
      const likes = facts.get("likes");
      const preference = facts.get("preference");
      const parts: string[] = [];
      if (likes) parts.push(`you like ${likes}`);
      if (preference) parts.push(`you prefer ${preference}`);
      if (text.includes("goal") && facts.get("goal")) {
        parts.push(`your goal is to ${facts.get("goal")}`);
      }
      return parts.length > 0
        ? `From memory${greeting}: ${parts.join(", and ")}.`
        : "I do not have any likes saved for you yet. Tell me something you like and I will keep it.";
    }
    if (asks("my favorite", "my favourite")) {
      const favorites = [...facts.entries()].filter(([k]) => k.startsWith("favorite "));
      return favorites.length > 0
        ? `From memory${greeting}: ${favorites.map(([k, v]) => `your ${k} is ${v}`).join("; ")}.`
        : "You have not told me a favorite yet. Try \"my favorite color is blue\".";
    }
    if (
      asks("what is my goal", "what's my goal", "what am i working", "what do i want") ||
      (asks("my goal") && text.includes("?"))
    ) {
      const goal = facts.get("goal");
      const learning = facts.get("learning");
      if (goal) return `Your goal, from memory${greeting}: to ${goal}. Keep going, small steps every day.`;
      if (learning) return `You are learning ${learning}${greeting}. That is the goal I have saved for you.`;
      return "No goal saved yet. Tell me \"my goal is to ...\" and I will remember it and check in on it.";
    }
    if (asks("what do you remember", "what do you know about me", "your memory")) {
      if (facts.size === 0) {
        return "My long term memory about you is empty so far. Tell me your name, where you live, or what you like, and I will remember it across sessions.";
      }
      const lines = [...facts.entries()].map(([k, v]) => `${k}: ${v}`);
      return `Here is everything in my long term memory about you${greeting}:\n${lines.join("\n")}`;
    }
    if (/\b(hi|hello|hey)\b/u.test(text) && text.length < 40) {
      const extra = facts.get("goal")
        ? ` Last time you mentioned your goal is to ${facts.get("goal")}. How is that going?`
        : " Tell me a little about yourself and I will remember it for next time.";
      return `Hello${greeting}. Good to see you again.${extra}`;
    }
    if (asks("my name is", "call me", "i live in", "i like", "i love", "i prefer", "my goal is", "remember")) {
      return `Got it${greeting}, saved to long term memory. I will still know that in a brand new session. Ask me "what do you remember about me?" any time to check.`;
    }
    const known = name
      ? ` I am running in offline demo mode, so my answers come from what I remember about you${greeting}.`
      : " I am running in offline demo mode. Tell me your name or what you like, and I will remember it across sessions.";
    return `You said: "${lastUser.trim()}".${known} Connect a real model with AI_CHAT_API_KEY for full answers, the memory layer stays exactly the same.`;
  }
}

export interface OpenAICompatibleOptions {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  /** Injectable for tests. */
  fetchFn?: typeof fetch;
}

export class OpenAICompatibleProvider implements ChatProvider {
  readonly name: string;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly fetchFn: typeof fetch;

  constructor(options: OpenAICompatibleOptions = {}) {
    this.apiKey =
      options.apiKey ?? process.env["AI_CHAT_API_KEY"] ?? process.env["OPENAI_API_KEY"] ?? "";
    this.baseUrl = (
      options.baseUrl ??
      process.env["AI_CHAT_BASE_URL"] ??
      "https://api.openai.com/v1"
    ).replace(/\/+$/u, "");
    this.model = options.model ?? process.env["AI_CHAT_MODEL"] ?? "gpt-4o-mini";
    this.fetchFn = options.fetchFn ?? fetch;
    this.name = `openai-compatible (${this.model})`;
  }

  get configured(): boolean {
    return this.apiKey.length > 0;
  }

  async *stream(prompt: PromptMessage[]): AsyncGenerator<string, void, unknown> {
    if (!this.configured) {
      throw new Error(
        "No API key configured. Set AI_CHAT_API_KEY (and optionally " +
          "AI_CHAT_BASE_URL / AI_CHAT_MODEL), or run without a key to use " +
          "the offline demo provider.",
      );
    }
    const response = await this.fetchFn(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({ model: this.model, messages: prompt, stream: true }),
    });
    if (!response.ok || !response.body) {
      const detail = await response.text().catch(() => "");
      throw new Error(`Provider error ${response.status}: ${detail.slice(0, 300)}`);
    }
    yield* parseSseStream(response.body);
  }
}

/** Parse an OpenAI style server sent events stream into content chunks. */
export async function* parseSseStream(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<string, void, unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      try {
        const parsed = JSON.parse(data) as {
          choices?: Array<{ delta?: { content?: string } }>;
        };
        const content = parsed.choices?.[0]?.delta?.content;
        if (content) yield content;
      } catch {
        // Ignore keep alive / malformed lines; the stream continues.
      }
    }
  }
}

/** Pick a provider from the environment: real model if a key exists. */
export function providerFromEnv(): ChatProvider {
  const provider = new OpenAICompatibleProvider();
  return provider.configured ? provider : new DemoProvider();
}
