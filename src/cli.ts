#!/usr/bin/env node
import { createInterface } from "node:readline";
import { writeFileSync } from "node:fs";
import { ChatStore } from "./store";
import { ChatEngine } from "./engine";
import { providerFromEnv } from "./providers";
import { describeFact } from "./memory";
import { exportTranscript } from "./export";

const HELP = `AI Chat With Memory - streaming chat that remembers the conversation.

Usage:
  ai-chat chat [--session <id>] [--new] [message...]
      Chat. With a message it answers once; without, it opens an
      interactive session (type /exit to quit, /memory to see facts).
  ai-chat sessions [list]
      List saved sessions, most recent first.
  ai-chat sessions delete <id>
      Delete a session. Long term facts are kept.
  ai-chat memory show
      Show everything remembered about you, across all sessions.
  ai-chat memory clear
      Forget all long term facts.
  ai-chat export <session-id> [file.md]
      Export a session transcript as markdown (stdout if no file).
  ai-chat --help

Options:
  --data <path>   Store file (default: $AI_CHAT_HOME/store.json or
                  ~/.ai-chat-with-memory/store.json)

Model (optional, demo mode works with no key):
  AI_CHAT_API_KEY    API key for an OpenAI compatible endpoint
  AI_CHAT_BASE_URL   Base URL (default https://api.openai.com/v1)
  AI_CHAT_MODEL      Model name (default gpt-4o-mini)
`;

interface Args {
  command: string;
  rest: string[];
  dataPath: string | undefined;
  sessionId: string | undefined;
  forceNew: boolean;
}

function parseArgs(argv: string[]): Args {
  const rest: string[] = [];
  let dataPath: string | undefined;
  let sessionId: string | undefined;
  let forceNew = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--data") dataPath = argv[++i];
    else if (arg === "--session") sessionId = argv[++i];
    else if (arg === "--new") forceNew = true;
    else rest.push(arg);
  }
  return { command: rest[0] ?? "chat", rest: rest.slice(1), dataPath, sessionId, forceNew };
}

async function streamReply(engine: ChatEngine, sessionId: string, text: string): Promise<void> {
  process.stdout.write("Assistant: ");
  for await (const chunk of engine.send(sessionId, text)) {
    process.stdout.write(chunk);
  }
  process.stdout.write("\n");
}

async function interactive(engine: ChatEngine, sessionId: string): Promise<void> {
  const session = engine.store.getSession(sessionId)!;
  console.log(`Session ${session.id} - ${session.title}`);
  console.log(`Provider: ${engine.provider.name}. Type /exit to quit, /memory for facts.\n`);
  for (const message of session.messages.slice(-6)) {
    console.log(`${message.role === "user" ? "You" : "Assistant"}: ${message.content}`);
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = () =>
    new Promise<string>((resolve) => rl.question("\nYou: ", resolve));
  for (;;) {
    const line = (await ask()).trim();
    if (line === "/exit" || line === "/quit") break;
    if (line.length === 0) continue;
    if (line === "/memory") {
      printFacts(engine);
      continue;
    }
    await streamReply(engine, sessionId, line);
  }
  rl.close();
  console.log(`\nSaved. Resume any time with: ai-chat chat --session ${sessionId}`);
}

function printFacts(engine: ChatEngine): void {
  const facts = engine.getFacts();
  if (facts.length === 0) {
    console.log("Long term memory is empty. Tell the chat your name or what you like.");
    return;
  }
  console.log("Remembered about you:");
  for (const fact of facts) console.log(`  - ${describeFact(fact)}`);
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.command === "--help" || args.command === "-h" || args.command === "help") {
    console.log(HELP);
    return;
  }
  const store = new ChatStore(args.dataPath ?? ChatStore.defaultPath());
  const engine = new ChatEngine(store, providerFromEnv());

  switch (args.command) {
    case "chat": {
      let sessionId = args.sessionId;
      if (!sessionId || args.forceNew) {
        const existing = args.forceNew ? undefined : engine.listSessions()[0];
        sessionId = existing?.id ?? engine.createSession().id;
      }
      if (!store.getSession(sessionId)) {
        console.error(`Session not found: ${sessionId}`);
        process.exitCode = 1;
        return;
      }
      const message = args.rest.join(" ").trim();
      if (message.length > 0) {
        await streamReply(engine, sessionId, message);
      } else if (process.stdin.isTTY) {
        await interactive(engine, sessionId);
      } else {
        console.error("No message given and stdin is not a terminal. Pass a message.");
        process.exitCode = 1;
      }
      return;
    }
    case "sessions": {
      if (args.rest[0] === "delete") {
        const id = args.rest[1];
        if (!id) {
          console.error("Usage: ai-chat sessions delete <id>");
          process.exitCode = 1;
          return;
        }
        console.log(engine.deleteSession(id) ? `Deleted session ${id}.` : `No session ${id}.`);
        return;
      }
      const sessions = engine.listSessions();
      if (sessions.length === 0) {
        console.log("No sessions yet. Start one with: ai-chat chat");
        return;
      }
      for (const s of sessions) {
        console.log(
          `${s.id}  ${s.updatedAt.slice(0, 16).replace("T", " ")}  ` +
            `${String(s.messages.length).padStart(3)} msgs  ${s.title}`,
        );
      }
      return;
    }
    case "memory": {
      if (args.rest[0] === "clear") {
        engine.clearFacts();
        console.log("Long term memory cleared.");
      } else {
        printFacts(engine);
      }
      return;
    }
    case "export": {
      const id = args.rest[0];
      const session = id ? store.getSession(id) : undefined;
      if (!session) {
        console.error("Usage: ai-chat export <session-id> [file.md]");
        process.exitCode = 1;
        return;
      }
      const markdown = exportTranscript(session, engine.getFacts());
      const file = args.rest[1];
      if (file) {
        writeFileSync(file, markdown, "utf8");
        console.log(`Exported ${session.messages.length} messages to ${file}`);
      } else {
        console.log(markdown);
      }
      return;
    }
    default:
      console.error(`Unknown command: ${args.command}\n`);
      console.log(HELP);
      process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
