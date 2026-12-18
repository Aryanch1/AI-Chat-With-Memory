import { test } from "node:test";
import assert from "node:assert/strict";
import { extractFacts, mergeFacts } from "../src/memory";

function byKey(text: string): Map<string, string> {
  return new Map(extractFacts(text).map((f) => [f.key, f.value]));
}

test("extracts a name from 'my name is'", () => {
  assert.equal(byKey("Hi, my name is Aryan Cherupalli.").get("name"), "Aryan Cherupalli");
});

test("extracts a name from 'call me' and capitalised 'I am'", () => {
  assert.equal(byKey("Please call me Sam").get("name"), "Sam");
  assert.equal(byKey("I am Priya").get("name"), "Priya");
});

test("does not mistake states for names", () => {
  assert.equal(byKey("I am happy today").has("name"), false);
  assert.equal(byKey("I'm learning Rust").has("name"), false);
});

test("extracts location, likes, preference and goal together", () => {
  const facts = byKey(
    "I live in Glassboro, New Jersey. I like building AI apps. " +
      "I prefer TypeScript. My goal is to become an AI engineer.",
  );
  assert.equal(facts.get("location"), "Glassboro, New Jersey");
  assert.equal(facts.get("likes"), "building AI apps");
  assert.equal(facts.get("preference"), "TypeScript");
  assert.equal(facts.get("goal"), "become an AI engineer");
});

test("extracts favorites with a scoped key", () => {
  const facts = byKey("My favorite color is deep blue.");
  assert.equal(facts.get("favorite:color"), "deep blue");
});

test("extracts job, learning and explicit remember notes", () => {
  const facts = byKey(
    "I work as a backend developer. Remember that my dog is named Bruno.",
  );
  assert.equal(facts.get("job"), "backend developer");
  assert.equal(facts.get("note"), "my dog is named Bruno");
  assert.equal(byKey("I'm learning Kubernetes").get("learning"), "Kubernetes");
});

test("returns nothing for small talk", () => {
  assert.deepEqual(extractFacts("What is the weather like today?"), []);
});

test("merge replaces same key but appends likes", () => {
  const first = extractFacts("My name is Aryan. I like tea.");
  const second = extractFacts("Call me Ari. I like coffee. I like tea.");
  const merged = mergeFacts(first, second);
  const map = new Map(merged.map((f) => [f.key, f.value]));
  assert.equal(map.get("name"), "Ari");
  assert.equal(map.get("likes"), "tea, coffee");
});
