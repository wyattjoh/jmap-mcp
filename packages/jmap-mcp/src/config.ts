import type { ConnectJmapInput } from "@wyattjoh/jmap";
import { z } from "zod";

/**
 * Environment variables that configure the JMAP connection. A variable that is
 * unset, empty, or not readable is treated the same way.
 */
export interface JmapEnvironment {
  readonly JMAP_SESSION_URL?: string | undefined;
  readonly JMAP_BEARER_TOKEN?: string | undefined;
  readonly JMAP_USERNAME?: string | undefined;
  readonly JMAP_PASSWORD?: string | undefined;
  readonly JMAP_ACCOUNT_ID?: string | undefined;
  readonly JMAP_ALLOWED_API_ORIGIN?: string | undefined;
}

const ALLOW_ENV_HINT =
  "If they are set, check that --allow-env lists each of them.";

const secret = (name: string) =>
  z.string().refine(
    (value) => !/\p{Cc}/u.test(value),
    `${name} must not contain control characters`,
  );

const sessionUrl = z.string().url().describe("JMAP server session URL");

// One http or https origin: anything beyond it, even an empty query, shows up in
// href.
const allowedOrigin = z.string().refine(
  (value) => {
    const url = globalThis.URL.parse(value);
    return url !== null && ["http:", "https:"].includes(url.protocol) &&
      url.href === `${url.origin}/`;
  },
  "JMAP_ALLOWED_API_ORIGIN must be one http or https origin, such as https://api.example.com",
);

const BearerSchema = z.object({
  sessionUrl,
  bearerToken: secret("JMAP_BEARER_TOKEN"),
});

const BasicSchema = z.object({
  sessionUrl,
  username: secret("JMAP_USERNAME").refine(
    (value) => !value.includes(":"),
    "JMAP_USERNAME must not contain a colon",
  ),
  password: secret("JMAP_PASSWORD"),
});

/**
 * Turns environment variables into connection settings, accepting exactly one of
 * a bearer token, or a username and password. Errors name variables and never
 * include their values.
 *
 * @param env Values read from the environment.
 * @returns Settings for `connectJmap`.
 */
export function parseJmapEnvironment(
  env: JmapEnvironment,
): ConnectJmapInput {
  const url = env.JMAP_SESSION_URL || undefined;
  // Whitespace around a token has no meaning in a header, so it is not an error.
  const bearerToken = env.JMAP_BEARER_TOKEN?.replace(
    /^[\t\n\r ]+|[\t\n\r ]+$/g,
    "",
  ) || undefined;
  const username = env.JMAP_USERNAME || undefined;
  const password = env.JMAP_PASSWORD || undefined;
  const accountId = env.JMAP_ACCOUNT_ID || undefined;
  const allowedApiOrigin = env.JMAP_ALLOWED_API_ORIGIN || undefined;
  const options = {
    accountId,
    ...(allowedApiOrigin !== undefined && {
      allowedApiOrigin: allowedOrigin.parse(allowedApiOrigin),
    }),
  };

  if (url === undefined) {
    throw new Error("Missing required environment variable: JMAP_SESSION_URL");
  }

  if (bearerToken !== undefined) {
    if (username !== undefined || password !== undefined) {
      throw new Error(
        "Conflicting credentials: set either JMAP_BEARER_TOKEN, or JMAP_USERNAME and JMAP_PASSWORD, not both",
      );
    }
    return {
      ...BearerSchema.parse({ sessionUrl: url, bearerToken }),
      ...options,
    };
  }

  if (username === undefined || password === undefined) {
    throw new Error(
      `Missing credentials: set either JMAP_BEARER_TOKEN, or both JMAP_USERNAME and JMAP_PASSWORD. ${ALLOW_ENV_HINT}`,
    );
  }

  return {
    ...BasicSchema.parse({ sessionUrl: url, username, password }),
    ...options,
  };
}
