import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChatEngine } from "../src/engine";
import { ChatStore } from "../src/store";
import { DemoProvider } from "../src/providers";
import { exportTranscript } from "../src/export";

function tempStore(): string {
  return join(mkdtempSync(join(tmpdir(), "ai-chat-test-")), "store.json");
}

function makeEngine(path: string, options = {}): ChatEngine {
  return new ChatEngine(new ChatStore(path), new DemoProvider(0), options);
}

test("persistence round trip: sessions and facts survive a reload", async () => {
  const path = tempStore();
  const engine = makeEngine(path);
  const session = engine.createSession();
  await engine.sendAndCollect(session.id, "My name is Aryan and I like TypeScript.");

  const reloaded = makeEngine(path);
  assert.equal(reloaded.listSessions().length, 1);
  assert.equal(reloaded.store.getSession(session.id)!.messages.length, 2);
  const facts = new Map(reloaded.getFacts().map((f) => [f.key, f.value]));
  assert.equal(facts.get("name"), "Aryan");
  assert.equal(facts.get("likes"), "TypeScript");
});

test("fact recall works in a brand new session", async () => {
  const path = tempStore();
  const engine = makeEngine(path);
  const first = engine.createSession();
  await engine.sendAndCollect(first.id, "My name is Aryan. I live in Glassboro.");

  const second = engine.createSession();
  const reply = await engine.sendAndCollect(second.id, "What is my name?");
  assert.match(reply, /Aryan/);
  const where = await engine.sendAndCollect(second.id, "Where do I live?");
  assert.match(where, /Glassboro/);
});

test("demo provider streams multiple chunks that join to the reply", async () => {
  const engine = makeEngine(tempStore());
  const session = engine.createSession();
  const chunks: string[] = [];
  for await (const chunk of engine.send(session.id, "Hello there, how are you today?")) {
    chunks.push(chunk);
  }
  assert.ok(chunks.length > 3, `expected streaming chunks, got ${chunks.length}`);
  const stored = engine.store.getSession(session.id)!.messages;
  assert.equal(chunks.join(""), stored[stored.length - 1]!.content);
});

test("long history triggers summarization and keeps the window fresh", async () => {
  const engine = makeEngine(tempStore(), { windowSize: 4, summaryThreshold: 6 });
  const session = engine.createSession();
  const topics = [
    "Tell me about database indexing strategies for large tables please.",
    "Database indexing helps queries find rows without scanning everything.",
    "What about caching layers in front of the database for hot data?",
    "Caching hot data in Redis cuts database load and latency a lot.",
    "How do queues help when traffic spikes during a product launch?",
    "Queues absorb traffic spikes and workers drain them at steady pace.",
    "Summarize our database and caching discussion so far for me.",
  ];
  for (const topic of topics) await engine.sendAndCollect(session.id, topic);
  const stored = engine.store.getSession(session.id)!;
  assert.ok(stored.messages.length > 6);
  assert.ok(stored.summarizedUpTo > 0, "older messages folded into summary");
  assert.ok(stored.summary.length > 0, "summary text exists");
});

test("session delete keeps long term facts; clear forgets them", async () => {
  const engine = makeEngine(tempStore());
  const session = engine.createSession();
  await engine.sendAndCollect(session.id, "My name is Aryan.");
  assert.equal(engine.deleteSession(session.id), true);
  assert.equal(engine.deleteSession(session.id), false);
  assert.equal(engine.getFacts().length, 1);
  engine.clearFacts();
  assert.equal(engine.getFacts().length, 0);
});

test("export renders a markdown transcript with facts", async () => {
  const engine = makeEngine(tempStore());
  const session = engine.createSession("Export me");
  await engine.sendAndCollect(session.id, "My name is Aryan.");
  const markdown = exportTranscript(engine.store.getSession(session.id)!, engine.getFacts());
  assert.match(markdown, /^# Export me/m);
  assert.match(markdown, /## Remembered facts/);
  assert.match(markdown, /- name: Aryan/);
  assert.match(markdown, /\*\*You\*\*/);
  assert.match(markdown, /\*\*Assistant\*\*/);
});

test("send rejects unknown sessions and empty messages", async () => {
  const engine = makeEngine(tempStore());
  await assert.rejects(engine.sendAndCollect("nope1234", "hi"), /Session not found/);
  const session = engine.createSession();
  await assert.rejects(engine.sendAndCollect(session.id, "   "), /empty/);
});
