import { McpServer, type ToolCallback } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { DOMAINS, CAPTURE_TYPES } from "./types.js";
import { loadConfig } from "./config.js";
import { searchContext, domainArgDescription } from "./tools/search-context.js";
import { lookupFact } from "./tools/lookup-fact.js";
import { searchFacts } from "./tools/search-facts.js";
import { captureThought } from "./tools/capture-thought.js";
import { saveFact } from "./tools/save-fact.js";
import { saveFactShape, captureContent, exampleList } from "./tools/save-fact-schema.js";
import { listRecent } from "./tools/list-recent.js";
import { contextStats } from "./tools/context-stats.js";
import { ingestDocument } from "./tools/ingest-document.js";
import { projectPulse } from "./tools/project-pulse.js";

export function buildServer(): McpServer {
  const config = loadConfig();

  const server = new McpServer({
    name: config.serverName,
    version: "1.0.0",
  });

  // The SDK silently drops arguments a tool does not define, so a misnamed one changes the
  // call's meaning with no error. A strict schema rejects it instead.
  function strictTool<Shape extends z.ZodRawShape>(
    name: string,
    description: string,
    shape: Shape,
    cb: ToolCallback<z.ZodObject<Shape, "strict">>
  ) {
    server.registerTool(name, { description, inputSchema: z.object(shape).strict() }, cb);
  }

  // 1. Semantic search across captures
  strictTool(
    "search_context",
    config.tools.search_context.description,
    {
      query: z.string().describe("Natural language search query"),
      domain: z
        .enum(DOMAINS as [string, ...string[]])
        .optional()
        .describe(domainArgDescription(config.search.domain_boost)),
      limit: z
        .number()
        .min(1)
        .max(20)
        .default(5)
        .optional()
        .describe("Max results (default 5)"),
      min_similarity: z
        .number()
        .min(0)
        .max(1)
        .optional()
        .describe("Minimum similarity threshold. Omit to use the configured per-vault floor"),
    },
    async (args) => searchContext(args)
  );

  // 2. Precise fact lookup by key
  strictTool(
    "lookup_fact",
    config.tools.lookup_fact.description,
    {
      key: z
        .string()
        .describe(
          exampleList("The fact key", config.tools.lookup_fact.keyExamples)
        ),
      domain: z
        .enum(DOMAINS as [string, ...string[]])
        .optional()
        .describe("Filter to a specific domain"),
      as_of: z
        .string()
        .optional()
        .describe("Look up value as of this date (YYYY-MM-DD, default: today)"),
    },
    async (args) => lookupFact(args)
  );

  // 3. Browse/filter facts
  strictTool(
    "search_facts",
    config.tools.search_facts.description,
    {
      domain: z
        .enum(DOMAINS as [string, ...string[]])
        .optional(),
      category: z
        .string()
        .optional()
        .describe(`Filter by category: ${config.categories.join(", ")}`),
      search: z
        .string()
        .optional()
        .describe("Text search across key, value, and context"),
      // search_context names its text argument query, so callers reach for it here too.
      query: z.string().optional().describe("Same as search; pass one or the other"),
      current_only: z
        .boolean()
        .default(true)
        .optional()
        .describe("Only current facts (default true)"),
      limit: z.number().min(1).max(100).default(20).optional(),
    },
    async ({ query, ...args }) => {
      if (query !== undefined && args.search !== undefined) {
        throw new Error("Pass search or query, not both.");
      }
      return searchFacts({ ...args, search: args.search ?? query });
    }
  );

  // 4. Save a thought/note/decision
  strictTool(
    "capture_thought",
    config.tools.capture_thought.description,
    {
      content: captureContent.describe(
        "The thought to save. Write as a self-contained statement that makes sense without prior context."
      ),
      domain: z
        .enum(DOMAINS as [string, ...string[]])
        .optional()
        .describe("Override auto-detected domain"),
      type: z
        .enum(CAPTURE_TYPES as [string, ...string[]])
        .optional()
        .describe("Override auto-detected type"),
    },
    async (args) => captureThought(args)
  );

  // 5. Save/update a structured fact
  strictTool(
    "save_fact",
    config.tools.save_fact.description,
    saveFactShape,
    async (args) => saveFact(args)
  );

  // 6. Browse recent captures
  strictTool(
    "list_recent",
    config.tools.list_recent.description,
    {
      limit: z.number().min(1).max(50).default(10).optional(),
      domain: z
        .enum(DOMAINS as [string, ...string[]])
        .optional(),
      since: z
        .string()
        .optional()
        .describe("Only captures after this date (YYYY-MM-DD)"),
    },
    async (args) => listRecent(args)
  );

  // 7. System overview
  strictTool(
    "context_stats",
    config.tools.context_stats.description,
    {},
    async () => contextStats()
  );

  // 8. Document ingestion
  strictTool(
    "ingest_document",
    config.tools.ingest_document.description,
    {
      path: z.string().describe("Absolute path to a file or directory"),
      domain: z
        .enum(DOMAINS as [string, ...string[]])
        .optional()
        .describe("Override auto-detected domain for all chunks"),
      recursive: z
        .boolean()
        .default(false)
        .optional()
        .describe("Recurse into subdirectories"),
      dry_run: z
        .boolean()
        .default(false)
        .optional()
        .describe("Show what would be ingested without writing"),
    },
    async (args) => ingestDocument(args)
  );

  // 9. Project pulse — cross-repo status
  strictTool(
    "project_pulse",
    config.tools.project_pulse.description,
    {
      repo: z.string().optional().describe(
        "Filter to a specific repo (e.g. 'acme-web'). Omit for cross-repo view."
      ),
    },
    async (args) => {
      const vaultRoot = config.vaultRoot;
      if (!vaultRoot) {
        return {
          content: [{
            type: "text" as const,
            text: JSON.stringify({
              error: "vaultRoot not configured. Add vaultRoot to your vault config JSON.",
            }),
          }],
        };
      }
      return projectPulse({ ...args, vaultRoot });
    }
  );

  return server;
}
