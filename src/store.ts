import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import type { Fact, Message, Session, StoreData } from "./types";
import { mergeFacts } from "./memory";

/**
 * Durable conversation store: one JSON file, written atomically
 * (write to a temp file, then rename) so a crash mid save can never
 * corrupt the history. Sessions and long term facts live together;
 * facts are global so memory carries across sessions.
 */
export class ChatStore {
  readonly filePath: string;
  private data: StoreData;

  constructor(filePath: string) {
    this.filePath = filePath;
    this.data = this.load();
  }

  static defaultPath(): string {
    const home = process.env["AI_CHAT_HOME"] ?? join(homedir(), ".ai-chat-with-memory");
    return join(home, "store.json");
  }

  private load(): StoreData {
    if (!existsSync(this.filePath)) {
      return { version: 1, sessions: [], facts: [] };
    }
    const parsed = JSON.parse(readFileSync(this.filePath, "utf8")) as Partial<StoreData>;
    return {
      version: 1,
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      facts: Array.isArray(parsed.facts) ? parsed.facts : [],
    };
  }

  save(): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2), "utf8");
    renameSync(tmp, this.filePath);
  }

  // ---- sessions -------------------------------------------------------

  createSession(title = "New chat"): Session {
    const now = new Date().toISOString();
    const session: Session = {
      id: randomUUID().slice(0, 8),
      title,
      createdAt: now,
      updatedAt: now,
      messages: [],
      summary: "",
      summarizedUpTo: 0,
    };
    this.data.sessions.push(session);
    this.save();
    return session;
  }

  getSession(id: string): Session | undefined {
    return this.data.sessions.find((s) => s.id === id);
  }

  /** Most recently updated first. */
  listSessions(): Session[] {
    return [...this.data.sessions].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  deleteSession(id: string): boolean {
    const before = this.data.sessions.length;
    this.data.sessions = this.data.sessions.filter((s) => s.id !== id);
    if (this.data.sessions.length === before) return false;
    this.save();
    return true;
  }

  appendMessage(sessionId: string, role: Message["role"], content: string): Message {
    const session = this.requireSession(sessionId);
    const message: Message = {
      id: randomUUID().slice(0, 8),
      role,
      content,
      ts: new Date().toISOString(),
    };
    session.messages.push(message);
    session.updatedAt = message.ts;
    if (session.title === "New chat" && role === "user") {
      session.title = content.trim().slice(0, 48) || session.title;
    }
    this.save();
    return message;
  }

  /** Persist mutations made to a session object (e.g. its summary). */
  touchSession(sessionId: string): void {
    const session = this.requireSession(sessionId);
    session.updatedAt = new Date().toISOString();
    this.save();
  }

  private requireSession(id: string): Session {
    const session = this.getSession(id);
    if (!session) throw new Error(`Session not found: ${id}`);
    return session;
  }

  // ---- long term facts --------------------------------------------------

  getFacts(): Fact[] {
    return [...this.data.facts];
  }

  addFacts(facts: Fact[]): Fact[] {
    if (facts.length === 0) return this.getFacts();
    this.data.facts = mergeFacts(this.data.facts, facts);
    this.save();
    return this.getFacts();
  }

  clearFacts(): void {
    this.data.facts = [];
    this.save();
  }
}
