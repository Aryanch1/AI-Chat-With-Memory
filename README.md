# AI Chat With Memory

Streaming AI chat that actually remembers the conversation. Sessions persist
on disk, long conversations fold into a summary instead of being forgotten,
and facts you mention (your name, where you live, what you like, your goal)
are extracted into long term memory and recalled in brand new sessions.

It runs with zero API keys: a built in offline demo provider answers from
the remembered facts, so the full memory loop works out of the box. Point it
at any OpenAI compatible API (OpenAI, Gemini's OpenAI compatible endpoint,
Groq, Ollama, and friends) and the same memory layer feeds a real model with
true token streaming over server sent events.

Built with TypeScript (strict) on Node. The only dependencies are dev time:
`typescript` and `@types/node`. Tests use the built in `node:test` runner.

## Why this exists

Most chat demos forget everything the moment the window closes, and most
"memory" demos just stuff the whole history into the prompt until it blows
the context window. This project shows the three layers a real assistant
needs, each one small enough to read in one sitting:

1. **Short term window** - the most recent messages, verbatim.
2. **Long term summary** - when history outgrows the window, older messages
   are folded into an extractive summary (real sentences, scored by keyword
   overlap, user sentences weighted higher) instead of being dropped.
3. **Fact memory** - high precision rule based extraction of name, location,
   likes, dislikes, preferences, favorites, job, goal, and explicit
   "remember that ..." notes. Facts are global across sessions, keyed so new
   information replaces old instead of contradicting it, and injected into
   every prompt.

On top of that: a token estimator and context budget that trims the oldest
window messages first (never the newest), an atomic JSON store (temp file
plus rename, so a crash cannot corrupt history), session list / resume /
delete, and markdown transcript export.

## Architecture

```mermaid
flowchart TD
    CLI[CLI: chat / sessions / memory / export] --> Engine[ChatEngine]
    Engine --> Extract[Fact extraction<br/>rule based patterns]
    Engine --> Context[Context assembly<br/>facts + summary + window<br/>inside token budget]
    Engine --> Summary[Extractive summarizer<br/>folds old messages]
    Engine --> Store[(JSON store<br/>atomic writes)]
    Context --> Provider{Provider}
    Provider --> Demo[Demo provider<br/>offline, answers from facts]
    Provider --> API[OpenAI compatible provider<br/>SSE streaming]
    Extract --> Store
    Summary --> Store
```

Prompt assembly order is fixed: system prompt, remembered facts, long term
summary, then the short term window. The budget trimmer only ever removes
the oldest window messages.

## Quick start

```bash
npm install
npm run demo     # scripted two session demo, no key needed
npm test         # build + full test suite
```

Chat from the CLI:

```bash
npm run build
node dist/src/cli.js chat --new "My name is Aryan and I like TypeScript."
node dist/src/cli.js chat --new "What is my name?"   # new session, still knows
node dist/src/cli.js chat                            # interactive, resumes latest
node dist/src/cli.js sessions                        # list sessions
node dist/src/cli.js sessions delete <id>
node dist/src/cli.js memory show                     # everything remembered
node dist/src/cli.js memory clear
node dist/src/cli.js export <session-id> chat.md     # markdown transcript
```

Data lives in `~/.ai-chat-with-memory/store.json` by default. Override with
`--data <path>` or the `AI_CHAT_HOME` environment variable.

## Use a real model

```bash
export AI_CHAT_API_KEY="your key"
export AI_CHAT_BASE_URL="https://api.openai.com/v1"   # any OpenAI compatible API
export AI_CHAT_MODEL="gpt-4o-mini"
node dist/src/cli.js chat
```

With a key set, replies stream token by token from the provider. Without
one, the offline demo provider is used automatically. The memory layer is
identical either way.

## Use it as a library

```ts
import { ChatEngine, ChatStore, providerFromEnv } from "ai-chat-with-memory";

const engine = new ChatEngine(new ChatStore(ChatStore.defaultPath()), providerFromEnv());
const session = engine.createSession();
for await (const chunk of engine.send(session.id, "My name is Aryan.")) {
  process.stdout.write(chunk);
}
console.log(engine.getFacts()); // [{ key: "name", value: "Aryan", ... }]
```

Engine options: `windowSize` (default 12), `summaryThreshold` (default 16),
`tokenBudget` (default 4000), `systemPrompt`.

## Demo output

Real output from `npm run demo` (store path shortened):

```text
=== Session 1: first conversation ===
You: Hi! My name is Aryan and I live in Glassboro, New Jersey.
Assistant: Got it, Aryan, saved to long term memory. I will still know that in a brand new session. Ask me "what do you remember about me?" any time to check.

You: I like building AI apps and I prefer TypeScript for backend work.
Assistant: Got it, Aryan, saved to long term memory. I will still know that in a brand new session. Ask me "what do you remember about me?" any time to check.

You: My goal is to become a strong AI engineer.
Assistant: Got it, Aryan, saved to long term memory. I will still know that in a brand new session. Ask me "what do you remember about me?" any time to check.

=== App closed. Reopened later, brand new session ===
You: Hello again!
Assistant: Hello, Aryan. Good to see you again. Last time you mentioned your goal is to become a strong AI engineer. How is that going?

You: What is my name?
Assistant: Of course, Aryan. Your name is Aryan. I remember it from our earlier conversation, even across sessions.

You: What do I like, and what is my goal?
Assistant: From memory, Aryan: you like building AI apps, and you prefer TypeScript for backend work, and your goal is to become a strong AI engineer.

=== Long term memory on disk ===
  - goal: become a strong AI engineer
  - likes: building AI apps
  - location: Glassboro, New Jersey
  - name: Aryan
  - preference: TypeScript for backend work

Sessions saved: 2
```

## Tests

25 tests, all passing, strict typecheck clean:

```text
ℹ tests 25
ℹ pass 25
ℹ fail 0
```

Coverage: fact extraction patterns (including not mistaking "I am happy" for
a name), fact merge rules, context assembly order, window slicing, token
budget trimming, summarization trigger on long history, persistence round
trip across reloads, cross session fact recall, streaming chunk integrity,
SSE parsing, the OpenAI compatible provider against an injected fetch, and
markdown export.

## Project layout

```text
src/
  types.ts      shared types (Message, Fact, Session, providers)
  memory.ts     rule based fact extraction and merging
  summary.ts    extractive long term summarization
  context.ts    prompt assembly with token budget trimming
  tokens.ts     dependency free token estimation
  store.ts      atomic JSON persistence for sessions and facts
  providers.ts  demo provider + OpenAI compatible SSE provider
  engine.ts     ChatEngine tying it all together
  export.ts     markdown transcript export
  cli.ts        command line interface
  index.ts      public library exports
test/           node:test suites
examples/       scripted demo
```

## Design notes and honest limits

- Fact extraction is rule based on purpose: transparent, testable, and it
  never invents a fact. It covers common phrasings, not every sentence a
  human can write. "Remember that ..." is the escape hatch for anything else.
- The summary is extractive, so it works offline and cannot hallucinate.
  With a real provider you could swap in an abstractive summary behind the
  same interface.
- Token counts are estimates (character and word based), good for budgeting,
  not billing.
- The store is a single JSON file: perfect for a personal assistant and easy
  to inspect. A multi user service would move sessions and facts into a
  database behind the same `ChatStore` shape.

## License

MIT License. Copyright (c) 2026 Aryanmouli Cherupalli.
