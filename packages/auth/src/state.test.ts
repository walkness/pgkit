import { describe, expect, it, vi } from "vitest";
import { applyResponseCookies, requestHeaders, setSession } from "./state.js";
import type { PgKitAuthRequestState } from "./types.js";

describe("Better Auth response cookies", () => {
  it("forwards every Set-Cookie header and updates the same-request Cookie header", () => {
    const incoming = { cookie: "theme=dark; old=value" };
    const appendCookie = vi.fn();
    const state: PgKitAuthRequestState = {
      headers: requestHeaders({
        http: {
          method: "POST",
          httpVersionMajor: 1,
          httpVersionMinor: 1,
          isSecure: true,
          path: "/graphql",
          headers: incoming,
          getHeader: (name) => (name === "cookie" ? incoming.cookie : undefined),
          getQueryParams: () => ({}),
          getBody: () => ({ type: "text", text: "" }),
          requestContext: {},
          preferJSON: true,
        },
      }),
      pgSettings: {},
      response: { committed: false, setHeader: vi.fn(), appendHeader: vi.fn(), appendCookie },
      session: null,
    };
    const headers = new Headers();
    headers.append("set-cookie", "session=new-token; Path=/; HttpOnly; SameSite=Lax");
    headers.append("set-cookie", "old=updated; Path=/; HttpOnly");

    applyResponseCookies(state, headers);

    expect(headers.getSetCookie()).toHaveLength(2);
    expect(appendCookie.mock.calls.map(([cookie]) => cookie)).toEqual(headers.getSetCookie());
    expect(state.headers.get("cookie")).toContain("session=new-token");
    expect(state.headers.get("cookie")).toContain("old=updated");
    expect(state.headers.get("cookie")).toContain("theme=dark");
    expect(incoming.cookie).toBe("theme=dark; old=value");
  });
});

describe("execution-local RLS settings", () => {
  it("updates the original settings object and removes stale claims", () => {
    const pgSettings = { role: "app_user", "app.user_id": "previous-user" };
    const state: PgKitAuthRequestState = {
      headers: new Headers(),
      pgSettings,
      response: undefined,
      session: null,
    };

    setSession(state, null, { role: "app_guest" });

    expect(state.pgSettings).toBe(pgSettings);
    expect(pgSettings).toEqual({ role: "app_guest" });
  });
});
