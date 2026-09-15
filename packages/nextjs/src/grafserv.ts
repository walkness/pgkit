import { GrafservBase, type GrafservConfig, type Result } from "postgraphile/grafserv";

import { grafservResultToResponse, webRequestDigest, type RegisterResponseStream } from "./http.js";
import { NextResponseAdapter } from "./response.js";

/** Next.js-specific request data added to the existing Grafast context. */
export interface PgKitNextjsRequestContext {
  /** Original Web request, including headers and cancellation signal. */
  readonly request: Request;
}

declare global {
  namespace Grafast {
    interface RequestContext {
      /** Supplied by NextGrafserv; other hosts and direct execution may omit it. */
      pgKitNextjs: PgKitNextjsRequestContext;
    }
  }
}

type PromiseOrDirect<T> = T | PromiseLike<T>;

/** Application hooks for the Next.js Grafserv adapter. */
export interface NextGrafservOptions {
  /**
   * Return application context before Grafserv processes a request.
   * The adapter then adds its own `pgKitNextjs` and `pgKitResponse` values,
   * replacing any values supplied for those two host-owned keys.
   */
  readonly requestContext?: (request: Request) => PromiseOrDirect<Partial<Grafast.RequestContext>>;
}

/** Lower-level request output, before response headers are committed. */
export interface ProcessedWebRequest {
  /** Grafserv output, or null when no configured route matched. */
  readonly result: Result | null;

  /** Request-local changes to pass to `grafservResultToResponse()`. */
  readonly responseAdapter: NextResponseAdapter;
}

/**
 * Grafserv adapter for Next.js App Router's Web Request/Response API.
 * Starts no HTTP listener. An application-owned PostGraphile instance creates
 * it through `createServ()` and releases it through `postgraphile.release()`.
 */
export class NextGrafserv extends GrafservBase {
  readonly #options: NextGrafservOptions;
  readonly #activeStreams = new Set<() => Promise<void>>();
  #released = false;

  constructor(config: GrafservConfig, options: NextGrafservOptions = {}) {
    super(config);
    this.#options = options;

    this.onRelease(async () => {
      this.#released = true;
      const streams = [...this.#activeStreams];
      this.#activeStreams.clear();
      await Promise.allSettled(streams.map((close) => close()));
    });
  }

  readonly #registerStream: RegisterResponseStream = (close) => {
    if (this.#released) {
      void close().catch(() => undefined);
      return () => undefined;
    }

    this.#activeStreams.add(close);
    return () => this.#activeStreams.delete(close);
  };

  /**
   * Process a request without constructing a Web response or committing headers.
   * Prefer `handleRequest` unless the caller owns final response conversion.
   */
  async processWebRequest(request: Request): Promise<ProcessedWebRequest> {
    const responseAdapter = new NextResponseAdapter();
    const suppliedContext = await this.#options.requestContext?.(request);
    const requestContext: Partial<Grafast.RequestContext> = {
      ...suppliedContext,
      pgKitNextjs: { request },
      pgKitResponse: responseAdapter,
    };

    const result = await this.processRequest(
      webRequestDigest(request, {
        maxRequestLength: this.dynamicOptions.maxRequestLength,
        requestContext,
      }),
    );

    return { result, responseAdapter };
  }

  /** Bound route handler, safe to export directly as Next's GET or POST function. */
  readonly handleRequest = async (request: Request): Promise<Response> => {
    const { result, responseAdapter } = await this.processWebRequest(request);

    return grafservResultToResponse(result, responseAdapter, request.signal, this.#registerStream);
  };
}

/** Create a Grafserv factory for `postgraphileInstance.createServ()`. */
export function makeNextGrafserv(
  options: NextGrafservOptions = {},
): (config: GrafservConfig) => NextGrafserv {
  return (config) => new NextGrafserv(config, options);
}
