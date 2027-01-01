// Remote MCP endpoint (1 Jan 2027): stateless, read-only, public.
// Streamable HTTP transport in its simplest honest form — one
// JSON-RPC 2.0 message per POST, JSON response, no sessions, no
// server-initiated stream (GET/DELETE answer 405). The data is the
// same public drops the site serves, so no auth; tools only read,
// and every input is validated and bounded before it touches KV.
import { serializeDrop, serializeHit } from "./api";
import { isValidIsoDate } from "./dates";
import { searchArchive } from "./search";
import type { ArchiveEntry, Drop } from "./types";

export interface McpDeps {
  latest(): Promise<Drop>;
  byDate(isoDate: string): Promise<Drop | null>;
  searchIndex(): Promise<ArchiveEntry[]>;
}

const PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_QUERY = 80;
const MAX_LIMIT = 50;
const DEFAULT_LIMIT = 10;

export const MCP_TOOLS = [
  {
    name: "get_latest_drop",
    description: "Get the latest curated daily drop of AI finds from futurevest.online (today's, or the most recent published if today's run has not landed).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_drop_by_date",
    description: "Get the archived daily drop for one date (YYYY-MM-DD, IST). Days whose morning run failed have no drop and return an error result.",
    inputSchema: {
      type: "object",
      properties: { date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: "Drop date, YYYY-MM-DD" } },
      required: ["date"],
      additionalProperties: false,
    },
  },
  {
    name: "search_drops",
    description: "Search finds across all archived daily drops by keyword (every term must match), optionally filtered by category or source. Newest first.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", maxLength: MAX_QUERY, description: "Keywords, e.g. \"agent memory\"" },
        category: { type: "string", description: "Skill, Plugin, Dev tool, Model, Read or Fun" },
        source: { type: "string", description: "e.g. github.com, news.ycombinator.com, huggingface.co, dev.to" },
        limit: { type: "integer", minimum: 1, maximum: MAX_LIMIT, description: `Max hits (default ${DEFAULT_LIMIT})` },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
] as const;

type Id = string | number | null;

function result(id: Id, value: unknown) {
  return { jsonrpc: "2.0", id, result: value };
}
function error(id: Id, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}
// Tool-level failure (e.g. no drop that day) is a result with
// isError, per MCP — the protocol itself did not fail.
function toolResult(payload: unknown, isError = false) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
    ...(isError ? { isError: true } : {}),
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

async function callTool(deps: McpDeps, id: Id, params: unknown) {
  if (!isRecord(params) || typeof params.name !== "string") {
    return error(id, -32602, "tools/call needs params.name (string)");
  }
  const args = params.arguments ?? {};
  if (!isRecord(args)) return error(id, -32602, "tools/call arguments must be an object");

  switch (params.name) {
    case "get_latest_drop": {
      if (Object.keys(args).length) return error(id, -32602, "get_latest_drop takes no arguments");
      return result(id, toolResult(serializeDrop(await deps.latest())));
    }
    case "get_drop_by_date": {
      const date = args.date;
      if (typeof date !== "string" || !isValidIsoDate(date)) {
        return error(id, -32602, "date must be a valid YYYY-MM-DD date");
      }
      const drop = await deps.byDate(date);
      if (!drop) {
        return result(id, toolResult(
          { error: `No drop was published on ${date}. Mornings that fail leave the previous drop up instead, so some dates are absent.` },
          true,
        ));
      }
      return result(id, toolResult(serializeDrop(drop)));
    }
    case "search_drops": {
      const { query, category, source, limit } = args;
      if (typeof query !== "string" || query.length > MAX_QUERY) {
        return error(id, -32602, `query must be a string of at most ${MAX_QUERY} characters`);
      }
      if (category !== undefined && typeof category !== "string") return error(id, -32602, "category must be a string");
      if (source !== undefined && typeof source !== "string") return error(id, -32602, "source must be a string");
      if (limit !== undefined && (!Number.isInteger(limit) || (limit as number) < 1 || (limit as number) > MAX_LIMIT)) {
        return error(id, -32602, `limit must be an integer between 1 and ${MAX_LIMIT}`);
      }
      const entries = await deps.searchIndex();
      const search = searchArchive(entries, {
        q: query,
        category: (category as string) ?? "",
        source: (source as string) ?? "",
      });
      const hits = search.hits.slice(0, (limit as number) ?? DEFAULT_LIMIT).map(serializeHit);
      return result(id, toolResult({
        version: 1,
        query: search.query.q,
        category: search.query.category || null,
        source: search.query.source || null,
        total: search.total,
        count: hits.length,
        items: hits,
      }));
    }
    default:
      return error(id, -32602, `Unknown tool: ${params.name.slice(0, 64)}`);
  }
}

// Handle one parsed JSON-RPC message. Returns the response object,
// or null for a notification (caller answers 202 with no body).
export async function handleMcpMessage(deps: McpDeps, msg: unknown): Promise<object | null> {
  if (!isRecord(msg)) return error(null, -32600, "Invalid Request: expected a JSON-RPC object");
  const rawId = msg.id;
  const id: Id = typeof rawId === "string" || typeof rawId === "number" ? rawId : null;
  const isNotification = !("id" in msg);
  if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    // A malformed message is an error even without an id; only a
    // well-formed notification gets silence.
    return error(id, -32600, "Invalid Request: jsonrpc must be \"2.0\" and method a string");
  }
  if (isNotification) return null; // notifications/initialized and friends: accepted, no reply

  switch (msg.method) {
    case "initialize": {
      const wanted = isRecord(msg.params) ? msg.params.protocolVersion : undefined;
      return result(id, {
        protocolVersion: typeof wanted === "string" && PROTOCOL_VERSIONS.includes(wanted)
          ? wanted : PROTOCOL_VERSIONS[1],
        capabilities: { tools: {} },
        serverInfo: { name: "futurevest-rabbit-hole", version: "1.0.0" },
        instructions: "Read-only daily AI finds from futurevest.online. get_latest_drop for today's drop, get_drop_by_date for an archived day, search_drops across the archive.",
      });
    }
    case "ping":
      return result(id, {});
    case "tools/list":
      return result(id, { tools: MCP_TOOLS });
    case "tools/call":
      return callTool(deps, id, msg.params);
    default:
      return error(id, -32601, `Method not found: ${msg.method.slice(0, 64)}`);
  }
}
