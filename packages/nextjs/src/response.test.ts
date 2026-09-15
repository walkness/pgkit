import { describe, expect, it } from "vitest";

import { NextResponseAdapter } from "./response.js";
import { grafservResultToResponse } from "./http.js";

describe("NextResponseAdapter", () => {
  it("applies replacements and appends to Grafserv headers in order", () => {
    const adapter = new NextResponseAdapter();
    adapter.appendHeader("Vary", "origin");
    adapter.setHeader("X-Test", "replacement");
    adapter.appendHeader("x-test", "second");
    adapter.appendHeader("x-reset", "discarded");
    adapter.setHeader("X-Reset", "retained");
    const headers = new Headers({ vary: "accept", "x-test": "original" });

    adapter.applyHeaders(headers);

    expect(headers.get("vary")).toBe("accept, origin");
    expect(headers.get("x-test")).toBe("replacement, second");
    expect(headers.get("x-reset")).toBe("retained");
  });

  it("keeps existing cookies and preserves each new serialized cookie", () => {
    const adapter = new NextResponseAdapter();
    const cookies = [
      "session=one; Secure; HttpOnly; SameSite=Lax; Path=/",
      "cache=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/",
    ];
    for (const cookie of cookies) adapter.appendCookie(cookie);
    const headers = new Headers({ "set-cookie": "original=present; Path=/" });

    adapter.applyHeaders(headers);

    expect(headers.getSetCookie()).toEqual(["original=present; Path=/", ...cookies]);
  });

  it("rejects invalid headers immediately", () => {
    const adapter = new NextResponseAdapter();
    expect(() => adapter.setHeader("bad name", "value")).toThrow();
    expect(() => adapter.appendHeader("x-test", "bad\r\nvalue")).toThrow();
  });

  it("commits once and rejects later writes", () => {
    const adapter = new NextResponseAdapter();
    expect(adapter.committed).toBe(false);
    grafservResultToResponse({ type: "noContent", headers: {}, statusCode: 204 }, adapter);
    expect(adapter.committed).toBe(true);
    expect(() => adapter.setHeader("x-test", "late")).toThrow(/committed/);
    expect(() => adapter.appendHeader("x-test", "late")).toThrow(/committed/);
    expect(() => adapter.appendCookie("session=late")).toThrow(/committed/);
    expect(() => adapter.applyHeaders(new Headers())).toThrow(/committed/);
  });

  it("applies pending headers to not-found responses", () => {
    const adapter = new NextResponseAdapter();
    adapter.setHeader("x-test", "not-found");
    const response = grafservResultToResponse(null, adapter);
    expect(response.status).toBe(404);
    expect(response.headers.get("x-test")).toBe("not-found");
  });
});
