/**
 * A local JMAP server that checks Email and EmailSubmission creates the way RFC
 * 8621 sections 4.6 and 7.5 do, and answers notCreated when one is invalid.
 */
import { connectJmap } from "../mod.ts";

type JsonObject = Record<string, unknown>;
type MethodCall = [string, JsonObject, string];

export interface SubmissionServerOptions {
  readonly identities?: readonly JsonObject[] | undefined;
  readonly mailboxes?: readonly JsonObject[] | undefined;
  /** Emails that exist before the test, such as one to reply to. */
  readonly emails?: readonly JsonObject[] | undefined;
  /** Refuses every submission. */
  readonly refuseSubmission?: boolean | undefined;
  /** Refuses each email update, or fails its request with HTTP 500. */
  readonly failUpdate?: "refuse" | "http" | undefined;
}

export const IDENTITIES: readonly JsonObject[] = [
  { id: "identity-1", name: "Me", email: "me@example.test" },
  { id: "identity-2", name: "", email: "alias@example.test" },
];

export const MAILBOXES: readonly JsonObject[] = [
  { id: "mailbox-inbox", role: "inbox" },
  { id: "mailbox/drafts~1", role: "drafts" },
  { id: "mailbox/sent~1", role: "sent" },
];

const CAPABILITIES = {
  "urn:ietf:params:jmap:core": {},
  "urn:ietf:params:jmap:mail": {},
  "urn:ietf:params:jmap:submission": {},
};

const MESSAGE_ID = /^[^\s<>@]+@[^\s<>@]+$/;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isAddressList = (value: unknown): boolean =>
  Array.isArray(value) &&
  value.every((address) =>
    isObject(address) && typeof address.email === "string" &&
    address.email.includes("@") &&
    (address.name === undefined || address.name === null ||
      typeof address.name === "string")
  );

const isMessageIdList = (value: unknown): boolean =>
  Array.isArray(value) && value.length > 0 &&
  value.every((id) => typeof id === "string" && MESSAGE_ID.test(id));

const invalidEmailProperties = (
  email: JsonObject,
  mailboxes: readonly JsonObject[],
): string[] => {
  const mailboxIds = isObject(email.mailboxIds)
    ? Object.entries(email.mailboxIds)
    : [];
  const bodyValues = isObject(email.bodyValues) ? email.bodyValues : {};
  const named = new Set<string>();
  const invalidBody = (property: string, type: string): boolean => {
    const parts = email[property];
    if (parts === undefined) return false;
    if (!Array.isArray(parts) || parts.length !== 1) return true;
    const part = parts[0] as JsonObject;
    const partId = part.partId as string;
    named.add(partId);
    return part.type !== type || !Object.hasOwn(bodyValues, partId) ||
      part.charset !== undefined || part.size !== undefined;
  };

  const invalid = [
    ...(mailboxIds.length === 0 ||
        !mailboxIds.every(([id, value]) =>
          value === true && mailboxes.some((mailbox) => mailbox.id === id)
        )
      ? ["mailboxIds"]
      : []),
    ...["from", "to", "cc", "bcc"].filter((property) =>
      email[property] !== undefined && !isAddressList(email[property])
    ),
    ...["inReplyTo", "references"].filter((property) =>
      email[property] !== undefined && !isMessageIdList(email[property])
    ),
    ...(invalidBody("textBody", "text/plain") ? ["textBody"] : []),
    ...(invalidBody("htmlBody", "text/html") ? ["htmlBody"] : []),
  ];

  return Object.keys(bodyValues).every((partId) => named.has(partId))
    ? invalid
    : [...invalid, "bodyValues"];
};

const applyPatch = (target: JsonObject, patch: JsonObject): JsonObject =>
  Object.entries(patch).reduce((result, [path, value]) => {
    const [property, key] = path.split("/").map((segment) =>
      segment.replaceAll("~1", "/").replaceAll("~0", "~")
    ) as [string, string];
    const entries = { ...result[property] as JsonObject, [key]: value };
    if (value === null) delete entries[key];
    return { ...result, [property]: entries };
  }, target);

export const startSubmissionServer = async (
  options: SubmissionServerOptions = {},
) => {
  const identities = options.identities ?? IDENTITIES;
  const mailboxes = options.mailboxes ?? MAILBOXES;
  const emails = new Map<string, JsonObject>(
    (options.emails ?? []).map((email) => [email.id as string, email]),
  );
  const calls: MethodCall[] = [];
  const createdEmails: JsonObject[] = [];
  const submissions: JsonObject[] = [];

  const invalidProperties = (properties: readonly string[]) => ({
    type: "invalidProperties",
    properties,
  });

  const updateEmails = (update: Record<string, JsonObject>) => {
    const ids = Object.keys(update);
    if (options.failUpdate === "refuse") {
      return {
        notUpdated: Object.fromEntries(
          ids.map((id) => [id, {
            type: "forbidden",
            description: "raw server text",
          }]),
        ),
      };
    }
    ids.forEach((id) =>
      emails.set(id, applyPatch(emails.get(id) as JsonObject, update[id]!))
    );
    return { updated: Object.fromEntries(ids.map((id) => [id, null])) };
  };

  const setEmails = (args: JsonObject) => {
    if (args.update) {
      return updateEmails(args.update as Record<string, JsonObject>);
    }
    const results = Object.entries(args.create as Record<string, JsonObject>)
      .map(([creationId, email]) => {
        const invalid = invalidEmailProperties(email, mailboxes);
        if (invalid.length > 0) {
          return { creationId, error: invalidProperties(invalid) };
        }
        const id = `email-${createdEmails.length + 1}`;
        createdEmails.push(email);
        emails.set(id, { ...email, id });
        return { creationId, id };
      });

    return {
      created: Object.fromEntries(
        results.filter((r) => r.id).map((r) => [r.creationId, { id: r.id }]),
      ),
      notCreated: Object.fromEntries(
        results.filter((r) => r.error).map((r) => [r.creationId, r.error]),
      ),
    };
  };

  const setSubmissions = (args: JsonObject): JsonObject => {
    const created: Record<string, JsonObject> = {};
    const notCreated: Record<string, JsonObject> = {};

    Object.entries(args.create as Record<string, JsonObject>).forEach(
      ([creationId, submission]) => {
        const identity = identities.find((i) => i.id === submission.identityId);
        const email = emails.get(submission.emailId as string);
        const invalid = [
          ...(identity ? [] : ["identityId"]),
          ...(email ? [] : ["emailId"]),
        ];
        if (!identity || !email) {
          notCreated[creationId] = invalidProperties(invalid);
          return;
        }
        if (options.refuseSubmission) {
          notCreated[creationId] = { type: "forbiddenToSend" };
          return;
        }
        const from = email.from as readonly JsonObject[] | undefined;
        if (from?.[0]?.email !== identity.email) {
          notCreated[creationId] = { type: "forbiddenFrom" };
          return;
        }
        submissions.push(submission);
        created[creationId] = { id: `submission-${submissions.length}` };
      },
    );

    return { created, notCreated };
  };

  const get = (list: readonly JsonObject[], args: JsonObject) => {
    const ids = args.ids as readonly string[] | null | undefined;
    const properties = args.properties as readonly string[] | undefined;
    return {
      list: list.filter((item) => !ids || ids.includes(item.id as string))
        .map((item) =>
          properties
            ? Object.fromEntries(
              ["id", ...properties].map((key) => [key, item[key] ?? null]),
            )
            : item
        ),
      notFound: [],
      state: "state",
    };
  };

  const respond = ([method, args, callId]: MethodCall): MethodCall => {
    const results: Record<string, () => JsonObject> = {
      "Identity/get": () => get(identities, args),
      "Mailbox/get": () => get(mailboxes, args),
      "Email/get": () => get([...emails.values()], args),
      "Email/set": () => setEmails(args),
      "EmailSubmission/set": () => setSubmissions(args),
    };
    const result = results[method];
    return result
      ? [method, result(), callId]
      : ["error", { type: "unknownMethod" }, callId];
  };

  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    async (request) => {
      if (request.headers.get("authorization") !== "Bearer dummy-token") {
        return new Response(null, { status: 401 });
      }
      if (request.method === "POST") {
        const body = await request.json() as { methodCalls: MethodCall[] };
        calls.push(...body.methodCalls);
        const updates = body.methodCalls.some(([, args]) => args.update);
        if (options.failUpdate === "http" && updates) {
          return new Response("raw server text", { status: 500 });
        }
        return Response.json({
          methodResponses: body.methodCalls.map(respond),
          sessionState: "state",
        });
      }
      return Response.json({
        apiUrl: `${new URL(request.url).origin}/api`,
        capabilities: CAPABILITIES,
        accounts: {
          "account-1": {
            isReadOnly: false,
            accountCapabilities: CAPABILITIES,
          },
        },
        primaryAccounts: { "urn:ietf:params:jmap:mail": "account-1" },
      });
    },
  );

  return {
    connection: await connectJmap({
      sessionUrl: `http://127.0.0.1:${server.addr.port}/.well-known/jmap`,
      bearerToken: "dummy-token",
      accountId: undefined,
    }),
    calls,
    createdEmails,
    submissions,
    email: (id: string) => emails.get(id),
    [Symbol.asyncDispose]: () => server.shutdown(),
  };
};
