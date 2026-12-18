import type { Fact, Session } from "./types";
import { describeFact } from "./memory";

/** Render one session as a clean markdown transcript. */
export function exportTranscript(session: Session, facts: Fact[] = []): string {
  const lines: string[] = [
    `# ${session.title}`,
    "",
    `- Session: \`${session.id}\``,
    `- Created: ${session.createdAt}`,
    `- Updated: ${session.updatedAt}`,
    `- Messages: ${session.messages.length}`,
    "",
  ];
  if (facts.length > 0) {
    lines.push("## Remembered facts", "");
    for (const fact of facts) lines.push(`- ${describeFact(fact)}`);
    lines.push("");
  }
  if (session.summary.trim().length > 0) {
    lines.push("## Long term summary", "", session.summary.trim(), "");
  }
  lines.push("## Conversation", "");
  for (const message of session.messages) {
    const who = message.role === "user" ? "You" : "Assistant";
    lines.push(`**${who}** (${message.ts})`, "", message.content, "");
  }
  return lines.join("\n");
}
