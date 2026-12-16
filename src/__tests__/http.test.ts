import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { request, type IncomingHttpHeaders, type Server } from "http";
import type { AddressInfo } from "net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { useEmptyConfig } from "./registered-server.js";

const TOKEN = "test-token-0123456789";
function initialize(clientName = "t"): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: clientName, version: "0" } },
  });
}

let buildServer: () => McpServer;
let serveHttp: typeof import("../http.js").serveHttp;
let server: Server;
let url: URL;

beforeAll(async () => {
  useEmptyConfig();
  ({ buildServer } = await import("../server.js"));
  ({ serveHttp } = await import("../http.js"));
  server = await serveHttp(buildServer, 0, TOKEN);
  url = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`);
});

afterAll(() => {
  server.closeAllConnections();
  return new Promise<void>((resolve) => server.close(() => resolve()));
});

interface Sent {
  status: number;
  headers: IncomingHttpHeaders;
}

function send(
  method: string,
  headers: Record<string, string>,
  { body = initialize(), at = url }: { body?: string; at?: URL } = {}
): Promise<Sent> {
  return new Promise((resolve, reject) => {
    const req = request(
      at,
      {
        method,
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...headers,
        },
      },
      (res) => {
        res.resume();
        resolve({ status: res.statusCode!, headers: res.headers });
      }
    );
    req.on("error", reject);
    req.end(method === "POST" ? body : undefined);
  });
}

const auth = { authorization: `Bearer ${TOKEN}` };

describe("serveHttp", () => {
  it("refuses to start without a token", async () => {
    await expect(serveHttp(buildServer, 0, undefined)).rejects.toThrow(/MCP_AUTH_TOKEN/);
    await expect(serveHttp(buildServer, 0, "")).rejects.toThrow(/MCP_AUTH_TOKEN/);
  });

  it("fails to start when the port is taken", async () => {
    const port = (server.address() as AddressInfo).port;
    await expect(serveHttp(buildServer, port, TOKEN)).rejects.toThrow(/EADDRINUSE/);
  });

  it("listens on the loopback address only", () => {
    expect((server.address() as AddressInfo).address).toBe("127.0.0.1");
  });

  it("rejects a missing or wrong token", async () => {
    expect((await send("POST", {})).status).toBe(401);
    expect((await send("POST", { authorization: `Bearer ${"x".repeat(TOKEN.length)}` })).status).toBe(401);
  });

  it("rejects a non-loopback Host header", async () => {
    expect((await send("POST", { ...auth, host: "evil.example" })).status).toBe(403);
  });

  it("rejects a request carrying an Origin header, as browsers send", async () => {
    expect((await send("POST", { ...auth, origin: "https://example.org" })).status).toBe(403);
  });

  it("accepts a request larger than 100 KiB, as stdio does", async () => {
    expect((await send("POST", auth, { body: initialize("x".repeat(200_000)) })).status).toBe(200);
  });

  it("answers 404 off the /mcp path", async () => {
    expect((await send("POST", auth, { at: new URL("/other", url) })).status).toBe(404);
  });

  it("answers GET with 405, as a server without a notification stream", async () => {
    const { status, headers } = await send("GET", auth);
    expect(status).toBe(405);
    expect(headers.allow).toBe("POST");
  });

  it("answers 500 to a failing request and keeps serving", async () => {
    const failing = await serveHttp(() => { throw new Error("boom"); }, 0, TOKEN);
    const at = new URL(`http://127.0.0.1:${(failing.address() as AddressInfo).port}/mcp`);
    try {
      expect((await send("POST", auth, { at })).status).toBe(500);
      expect((await send("POST", auth, { at })).status).toBe(500);
    } finally {
      failing.closeAllConnections();
      failing.close();
    }
  });

  it("serves the tools to repeated calls without a session", async () => {
    const transport = new StreamableHTTPClientTransport(url, { requestInit: { headers: auth } });
    const client = new Client({ name: "test", version: "0" });
    await client.connect(transport);

    const first = await client.listTools();
    const second = await client.listTools();

    expect(first.tools.map((t) => t.name)).toContain("search_context");
    expect(second.tools).toEqual(first.tools);
    expect(transport.sessionId).toBeUndefined();
    await client.close();
  });
});
