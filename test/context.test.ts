import { test } from "node:test";
import assert from "node:assert/strict";
import { assembleContext } from "../src/context";
import { estimatePromptTokens, estimateTokens } from "../src/tokens";
import { extractFacts } from "../src/memory";
import type { Session } from "../src/types";

function makeSession(contents: string[], summary = "", summarizedUpTo = 0): Session {
  return {
    id: "test1234",
    title: "Test",
    createdAt: "2026-12-18T00:00:00.000Z",
    updatedAt: "2026-12-18T00:00:00.000Z",
    messages: contents.map((content, i) => ({
      id: `m${i}`,
      role: i % 2 === 0 ? ("user" as const) : ("assistant" as const),
      content,
      ts: "2026-12-18T00:00:00.000Z",
    })),
    summary,
    summarizedUpTo,
  };
}

test("token estimate grows with text and is zero for empty", () => {
  assert.equal(estimateTokens(""), 0);
  assert.ok(estimateTokens("hello world this is a longer sentence") > estimateTokens("hi"));
});

test("context order: system with facts and summary first, then window", () => {
  const session = makeSession(["one", "two", "three"], "Earlier they discussed travel.");
  const facts = extractFacts("My name is Aryan.");
  const prompt = assembleContext(session, facts, { windowSize: 12, tokenBudget: 4000 });
  assert.equal(prompt[0]!.role, "system");
  assert.match(prompt[0]!.content, /name: Aryan/);
  assert.match(prompt[0]!.content, /Summary of the earlier conversation/);
  assert.deepEqual(prompt.slice(1).map((m) => m.content), ["one", "two", "three"]);
});

test("window keeps only the most recent messages", () => {
  const session = makeSession(["a", "b", "c", "d", "e"]);
  const prompt = assembleContext(session, [], { windowSize: 2, tokenBudget: 4000 });
  assert.deepEqual(prompt.slice(1).map((m) => m.content), ["d", "e"]);
});

test("summarized messages are not repeated in the window", () => {
  const session = makeSession(["old one", "old two", "fresh"], "summary here", 2);
  const prompt = assembleContext(session, [], { windowSize: 12, tokenBudget: 4000 });
  assert.deepEqual(prompt.slice(1).map((m) => m.content), ["fresh"]);
});

test("token budget trims oldest window messages, keeps the newest", () => {
  const long = "word ".repeat(200).trim();
  const session = makeSession([long, long, long, "the newest question"]);
  const prompt = assembleContext(session, [], { windowSize: 12, tokenBudget: 300 });
  assert.ok(estimatePromptTokens(prompt) <= 300 + estimateTokens(long));
  assert.equal(prompt[prompt.length - 1]!.content, "the newest question");
  assert.ok(prompt.length < 5, "some old messages were trimmed");
});
