import { assertEquals, assertRejects } from "@std/assert";
import {
  replyToEmail,
  type ReplyToEmailInput,
  sendEmail,
  type SendEmailInput,
} from "../mod.ts";
import { MAILBOXES, startSubmissionServer } from "./submission_server.ts";

const message: SendEmailInput = {
  to: [{ email: "recipient@example.test" }],
  cc: undefined,
  bcc: undefined,
  subject: "Hello",
  textBody: "Body",
  htmlBody: undefined,
  identityId: undefined,
};

const reply: ReplyToEmailInput = {
  emailId: "original",
  replyAll: false,
  subject: undefined,
  textBody: "Reply",
  htmlBody: undefined,
  identityId: undefined,
};

const original = {
  id: "original",
  subject: "Question",
  from: [{ name: "Sender", email: "sender@example.test" }],
  to: [{ name: null, email: "me@example.test" }],
  cc: [{ name: null, email: "other@example.test" }],
  messageId: ["original@example.test"],
  inReplyTo: ["parent@example.test"],
  references: ["root@example.test", "parent@example.test"],
};

const bodyValue = (value: string) => ({
  value,
  isTruncated: false,
  isEncodingProblem: false,
});

Deno.test("the fake server rejects drafts in the old shape", async () => {
  await using server = await startSubmissionServer();
  const { api } = server.connection.client;

  const emails = await api.Email.set({
    accountId: "account-1",
    create: {
      old: {
        from: [{ email: "identity-1" }],
        to: [{ email: "recipient@example.test" }],
        inReplyTo: ["email-9"],
        bodyValues: { text: bodyValue("Body") },
      } as never,
    },
  });
  assertEquals(emails.notCreated?.old, {
    type: "invalidProperties",
    properties: ["mailboxIds", "from", "inReplyTo", "bodyValues"],
  } as never);

  const submissions = await api.EmailSubmission.set({
    accountId: "account-1",
    create: { old: { emailId: "missing" } as never },
  });
  assertEquals(submissions.notCreated?.old, {
    type: "invalidProperties",
    properties: ["identityId", "emailId"],
  } as never);
});

for (
  const [name, textBody, htmlBody] of [
    ["text only", "Body", undefined],
    ["HTML only", undefined, "<p>Body</p>"],
    ["text and HTML", "Body", "<p>Body</p>"],
  ] as const
) {
  Deno.test(`sendEmail builds a valid draft with ${name}`, async () => {
    await using server = await startSubmissionServer();

    const result = await sendEmail(server.connection, {
      ...message,
      textBody,
      htmlBody,
    });

    assertEquals(result, {
      emailId: "email-1",
      submissionId: "submission-1",
      sent: true,
    });
    assertEquals(server.createdEmails, [{
      mailboxIds: { "mailbox/drafts~1": true },
      from: [{ name: "Me", email: "me@example.test" }],
      to: [{ email: "recipient@example.test" }],
      subject: "Hello",
      keywords: { "$draft": true },
      attachments: [],
      ...(textBody && {
        textBody: [{ partId: "text", type: "text/plain" }],
      }),
      ...(htmlBody && {
        htmlBody: [{ partId: "html", type: "text/html" }],
      }),
      bodyValues: {
        ...(textBody && { text: bodyValue(textBody) }),
        ...(htmlBody && { html: bodyValue(htmlBody) }),
      },
    }]);
    assertEquals(server.submissions, [{
      emailId: "email-1",
      identityId: "identity-1",
    }]);
  });
}

Deno.test("sendEmail sends from the requested identity", async () => {
  await using server = await startSubmissionServer();

  const result = await sendEmail(server.connection, {
    ...message,
    identityId: "identity-2",
  });

  assertEquals(result.sent, true);
  assertEquals(server.createdEmails[0]?.from, [
    { name: null, email: "alias@example.test" },
  ]);
  assertEquals(server.submissions[0]?.identityId, "identity-2");
});

for (
  const [name, options, identityId, error] of [
    [
      "an unknown identity",
      {},
      "identity-9",
      "Identity not found: identity-9",
    ],
    [
      "no identity",
      { identities: [] },
      undefined,
      "No sending identity is available",
    ],
    [
      "no drafts mailbox",
      { mailboxes: [{ id: "inbox", role: "inbox" }] },
      undefined,
      "No mailbox with the drafts role",
    ],
  ] as const
) {
  Deno.test(`sendEmail creates nothing with ${name}`, async () => {
    await using server = await startSubmissionServer(options);

    await assertRejects(
      () => sendEmail(server.connection, { ...message, identityId }),
      Error,
      error,
    );

    assertEquals(
      server.calls.filter(([method]) => method.endsWith("/set")),
      [],
    );
  });
}

Deno.test("a sent message leaves drafts for the sent mailbox", async () => {
  await using server = await startSubmissionServer();

  const { emailId } = await sendEmail(server.connection, message);

  assertEquals(server.email(emailId)?.mailboxIds, { "mailbox/sent~1": true });
  assertEquals(server.email(emailId)?.keywords, {});
});

Deno.test("without a sent mailbox a sent message only stops being a draft", async () => {
  await using server = await startSubmissionServer({
    mailboxes: MAILBOXES.filter((mailbox) => mailbox.role !== "sent"),
  });

  const { emailId, sent } = await sendEmail(server.connection, message);

  assertEquals(sent, true);
  assertEquals(server.email(emailId)?.mailboxIds, {
    "mailbox/drafts~1": true,
  });
  assertEquals(server.email(emailId)?.keywords, {});
});

for (
  const [name, headers, inReplyTo, references] of [
    [
      "extends the original's references",
      {},
      ["original@example.test"],
      ["root@example.test", "parent@example.test", "original@example.test"],
    ],
    [
      "falls back to a single In-Reply-To",
      { references: null },
      ["original@example.test"],
      ["parent@example.test", "original@example.test"],
    ],
    [
      "treats empty references as missing",
      { references: [] },
      ["original@example.test"],
      ["parent@example.test", "original@example.test"],
    ],
    [
      "ignores an In-Reply-To with several IDs",
      { references: null, inReplyTo: ["a@example.test", "b@example.test"] },
      ["original@example.test"],
      ["original@example.test"],
    ],
    [
      "starts references from the Message-ID",
      { references: null, inReplyTo: null },
      ["original@example.test"],
      ["original@example.test"],
    ],
    [
      "has no threading headers without a Message-ID",
      { messageId: null },
      undefined,
      undefined,
    ],
  ] as const
) {
  Deno.test(`replyToEmail ${name}`, async () => {
    await using server = await startSubmissionServer({
      emails: [{ ...original, ...headers }],
    });

    const result = await replyToEmail(server.connection, reply);

    assertEquals(result.sent, true);
    assertEquals(server.createdEmails[0]?.inReplyTo, inReplyTo);
    assertEquals(server.createdEmails[0]?.references, references);
  });
}

Deno.test("replyToEmail builds a valid reply-all draft", async () => {
  await using server = await startSubmissionServer({ emails: [original] });

  const result = await replyToEmail(server.connection, {
    ...reply,
    replyAll: true,
    htmlBody: "<p>Reply</p>",
    identityId: "identity-1",
  });

  assertEquals(result, {
    emailId: "email-1",
    submissionId: "submission-1",
    sent: true,
    replyAll: true,
  });
  assertEquals(server.createdEmails[0]?.to, original.from);
  assertEquals(server.createdEmails[0]?.cc, [...original.to, ...original.cc]);
  assertEquals(server.createdEmails[0]?.subject, "Re: Question");
  assertEquals(server.email("email-1")?.mailboxIds, {
    "mailbox/sent~1": true,
  });
});
