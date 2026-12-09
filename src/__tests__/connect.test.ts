import { describe, it, expect, vi } from "vitest";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerConnectTools } from "../tools/connect.js";
import { ConnectionManager } from "../connection.js";
import type { AuthManager } from "../auth.js";

vi.mock("../logger.js", () => ({ logger: { info: vi.fn(), error: vi.fn() } }));

type Handler = (a: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>;

function setup(auth: unknown) {
  const handlers = new Map<string, Handler>();
  const server = {
    tool: vi.fn((...a: unknown[]) => handlers.set(a[0] as string, a[a.length - 1] as Handler)),
  } as unknown as McpServer;
  const conn = new ConnectionManager(auth as AuthManager);
  registerConnectTools(server, conn);
  return { handlers, conn };
}

describe("connect tools", () => {
  it("returns the device code, then connects when sign-in completes", async () => {
    let finish!: (a: unknown) => void;
    const auth = {
      getFirstAccount: vi.fn().mockResolvedValue(undefined),
      authenticate: vi.fn((cb: (m: string) => void) => {
        cb("Enter code ABC123");
        return new Promise((r) => (finish = r));
      }),
      getAccessToken: vi.fn().mockResolvedValue("tok"),
    };
    const { handlers, conn } = setup(auth);
    await conn.init();
    await expect(conn.getToken()).rejects.toThrow(/connect_intune/);
    const r = await handlers.get("connect_intune")!({});
    expect(r.content[0].text).toContain("ABC123");
    expect((await handlers.get("intune_connection_status")!({})).content[0].text).toContain("in progress");
    finish({ username: "a@b.com" });
    await new Promise((res) => setTimeout(res, 0));
    expect(await conn.getToken()).toBe("tok");
    expect((await handlers.get("connect_intune")!({})).content[0].text).toContain("a@b.com");
  });

  it("reports already connected from cache", async () => {
    const { handlers, conn } = setup({ getFirstAccount: vi.fn().mockResolvedValue({ username: "x@y.com" }) });
    await conn.init();
    expect((await handlers.get("connect_intune")!({})).content[0].text).toContain("x@y.com");
  });

  it("cancel with nothing pending", async () => {
    const { handlers } = setup({});
    expect((await handlers.get("cancel_intune_connect")!({})).content[0].text).toContain("No sign-in");
  });
});
