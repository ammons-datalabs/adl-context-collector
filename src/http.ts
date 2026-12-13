import { timingSafeEqual } from "crypto";
import type { IncomingMessage, Server, ServerResponse } from "http";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { createMcpExpressApp } from "@modelcontextprotocol/sdk/server/express.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

const HOST = "127.0.0.1";

export async function serveHttp(
  build: () => McpServer,
  port: number,
  token: string | undefined
): Promise<Server> {
  if (!token) throw new Error("MCP_HTTP_PORT is set but MCP_AUTH_TOKEN is not");
  const expected = Buffer.from(`Bearer ${token}`);

  const app = createMcpExpressApp({ host: HOST });
  app.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const given = Buffer.from(req.headers.authorization ?? "");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      res.writeHead(401).end();
      return;
    }
    next();
  });

  // Stateless: one server object holds one transport, so each request gets its own pair.
  app.post("/mcp", async (req: IncomingMessage & { body?: unknown }, res: ServerResponse) => {
    const server = build();
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.all("/mcp", (_req: IncomingMessage, res: ServerResponse) => {
    res.writeHead(405, { Allow: "POST" }).end();
  });

  return new Promise((resolve, reject) => {
    const server: Server = app.listen(port, HOST, (err?: Error) =>
      err ? reject(err) : resolve(server)
    );
  });
}
