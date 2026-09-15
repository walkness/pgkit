/** Session reads are available whether auth mutations are enabled or not. */
export const sessionTypeDefs = /* GraphQL */ `
  """
  The public identity fields exposed by PgKit, not an application profile.
  """
  type PgKitAuthUser {
    id: ID!
    name: String!
    email: String!
    emailVerified: Boolean!
    image: String
    """
    ISO 8601 creation timestamp.
    """
    createdAt: String!
    """
    ISO 8601 last-update timestamp.
    """
    updatedAt: String!
  }

  """
  Session metadata. The session token is deliberately not exposed.
  """
  type PgKitAuthSession {
    id: ID!
    """
    ISO 8601 expiration timestamp.
    """
    expiresAt: String!
    createdAt: String!
    updatedAt: String!
    userId: ID!
    user: PgKitAuthUser!
  }

  extend type Query {
    """
    The current session, or null for an anonymous request.
    """
    pgKitSession: PgKitAuthSession
  }
`;

/** Basic auth flows; additional Better Auth flows remain accessible through its native API. */
export const mutationTypeDefs = /* GraphQL */ `
  """
  Email/password registration, validated by Better Auth.
  """
  input PgKitSignUpInput {
    name: String!
    email: String!
    password: String!
    rememberMe: Boolean
  }

  """
  Email/password credentials, validated by Better Auth.
  """
  input PgKitSignInInput {
    email: String!
    password: String!
    rememberMe: Boolean
  }

  """
  Identity returned by signup or login, with access to the updated query context.
  """
  type PgKitAuthPayload {
    user: PgKitAuthUser!
    """
    Application fields executed with the session established by this mutation.
    """
    query: Query!
  }

  """
  Logout result, with access to the anonymous query context.
  """
  type PgKitSignOutPayload {
    success: Boolean!
    """
    Application fields executed after the session has been cleared.
    """
    query: Query!
  }

  extend type Mutation {
    """
    Register with email/password. Requires an uncommitted PgKit response adapter.
    """
    pgKitSignUp(input: PgKitSignUpInput!): PgKitAuthPayload!
    """
    Log in with email/password. Requires an uncommitted PgKit response adapter.
    """
    pgKitSignIn(input: PgKitSignInInput!): PgKitAuthPayload!
    """
    End the current session. Requires an uncommitted PgKit response adapter.
    """
    pgKitSignOut: PgKitSignOutPayload!
  }
`;
