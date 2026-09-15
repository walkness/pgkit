import { Buffer } from "node:buffer";
import { httpError, type BufferStreamResult } from "postgraphile/grafserv";
import { describe, expect, it, vi } from "vitest";

import { grafservResultToResponse, webRequestDigest } from "./http.js";
import { NextResponseAdapter } from "./response.js";

describe("webRequestDigest", () => {
  it("preserves metadata, repeated query values, headers, and the raw body", async () => {
    const request = new Request("https://example.test/api/graphql?tag=one&tag=two", {
      method: "POST",
      headers: {
        "content-type": "application/graphql",
        "x-request-id": "123",
      },
      body: "query { __typename }",
    });
    const requestContext = {};
    const digest = webRequestDigest(request, {
      maxRequestLength: 1_000,
      requestContext,
    });

    expect(digest.isSecure).toBe(true);
    expect(digest.path).toBe("/api/graphql");
    expect(digest.headers["x-request-id"]).toBe("123");
    expect(await digest.getQueryParams()).toEqual({ tag: ["one", "two"] });
    const body = await digest.getBody();
    expect(body.type).toBe("buffer");
    if (body.type === "buffer") expect(body.buffer.toString()).toBe("query { __typename }");
    expect(digest.requestContext).toBe(requestContext);
    expect(digest.preferJSON).toBe(true);
  });

  it("rejects declared and streamed bodies over Grafserv's limit", async () => {
    const declared = new Request("https://example.test/api/graphql", {
      method: "POST",
      headers: { "content-length": "100" },
      body: "small",
    });
    const streamed = new Request("https://example.test/api/graphql", {
      method: "POST",
      body: "this is too long",
    });

    await expect(
      webRequestDigest(declared, {
        maxRequestLength: 10,
        requestContext: {},
      }).getBody(),
    ).rejects.toMatchObject({ extensions: { statusCode: 413 } });
    await expect(
      webRequestDigest(streamed, {
        maxRequestLength: 10,
        requestContext: {},
      }).getBody(),
    ).rejects.toMatchObject({ extensions: { statusCode: 413 } });
  });
});

describe("grafservResultToResponse", () => {
  it("preserves response metadata and appends multiple cookies", async () => {
    const additional = new NextResponseAdapter();
    additional.appendCookie("first=one; Path=/");
    additional.appendCookie("second=two; Path=/");
    additional.appendHeader("vary", "origin");
    const response = grafservResultToResponse(
      {
        type: "buffer",
        statusCode: 202,
        headers: { "content-type": "application/json", "x-test": "yes" },
        buffer: Buffer.from('{"ok":true}'),
      },
      additional,
    );

    expect(response.status).toBe(202);
    expect(response.headers.get("x-test")).toBe("yes");
    expect(response.headers.get("vary")).toBe("origin");
    expect(response.headers.getSetCookie()).toEqual(["first=one; Path=/", "second=two; Path=/"]);
    await expect(response.text()).resolves.toBe('{"ok":true}');
  });

  it("streams Grafserv output and returns the iterator on cancellation", async () => {
    const returned = vi.fn(async () => ({
      done: true as const,
      value: undefined,
    }));
    async function* chunks() {
      try {
        yield Buffer.from("first");
        await new Promise(() => undefined);
      } finally {
        await returned();
      }
    }
    const result: BufferStreamResult = {
      type: "bufferStream",
      statusCode: 200,
      headers: { "content-type": "text/plain" },
      lowLatency: true,
      bufferIterator: chunks(),
    };
    const response = grafservResultToResponse(result);
    const reader = response.body!.getReader();

    expect(new TextDecoder().decode((await reader.read()).value)).toBe("first");
    await reader.cancel();
    expect(returned).toHaveBeenCalledOnce();
  });

  it("exposes safe errors and masks unexpected errors", async () => {
    const safe = grafservResultToResponse({
      type: "error",
      statusCode: 400,
      headers: {},
      error: httpError(400, "Bad request"),
    });
    const unsafe = grafservResultToResponse({
      type: "error",
      statusCode: 500,
      headers: {},
      error: new Error("database password"),
    });

    await expect(safe.text()).resolves.toBe("Bad request");
    await expect(unsafe.text()).resolves.toBe("Internal Server Error");
  });
});
