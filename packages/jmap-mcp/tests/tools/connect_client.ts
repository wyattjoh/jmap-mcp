import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

/**
 * An MCP client linked in memory to a server with the given registrations.
 * Disposing it closes both.
 */
export const connectClient = async (
  register: (server: McpServer) => void,
) => {
  const server = new McpServer({ name: "test", version: "0.0.1" });
  register(server);
  const client = new Client({ name: "test-client", version: "0.0.1" });
  const [clientTransport, serverTransport] = InMemoryTransport
    .createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return Object.assign(client, {
    [Symbol.asyncDispose]: async () => {
      await client.close();
      await server.close();
    },
  });
};
