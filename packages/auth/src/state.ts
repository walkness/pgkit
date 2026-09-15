import type { PgKitResponseAdapter } from "@pgkit/core";
import { SafeError } from "postgraphile/grafast";
import type { BetterAuthSession, PgKitAuthRequestState } from "./types.js";

/** Fail before an auth side effect when the host cannot deliver its cookies. */
export function requireResponseAdapter(state: PgKitAuthRequestState): PgKitResponseAdapter {
  if (!state.response) {
    throw new SafeError("Authentication mutations require a PgKit response adapter.");
  }
  if (state.response.committed) {
    throw new SafeError("Authentication mutations require an uncommitted response.");
  }

  return state.response;
}

/** Copy normalized HTTP headers without modifying the host's incoming request. */
export function requestHeaders(requestContext: Partial<Grafast.RequestContext>): Headers {
  const headers = new Headers();
  const source = requestContext.http?.headers ?? {};

  for (const [name, value] of Object.entries(source)) {
    headers.set(name, value);
  }

  return headers;
}

/** Update the shared settings object so existing Grafast consumers see the change. */
function replacePgSettings(
  state: PgKitAuthRequestState,
  settings: Record<string, string | undefined>,
): void {
  for (const key of Object.keys(state.pgSettings)) {
    delete state.pgSettings[key];
  }

  Object.assign(state.pgSettings, settings);
}

/** Store the current session and its corresponding execution-local RLS settings. */
export function setSession(
  state: PgKitAuthRequestState,
  session: BetterAuthSession,
  settings: Record<string, string | undefined>,
): void {
  state.session = session;
  replacePgSettings(state, settings);
}

/** Deliver issued cookies and make their values available to same-execution auth calls. */
export function applyResponseCookies(state: PgKitAuthRequestState, headers: Headers): void {
  const response = requireResponseAdapter(state);
  const cookies = headers.getSetCookie();

  for (const cookie of cookies) {
    response.appendCookie(cookie);
  }

  if (cookies.length === 0) return;

  // Only name=value pairs belong in a Cookie request header. Attributes stay
  // verbatim on the outgoing response; existing unrelated cookies are retained.
  const replacements = new Map<string, string>();

  for (const cookie of cookies) {
    const pair = cookie.split(";", 1)[0];
    if (!pair) continue;

    const separator = pair.indexOf("=");
    if (separator > 0) {
      replacements.set(pair.slice(0, separator), pair);
    }
  }

  const incoming = state.headers.get("cookie");

  for (const pair of incoming?.split(/;\s*/) ?? []) {
    const separator = pair.indexOf("=");
    const name = pair.slice(0, separator);

    if (separator > 0 && !replacements.has(name)) {
      replacements.set(name, pair);
    }
  }

  state.headers.set("cookie", [...replacements.values()].join("; "));
}
