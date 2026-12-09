import type { AccountInfo, DeviceCodeRequest } from "@azure/msal-node";
import type { AuthManager } from "./auth.js";
import { logger } from "./logger.js";

export type ConnectResult =
  | { status: "already"; username?: string }
  | { status: "pending"; message: string };

interface Pending {
  promise: Promise<AccountInfo>;
  message?: string;
  handle: { request?: DeviceCodeRequest };
}

/**
 * stdio-mode sign-in state. One process = one identity, so a single account is held for
 * the life of the server. Backs connect_intune / intune_connection_status /
 * cancel_intune_connect. NOT used in HTTP mode (per-session auth lives in http.ts).
 */
export class ConnectionManager {
  private account?: AccountInfo;
  private pending?: Pending;

  constructor(private readonly auth: AuthManager) {}

  /** Pick up a cached account (from a prior connect or `npm run auth`), if any. */
  async init(): Promise<void> {
    this.account = await this.auth.getFirstAccount();
  }

  isConnected(): boolean {
    return !!this.account;
  }

  getActor(): string | undefined {
    return this.account?.username ?? undefined;
  }

  getPendingMessage(): string | undefined {
    return this.pending?.message;
  }

  async getToken(): Promise<string> {
    if (!this.account) {
      // Re-check the cache: `npm run auth` may have run since startup.
      this.account = await this.auth.getFirstAccount();
    }
    if (!this.account) {
      throw new Error(
        this.pending
          ? "Sign-in is in progress. Complete the device-code login (run intune_connection_status to see the code), then retry."
          : "Not connected to Intune. Run connect_intune to sign in, then retry."
      );
    }
    return this.auth.getAccessToken(this.account);
  }

  async connect(): Promise<ConnectResult> {
    if (this.account) return { status: "already", username: this.account.username };
    if (this.pending) {
      return this.pending.message
        ? { status: "pending", message: this.pending.message }
        : this.waitForCode(this.pending);
    }

    const handle: Pending["handle"] = {};
    let onCode!: (m: string) => void;
    const codeReady = new Promise<string>((r) => (onCode = r));
    const promise = this.auth.authenticate((m) => onCode(m), handle);
    const entry: Pending = { promise, handle };
    this.pending = entry;
    void codeReady.then((m) => (entry.message = m));

    promise
      .then((account) => {
        this.account = account;
        logger.info("intune_connect", { actor: account.username });
      })
      .catch((err) => {
        logger.error("intune_connect_failed", { error: err instanceof Error ? err.message : String(err) });
      })
      .finally(() => {
        if (this.pending === entry) this.pending = undefined;
      });

    // If sign-in fails before a code is issued (bad client id, network), surface that error.
    const message = await Promise.race([codeReady, promise.then(() => "")]);
    if (!message) return { status: "already", username: this.getActor() };
    return { status: "pending", message };
  }

  private async waitForCode(entry: Pending): Promise<ConnectResult> {
    for (let i = 0; i < 50 && !entry.message; i++) await new Promise((r) => setTimeout(r, 100));
    return {
      status: "pending",
      message: entry.message ?? "Sign-in started; device code not ready yet. Run intune_connection_status shortly.",
    };
  }

  cancel(): boolean {
    if (!this.pending) return false;
    if (this.pending.handle.request) this.pending.handle.request.cancel = true;
    this.pending = undefined;
    return true;
  }
}
