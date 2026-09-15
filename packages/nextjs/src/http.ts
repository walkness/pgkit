import { Buffer } from "node:buffer";
import { SafeError } from "postgraphile/grafast";
import { httpError, processHeaders, type RequestDigest, type Result } from "postgraphile/grafserv";

import type { NextResponseAdapter } from "./response.js";
import { createResponseStream, type RegisterResponseStream } from "./stream.js";

export type { RegisterResponseStream } from "./stream.js";

/** Request context and body-size limit used when adapting a Web request. */
export interface WebRequestDigestOptions {
  /** Maximum body size in bytes, checked against declared and actual length. */
  readonly maxRequestLength: number;

  /** Existing Grafast context forwarded to Grafserv without replacement. */
  readonly requestContext: Partial<Grafast.RequestContext>;
}

function queryParameters(url: URL): Record<string, string | string[]> {
  const result: Record<string, string | string[]> = Object.create(null);

  for (const [key, value] of url.searchParams) {
    const current = result[key];
    if (Array.isArray(current)) {
      current.push(value);
    } else if (current === undefined) {
      result[key] = value;
    } else {
      result[key] = [current, value];
    }
  }

  return result;
}

async function readRequestBody(request: Request, maxRequestLength: number): Promise<Buffer> {
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const declaredLength = Number(contentLength);
    if (Number.isFinite(declaredLength) && declaredLength > maxRequestLength) {
      throw httpError(413, "Too much data");
    }
  }

  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);

  const chunks: Uint8Array[] = [];
  let length = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    length += value.byteLength;
    if (length > maxRequestLength) {
      try {
        await reader.cancel();
      } catch {
        // Preserve the useful 413 response if cancelling the source fails.
      }
      throw httpError(413, "Too much data");
    }

    chunks.push(value);
  }

  return Buffer.concat(chunks, length);
}

/**
 * Adapt Web request metadata and a lazily read body to Grafserv's request digest.
 * Repeated query parameters remain arrays. Reading an oversized body rejects
 * with Grafserv's 413 error; callers should let Grafserv render that response.
 */
export function webRequestDigest(
  request: Request,
  options: WebRequestDigestOptions,
): RequestDigest {
  const url = new URL(request.url);

  return {
    httpVersionMajor: 1,
    httpVersionMinor: 1,
    isSecure: url.protocol === "https:",
    method: request.method,
    path: url.pathname,
    headers: processHeaders(Object.fromEntries(request.headers.entries())),
    getQueryParams: () => queryParameters(url),
    async getBody() {
      return {
        type: "buffer",
        buffer: await readRequestBody(request, options.maxRequestLength),
      };
    },
    requestContext: options.requestContext,
    preferJSON: true,
  };
}

/**
 * Convert Grafserv output to a Web response and commit pending header changes.
 * A null result becomes a 404. Unsafe error messages are hidden. Streams close
 * on request abort, consumer cancellation, or an optional host shutdown callback.
 * Low-level callers must supply `signal` and `registerStream` for host cleanup;
 * `NextGrafserv.handleRequest` supplies them automatically.
 */
export function grafservResultToResponse(
  result: Result | null,
  responseAdapter?: NextResponseAdapter,
  signal: AbortSignal = new AbortController().signal,
  registerStream?: RegisterResponseStream,
): Response {
  const headers = new Headers(result?.headers);
  responseAdapter?.applyHeaders(headers);

  if (result === null) {
    return new Response("Not Found", { status: 404, headers });
  }

  const responseInit: ResponseInit = { status: result.statusCode, headers };

  switch (result.type) {
    case "buffer":
      return new Response(new Uint8Array(result.buffer), responseInit);
    case "bufferStream":
      return new Response(createResponseStream(result, signal, registerStream), responseInit);
    case "json":
      return new Response(JSON.stringify(result.json), responseInit);
    case "noContent":
      return new Response(null, responseInit);
    case "error":
      return new Response(
        result.error instanceof SafeError ? result.error.message : "Internal Server Error",
        responseInit,
      );
  }
}
