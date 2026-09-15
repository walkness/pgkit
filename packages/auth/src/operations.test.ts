import { betterAuth, type BetterAuthOptions } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { describe, expect, it, vi } from "vitest";
import { createAuthOperations, refreshAuthSession } from "./operations.js";
import type { PgKitAuthRequestState } from "./types.js";

async function fixture() {
  const auth = betterAuth<BetterAuthOptions>({
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    baseURL: "https://example.test",
    secret: "test-secret-that-is-at-least-32-characters",
    emailAndPassword: { enabled: true },
    session: { expiresIn: 60, updateAge: 0 },
  });
  const input = { name: "Ada", email: "ada@example.test", password: "password123" };
  const signup = await auth.api.signUpEmail({ body: input, returnHeaders: true });
  const state: PgKitAuthRequestState = {
    headers: new Headers({
      cookie: signup.headers
        .getSetCookie()
        .map((cookie) => cookie.split(";", 1)[0])
        .join("; "),
    }),
    pgSettings: {},
    response: {
      committed: false,
      appendCookie: vi.fn(),
      appendHeader: vi.fn(),
      setHeader: vi.fn(),
    },
    session: null,
  };
  const settings = (session: PgKitAuthRequestState["session"]) => ({
    "pgkit.user_id": session?.user.id,
  });
  return { auth, state, input, user: signup.response.user, settings };
}

describe("Better Auth session renewal", () => {
  it("delivers a real renewal cookie and updates the shared session settings", async () => {
    const { auth, state, user, settings } = await fixture();
    const pgSettings = state.pgSettings;

    await refreshAuthSession(auth, state, settings);

    expect(state.session?.user.id).toBe(user.id);
    expect(state.pgSettings).toBe(pgSettings);
    expect(pgSettings["pgkit.user_id"]).toBe(user.id);
    expect(state.response?.appendCookie).toHaveBeenCalledWith(
      expect.stringMatching(/session_token=.*Max-Age=60/),
    );
  });

  it.each([undefined, true] as const)(
    "reads sessions with an unavailable response (%s)",
    async (committed) => {
      const { auth, state, settings } = await fixture();
      const response = state.response!;
      const readState = { ...state, response: committed ? { ...response, committed } : undefined };

      await refreshAuthSession(auth, readState, settings);

      expect(readState.session).not.toBeNull();
      expect(response.appendCookie).not.toHaveBeenCalled();
    },
  );

  it("delivers renewal cookies when refreshing after sign-in", async () => {
    const { auth, state, input, settings } = await fixture();
    state.headers.delete("cookie");

    await createAuthOperations(auth, settings).signIn(state, input);

    expect(state.session?.user.email).toBe(input.email);
    // One cookie comes from sign-in, then another from the subsequent session read.
    expect(state.response?.appendCookie).toHaveBeenCalledTimes(2);
  });
});
