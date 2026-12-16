import "dotenv/config";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { buildServer } from "./server.js";
import { serveHttp } from "./http.js";

const port = process.env.MCP_HTTP_PORT;
if (port) {
  await serveHttp(buildServer, Number(port), process.env.MCP_AUTH_TOKEN);
} else {
  await buildServer().connect(new StdioServerTransport());
}
