import { normalizeRequest, processHeaders } from "postgraphile/grafserv";

/** Adapt Web request metadata for preset authentication without reading or sending an HTTP body. */
export function createPostGraphileRequestContext(
  request: Request,
  requestContext: Partial<Grafast.RequestContext> = {},
): Partial<Grafast.RequestContext> {
  const url = new URL(request.url);
  const query: Record<string, string | string[]> = Object.create(null);
  for (const [name, value] of url.searchParams) {
    const previous = query[name];
    query[name] =
      previous === undefined
        ? value
        : Array.isArray(previous)
          ? [...previous, value]
          : [previous, value];
  }
  return {
    ...requestContext,
    http: normalizeRequest({
      method: request.method,
      httpVersionMajor: 1,
      httpVersionMinor: 1,
      isSecure: url.protocol === "https:",
      path: url.pathname,
      headers: processHeaders(Object.fromEntries(request.headers)),
      getQueryParams: () => query,
      getBody() {
        throw new Error("Direct GraphQL execution does not expose an HTTP request body.");
      },
      requestContext,
      preferJSON: true,
    }),
  };
}
