import { assertEquals } from "@std/assert";
import type { JmapConnection } from "@wyattjoh/jmap";
import { registerEmailSubmissionTools } from "../../src/tools/submission.ts";
import { connectClient } from "./connect_client.ts";
import { startSubmissionServer } from "../../../jmap/tests/submission_server.ts";

const callTool = async (
  connection: JmapConnection,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> => {
  await using client = await connectClient((server) =>
    registerEmailSubmissionTools(server, connection)
  );
  const result = await client.callTool({ name, arguments: args });
  const [content] = result.content as [{ text: string }];
  return JSON.parse(content.text);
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
