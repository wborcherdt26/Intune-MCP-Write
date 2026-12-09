import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ConnectionManager } from "../connection.js";
import { textResult, errorResult } from "./shared.js";

/**
 * Intune sign-in lifecycle tools (stdio only). Delegated device-code sign-in via MSAL.
 * Two-phase: connect_intune returns the code; the user signs in at the browser, then retries
 * their tool. The token is cached on disk, so later server restarts reconnect automatically.
 */
export function registerConnectTools(server: McpServer, conn: ConnectionManager): void {
  server.tool(
    "connect_intune",
    "Sign in to Microsoft Intune / Graph for this server (delegated device-code, as the signed-in admin). " +
      "Returns a code to enter at https://microsoft.com/devicelogin; after sign-in, retry your tool. " +
      "Required before any Intune tool if the server reports it is not connected.",
    {},
    async () => {
      try {
        const r = await conn.connect();
        if (r.status === "already") {
          return textResult(`Already connected to Intune as ${r.username ?? "the signed-in admin"}.`);
        }
        return textResult(`${r.message}\n\nAfter you finish signing in, re-run your Intune tool.`);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    "intune_connection_status",
    "Report whether the Intune server is signed in, and as whom (or show a pending device code).",
    {},
    async () => {
      try {
        if (conn.isConnected()) return textResult(`Connected to Intune as ${conn.getActor() ?? "(unknown)"}.`);
        const pending = conn.getPendingMessage();
        if (pending) return textResult(`A device-code sign-in is in progress.\n\n${pending}`);
        return textResult("Not connected to Intune. Run connect_intune to sign in.");
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    "cancel_intune_connect",
    "Abort an in-progress device-code sign-in so an abandoned code does not linger.",
    {},
    async () => {
      const had = conn.cancel();
      return textResult(
        had ? "Cancelled the in-progress Intune sign-in. Run connect_intune to try again." : "No sign-in was in progress."
      );
    }
  );
}
