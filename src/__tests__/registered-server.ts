import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

export function useEmptyConfig(): void {
  const dir = mkdtempSync(join(tmpdir(), "cc-registration-"));
  writeFileSync(join(dir, "config.json"), "{}");
  process.env.COLLECTOR_CONFIG = join(dir, "config.json");
}

// Imported late because some tool modules read the config when they load.
export async function connectRegisteredServer(): Promise<Client> {
  useEmptyConfig();
  const { buildServer } = await import("../server.js");

  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await buildServer().connect(serverSide);
  const client = new Client({ name: "test", version: "0" });
  await client.connect(clientSide);
  return client;
}
