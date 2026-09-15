/**
 * Request-scoped access to the host's outgoing response. Implementations modify
 * the actual response state; they do not own its body or execution lifecycle.
 */
export interface PgKitResponseAdapter {
  /** True once headers are committed. Mutating methods must then throw. */
  readonly committed: boolean;

  /** Replace all values for a response header. Header names are case-insensitive. */
  setHeader(name: string, value: string): void;

  /** Append a response header value without replacing existing values. */
  appendHeader(name: string, value: string): void;

  /** Append one complete Set-Cookie value, preserving its attributes verbatim. */
  appendCookie(serializedCookie: string): void;
}

declare global {
  namespace Grafast {
    interface RequestContext {
      /**
       * Supplied by the HTTP host for this request. Response-less execution may
       * omit it; consumers must check for it before performing response writes.
       */
      pgKitResponse: PgKitResponseAdapter;
    }
  }
}
