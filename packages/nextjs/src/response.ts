import type { PgKitResponseAdapter } from "@pgkit/core";

interface HeaderOperation {
  readonly kind: "set" | "append";
  readonly name: string;
  readonly value: string;
}

/**
 * Request-local header changes applied to Grafserv's final response in order.
 * Writes are validated immediately but queued because Grafserv creates its own
 * headers after request execution. `applyHeaders()` commits the adapter once;
 * neither this adapter nor its operation queue owns the response body.
 */
export class NextResponseAdapter implements PgKitResponseAdapter {
  #committed = false;
  readonly #operations: HeaderOperation[] = [];

  /** True after pending changes have been applied to the final headers. */
  get committed(): boolean {
    return this.#committed;
  }

  /** Replace all values for a case-insensitive header name. Throws after commit. */
  setHeader(name: string, value: string): void {
    this.#record("set", name, value);
  }

  /** Append a header value without replacing earlier values. Throws after commit. */
  appendHeader(name: string, value: string): void {
    this.#record("append", name, value);
  }

  /** Append one serialized cookie as a separate Set-Cookie value. */
  appendCookie(serializedCookie: string): void {
    this.appendHeader("set-cookie", serializedCookie);
  }

  /**
   * Apply pending changes to the supplied headers and reject all further writes.
   * Called once during Web response construction, before streaming starts.
   */
  applyHeaders(headers: Headers): void {
    this.#assertWritable();

    for (const { kind, name, value } of this.#operations) {
      if (kind === "set") {
        headers.set(name, value);
      } else {
        headers.append(name, value);
      }
    }

    this.#operations.length = 0;
    this.#committed = true;
  }

  #record(kind: HeaderOperation["kind"], name: string, value: string): void {
    this.#assertWritable();

    // Headers validates names and values and trims HTTP whitespace at the write
    // boundary. A successful construction guarantees that get(name) has a value.
    const validatedHeaders = new Headers([[name, value]]);
    this.#operations.push({
      kind,
      name: name.toLowerCase(),
      value: validatedHeaders.get(name)!,
    });
  }

  #assertWritable(): void {
    if (this.#committed) {
      throw new Error("Response headers are already committed.");
    }
  }
}
