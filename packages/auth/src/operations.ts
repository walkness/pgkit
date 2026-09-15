import { applyResponseCookies, requireResponseAdapter, setSession } from "./state.js";
import type { BetterAuthInstance, BetterAuthSession, PgKitAuthRequestState } from "./types.js";

interface SignInInput {
  readonly email: string;
  readonly password: string;
  readonly rememberMe?: boolean;
}

interface SignUpInput extends SignInInput {
  readonly name: string;
}

export type SessionSettings = (session: BetterAuthSession) => Record<string, string | undefined>;

/** Read the session and deliver renewal cookies before updating execution state. */
export async function refreshAuthSession(
  auth: BetterAuthInstance,
  state: PgKitAuthRequestState,
  settingsForSession: SessionSettings,
): Promise<void> {
  const canWriteCookies = state.response !== undefined && !state.response.committed;
  const { headers, response: session } = await auth.api.getSession({
    headers: state.headers,
    query: { disableRefresh: !canWriteCookies },
    returnHeaders: true,
  });

  if (canWriteCookies) applyResponseCookies(state, headers);
  setSession(state, session, settingsForSession(session));
}

/** Validate cookie delivery before invoking Better Auth's state-changing API. */
async function callWithHeaders<T>(
  state: PgKitAuthRequestState,
  call: () => Promise<{ headers: Headers; response: T }>,
): Promise<T> {
  requireResponseAdapter(state);

  const result = await call();
  applyResponseCookies(state, result.headers);

  return result.response;
}

/**
 * Auth side effects shared by the Grafast mutation plans. Better Auth owns
 * credential validation and session creation; PgKit delivers cookies and
 * updates the same execution's session/RLS context.
 */
export function createAuthOperations(
  auth: BetterAuthInstance,
  settingsForSession: SessionSettings,
) {
  return {
    async signUp(state: PgKitAuthRequestState, input: SignUpInput) {
      const response = await callWithHeaders(state, () =>
        auth.api.signUpEmail({
          headers: state.headers,
          body: input,
          returnHeaders: true,
        }),
      );

      await refreshAuthSession(auth, state, settingsForSession);
      return response.user;
    },

    async signIn(state: PgKitAuthRequestState, input: SignInInput) {
      const response = await callWithHeaders(state, () =>
        auth.api.signInEmail({
          headers: state.headers,
          body: input,
          returnHeaders: true,
        }),
      );

      await refreshAuthSession(auth, state, settingsForSession);
      return response.user;
    },

    async signOut(state: PgKitAuthRequestState): Promise<void> {
      await callWithHeaders(state, () =>
        auth.api.signOut({ headers: state.headers, returnHeaders: true }),
      );

      setSession(state, null, settingsForSession(null));
    },
  };
}

export type AuthOperations = ReturnType<typeof createAuthOperations>;
export type { SignInInput, SignUpInput };
