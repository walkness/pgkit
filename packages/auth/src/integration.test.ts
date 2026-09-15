import { describe, expect, it } from "vitest";
import type { Auth, BetterAuthOptions } from "better-auth";
import { integrateExternalBetterAuth } from "./index.js";

describe("external Better Auth integration", () => {
  it("never registers migrations", () => {
    const auth = {
      handler: async () => new Response(),
      api: { getSession: async () => null },
    } as unknown as Auth<BetterAuthOptions>;

    const integrated = integrateExternalBetterAuth({ auth });

    expect(integrated.auth).toBe(auth);
    expect(integrated.handler).toBe(auth.handler);
    expect(integrated.integration).toEqual({ id: "pgkit-auth-external" });
    expect(integrated.integration.migrations).toBeUndefined();
    expect(integrated.integration.release).toBeUndefined();
    expect(integrated.postgraphile.preset.plugins).toHaveLength(2);
  });
});
