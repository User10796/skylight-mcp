/**
 * Remote (Streamable HTTP) entry point, for hosting the server in the cloud
 * and adding it to Claude as a custom connector.
 *
 * Stateless: each request gets a fresh MCP server and transport, while the
 * Skylight login is cached for the life of the process.
 *
 * Access control: every request must carry MCP_ACCESS_TOKEN, either in the URL
 * path (/mcp/<token>, rewritten to ?token= by vercel.json) or as
 * `Authorization: Bearer <token>`. Without a configured token the endpoint
 * refuses everything, so a misconfigured deploy is never left open.
 */
import { timingSafeEqual } from "node:crypto";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

import { buildServer } from "./server.js";

const MIN_TOKEN_LENGTH = 32;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function tokenFrom(request: Request): string | null {
  const url = new URL(request.url);
  const fromQuery = url.searchParams.get("token");
  if (fromQuery) return fromQuery;
  const fromPath = url.pathname.match(/\/mcp\/([^/]+)\/?$/);
  if (fromPath) return decodeURIComponent(fromPath[1]);
  const auth = request.headers.get("authorization") ?? "";
  const bearer = auth.match(/^Bearer\s+(.+)$/i);
  return bearer ? bearer[1].trim() : null;
}

export function isAuthorized(request: Request, expected = process.env.MCP_ACCESS_TOKEN): boolean {
  if (!expected || expected.length < MIN_TOKEN_LENGTH) return false;
  const given = tokenFrom(request);
  if (!given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Handle one HTTP request to the MCP endpoint. */
export async function handleMcpRequest(request: Request): Promise<Response> {
  if (!process.env.MCP_ACCESS_TOKEN || process.env.MCP_ACCESS_TOKEN.length < MIN_TOKEN_LENGTH) {
    return json(503, { error: `Server not configured: set MCP_ACCESS_TOKEN (at least ${MIN_TOKEN_LENGTH} characters).` });
  }
  if (!isAuthorized(request)) {
    // Same answer as an unknown URL, so the endpoint doesn't confirm it exists
    return json(404, { error: "Not found" });
  }

  // Stateless mode has no sessions to stream or close
  if (request.method !== "POST") {
    return json(405, { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null });
  }

  try {
    const { server } = await buildServer();
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    const response = await transport.handleRequest(request);
    // JSON-response mode has finished by the time we get the Response
    void server.close().catch(() => {});
    return response;
  } catch (error) {
    console.error("[http] Request failed:", error);
    return json(500, {
      jsonrpc: "2.0",
      error: { code: -32603, message: error instanceof Error ? error.message : "Internal error" },
      id: null,
    });
  }
}
