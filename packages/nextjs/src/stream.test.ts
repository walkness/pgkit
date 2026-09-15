import { Buffer } from "node:buffer";
import type { BufferStreamResult } from "postgraphile/grafserv";
import { describe, expect, it, vi } from "vitest";

import { createResponseStream, type RegisterResponseStream } from "./stream.js";

function streamResult(bufferIterator: BufferStreamResult["bufferIterator"]): BufferStreamResult {
  return {
    type: "bufferStream",
    statusCode: 200,
    headers: {},
    lowLatency: true,
    bufferIterator,
  };
}

describe("response stream lifecycle", () => {
  it("unregisters a stream when its iterator completes", async () => {
    async function* chunks() {
      yield Buffer.from("first");
    }

    const unregister = vi.fn();
    const register: RegisterResponseStream = () => unregister;
    const stream = createResponseStream(
      streamResult(chunks()),
      new AbortController().signal,
      register,
    );
    const reader = stream.getReader();

    expect(new TextDecoder().decode((await reader.read()).value)).toBe("first");
    await expect(reader.read()).resolves.toMatchObject({ done: true });
    expect(unregister).toHaveBeenCalledOnce();
  });

  it("unregisters a stream when its iterator throws", async () => {
    // eslint-disable-next-line require-yield -- Exercise a generator that fails before yielding.
    async function* chunks() {
      throw new Error("Stream failed");
    }

    const unregister = vi.fn();
    const stream = createResponseStream(
      streamResult(chunks()),
      new AbortController().signal,
      () => unregister,
    );

    await expect(stream.getReader().read()).rejects.toThrow("Stream failed");
    expect(unregister).toHaveBeenCalledOnce();
  });

  it("returns an iterator once when the host closes a stream before reading", async () => {
    async function* chunks() {
      yield Buffer.from("first");
    }

    const iterator = chunks();
    const returned = vi.spyOn(iterator, "return");
    let close: (() => Promise<void>) | undefined;
    const unregister = vi.fn();
    const register: RegisterResponseStream = (callback) => {
      close = callback;
      return unregister;
    };
    const stream = createResponseStream(
      streamResult(iterator),
      new AbortController().signal,
      register,
    );

    // Close synchronously before the stream's first automatic pull can run.
    if (!close) {
      throw new Error("Expected the stream to register its close callback");
    }

    const closed = close();
    await closed;
    await close();

    await expect(stream.getReader().read()).resolves.toMatchObject({
      done: true,
    });
    expect(returned).toHaveBeenCalledOnce();
    expect(unregister).toHaveBeenCalledOnce();
  });
});
