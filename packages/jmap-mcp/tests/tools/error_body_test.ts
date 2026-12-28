import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { connectJmap, type ConnectJmapInput } from "@wyattjoh/jmap";

import { startFakeServer } from "../../../jmap/tests/fake_server.ts";
import { registerEmailTools } from "../../src/tools/email.ts";
import { registerEmailSubmissionTools } from "../../src/tools/submission.ts";
import { connectClient } from "./connect_client.ts";

const modes = [
  {
    mode: "bearer",
    credential: { bearerToken: "dummy-token" },
    header: "Bearer dummy-token",
    decoded: "dummy-token",
    secrets: ["dummy-token"],
  },
  {
    mode: "Basic",
    credential: { username: "dummy-user", password: "dummy-pass" },
    // base64("dummy-user:dummy-pass")
    header: "Basic ZHVtbXktdXNlcjpkdW1teS1wYXNz",
    decoded: "dummy-user:dummy-pass",
    secrets: ["dummy-pass", "ZHVtbXktdXNlcjpkdW1teS1wYXNz"],
  },
] as const;

const tools = [
  { name: "search_emails", arguments: {} },
  {
    name: "send_email",
    arguments: {
      to: [{ email: "recipient@example.test" }],
      subject: "Hello",
      textBody: "Body",
    },
  },
] as const;

const callTool = async (
  input: ConnectJmapInput,
  call: (typeof tools)[number],
) => {
  const connection = await connectJmap(input);
  await using client = await connectClient((server) => {
    registerEmailTools(server, connection);
    registerEmailSubmissionTools(server, connection);
  });

  return JSON.stringify(await client.callTool({ ...call }));
};

for (const { mode, credential, header, decoded, secrets } of modes) {
  const echo = `refused ${header} (${decoded})`;
  const bodies = {
    text: () => new Response(echo, { status: 500 }),
    JSON: () => Response.json({ error: echo }, { status: 500 }),
    problem: () =>
      Response.json(
        { type: "urn:dummy", detail: echo, echo },
        { status: 500 },
      ),
  };

  for (const [kind, api] of Object.entries(bodies)) {
    for (const tool of tools) {
      Deno.test(`${mode} mode: ${tool.name} keeps a ${kind} error body clean`, async () => {
        await using server = startFakeServer({ authorization: header, api });

        const output = await callTool({
          sessionUrl: server.sessionUrl,
          accountId: undefined,
          ...credential,
        } as ConnectJmapInput, tool);

        assertStringIncludes(
          output,
          "JMAP request failed with HTTP status 500",
        );
        for (const secret of secrets) assert(!output.includes(secret), output);
        assertEquals(output.includes("refused "), kind === "problem", output);
      });
    }
  }
}
