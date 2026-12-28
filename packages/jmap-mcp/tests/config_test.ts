import { assert, assertEquals, assertThrows } from "@std/assert";
import { connectJmap } from "@wyattjoh/jmap";
import { startFakeServer } from "../../jmap/tests/fake_server.ts";
import { type JmapEnvironment, parseJmapEnvironment } from "../src/config.ts";

const URL = "https://mail.example.test/.well-known/jmap";
const T = "dummy-token";
const U = "dummy-user";
const P = "dummy-pass";

type Expected = "bearer" | "basic" | "Conflicting" | "Missing credentials";

const combinations: ReadonlyArray<
  [
    token: string | undefined,
    username: string | undefined,
    password: string | undefined,
    expected: Expected,
  ]
> = [
  [T, undefined, undefined, "bearer"],
  [undefined, U, P, "basic"],
  [T, U, P, "Conflicting"],
  [T, U, undefined, "Conflicting"],
  [T, undefined, P, "Conflicting"],
  [undefined, undefined, P, "Missing credentials"],
  [undefined, U, undefined, "Missing credentials"],
  [undefined, undefined, undefined, "Missing credentials"],
  ["", U, P, "basic"],
  ["", undefined, P, "Missing credentials"],
  [T, "", undefined, "bearer"],
  [undefined, "", P, "Missing credentials"],
  [undefined, U, "", "Missing credentials"],
  [T, "", "", "bearer"],
];

for (const [token, username, password, expected] of combinations) {
  const env: JmapEnvironment = {
    JMAP_SESSION_URL: URL,
    JMAP_BEARER_TOKEN: token,
    JMAP_USERNAME: username,
    JMAP_PASSWORD: password,
    JMAP_ACCOUNT_ID: "",
  };
  const label = JSON.stringify([token, username, password]);

  Deno.test(`environment ${label} gives ${expected}`, () => {
    if (expected === "bearer") {
      assertEquals(parseJmapEnvironment(env), {
        sessionUrl: URL,
        bearerToken: T,
        accountId: undefined,
      });
    } else if (expected === "basic") {
      assertEquals(parseJmapEnvironment(env), {
        sessionUrl: URL,
        username: U,
        password: P,
        accountId: undefined,
      });
    } else {
      const error = assertThrows(
        () => parseJmapEnvironment(env),
        Error,
        expected,
      );
      for (const value of [T, U, P]) assert(!error.message.includes(value));
      assert(error.message.includes("JMAP_BEARER_TOKEN"));
      assertEquals(
        error.message.includes("--allow-env"),
        expected === "Missing credentials",
      );
    }
  });
}

Deno.test("an empty or unset session URL is rejected", () => {
  for (const url of [undefined, ""]) {
    assertThrows(
      () =>
        parseJmapEnvironment({ JMAP_SESSION_URL: url, JMAP_BEARER_TOKEN: T }),
      Error,
      "JMAP_SESSION_URL",
    );
  }
});

Deno.test("invalid characters are rejected without printing the value", () => {
  const cases: ReadonlyArray<[JmapEnvironment, string]> = [
    [
      { JMAP_USERNAME: "dummy:user", JMAP_PASSWORD: P },
      "JMAP_USERNAME must not contain a colon",
    ],
    [
      { JMAP_USERNAME: "dummy\tuser", JMAP_PASSWORD: P },
      "JMAP_USERNAME must not contain control characters",
    ],
    [
      { JMAP_USERNAME: U, JMAP_PASSWORD: "dummy\npass" },
      "JMAP_PASSWORD must not contain control characters",
    ],
    [
      { JMAP_BEARER_TOKEN: "dummy\r\ntoken" },
      "JMAP_BEARER_TOKEN must not contain control characters",
    ],
  ];

  for (const [env, message] of cases) {
    const error = assertThrows(
      () => parseJmapEnvironment({ JMAP_SESSION_URL: URL, ...env }),
      Error,
      message,
    );
    assert(!error.message.includes("dummy"));
  }
});

Deno.test("whitespace around a bearer token is dropped", () => {
  for (const suffix of ["\r\n", "\t", "\n "]) {
    assertEquals(
      parseJmapEnvironment({
        JMAP_SESSION_URL: URL,
        JMAP_BEARER_TOKEN: `${suffix}${T}`,
      }).bearerToken,
      T,
    );
    const config = parseJmapEnvironment({
      JMAP_SESSION_URL: URL,
      JMAP_BEARER_TOKEN: `${T}${suffix}`,
    });
    assertEquals(config.bearerToken, T);
  }
});

Deno.test("accountId reaches connectJmap in Basic mode", async () => {
  // base64("dummy-user:dummy-pass")
  await using server = startFakeServer({
    authorization: "Basic ZHVtbXktdXNlcjpkdW1teS1wYXNz",
  });

  const connection = await connectJmap(parseJmapEnvironment({
    JMAP_SESSION_URL: server.sessionUrl,
    JMAP_USERNAME: U,
    JMAP_PASSWORD: P,
    JMAP_ACCOUNT_ID: "account-2",
  }));

  assertEquals(connection.accountId, "account-2");
});

Deno.test("a colon in the password is accepted", () => {
  const config = parseJmapEnvironment({
    JMAP_SESSION_URL: URL,
    JMAP_USERNAME: U,
    JMAP_PASSWORD: "dummy:pass",
  });
  assertEquals(config.password, "dummy:pass");
});

Deno.test("JMAP_ALLOWED_API_ORIGIN reaches the settings in both modes", () => {
  const origin = "https://api.example.test";
  for (
    const credential of [
      { JMAP_BEARER_TOKEN: T },
      { JMAP_USERNAME: U, JMAP_PASSWORD: P },
    ]
  ) {
    const config = parseJmapEnvironment({
      JMAP_SESSION_URL: URL,
      JMAP_ALLOWED_API_ORIGIN: origin,
      ...credential,
    });
    assertEquals(config.allowedApiOrigin, origin);
  }
});

Deno.test("a bad JMAP_ALLOWED_API_ORIGIN is named but not quoted", () => {
  for (
    const origin of [
      "dummy",
      "ftp://dummy.test",
      "https://dummy.test/path",
      "https://dummy.test?",
      "https://dummy:login@dummy.test",
    ]
  ) {
    const error = assertThrows(
      () =>
        parseJmapEnvironment({
          JMAP_SESSION_URL: URL,
          JMAP_BEARER_TOKEN: T,
          JMAP_ALLOWED_API_ORIGIN: origin,
        }),
      Error,
      "JMAP_ALLOWED_API_ORIGIN must be one http or https origin",
    );
    assert(!error.message.includes("dummy.test"), error.message);
  }
});
