import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DemoProvider,
  OpenAICompatibleProvider,
  parseSseStream,
} from "../src/providers";
import type { PromptMessage } from "../src/types";

async function collect(gen: AsyncGenerator<string, void, unknown>): Promise<string> {
  let out = "";
  for await (const chunk of gen) out += chunk;
  return out;
}

test("demo provider answers from injected facts with zero keys", async () => {
  const prompt: PromptMessage[] = [
    {
      role: "system",
      content:
        "You are helpful.\n\nThings you remember about the user:\n- name: Aryan\n- likes: TypeScript",
    },
    { role: "user", content: "What do I like?" },
  ];
  const reply = await collect(new DemoProvider(0).stream(prompt));
  assert.match(reply, /TypeScript/);
  assert.match(reply, /Aryan/);
});

test("demo provider is honest when it knows nothing yet", async () => {
  const prompt: PromptMessage[] = [
    { role: "system", content: "You are helpful." },
    { role: "user", content: "What is my name?" },
  ];
  const reply = await collect(new DemoProvider(0).stream(prompt));
  assert.match(reply, /not told me your name/);
});

test("SSE parser extracts delta content and stops at DONE", async () => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const enc = new TextEncoder();
      controller.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"Hel"}}]}\n'));
      controller.enqueue(enc.encode(": keep alive\n"));
      controller.enqueue(
        enc.encode('data: {"choices":[{"delta":{"content":"lo"}}]}\ndata: [DONE]\n'),
      );
      controller.close();
    },
  });
  assert.equal(await collect(parseSseStream(body)), "Hello");
});

test("OpenAI compatible provider streams via injected fetch", async () => {
  let seenUrl = "";
  let seenAuth = "";
  const fakeFetch = (async (url: string, init: RequestInit) => {
    seenUrl = url;
    seenAuth = (init.headers as Record<string, string>)["Authorization"] ?? "";
    const payload =
      'data: {"choices":[{"delta":{"content":"Hi "}}]}\n' +
      'data: {"choices":[{"delta":{"content":"there"}}]}\n' +
      "data: [DONE]\n";
    return new Response(payload, { status: 200 });
  }) as typeof fetch;

  const provider = new OpenAICompatibleProvider({
    apiKey: "test-key",
    baseUrl: "https://example.test/v1/",
    model: "test-model",
    fetchFn: fakeFetch,
  });
  const reply = await collect(provider.stream([{ role: "user", content: "hi" }]));
  assert.equal(reply, "Hi there");
  assert.equal(seenUrl, "https://example.test/v1/chat/completions");
  assert.equal(seenAuth, "Bearer test-key");
});

test("OpenAI compatible provider fails clearly without a key", async () => {
  const provider = new OpenAICompatibleProvider({ apiKey: "" });
  await assert.rejects(
    collect(provider.stream([{ role: "user", content: "hi" }])),
    /No API key/,
  );
});
