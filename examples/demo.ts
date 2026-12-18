/**
 * Scripted demo: teach the chat who you are in one session, close it,
 * open a brand new session, and watch it still remember.
 * Run with: npm run demo
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChatEngine } from "../src/engine";
import { ChatStore } from "../src/store";
import { DemoProvider } from "../src/providers";
import { describeFact } from "../src/memory";

async function say(engine: ChatEngine, sessionId: string, text: string): Promise<void> {
  console.log(`You: ${text}`);
  process.stdout.write("Assistant: ");
  for await (const chunk of engine.send(sessionId, text)) {
    process.stdout.write(chunk);
  }
  process.stdout.write("\n\n");
}

async function main(): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "ai-chat-demo-"));
  const storePath = join(dir, "store.json");
  console.log(`Store file: ${storePath}\n`);

  console.log("=== Session 1: first conversation ===");
  let engine = new ChatEngine(new ChatStore(storePath), new DemoProvider(4));
  const first = engine.createSession("Getting to know you");
  await say(engine, first.id, "Hi! My name is Aryan and I live in Glassboro, New Jersey.");
  await say(engine, first.id, "I like building AI apps and I prefer TypeScript for backend work.");
  await say(engine, first.id, "My goal is to become a strong AI engineer.");

  console.log("=== App closed. Reopened later, brand new session ===");
  engine = new ChatEngine(new ChatStore(storePath), new DemoProvider(4));
  const second = engine.createSession("Next day");
  await say(engine, second.id, "Hello again!");
  await say(engine, second.id, "What is my name?");
  await say(engine, second.id, "What do I like, and what is my goal?");

  console.log("=== Long term memory on disk ===");
  for (const fact of engine.getFacts()) console.log(`  - ${describeFact(fact)}`);
  console.log(`\nSessions saved: ${engine.listSessions().length}`);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
