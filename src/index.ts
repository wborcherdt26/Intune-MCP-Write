#!/usr/bin/env node
import "dotenv/config";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { AuthManager } from "./auth.js";
import { ConnectionManager } from "./connection.js";
import { createMcpServer } from "./server.js";
import { startHttpServer } from "./http.js";
import { closeLogger, logger } from "./logger.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

process.on("unhandledRejection", (reason) => {
  logger.error("unhandled_rejection", {
    error: reason instanceof Error ? reason.message : String(reason),
    stack: reason instanceof Error ? reason.stack : undefined,
  });
});
const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf-8"));

const useHttp =
  process.argv.includes("--http") ||
  process.env.TRANSPORT === "http";

let shuttingDown = false;

async function shutdown(cleanup: () => Promise<void>): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  await cleanup();
  closeLogger();
  process.exit(0);
}

if (useHttp) {
  const portFlag = process.argv.indexOf("--port");
  const port = portFlag !== -1
    ? Number(process.argv[portFlag + 1])
    : Number(process.env.PORT) || 3001;

  const { shutdown: httpShutdown } = startHttpServer(pkg, port);

  process.on("SIGINT", () => shutdown(httpShutdown));
  process.on("SIGTERM", () => shutdown(httpShutdown));
} else {
  const authManager = new AuthManager();
  // No cached account is no longer fatal: the server starts and the user signs in with
  // the connect_intune tool (device code) instead of a separate `npm run auth`.
  const connection = new ConnectionManager(authManager);
  await connection.init();

  const server = createMcpServer(pkg, {
    getToken: () => connection.getToken(),
    getActor: () => connection.getActor(),
    connection,
  });
  const transport = new StdioServerTransport();
  await server.connect(transport);

  process.on("SIGINT", () => shutdown(() => server.close()));
  process.on("SIGTERM", () => shutdown(() => server.close()));
}
