import { assert, assertEquals, assertRejects } from "@std/assert";
import {
  connectJmap,
  type ConnectJmapInput,
  getMailboxes,
  type JmapConnection,
  type JmapConnectionConfig,
} from "../mod.ts";
import { fakeSession, startFakeServer } from "./fake_server.ts";

const BEARER = "Bearer dummy-token";
// base64("user@example.com:dummy:pass")
const BASIC = "Basic dXNlckBleGFtcGxlLmNvbTpkdW1teTpwYXNz";

const bearer = (sessionUrl: string): ConnectJmapInput => ({
  sessionUrl,
  bearerToken: "dummy-token",
  accountId: undefined,
});

const basic = (sessionUrl: string): ConnectJmapInput => ({
  sessionUrl,
  username: "user@example.com",
  password: "dummy:pass",
  accountId: undefined,
});

const modes = [
  { mode: "bearer", config: bearer, header: BEARER },
  { mode: "Basic", config: basic, header: BASIC },
] as const;

for (const { mode, config, header } of modes) {
  Deno.test(`${mode} mode sends one session request and reuses the scheme`, async () => {
    await using server = startFakeServer({ authorization: header });

    const connection = await connectJmap(config(server.sessionUrl));
    assertEquals(server.requests, [
      { method: "GET", path: "/.well-known/jmap", authorization: header },
    ]);

    await getMailboxes(connection, {
      parentId: undefined,
      limit: 10,
      position: 0,
    });
    // getMailboxes makes a query request and then a get request.
    const call = { method: "POST", path: "/api", authorization: header };
    assertEquals(server.requests.slice(1), [call, call]);
  });
}

const unauthorizedBodies = {
  empty: () => new Response(null, { status: 401 }),
  text: () => new Response("Unauthorized", { status: 401 }),
  HTML: () =>
    new Response("<html>401</html>", {
      status: 401,
      headers: { "content-type": "text/html" },
    }),
};

for (const { mode, config, header } of modes) {
  for (const [body, unauthorized] of Object.entries(unauthorizedBodies)) {
    Deno.test(`${mode} mode rejects cleanly on a ${body} 401`, async () => {
      await using server = startFakeServer({
        authorization: "something else",
        unauthorized,
      });

      const error = await assertRejects(
        () => connectJmap(config(server.sessionUrl)),
        Error,
      );
      // Give an abandoned request time to reject, which would fail this test.
      await new Promise((resolve) => setTimeout(resolve, 50));

      for (
        const secret of ["dummy-token", "dummy:pass", header.split(" ")[1]!]
      ) {
        assert(!`${error.message}\n${error.stack}`.includes(secret));
      }
      assertEquals(server.requests.map((r) => r.authorization), [header]);
    });
  }
}

for (const suffix of ["\r\n", "\t", "\n "]) {
  Deno.test(`a bearer token ending in ${JSON.stringify(suffix)} is trimmed`, async () => {
    await using server = startFakeServer({ authorization: BEARER });

    await connectJmap({
      sessionUrl: server.sessionUrl,
      bearerToken: `dummy-token${suffix}`,
      accountId: undefined,
    });

    assertEquals(server.requests.map((r) => r.authorization), [BEARER]);
  });
}

Deno.test("Basic credentials are encoded as UTF-8", async () => {
  // base64 of the UTF-8 bytes of "jos\u{e9}:p\u{e4}ss\u{20ac}"
  const header = "Basic am9zw6k6cMOkc3Pigqw=";
  await using server = startFakeServer({ authorization: header });

  await connectJmap({
    sessionUrl: server.sessionUrl,
    username: "jos\u{e9}",
    password: "p\u{e4}ss\u{20ac}",
    accountId: undefined,
  });

  assertEquals(server.requests.map((r) => r.authorization), [header]);
});

Deno.test("an explicit accountId is used in Basic mode", async () => {
  await using server = startFakeServer({ authorization: BASIC });

  const connection = await connectJmap({
    ...basic(server.sessionUrl),
    accountId: "account-2",
  });

  assertEquals(connection.accountId, "account-2");
  assertEquals(connection.isReadOnly, true);
});

const SHAPE =
  "Provide either a non-empty bearerToken, or a non-empty username and password";

const rejected: ReadonlyArray<[string, Record<string, unknown>, string]> = [
  [
    "a colon in the username",
    { username: "dummy:user", password: "dummy-pass" },
    "JMAP username must not contain a colon",
  ],
  [
    "a control character in the username",
    { username: "dummy\nuser", password: "dummy-pass" },
    "JMAP username must not contain control characters",
  ],
  [
    "a control character in the password",
    { username: "dummy-user", password: "dummy\r\npass" },
    "JMAP password must not contain control characters",
  ],
  [
    "a control character in the token",
    { bearerToken: "dummy\r\ntoken" },
    "JMAP bearer token must not contain control characters",
  ],
  [
    "a token together with a password",
    { bearerToken: "dummy-token", password: "dummy-pass" },
    SHAPE,
  ],
  [
    "a username without a password",
    { username: "dummy-user" },
    SHAPE,
  ],
  ["a token together with a username and password", {
    bearerToken: "dummy-token",
    username: "dummy-user",
    password: "dummy-pass",
  }, SHAPE],
  ["no credential", {}, SHAPE],
  ["an empty token", { bearerToken: "" }, SHAPE],
  ["an empty username", { username: "", password: "dummy-pass" }, SHAPE],
  ["a null password", { username: "dummy-user", password: null }, SHAPE],
];

for (const [name, credentials, message] of rejected) {
  Deno.test(`connectJmap rejects ${name} before any request`, async () => {
    await using server = startFakeServer({ authorization: BASIC });

    const error = await assertRejects(
      () =>
        connectJmap({
          sessionUrl: server.sessionUrl,
          accountId: undefined,
          ...credentials,
        } as unknown as ConnectJmapInput),
      Error,
    );

    assertEquals(error.message, message);
    assertEquals(server.requests, []);
  });
}

// Serves a session for an https URL without needing a certificate.
const withSessionApiUrl = async (
  apiUrl: string,
  run: (requested: string[]) => Promise<void>,
) => {
  const original = globalThis.fetch;
  const requested: string[] = [];
  globalThis.fetch = (input) => {
    requested.push(input instanceof Request ? input.url : String(input));
    return Promise.resolve(Response.json(fakeSession(apiUrl)));
  };
  try {
    await run(requested);
  } finally {
    globalThis.fetch = original;
  }
};

const SECURE_URL = "https://mail.example.test/.well-known/jmap";

for (const { mode, config } of modes) {
  Deno.test(`${mode} mode refuses an http apiUrl from an https session`, async () => {
    await withSessionApiUrl(
      "http://mail.example.test/api",
      async (requested) => {
        await assertRejects(
          () => connectJmap(config(SECURE_URL)),
          Error,
          "names an http apiUrl",
        );
        assertEquals(requested, [SECURE_URL]);
      },
    );
  });
}

Deno.test("relative and https apiUrls are accepted from an https session", async () => {
  for (
    const apiUrl of [
      "/api",
      "//mail.example.test/api",
      "https://mail.example.test/api",
    ]
  ) {
    await withSessionApiUrl(apiUrl, async () => {
      await connectJmap(bearer(SECURE_URL));
    });
  }
});

const badUrls: ReadonlyArray<[string, string, string]> = [
  [
    "a username and password",
    "https://dummy-user:dummy-pass@mail.example.test/jmap",
    "JMAP session URL must not contain a username or password",
  ],
  [
    "a username",
    "https://dummy-user@mail.example.test/jmap",
    "JMAP session URL must not contain a username or password",
  ],
  [
    "an unparsable value",
    "https://dummy-user:dummy-pass@[bad",
    "JMAP session URL is not a valid URL",
  ],
];

for (const { mode, config } of modes) {
  for (const [name, url, message] of badUrls) {
    Deno.test(`${mode} mode rejects a session URL with ${name} before any request`, async () => {
      await withSessionApiUrl("/api", async (requested) => {
        const error = await assertRejects(
          () => connectJmap(config(url)),
          Error,
        );
        assertEquals(error.message, message);
        assertEquals(requested, []);
      });
    });
  }

  Deno.test(`${mode} mode rejects an unparsable apiUrl without quoting it`, async () => {
    await withSessionApiUrl("http://[dummy-bad", async (requested) => {
      const error = await assertRejects(
        () => connectJmap(config(SECURE_URL)),
        Error,
      );
      assertEquals(error.message, "JMAP session names an invalid apiUrl");
      assertEquals(requested, [SECURE_URL]);
    });
  });
}

// Compile-time checks: deno test type-checks this file.
interface ExtendedConfig extends JmapConnectionConfig {
  readonly label: string;
}

Deno.test("bearer config code keeps compiling and mixing does not", () => {
  const config: JmapConnectionConfig = {
    sessionUrl: SECURE_URL,
    bearerToken: "dummy-token",
    accountId: undefined,
  };
  const token: string = config.bearerToken;
  const { accountId: _, ...rest }: Omit<JmapConnectionConfig, never> = config;
  const extended: ExtendedConfig = { ...config, label: "dummy" };
  const _typeOnly = () => {
    connectJmap({ ...rest, bearerToken: token, accountId: undefined });
    connectJmap(extended);
    // @ts-expect-error A call holds one kind of credential.
    connectJmap({ ...config, username: "dummy-user", password: "dummy-pass" });
    // @ts-expect-error A call holds one kind of credential.
    connectJmap({ ...config, password: "dummy-pass" });
  };
});

for (const { mode, config, header } of modes) {
  Deno.test(`${mode} mode calls a relative apiUrl on the session's server`, async () => {
    await using server = startFakeServer({
      authorization: header,
      session: () => fakeSession("/api"),
    });

    const connection = await connectJmap(config(server.sessionUrl));
    await connection.client.api.Mailbox.get({
      accountId: connection.accountId,
      ids: null,
    });

    assertEquals(server.requests.slice(1), [
      { method: "POST", path: "/api", authorization: header },
    ]);
  });
}

// Answers every request, so that anything sent over https or http is recorded.
const withBlobSession = async (
  blobOrigin: string,
  run: (sent: Request[]) => Promise<void>,
) => {
  const original = globalThis.fetch;
  const sent: Request[] = [];
  globalThis.fetch = (input) => {
    sent.push(input as Request);
    return Promise.resolve(
      Response.json(fakeSession("https://mail.example.test/api", blobOrigin)),
    );
  };
  try {
    await run(sent);
  } finally {
    globalThis.fetch = original;
  }
};

const useBlobs = ({ client }: JmapConnection) => [
  () => client.blob.upload("x", { accountId: "account-1" }),
  () =>
    client.blob.download({
      accountId: "account-1",
      blobId: "b",
      name: "n",
      type: "text/plain",
    }),
];

for (const { mode, config, header } of modes) {
  Deno.test(`${mode} mode sends nothing to http blob URLs from an https session`, async () => {
    await withBlobSession("http://mail.example.test", async (sent) => {
      const connection = await connectJmap(config(SECURE_URL));

      for (const run of useBlobs(connection)) {
        await assertRejects(run, Error, "without TLS");
      }

      assertEquals(sent.map((r) => r.url), [SECURE_URL]);
    });
  });

  Deno.test(`${mode} mode sends blobs to another https origin`, async () => {
    await withBlobSession("https://blobs.example.test", async (sent) => {
      const connection = await connectJmap(config(SECURE_URL));

      for (const run of useBlobs(connection)) await run();

      assertEquals(
        sent.slice(1).map((r) => [
          new URL(r.url).origin,
          r.headers.get("authorization"),
        ]),
        [
          ["https://blobs.example.test", header],
          ["https://blobs.example.test", header],
        ],
      );
    });
  });
}

const OTHER_API = "https://api.example.test/api";

for (const { mode, config, header } of modes) {
  Deno.test(`${mode} mode refuses an apiUrl on another origin`, async () => {
    for (
      const [apiUrl, allowedApiOrigin] of [
        [OTHER_API, undefined],
        [OTHER_API, "https://other.example.test"],
        [OTHER_API, "http://api.example.test"],
        ["https://mail.example.test:8443/api", undefined],
      ] as const
    ) {
      await withSessionApiUrl(apiUrl, async (requested) => {
        const error = await assertRejects(
          () => connectJmap({ ...config(SECURE_URL), allowedApiOrigin }),
          Error,
        );
        assertEquals(
          error.message,
          `JMAP session names an apiUrl at ${
            new URL(apiUrl).origin
          }, which is not the session URL's origin; to allow it, set allowedApiOrigin to that origin`,
        );
        assertEquals(requested, [SECURE_URL]);
      });
    }
  });

  Deno.test(`${mode} mode calls an allowed apiUrl origin`, async () => {
    for (
      const allowedApiOrigin of [
        "https://api.example.test",
        "https://API.example.test:443/",
      ]
    ) {
      await using other = startFakeServer({ authorization: header });
      const origin = new URL(other.sessionUrl).origin;
      await using server = startFakeServer({
        authorization: header,
        session: () => fakeSession(`${origin}/api`),
      });
      await withSessionApiUrl(OTHER_API, async () => {
        await connectJmap({ ...config(SECURE_URL), allowedApiOrigin });
      });

      const connection = await connectJmap({
        ...config(server.sessionUrl),
        allowedApiOrigin: origin,
      });
      await connection.client.api.Mailbox.get({
        accountId: connection.accountId,
        ids: null,
      });

      assertEquals(other.requests, [
        { method: "POST", path: "/api", authorization: header },
      ]);
    }
  });

  Deno.test(`${mode} mode refuses http from https even when allowed`, async () => {
    await withSessionApiUrl("http://api.example.test/api", async () => {
      await assertRejects(
        () =>
          connectJmap({
            ...config(SECURE_URL),
            allowedApiOrigin: "http://api.example.test",
          }),
        Error,
        "names an http apiUrl",
      );
    });
  });

  Deno.test(`${mode} mode rejects a bad allowedApiOrigin before any request`, async () => {
    for (
      const allowedApiOrigin of [
        "",
        "dummy-value",
        "api.example.test",
        "ftp://api.example.test",
        "https://dummy-user@api.example.test",
        "https://dummy-user:dummy-pass@api.example.test",
        "https://api.example.test/dummy",
        "https://api.example.test?dummy",
        "https://api.example.test?",
        "https://api.example.test#dummy",
        "https://api.example.test#",
      ]
    ) {
      await withSessionApiUrl("/api", async (requested) => {
        const error = await assertRejects(
          () => connectJmap({ ...config(SECURE_URL), allowedApiOrigin }),
          Error,
        );
        assertEquals(
          error.message,
          "JMAP allowedApiOrigin must be one http or https origin, such as https://api.example.com",
          allowedApiOrigin,
        );
        assertEquals(requested, []);
      });
    }
  });
}

// Answers in place of fetch for an https session, recording each request.
// `fetch` sets a response's url to the one it ended on, after any redirect.
const withResponses = async (
  respond: (request: Request) => Response,
  run: (sent: Request[]) => Promise<void>,
) => {
  const original = globalThis.fetch;
  const sent: Request[] = [];
  globalThis.fetch = (input) => {
    const request = input as Request;
    sent.push(request);
    return Promise.resolve(respond(request));
  };
  try {
    await run(sent);
  } finally {
    globalThis.fetch = original;
  }
};

const endedOn = (url: string, response: Response): Response =>
  Object.defineProperty(response, "url", { value: url });

const session = () =>
  Response.json(
    fakeSession("https://mail.example.test/api", "https://mail.example.test"),
  );

const redirect = (status: number) =>
  new Response(null, {
    status,
    headers: { location: "http://mail.example.test/dummy-path" },
  });

const REDIRECTED = "server redirected the request";

for (const { mode, config } of modes) {
  for (const status of [301, 302, 303, 307, 308]) {
    Deno.test(`${mode} mode does not follow a ${status} on an API call or upload`, async () => {
      await withResponses(
        (request) => request.method === "GET" ? session() : redirect(status),
        async (sent) => {
          const connection = await connectJmap(config(SECURE_URL));

          for (
            const run of [
              () =>
                connection.client.api.Mailbox.get({
                  accountId: connection.accountId,
                  ids: null,
                }),
              useBlobs(connection)[0]!,
            ]
          ) {
            const error = await assertRejects(run, Error, REDIRECTED) as Error;
            assert(!error.message.includes("dummy-path"));
          }

          assertEquals(sent.map((r) => [r.method, r.redirect]), [
            ["GET", "follow"],
            ["POST", "manual"],
            ["POST", "manual"],
          ]);
        },
      );
    });
  }

  Deno.test(`${mode} mode refuses a session or blob redirected to http`, async () => {
    const insecure = "http://mail.example.test/dummy-path";

    await withResponses(
      () => endedOn(insecure, session()),
      async () => {
        await assertRejects(
          () => connectJmap(config(SECURE_URL)),
          Error,
          "redirected to an http URL",
        );
      },
    );
    await withResponses(
      (request) =>
        request.url === SECURE_URL
          ? session()
          : endedOn(insecure, new Response("dummy-blob")),
      async () => {
        const connection = await connectJmap(config(SECURE_URL));

        await assertRejects(
          useBlobs(connection)[1]!,
          Error,
          "redirected to an http URL",
        );
      },
    );
  });

  Deno.test(`${mode} mode accepts a session redirected to https`, async () => {
    await withResponses(
      () => endedOn("https://mail.example.test/jmap/session", session()),
      async () => {
        const connection = await connectJmap(config(SECURE_URL));

        assertEquals(connection.accountId, "account-1");
      },
    );
  });
}

Deno.test("an http session keeps following redirects", async () => {
  await withResponses(
    (request) => request.method === "GET" ? session() : redirect(307),
    async (sent) => {
      const connection = await connectJmap({
        ...bearer("http://mail.example.test/.well-known/jmap"),
        allowedApiOrigin: "https://mail.example.test",
      });

      await assertRejects(useBlobs(connection)[0]!, Error, "HTTP status 307");

      assertEquals(sent.map((r) => r.redirect), ["follow", "follow"]);
    },
  );
});
