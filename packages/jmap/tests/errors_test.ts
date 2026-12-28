import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "@std/assert";
import {
  connectJmap,
  type ConnectJmapInput,
  getThreads,
  type JmapConnection,
  searchEmails,
  sendEmail,
} from "../mod.ts";
import {
  fakeSession,
  type MethodCall,
  startFakeServer,
} from "./fake_server.ts";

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

const secretsFor = (mode: string): readonly string[] =>
  modes.find((candidate) => candidate.mode === mode)!.secrets;

const NOT_A_SESSION =
  "JMAP server did not return a session: expected capabilities, accounts and a string apiUrl";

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
      "JMAP server refused the session request with HTTP status 401",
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

    assertEquals(
      error.message,
      `JMAP request failed with HTTP status 400: ${error.type}: ${error.detail}`,
    );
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
      const error = await assertRejects(run, Error, "error sending request");
      assert(error.message.startsWith("JMAP request failed: "));
      assertClean(error, secrets);
    }
  });

  for (const status of [401, 403]) {
    Deno.test(`${mode} mode: a ${status} on the session is a refused session`, async () => {
      await using server = startFakeServer({
        authorization: "something else",
        unauthorized: () => Response.json({ echo: header }, { status }),
      });

      const error = await assertRejects(
        () => connectJmap(config(server.sessionUrl, credential)),
        Error,
      );

      assertEquals(
        error.message,
        `JMAP server refused the session request with HTTP status ${status}; check the credentials`,
      );
      assertClean(error, secrets);
    });
  }

  Deno.test(`${mode} mode: another session status names the session request`, async () => {
    await using server = startFakeServer({
      authorization: header,
      session: () => new Response(header, { status: 503 }),
    });

    const error = await assertRejects(
      () => connectJmap(config(server.sessionUrl, credential)),
      Error,
    );

    assertEquals(
      error.message,
      "JMAP session request failed with HTTP status 503",
    );
    assertClean(error, secrets);
  });

  Deno.test(`${mode} mode: a 200 body that is not a session is refused`, async () => {
    const session = fakeSession("https://mail.example.test/api");
    for (
      const body of [
        null,
        "text",
        [],
        {},
        { ...session, accounts: undefined },
        { ...session, accounts: null },
        { ...session, accounts: { "account-1": null } },
        { ...session, capabilities: undefined },
        { ...session, apiUrl: 1 },
      ]
    ) {
      await using server = startFakeServer({
        authorization: header,
        session: () => Response.json(body),
      });

      const error = await assertRejects(
        () => connectJmap(config(server.sessionUrl, credential)),
        Error,
      );

      assertEquals(error.message, NOT_A_SESSION, JSON.stringify(body));
    }
  });

  Deno.test(`${mode} mode: invalid JSON says so`, async () => {
    for (
      const options of [
        { session: () => new Response("<html>") },
        { api: () => new Response(`{ ${header}`) },
      ]
    ) {
      await using server = startFakeServer({
        authorization: header,
        ...options,
      });

      const error = await assertRejects(
        async () =>
          await query(
            await connectJmap(config(server.sessionUrl, credential)),
          ),
        Error,
      );

      assertEquals(error.message, "JMAP server sent an invalid JSON response");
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

for (const { mode, credential, header } of modes) {
  Deno.test(`${mode} mode: a problem type stands in for a missing detail`, async () => {
    await using server = startFakeServer({
      authorization: header,
      api: () => Response.json({ type: "urn:dummy" }, { status: 429 }),
    });
    const connection = await connectJmap(
      config(server.sessionUrl, credential),
    );

    await assertRejects(
      () => query(connection),
      Error,
      "JMAP request failed with HTTP status 429: urn:dummy",
    );
  });

  Deno.test(`${mode} mode: a method error without a type keeps its redacted JSON`, async () => {
    await using server = startFakeServer({
      authorization: header,
      api: ([call]) =>
        Response.json({
          methodResponses: [["error", { description: header }, call![2]]],
          sessionState: "state",
        }),
    });
    const connection = await connectJmap(
      config(server.sessionUrl, credential),
    );

    const error = await query(connection).then(
      () => assert(false, "expected a rejection"),
      (error: unknown) => error,
    );

    assertEquals(Object.keys(error as object), ["description"]);
    assertClean(error, secretsFor(mode));
  });

  Deno.test(`${mode} mode: blob and isolated call failures are sanitized`, async () => {
    await using server = startFakeServer({
      authorization: header,
      session: (origin) => fakeSession(`${origin}/api`, origin),
      api: () => new Response(header, { status: 500 }),
    });
    const connection = await connectJmap(
      config(server.sessionUrl, credential),
    );
    const { client } = connection;

    for (
      const run of [
        () => client.blob.upload("x", { accountId: "account-1" }),
        () =>
          client.blob.download({
            accountId: "account-1",
            blobId: "b",
            name: "n",
            type: "text/plain",
          }),
        () =>
          client.isolated((api) => api.Email.get({ accountId: "a", ids: [] })),
      ] as const
    ) {
      const error = await assertRejects(run, Error) as Error;
      assert(/^JMAP request failed with HTTP status \d+$/.test(error.message));
      assertClean(error, secretsFor(mode));
    }
  });
}

for (const { mode, credential, header } of modes) {
  Deno.test(`${mode} mode: an unrecognized method response stays out of the error`, async () => {
    for (
      const [response, message] of [
        [["Email/get", { list: ["private"] }], "unexpected method response"],
        [["error", null], "JMAP method call failed"],
        [["error", "private"], "JMAP method call failed"],
      ] as const
    ) {
      await using server = startFakeServer({
        authorization: header,
        api: ([call]) =>
          Response.json({
            methodResponses: [[...response, call![2]]],
            sessionState: "state",
          }),
      });
      const connection = await connectJmap(
        config(server.sessionUrl, credential),
      );

      const error = await assertRejects(
        () => query(connection),
        Error,
        message,
      );

      assert(!Deno.inspect(error).includes("private"));
    }
  });

  Deno.test(`${mode} mode: a cut off response keeps the reason`, async () => {
    await using server = startFakeServer({
      authorization: header,
      api: () =>
        new Response(
          new ReadableStream({
            start: (controller) => controller.error(new Error("dummy")),
          }),
        ),
    });
    const connection = await connectJmap(
      config(server.sessionUrl, credential),
    );

    const error = await assertRejects(() => query(connection), Error);

    assert(
      error.message.startsWith("JMAP request failed: Failed to read: "),
      error.message,
    );
  });
}

for (const { mode, credential, header } of modes) {
  Deno.test(`${mode} mode: a network error names only the origin of a URL`, async () => {
    const gone = startFakeServer({ authorization: header });
    const goneOrigin = new URL(gone.sessionUrl).origin;
    await gone[Symbol.asyncDispose]();
    await using server = startFakeServer({
      authorization: header,
      session: () =>
        fakeSession(`${goneOrigin}/dummy-path/api?key=dummy'query`),
    });
    const connection = await connectJmap({
      ...config(server.sessionUrl, credential),
      allowedApiOrigin: goneOrigin,
    });

    for (
      const run of [
        () =>
          connectJmap(
            config(`${gone.sessionUrl}?key=dummy-query`, credential),
          ),
        () => query(connection),
      ] as const
    ) {
      const error = await assertRejects(run, Error) as Error;

      assertStringIncludes(error.message, `(${goneOrigin}): `);
      assertStringIncludes(error.message, "Connection refused");
      const shown = Deno.inspect(error, { depth: 20 });
      for (
        const part of [
          "dummy-query",
          "dummy'query",
          "dummy%27query",
          "key=",
          "dummy-path",
          "well-known",
        ]
      ) {
        assert(!shown.includes(part), shown);
      }
    }
  });

  Deno.test(`${mode} mode: an unusable blob URL is not quoted`, async () => {
    for (
      const uploadUrl of [
        "http://[bad/dummy-path/{accountId}?key=dummy-query",
        "/dummy-path/{accountId}?key=dummy-query",
        "https://[bad\n/dummy-path/{accountId}?key=dummy-query",
      ]
    ) {
      await using server = startFakeServer({
        authorization: header,
        session: (origin) => ({ ...fakeSession(`${origin}/api`), uploadUrl }),
      });
      const { client } = await connectJmap(
        config(server.sessionUrl, credential),
      );

      const error = await assertRejects(
        () => client.blob.upload("x", { accountId: "account-1" }),
        Error,
      ) as Error;

      assertStringIncludes(error.message, "[url]");
      assert(!Deno.inspect(error).includes("dummy-"), error.message);
    }
  });
}
