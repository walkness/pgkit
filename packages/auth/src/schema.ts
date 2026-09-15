import { context, lambda, sideEffect } from "postgraphile/grafast";
import { extendSchema, type ExtensionDefinition } from "postgraphile/utils";
import type { AuthOperations, SignInInput, SignUpInput } from "./operations.js";
import { mutationTypeDefs, sessionTypeDefs } from "./schema-definition.js";
import type { BetterAuthSession } from "./types.js";

function userForGraphQL(user: NonNullable<BetterAuthSession>["user"]) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    emailVerified: user.emailVerified,
    image: user.image,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
}

function sessionForGraphQL(session: BetterAuthSession) {
  if (!session) return null;

  return {
    id: session.session.id,
    createdAt: session.session.createdAt.toISOString(),
    updatedAt: session.session.updatedAt.toISOString(),
    expiresAt: session.session.expiresAt.toISOString(),
    userId: session.session.userId,
    user: userForGraphQL(session.user),
  };
}

/** Grafast mutation and payload plans, included only when auth flows are enabled. */
function mutationObjects(operations: AuthOperations): ExtensionDefinition["objects"] {
  return {
    Mutation: {
      plans: {
        pgKitSignUp(_$root, fieldArgs) {
          const $input = fieldArgs.getRaw("input");

          return sideEffect({ $context: context(), $input }, async ({ $context, $input }) => {
            const user = await operations.signUp($context.pgKitAuth, $input as SignUpInput);
            return { user: userForGraphQL(user) };
          });
        },
        pgKitSignIn(_$root, fieldArgs) {
          const $input = fieldArgs.getRaw("input");

          return sideEffect({ $context: context(), $input }, async ({ $context, $input }) => {
            const user = await operations.signIn($context.pgKitAuth, $input as SignInInput);
            return { user: userForGraphQL(user) };
          });
        },
        pgKitSignOut() {
          return sideEffect(context(), async ($context) => {
            await operations.signOut($context.pgKitAuth);
            return { success: true };
          });
        },
      },
    },
    PgKitAuthPayload: {
      plans: {
        query($payload) {
          return $payload;
        },
      },
    },
    PgKitSignOutPayload: {
      plans: {
        query($payload) {
          return $payload;
        },
      },
    },
  };
}

/** Create the schema-only plugin. Request preparation belongs to the complete preset. */
export function createSchemaPlugin(
  operations: AuthOperations,
  exposeMutations: boolean,
): GraphileConfig.Plugin {
  const typeDefs = [sessionTypeDefs];
  const objects: NonNullable<ExtensionDefinition["objects"]> = {
    Query: {
      plans: {
        pgKitSession() {
          return lambda(
            context(),
            (grafastContext) => sessionForGraphQL(grafastContext.pgKitAuth.session),
            true,
          );
        },
      },
    },
  };

  if (exposeMutations) {
    typeDefs.push(mutationTypeDefs);
    Object.assign(objects, mutationObjects(operations));
  }

  return extendSchema({ typeDefs: typeDefs.join("\n"), objects }, "PgKitAuthSchemaPlugin");
}
