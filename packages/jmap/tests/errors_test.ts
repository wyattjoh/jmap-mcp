import { assert, assertEquals, assertRejects } from "@std/assert";
import {
  connectJmap,
  type ConnectJmapInput,
  getThreads,
  type JmapConnection,
  searchEmails,
  sendEmail,
} from "../mod.ts";
import { type MethodCall, startFakeServer } from "./fake_server.ts";

const modes = [
  {
    mode: "bearer",
    credential: { bearerToken: "dummy-token" },
    header: "Bearer dummy-token",
    secrets: ["dummy-token"],
  },
  {
    mode: "Basic",
    credential: { username: "user@example.com", password: "dummy:pass" },
    header: "Basic dXNlckBleGFtcGxlLmNvbTpkdW1teTpwYXNz",
    secrets: ["dummy:pass", "dXNlckBleGFtcGxlLmNvbTpkdW1teTpwYXNz"],
  },
] as const;

const assertClean = (error: unknown, secrets: readonly string[]) => {
  const shown = Deno.inspect(error, { depth: 20, strAbbreviateSize: 10000 });
  for (const secret of secrets) assert(!shown.includes(secret), shown);
  for (const property of ["request", "response", "responseData", "cause"]) {
    assert(!Object.hasOwn(error as object, property), shown);
  }
};

const config = (
  sessionUrl: string,
  credential: (typeof modes)[number]["credential"],
): ConnectJmapInput => ({
  sessionUrl,
  ...credential,
  accountId: undefined,
} as ConnectJmapInput);

const query = (connection: JmapConnection) =>
  searchEmails(connection, { filter: undefined, limit: 1, position: 0 });

for (const { mode, credential, header, secrets } of modes) {
  Deno.test(`${mode} mode: a refused session error holds no credential`, async () => {
    await using server = startFakeServer({
      authorization: "something else",
      unauthorized: () => new Response(header, { status: 401 }),
    });

    const error = await assertRejects(
      () => connectJmap(config(server.sessionUrl, credential)),
      Error,
      "JMAP request failed with HTTP status 401",
    );

    assertClean(error, secrets);
  });

  Deno.test(`${mode} mode: a failed API call keeps redacted problem details`, async () => {
    await using server = startFakeServer({
      authorization: header,
      api: () =>
        Response.json({
          type: "urn:ietf:params:jmap:error:limit",
          status: 400,
          detail: `refused ${header} ${secrets.join(" ")}`,
          echo: header,
        }, { status: 400 }),
    });
    const connection = await connectJmap(
      config(server.sessionUrl, credential),
    );

    const error = await assertRejects(
      () => query(connection),
      Error,
      "JMAP request failed with HTTP status 400",
    ) as Error & Record<string, unknown>;

    assertEquals(error.message, "JMAP request failed with HTTP status 400");
    assertEquals(error.type, "urn:ietf:params:jmap:error:limit");
    assertEquals(error.status, 400);
    assert(String(error.detail).startsWith("refused "));
    assertClean(error, secrets);
  });

  Deno.test(`${mode} mode: a non-problem error body stays out of the error`, async () => {
    await using server = startFakeServer({
      authorization: header,
      api: () => new Response("body text", { status: 500 }),
    });
    const connection = await connectJmap(
      config(server.sessionUrl, credential),
    );

    const error = await assertRejects(() => query(connection), Error);

    assertEquals(error.message, "JMAP request failed with HTTP status 500");
    assert(!Deno.inspect(error).includes("body text"));
    assertClean(error, secrets);
  });

  Deno.test(`${mode} mode: an unreachable server error holds no credential`, async () => {
    const server = startFakeServer({ authorization: header });
    const connection = await connectJmap(
      config(server.sessionUrl, credential),
    );
    await server[Symbol.asyncDispose]();

    for (
      const run of [
        () => query(connection),
        () => connectJmap(config(server.sessionUrl, credential)),
        () => connection.client.api.Email.get({ accountId: "a", ids: [] }),
        () => connection.client.blob.upload("x", { accountId: "account-1" }),
      ] as const
    ) {
      const error = await assertRejects(run);
      assertClean(error, secrets);
    }
  });

  Deno.test(`${mode} mode: a method error is a plain redacted object`, async () => {
    await using server = startFakeServer({
      authorization: header,
      api: ([call]) =>
        Response.json({
          methodResponses: [[
            "error",
            { type: "invalidArguments", description: `bad ${header}` },
            call![2],
          ]],
          sessionState: "state",
        }),
    });
    const connection = await connectJmap(
      config(server.sessionUrl, credential),
    );

    for (
      const run of [
        () => query(connection),
        () => connection.client.api.Email.get({ accountId: "a", ids: [] }),
      ] as const
    ) {
      const error = await run().then(
        () => assert(false, "expected a rejection"),
        (error: unknown) => error,
      );

      assert(!(error instanceof Error));
      assertEquals(Object.keys(error as object), ["type", "description"]);
      assertEquals((error as { type: string }).type, "invalidArguments");
      assertClean(error, secrets);
    }
  });
}

const respond = (calls: MethodCall[]) =>
  Response.json({
    methodResponses: calls.map(([method, args, id]) => [
      method,
      {
        list: {
          "Identity/get": [{ id: "i1", name: "Me", email: "me@example.test" }],
          "Mailbox/get": [{ id: "drafts", role: "drafts" }],
        }[method] ?? [],
        notFound: [],
        created: Object.fromEntries(
          Object.keys((args.create ?? {}) as object).map((
            key,
          ) => [key, { id: `created-${key}` }]),
        ),
      },
      id,
    ]),
    sessionState: "state",
  });

Deno.test("concurrent operations send separate requests", async () => {
  const batches: MethodCall[][] = [];
  await using server = startFakeServer({
    authorization: modes[0].header,
    api: (calls) => {
      batches.push(calls);
      return respond(calls);
    },
  });
  const connection = await connectJmap(
    config(server.sessionUrl, modes[0].credential),
  );
  const message = {
    to: [{ email: "recipient@example.test" }],
    cc: undefined,
    bcc: undefined,
    subject: "Hello",
    textBody: "Body",
    htmlBody: undefined,
    identityId: undefined,
  };

  const results = await Promise.all([
    sendEmail(connection, message),
    sendEmail(connection, message),
    getThreads(connection, { ids: ["t1"] }),
  ]);

  assertEquals(results[0].sent, true);
  assertEquals(results[1].sent, true);
  assertEquals(batches.map((calls) => calls.length), Array(11).fill(1));
});
