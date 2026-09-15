# Basic PostgreSQL + PostGraphile example

This is a complete application-owned Node process. PgKit adds authentication to
that process; there is no separate PgKit or Better Auth service.

The application's [response plugin](src/response.ts) connects Grafserv's Node
HTTP response to Core's `PgKitResponseAdapter`. Auth uses that shared interface
for cookies, without depending on Node HTTP or Next.js.

From the repository root:

```sh
npm run build
npm run db:up --workspace @pgkit/example-basic
npm run migrate --workspace @pgkit/example-basic
npm run start --workspace @pgkit/example-basic
```

Open `http://localhost:5678` for GraphiQL. A sign-up and authenticated fetch can
be one operation:

```graphql
mutation SignUp {
  pgKitSignUp(
    input: { name: "Ada", email: "ada@example.com", password: "correct horse battery staple" }
  ) {
    user {
      id
      email
    }
    query {
      pgKitSession {
        user {
          id
          email
        }
      }
      allProfiles {
        nodes {
          userId
          displayName
        }
      }
    }
  }
}
```

To inspect SQL without applying it:

```sh
npm run generate --workspace @pgkit/example-basic
```

Remove the disposable database with:

```sh
npm run db:down --workspace @pgkit/example-basic
```
