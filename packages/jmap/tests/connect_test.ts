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

// Answers in place of fetch for an https session, recording each request.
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

type Run = (sent: Request[]) => Promise<void>;

// Serves a session for an https URL without needing a certificate.
const withSessionApiUrl = (apiUrl: string, run: Run) =>
  withResponses(() => Response.json(fakeSession(apiUrl)), run);

const SECURE_URL = "https://mail.example.test/.well-known/jmap";

for (const { mode, config } of modes) {
  Deno.test(`${mode} mode refuses an http apiUrl from an https session`, async () => {
    await withSessionApiUrl(
      "http://mail.example.test/api",
      async (sent) => {
        await assertRejects(
          () => connectJmap(config(SECURE_URL)),
          Error,
          "names an http apiUrl",
        );
        assertEquals(sent.map((r) => r.url), [SECURE_URL]);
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
      await withSessionApiUrl("/api", async (sent) => {
        const error = await assertRejects(
          () => connectJmap(config(url)),
          Error,
        );
        assertEquals(error.message, message);
        assertEquals(sent, []);
      });
    });
  }

  Deno.test(`${mode} mode rejects an unparsable apiUrl without quoting it`, async () => {
    await withSessionApiUrl("http://[dummy-bad", async (sent) => {
      const error = await assertRejects(
        () => connectJmap(config(SECURE_URL)),
        Error,
      );
      assertEquals(error.message, "JMAP session names an invalid apiUrl");
      assertEquals(sent.map((r) => r.url), [SECURE_URL]);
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
const withBlobSession = (blobOrigin: string, run: Run) =>
  withResponses(
    () =>
      Response.json(
        fakeSession("https://mail.example.test/api", blobOrigin),
      ),
    run,
  );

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
      await withSessionApiUrl(apiUrl, async (sent) => {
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
        assertEquals(sent.map((r) => r.url), [SECURE_URL]);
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
      await withSessionApiUrl("/api", async (sent) => {
        const error = await assertRejects(
          () => connectJmap({ ...config(SECURE_URL), allowedApiOrigin }),
          Error,
        );
        assertEquals(
          error.message,
          "JMAP allowedApiOrigin must be one http or https origin, such as https://api.example.com",
          allowedApiOrigin,
        );
        assertEquals(sent, []);
      });
    }
  });
}

const session = () =>
  Response.json(
    fakeSession("https://mail.example.test/api", "https://mail.example.test"),
  );

const redirect = (status: number, location?: string, body?: BodyInit) =>
  new Response(body ?? null, {
    status,
    headers: location === undefined ? {} : { location },
  });

const REDIRECTED = "server redirected the request";
const DOWNLOAD_URL =
  "https://mail.example.test/download/account-1/b/n?type=text%2Fplain";

type CheckGet = (
  get: () => Promise<unknown>,
  sent: Request[],
) => Promise<void>;

// Runs a redirected session request, and then a redirected download, from an
// https session. `respond` answers every request but the plain session one.
const redirectedGets = (
  respond: (request: Request) => Response,
  connect: (sessionUrl: string) => ConnectJmapInput,
) => [
  {
    start: SECURE_URL,
    run: async (
      check: CheckGet,
    ) => {
      await withResponses(
        respond,
        (sent) => check(() => connectJmap(connect(SECURE_URL)), sent),
      );
    },
  },
  {
    start: DOWNLOAD_URL,
    run: async (
      check: CheckGet,
    ) => {
      await withResponses(
        (request) => request.url === SECURE_URL ? session() : respond(request),
        async (sent) => {
          const connection = await connectJmap(connect(SECURE_URL));
          sent.length = 0;
          await check(useBlobs(connection)[1]!, sent);
        },
      );
    },
  },
];

const authorizations = (sent: Request[]) =>
  sent.map((r) => [r.url, r.headers.get("authorization")]);

for (const { mode, config, header } of modes) {
  for (const status of [301, 302, 303, 307, 308]) {
    Deno.test(`${mode} mode does not follow a ${status} on an API call or upload`, async () => {
      await withResponses(
        (request) =>
          request.method === "GET"
            ? session()
            : redirect(status, "https://mail.example.test/dummy-path"),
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
            ["GET", "manual"],
            ["POST", "manual"],
            ["POST", "manual"],
          ]);
        },
      );
    });

    Deno.test(`${mode} mode follows a ${status} on a session request or download`, async () => {
      const respond = (request: Request) =>
        request.url.endsWith("/moved") ? session() : redirect(status, "/moved");
      for (const { start, run } of redirectedGets(respond, config)) {
        await run(async (get, sent) => {
          await get();
          assertEquals(authorizations(sent), [
            [start, header],
            ["https://mail.example.test/moved", header],
          ]);
        });
      }
    });
  }

  Deno.test(`${mode} mode never requests an unsafe redirect step`, async () => {
    for (
      const [location, message] of [
        [
          "http://mail.example.test/dummy-path",
          "JMAP server redirected to an http URL; refusing to follow it from an https session",
        ],
        [
          "https://dummy-user:dummy-pass@mail.example.test/dummy-path",
          "JMAP server redirected to a URL with a username or password",
        ],
        [
          "//dummy-user@mail.example.test/dummy-path",
          "JMAP server redirected to a URL with a username or password",
        ],
        [
          "https://:dummy-pass@mail.example.test/dummy-path",
          "JMAP server redirected to a URL with a username or password",
        ],
        ["http://[dummy-path", "JMAP server redirected to an invalid URL"],
        [
          "ftp://mail.example.test/",
          "JMAP server redirected to an invalid URL",
        ],
        ["data:,dummy-path", "JMAP server redirected to an invalid URL"],
      ] as const
    ) {
      // The unsafe step is the second, and would itself lead back to https.
      const respond = (request: Request) => {
        if (request.url.endsWith("/end")) return session();
        return request.url.endsWith("/second")
          ? redirect(302, location)
          : redirect(
            302,
            request.url.includes("dummy")
              ? "https://mail.example.test/end"
              : "/second",
          );
      };
      for (const { start, run } of redirectedGets(respond, config)) {
        await run(async (get, sent) => {
          const error = await assertRejects(get, Error) as Error;
          assertEquals(error.message, message);
          assertEquals(error.cause, undefined);
          assertEquals(sent.map((r) => r.url), [
            start,
            "https://mail.example.test/second",
          ]);
        });
      }
    }
  });

  Deno.test(`${mode} mode drops the credential for the rest of a chain that leaves the origin`, async () => {
    const respond = (request: Request) => {
      if (request.url === "https://other.example.test/back") {
        return redirect(302, "https://mail.example.test/end");
      }
      return request.url.endsWith("/end")
        ? session()
        : redirect(302, "https://other.example.test/back");
    };
    for (const { start, run } of redirectedGets(respond, config)) {
      await run(async (get, sent) => {
        await get();
        assertEquals(authorizations(sent), [
          [start, header],
          ["https://other.example.test/back", null],
          ["https://mail.example.test/end", null],
        ]);
      });
    }
  });

  Deno.test(`${mode} mode sends servers no credential after a redirect to another origin`, async () => {
    await using home = startFakeServer({
      authorization: header,
      session: () => redirect(302, `${otherOrigin}/back`),
      unauthorized: () => Response.json(fakeSession("/api")),
    });
    await using other = startFakeServer({
      authorization: header,
      unauthorized: () => redirect(302, home.sessionUrl),
    });
    const otherOrigin = new URL(other.sessionUrl).origin;

    const connection = await connectJmap(config(home.sessionUrl));

    assertEquals(connection.accountId, "account-1");
    assertEquals(home.requests.map((r) => r.authorization), [header, null]);
    assertEquals(other.requests, [
      { method: "GET", path: "/back", authorization: null },
    ]);
  });

  Deno.test(`${mode} mode never requests a redirect with a login from an http session`, async () => {
    let step = 0;
    await using server = startFakeServer({
      authorization: header,
      session: (origin) =>
        // On the second step, so that `fetch` must not follow the first by itself.
        redirect(
          302,
          step++ === 0
            ? "/second"
            : `${origin.replace("//", "//evil:login@")}/end`,
        ),
    });

    await assertRejects(
      () => connectJmap(config(server.sessionUrl)),
      Error,
      "redirected to a URL with a username or password",
    );

    assertEquals(
      server.requests.map((r) => [r.path, r.authorization]),
      [["/.well-known/jmap", header], ["/second", header]],
    );
  });

  Deno.test(`${mode} mode sends servers no credential after a download is redirected to another origin`, async () => {
    await using home = startFakeServer({
      authorization: header,
      download: () => redirect(302, `${otherOrigin}/back`),
      unauthorized: () => new Response("dummy-blob"),
    });
    await using other = startFakeServer({
      authorization: header,
      unauthorized: () =>
        redirect(302, `${new URL(home.sessionUrl).origin}/end`),
    });
    const otherOrigin = new URL(other.sessionUrl).origin;
    const { client } = await connectJmap(config(home.sessionUrl));

    const response = await client.blob.download({
      accountId: "account-1",
      blobId: "b",
      name: "n",
      type: "text/plain",
    });

    assertEquals(await response.text(), "dummy-blob");
    assertEquals(home.requests.slice(1), [
      { method: "GET", path: "/download/account-1/b/n", authorization: header },
      { method: "GET", path: "/end", authorization: null },
    ]);
    assertEquals(other.requests, [
      { method: "GET", path: "/back", authorization: null },
    ]);
  });
}

Deno.test("a relative apiUrl is resolved against the configured session URL after a redirect", async () => {
  await withResponses(
    (request) => {
      if (request.method === "POST") {
        return Response.json({
          methodResponses: [["Mailbox/get", { list: [] }, "0"]],
          sessionState: "state",
        });
      }
      return request.url === SECURE_URL
        ? redirect(302, "https://other.example.test/jmap/session")
        : Response.json(fakeSession("/api"));
    },
    async (sent) => {
      const { client, accountId } = await connectJmap(bearer(SECURE_URL));
      await client.api.Mailbox.get({ accountId, ids: null }).catch(() => {});

      assertEquals(authorizations(sent.slice(2)), [
        ["https://mail.example.test/api", BEARER],
      ]);
    },
  );
});

Deno.test("a relative Location is resolved against the step that sent it", async () => {
  const respond = (request: Request) => {
    const { pathname, origin } = new URL(request.url);
    if (origin === "https://mail.example.test") {
      return redirect(302, "https://other.example.test/a/b");
    }
    return pathname === "/a/b" ? redirect(302, "c?d") : session();
  };
  for (const { run } of redirectedGets(respond, bearer)) {
    await run(async (get, sent) => {
      await get();
      assertEquals(sent.at(-1)!.url, "https://other.example.test/a/c?d");
    });
  }
});

Deno.test("a redirect without a Location is an HTTP error", async () => {
  for (const { run } of redirectedGets(() => redirect(302), bearer)) {
    await run(async (get, sent) => {
      await assertRejects(get, Error, "failed with HTTP status 302");
      assertEquals(sent.length, 1);
    });
  }
});

Deno.test("20 redirects are followed and no more", async () => {
  for (const steps of [20, 21]) {
    const respond = (request: Request) => {
      const step = Number(new URL(request.url).searchParams.get("step"));
      return step === steps
        ? session()
        : redirect(302, `/hop?step=${step + 1}`);
    };
    for (const { run } of redirectedGets(respond, bearer)) {
      await run(async (get, sent) => {
        if (steps === 20) await get();
        else await assertRejects(get, Error, "redirected more than 20 times");
        // Each step is checked only if `fetch` never follows one by itself.
        assertEquals(sent.map((r) => r.redirect), Array(21).fill("manual"));
      });
    }
  }
});

Deno.test("the body of every redirect response is closed", async () => {
  for (const last of ["/end", "http://mail.example.test/"]) {
    let open = 0;
    const respond = (request: Request) => {
      if (request.url.endsWith("/end")) return session();
      open++;
      const body = new ReadableStream({ cancel: () => void open-- });
      return redirect(
        302,
        request.url.endsWith("/second") ? last : "/second",
        body,
      );
    };
    for (const { run } of redirectedGets(respond, bearer)) {
      await run(async (get) => {
        await get().catch(() => {});
        assertEquals(open, 0);
      });
    }
  }
});

Deno.test("the body of a refused upload redirect is closed", async () => {
  let open = 1;
  await withResponses(
    (request) =>
      request.method === "GET" ? session() : redirect(
        307,
        "/moved",
        new ReadableStream({ cancel: () => void open-- }),
      ),
    async () => {
      const connection = await connectJmap(bearer(SECURE_URL));
      await assertRejects(useBlobs(connection)[0]!, Error, REDIRECTED);
      assertEquals(open, 0);
    },
  );
});

Deno.test("a redirected request keeps the library's abort signal", async () => {
  // The library's own controller is not reachable, so record those it makes.
  const original = globalThis.AbortController;
  const controllers: AbortController[] = [];
  globalThis.AbortController = class extends original {
    constructor() {
      super();
      controllers.push(this);
    }
  };
  try {
    await withResponses(
      (request) =>
        request.url === SECURE_URL ? redirect(302, "/moved") : session(),
      async (sent) => {
        await connectJmap(bearer(SECURE_URL));
        assertEquals(sent.map((r) => r.signal.aborted), [false, false]);
        for (const controller of controllers) controller.abort();
        assertEquals(sent.map((r) => r.signal.aborted), [true, true]);
      },
    );
  } finally {
    globalThis.AbortController = original;
  }
});

Deno.test("a failure after a redirect names only an origin and its reason", async () => {
  const respond = (request: Request) => {
    if (!request.url.endsWith("/dummy-path")) {
      return redirect(302, "/dummy-path");
    }
    throw new TypeError("fetch failed", {
      cause: new Error(`no route to ${request.url}: dummy-token`),
    });
  };
  for (const { run } of redirectedGets(respond, bearer)) {
    await run(async (get) => {
      const error = await assertRejects(get, Error) as Error;
      assertEquals(
        error.message,
        "JMAP request failed: fetch failed: no route to https://mail.example.test: [redacted]",
      );
      assertEquals(error.cause, undefined);
    });
  }
});

Deno.test("an http session follows a redirected upload as fetch does", async () => {
  const HTTP = "http://mail.example.test";
  for (
    const [status, location, method, body, authorization] of [
      [301, "/moved", "GET", "", BEARER],
      [302, "/moved", "GET", "", BEARER],
      [303, "/moved", "GET", "", BEARER],
      [307, "/moved", "POST", "x", BEARER],
      [308, "/moved", "POST", "x", BEARER],
      [307, "http://other.example.test/moved", "POST", "x", null],
    ] as const
  ) {
    await withResponses(
      (request) => {
        if (request.url.endsWith("/moved")) {
          return Response.json({ blobId: "b" });
        }
        return request.method === "GET"
          ? Response.json(fakeSession("/api", HTTP))
          : redirect(status, location);
      },
      async (sent) => {
        const connection = await connectJmap(
          bearer(`${HTTP}/.well-known/jmap`),
        );

        await useBlobs(connection)[0]!();

        const moved = sent[2]!;
        assertEquals([
          moved.url,
          moved.method,
          await moved.text(),
          moved.headers.get("authorization"),
          moved.headers.has("content-type"),
        ], [
          new URL(location, HTTP).href,
          method,
          body,
          authorization,
          method === "POST",
        ], `${status} ${location}`);
      },
    );
  }
});

Deno.test("an http session may be redirected to http", async () => {
  await withResponses(
    (request) =>
      request.url.endsWith("/end")
        ? Response.json(fakeSession("/api"))
        : redirect(302, "http://mail.example.test/end"),
    async (sent) => {
      await connectJmap(bearer("http://mail.example.test/.well-known/jmap"));
      assertEquals(sent.length, 2);
    },
  );
});
