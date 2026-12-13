import { timingSafeEqual } from "crypto";
import { once } from "events";
import { createServer, type IncomingMessage, type Server } from "http";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

const HOST = "127.0.0.1";
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

function refusal(req: IncomingMessage, expected: Buffer): number | undefined {
  // A foreign Host is DNS rebinding; only browsers send Origin.
  if (!LOOPBACK_HOSTS.includes(req.headers.host?.replace(/:\d+$/, "") ?? "")) return 403;
  if (req.headers.origin !== undefined) return 403;
  const given = Buffer.from(req.headers.authorization ?? "");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return 401;
  if (req.url !== "/mcp") return 404;
  if (req.method !== "POST") return 405;
  return undefined;
}

export async function serveHttp(
  build: () => McpServer,
  port: number,
  token: string | undefined
): Promise<Server> {
  if (!token) throw new Error("MCP_HTTP_PORT is set but MCP_AUTH_TOKEN is not");
  const expected = Buffer.from(`Bearer ${token}`);

  const server = createServer(async (req, res) => {
    const status = refusal(req, expected);
    if (status) {
      res.writeHead(status, status === 405 ? { Allow: "POST" } : {}).end();
      return;
    }
    // Stateless: one server object holds one transport, so each request gets its own pair.
    // The transport reads the body itself, with no size limit, as stdio has none.
    try {
      const mcp = build();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      await mcp.connect(transport);
      await transport.handleRequest(req, res);
    } catch (err) {
      console.error(err);
      res.writeHead(500).end();
    }
  });

  server.listen(port, HOST);
  await once(server, "listening");
  return server;
}
