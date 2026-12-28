/**
 * Tests for the remote HTTP endpoint: access control and a real MCP exchange
 * (initialize, tools/list, a tool call) against a mocked Skylight API.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const TOKEN = "t".repeat(40);

function mcp(body: unknown, path = `/mcp/${TOKEN}`, init: RequestInit = {}) {
  return new Request(`https://skylight.example.com${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify(body),
    ...init,
  });
}

beforeEach(() => {
  vi.resetModules();
  process.env.MCP_ACCESS_TOKEN = TOKEN;
  process.env.SKYLIGHT_TOKEN = "api-token";
  process.env.SKYLIGHT_FRAME_ID = "2245268";
  process.env.SKYLIGHT_PLUS = "false";
  delete process.env.SKYLIGHT_EMAIL;
  delete process.env.SKYLIGHT_PASSWORD;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.pathname.endsWith("/categories")) {
        return new Response(JSON.stringify({ data: [{ type: "category", id: "11", attributes: { label: "Cohen", linked_to_profile: true } }] }));
      }
      return new Response(JSON.stringify({ data: [] }));
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("access control", () => {
  it("refuses everything when MCP_ACCESS_TOKEN is missing or too short", async () => {
    process.env.MCP_ACCESS_TOKEN = "short";
    const { handleMcpRequest } = await import("../src/http.js");
    const res = await handleMcpRequest(mcp({}));
    expect(res.status).toBe(503);
  });

  it("answers 404 for a wrong or missing token", async () => {
    const { handleMcpRequest } = await import("../src/http.js");
    expect((await handleMcpRequest(mcp({}, `/mcp/${"x".repeat(40)}`))).status).toBe(404);
    expect((await handleMcpRequest(mcp({}, "/mcp"))).status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("accepts the token from the path, the rewritten query, or a Bearer header", async () => {
    const { isAuthorized } = await import("../src/http.js");
    expect(isAuthorized(mcp({}, `/mcp/${TOKEN}`))).toBe(true);
    expect(isAuthorized(mcp({}, `/api/mcp?token=${TOKEN}`))).toBe(true);
    expect(isAuthorized(mcp({}, "/api/mcp", { headers: { Authorization: `Bearer ${TOKEN}` } }))).toBe(true);
  });

  it("rejects GET in stateless mode", async () => {
    const { handleMcpRequest } = await import("../src/http.js");
    const res = await handleMcpRequest(new Request(`https://x.example.com/mcp/${TOKEN}`, { method: "GET" }));
    expect(res.status).toBe(405);
  });
});

describe("MCP over HTTP", () => {
  it("initializes, lists the chore series tools, and runs a tool", async () => {
    const { handleMcpRequest } = await import("../src/http.js");

    const init = await handleMcpRequest(
      mcp({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
      })
    );
    expect(init.status).toBe(200);
    expect((await init.json()).result.serverInfo.name).toBe("skylight");

    const list = await handleMcpRequest(mcp({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }));
    const names = (await list.json()).result.tools.map((t: { name: string }) => t.name);
    expect(names).toEqual(expect.arrayContaining(["get_chore_series", "create_rotating_chore", "delete_chore_series"]));
    expect(names).not.toContain("get_rewards"); // SKYLIGHT_PLUS=false

    const call = await handleMcpRequest(
      mcp({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_family_members", arguments: {} } })
    );
    const text = (await call.json()).result.content[0].text;
    expect(text).toContain("Cohen");
  });
});
