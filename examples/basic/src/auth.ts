import { createManagedPgKitAuth } from "@pgkit/auth";

export const auth = createManagedPgKitAuth({
  database:
    process.env.DATABASE_URL ?? "postgres://postgres:postgres@localhost:54329/pgkit_example",
  betterAuth: {
    secret: process.env.BETTER_AUTH_SECRET ?? "example-only-secret-that-is-at-least-32-characters",
    baseURL: "http://localhost:5678",
    emailAndPassword: { enabled: true },
  },
  postgraphile: {
    anonymousRole: "app_anonymous",
    authenticatedRole: "app_user",
  },
});
