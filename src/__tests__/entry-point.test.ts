import { describe, it, expect, beforeAll } from "vitest";
import { spawn } from "child_process";
import { once } from "events";
import { connect, createServer, type AddressInfo } from "net";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { useEmptyConfig } from "./registered-server.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../..");
const ARGS = ["--import", join(ROOT, "node_modules/tsx/dist/loader.mjs"), join(ROOT, "src/index.ts")];
const TOKEN = "test-token-0123456789";
const TOOLS = [
  "capture_thought",
  "context_stats",
  "ingest_document",
  "list_recent",
  "lookup_fact",
  "project_pulse",
  "save_fact",
  "search_context",
  "search_facts",
];

let env: Record<string, string>;

beforeAll(() => {
  useEmptyConfig();
  const { MCP_HTTP_PORT, MCP_AUTH_TOKEN, ...rest } = process.env;
  env = { ...(rest as Record<string, string>), DOTENV_CONFIG_PATH: "/dev/null" };
});

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  return port;
}

async function untilListening(port: number): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const socket = connect(port, "127.0.0.1");
    const ok = await new Promise<boolean>((resolve) => {
      socket.once("connect", () => resolve(true)).once("error", () => resolve(false));
    });
    socket.destroy();
    if (ok) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`nothing listening on ${port}`);
}

async function toolNames(client: Client): Promise<string[]> {
  const { tools } = await client.listTools();
  return tools.map((t) => t.name).sort();
}

describe("entry point", () => {
  it("serves the nine tools over stdio when MCP_HTTP_PORT is unset", async () => {
    const client = new Client({ name: "test", version: "0" });
    await client.connect(
      new StdioClientTransport({ command: process.execPath, args: ARGS, cwd: ROOT, env })
    );
    try {
      expect(await toolNames(client)).toEqual(TOOLS);
    } finally {
      await client.close();
    }
  }, 20_000);

  it("serves the nine tools over HTTP when MCP_HTTP_PORT is set", async () => {
    const port = await freePort();
    const child = spawn(process.execPath, ARGS, {
      cwd: ROOT,
      env: { ...env, MCP_HTTP_PORT: String(port), MCP_AUTH_TOKEN: TOKEN },
      stdio: "ignore",
    });
    try {
      await untilListening(port);
      const client = new Client({ name: "test", version: "0" });
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`), {
          requestInit: { headers: { authorization: `Bearer ${TOKEN}` } },
        })
      );
      expect(await toolNames(client)).toEqual(TOOLS);
      await client.close();
    } finally {
      child.kill();
    }
  }, 20_000);
});
