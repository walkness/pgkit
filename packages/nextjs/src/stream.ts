import type { Result } from "postgraphile/grafserv";

/**
 * Register an active stream's close callback with its HTTP host.
 * The host invokes `close` on shutdown. The returned callback removes the stream
 * from the host's registry after completion, cancellation, or failure.
 */
export type RegisterResponseStream = (close: () => Promise<void>) => () => void;

/** Bridge a Grafserv iterator to a Web stream with cancellation and shutdown cleanup. */
export function createResponseStream(
  result: Extract<Result, { type: "bufferStream" }>,
  signal: AbortSignal,
  registerStream?: RegisterResponseStream,
): ReadableStream<Uint8Array> {
  const iterator = result.bufferIterator;
  let finished = false;
  let unregister = (): void => undefined;

  const detach = (): void => {
    finished = true;
    signal.removeEventListener("abort", abort);
    unregister();
  };

  const finish = async (): Promise<void> => {
    if (finished) return;

    detach();
    await iterator.return();
  };

  const abort = (): void => {
    void finish().catch(() => undefined);
  };

  if (signal.aborted) {
    abort();
  } else {
    signal.addEventListener("abort", abort, { once: true });
  }

  if (!finished && registerStream) {
    unregister = registerStream(finish);
  }

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (finished) {
        controller.close();
        return;
      }

      try {
        const next = await iterator.next();
        if (next.done) {
          detach();
          controller.close();
        } else {
          controller.enqueue(new Uint8Array(next.value));
        }
      } catch (error) {
        detach();
        controller.error(error);
      }
    },
    async cancel() {
      await finish();
    },
  });
}
