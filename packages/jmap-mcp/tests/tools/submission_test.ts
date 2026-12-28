import { assertEquals } from "@std/assert";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { JmapConnection } from "@wyattjoh/jmap";
import { registerEmailSubmissionTools } from "../../src/tools/submission.ts";
import { startSubmissionServer } from "../../../jmap/tests/submission_server.ts";

const callTool = async (
  connection: JmapConnection,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> => {
  const server = new McpServer({ name: "test", version: "0.0.1" });
  registerEmailSubmissionTools(server, connection);
  const client = new Client({ name: "test-client", version: "0.0.1" });
  const [clientTransport, serverTransport] = InMemoryTransport
    .createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const result = await client.callTool({ name, arguments: args });
    const [content] = result.content as [{ text: string }];
    return JSON.parse(content.text);
  } finally {
    await client.close();
    await server.close();
  }
};

Deno.test("send_email submits a valid draft", async () => {
  await using jmap = await startSubmissionServer();

  const result = await callTool(jmap.connection, "send_email", {
    to: [{ email: "recipient@example.test" }],
    subject: "Hello",
    textBody: "Body",
  });

  assertEquals(result, {
    emailId: "email-1",
    submissionId: "submission-1",
    sent: true,
  });
});

Deno.test("reply_to_email submits a valid draft", async () => {
  await using jmap = await startSubmissionServer({
    emails: [{
      id: "original",
      subject: "Question",
      from: [{ name: null, email: "sender@example.test" }],
      messageId: ["original@example.test"],
    }],
  });

  const result = await callTool(jmap.connection, "reply_to_email", {
    emailId: "original",
    htmlBody: "<p>Reply</p>",
  });

  assertEquals(result, {
    emailId: "email-1",
    submissionId: "submission-1",
    sent: true,
    replyAll: false,
  });
});

Deno.test("send_email reports a warning for a sent message", async () => {
  await using jmap = await startSubmissionServer({ failUpdate: "refuse" });

  const result = await callTool(jmap.connection, "send_email", {
    to: [{ email: "recipient@example.test" }],
    subject: "Hello",
    textBody: "Body",
  });

  assertEquals(result, {
    emailId: "email-1",
    submissionId: "submission-1",
    sent: true,
    warning:
      "The message was sent, but it may still be in Drafts. Do not send it again.",
  });
});
