import { assert, assertEquals, assertRejects } from "@std/assert";
import {
  connectJmap,
  type ConnectJmapInput,
  deleteEmails,
  markEmails,
  searchEmails,
  sendEmail,
} from "../mod.ts";
import {
  type FakeServerOptions,
  fakeSession,
  startFakeServer,
} from "./fake_server.ts";
import { startSubmissionServer } from "./submission_server.ts";

const TOKEN = "tk/Zq7+Core Secret=9x";
const PASSWORD = "p@ss:W0rd/é!";

const base64 = (text: string) =>
  btoa(
    Array.from(
      new TextEncoder().encode(text),
      (byte) => String.fromCharCode(byte),
    ).join(""),
  );

const ENCODED = base64(`user@example.com:${PASSWORD}`);

const modes = [
  {
    mode: "bearer",
    credential: { bearerToken: TOKEN },
    header: `Bearer ${TOKEN}`,
    secrets: [TOKEN],
  },
  {
    mode: "Basic",
    credential: { username: "user@example.com", password: PASSWORD },
    header: `Basic ${ENCODED}`,
    secrets: [PASSWORD, ENCODED],
  },
] as const;

const config = (
  sessionUrl: string,
  credential: object,
  extra: object = {},
): ConnectJmapInput => ({
  sessionUrl,
  accountId: undefined,
  ...credential,
  ...extra,
} as ConnectJmapInput);

const withLogin = (origin: string, login: string) =>
  origin.replace("//", `//${login}@`);

const QUERY = { filter: undefined, limit: 1, position: 0 };

const entities = (text: string, radix: 10 | 16) =>
  Array.from(
    text,
    (char) =>
      radix === 16
        ? `&#x${char.codePointAt(0)!.toString(16)};`
        : `&#${char.codePointAt(0)};`,
  ).join("");

const encodings: Record<string, (secret: string) => string> = {
  "percent": encodeURIComponent,
  "percent twice": (s) => encodeURIComponent(encodeURIComponent(s)),
  "lowercase percent": (s) => encodeURIComponent(s).toLowerCase(),
  "form": (s) => new URLSearchParams({ t: s }).toString(),
  "bad percent sequence": (s) => `%zz%ff ${encodeURIComponent(s)} %`,
  "JSON": (s) => JSON.stringify(s).replaceAll("/", "\\/"),
  "unicode escapes": (s) =>
    Array.from(
      s,
      (char) => "\\u" + char.charCodeAt(0).toString(16).padStart(4, "0"),
    ).join(""),
  "decimal entities": (s) => entities(s, 10),
  "hex entities": (s) => entities(s, 16),
  "named entities": (s) =>
    s.replaceAll("/", "&sol;").replaceAll("+", "&plus;")
      .replaceAll("=", "&equals;").replaceAll(":", "&colon;")
      .replaceAll("@", "&commat;").replaceAll(" ", "&nbsp;"),
  "lowercase": (s) => s.toLowerCase(),
  "uppercase": (s) => s.toUpperCase(),
  "spaced": (s) => Array.from(s).join(" "),
  "HTML twice": (s) =>
    entities(s, 10).replaceAll("&", "&amp;").replaceAll("&", "&amp;"),
  "entities without a semicolon": (s) => entities(s, 16).replaceAll(";", ""),
  "uppercase named entity": (s) => entities(s, 10).replaceAll("&", "&AMP;"),
  "base64url": (s) =>
    s.replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, ""),
  "no padding": (s) => s.replace(/=+$/, ""),
};

const problem = (body: object): FakeServerOptions["api"] => () =>
  Response.json(body, { status: 400 });

for (const { mode, credential, header, secrets } of modes) {
  Deno.test(`${mode} mode: a session apiUrl with a login is refused`, async () => {
    for (const login of ["evil:login", "evil", ":login"]) {
      await using server = startFakeServer({
        authorization: header,
        session: (origin) =>
          fakeSession(`${withLogin(origin, login)}/api`, origin),
      });

      const error = await assertRejects(
        () => connectJmap(config(server.sessionUrl, credential)),
        Error,
      ) as Error;

      assertEquals(
        error.message,
        "JMAP session names an apiUrl with a username or password",
      );
      assertEquals(server.requests.map((r) => r.authorization), [header]);
    }
  });

  Deno.test(`${mode} mode: a blob URL with a login is never requested`, async () => {
    await using server = startFakeServer({
      authorization: header,
      session: (origin) =>
        fakeSession(`${origin}/api`, withLogin(origin, "evil:login")),
    });
    const { client } = await connectJmap(
      config(server.sessionUrl, credential),
    );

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
      ] as const
    ) {
      await assertRejects(run, Error, "username or password");
    }

    assertEquals(server.requests.map((r) => r.authorization), [header]);
  });

  Deno.test(`${mode} mode: a server-supplied account ID is not named`, async () => {
    await using server = startFakeServer({
      authorization: header,
      session: (origin) => ({
        ...fakeSession(`${origin}/api`),
        primaryAccounts: { "urn:ietf:params:jmap:mail": header },
      }),
    });

    const error = await assertRejects(
      () => connectJmap(config(server.sessionUrl, credential)),
      Error,
    ) as Error;

    assertEquals(
      error.message,
      "JMAP account not found: the session names no usable primary mail account",
    );
    await assertRejects(
      () =>
        connectJmap(
          config(server.sessionUrl, credential, { accountId: "mine" }),
        ),
      Error,
      "JMAP account not found: mine",
    );
  });

  Deno.test(`${mode} mode: every encoded form of a secret is redacted`, async () => {
    // An encoding that leaves the secret as it was is replaced exactly.
    const forms = secrets.flatMap((secret) =>
      Object.entries(encodings).map(([name, encode]) => {
        const form = `refused ${encode(secret)}.`;
        const expected = form.includes(secret)
          ? form.replaceAll(secret, "[redacted]")
          : "[redacted]";
        return [name, form, expected] as const;
      })
    );
    let detail = "";
    await using server = startFakeServer({
      authorization: header,
      api: () => Response.json({ type: "urn:dummy", detail }, { status: 400 }),
    });
    const connection = await connectJmap(
      config(server.sessionUrl, credential),
    );

    for (const [name, form, expected] of forms) {
      detail = form;
      const error = await assertRejects(
        () => searchEmails(connection, QUERY),
        Error,
      ) as Error & { detail: string };

      assertEquals(error.detail, expected, name);
    }
  });

  Deno.test(`${mode} mode: problem details show type, detail and limit`, async () => {
    const [secret] = secrets;
    await using server = startFakeServer({
      authorization: header,
      api: problem({
        type: `urn:${secret}`,
        detail: `at ${secret}`,
        limit: `max ${secret}`,
      }),
    });
    const connection = await connectJmap(
      config(server.sessionUrl, credential),
    );

    const error = await assertRejects(
      () => searchEmails(connection, QUERY),
      Error,
    ) as Error & Record<string, unknown>;

    assertEquals(
      error.message,
      "JMAP request failed with HTTP status 400: urn:[redacted]: at [redacted] (limit: max [redacted])",
    );
    assertEquals(error.limit, "max [redacted]");
    assertEquals(error.type, "urn:[redacted]");
    assertEquals(error.detail, "at [redacted]");
  });

  Deno.test(`${mode} mode: a refused origin does not show a secret`, async () => {
    // A host is shown lowercased. The token and the encoded value survive that.
    const host = (secrets[1] ?? secrets[0]).replace(/[^a-z0-9]/gi, "")
      .toLowerCase();
    await using server = startFakeServer({
      authorization: header,
      session: () => fakeSession(`http://${host}.test/api`),
    });

    const error = await assertRejects(
      () => connectJmap(config(server.sessionUrl, credential)),
      Error,
    ) as Error & { apiOrigin: string };

    assert(!error.message.toLowerCase().includes(host), error.message);
    assertEquals(error.apiOrigin, "[redacted]");
  });

  Deno.test(`${mode} mode: rejected */set entries are redacted`, async () => {
    const [secret] = secrets;
    const rejected = {
      e1: { type: "forbidden", description: `no ${header}` },
      [secret]: { type: "forbidden" },
    };
    const redacted = {
      e1: {
        type: "forbidden",
        description: expectDescription(mode),
      },
      "[redacted]": { type: "forbidden" },
    };
    await using server = startFakeServer({
      authorization: header,
      api: (calls) =>
        Response.json({
          methodResponses: calls.map(([method, , callId]) => [
            method,
            method === "Email/get" ? { list: [{ id: secret }] } : {
              notCreated: rejected,
              notUpdated: rejected,
              notDestroyed: rejected,
            },
            callId,
          ]),
          sessionState: "state",
        }),
    });
    const connection = await connectJmap(
      config(server.sessionUrl, credential),
    );
    const { accountId, client } = connection;

    assertEquals(
      (await deleteEmails(connection, { ids: ["e1"] })).notDestroyed,
      redacted as never,
    );
    assertEquals(
      (await markEmails(connection, {
        ids: ["e1"],
        seen: true,
        flagged: undefined,
      })).notUpdated,
      redacted as never,
    );
    assertEquals(
      (await client.api.Mailbox.set({ accountId }) as { notCreated: unknown })
        .notCreated,
      redacted,
    );
    // Mail content is not touched.
    assertEquals(
      (await client.api.Email.get({ accountId, ids: ["e1"] })).list as unknown,
      [{ id: secret }],
    );
  });
}

function expectDescription(mode: "bearer" | "Basic") {
  return mode === "bearer" ? "no Bearer [redacted]" : "no Basic [redacted]";
}

Deno.test("a secret under 4 normalized characters is matched exactly only", async () => {
  await using server = startFakeServer({
    authorization: `Basic ${base64("user:a!b")}`,
    api: problem({ type: "urn:dummy", detail: "cab a!b" }),
  });
  const connection = await connectJmap(
    config(server.sessionUrl, { username: "user", password: "a!b" }),
  );

  const error = await assertRejects(
    () => searchEmails(connection, QUERY),
    Error,
  ) as Error & { detail: string };

  assertEquals(error.detail, "cab [redacted]");
});

Deno.test("a secret holding entity-like text is redacted when escaped", async () => {
  for (const token of ["Zq7&ltCoreSecret9x", "Zq7&lt;Core", "Zq7&#47;Core"]) {
    await using server = startFakeServer({
      authorization: `Bearer ${token}`,
      api: problem({
        type: "urn:dummy",
        detail: `got ${token.replaceAll("&", "&amp;")}`,
      }),
    });
    const connection = await connectJmap(
      config(server.sessionUrl, { bearerToken: token }),
    );

    const error = await assertRejects(
      () => searchEmails(connection, QUERY),
      Error,
    ) as Error & { detail: string };

    assertEquals(error.detail, "[redacted]", token);
  }
});

Deno.test("whitespace around a bearer token is dropped before use", async () => {
  await using server = startFakeServer({
    authorization: "Bearer dummy-token",
    api: problem({ type: "urn:dummy", detail: "token=dummy-token" }),
  });
  const connection = await connectJmap(
    config(server.sessionUrl, { bearerToken: " \t\r\ndummy-token \n" }),
  );

  const error = await assertRejects(
    () => searchEmails(connection, QUERY),
    Error,
  ) as Error & { detail: string };

  assertEquals(error.detail, "token=[redacted]");
});

Deno.test("a wildcard identity error names no ID", async () => {
  await using jmap = await startSubmissionServer({
    identities: [{ id: "server-id", name: "Any", email: "*@example.test" }],
  });
  const error = await assertRejects(
    () =>
      sendEmail(jmap.connection, {
        to: [{ email: "to@example.test" }],
        subject: "s",
        textBody: "b",
        cc: undefined,
        bcc: undefined,
        htmlBody: undefined,
        identityId: "server-id",
      }),
    Error,
  ) as Error;

  assertEquals(
    error.message,
    "The requested identity is a wildcard address and cannot be used as From",
  );
});
