/** Route paths and optional features for the Next.js PostGraphile preset. */
export interface NextjsPresetOptions {
  /** GraphQL route path. Defaults to `/api/graphql`. */
  readonly graphqlPath?: string;

  /** Schema-watch SSE path. Defaults to `<graphqlPath>/events`. */
  readonly eventStreamPath?: string;

  /** Ruru asset path. Defaults to `<graphqlPath>/ruru-static/`. */
  readonly ruruStaticPath?: string;

  /** Serve Ruru. Defaults to true only when NODE_ENV is `development`. */
  readonly ruru?: boolean;

  /** Watch the schema and expose its SSE stream. Defaults to the Ruru setting. */
  readonly schemaWatch?: boolean;

  /** Permit GraphQL queries over GET. Defaults to false. */
  readonly graphqlOverGET?: boolean;
}

interface ResolvedNextjsOptions {
  readonly graphqlPath: string;
  readonly eventStreamPath: string;
  readonly ruruStaticPath: string;
  readonly ruru: boolean;
  readonly schemaWatch: boolean;
  readonly graphqlOverGET: boolean;
}

function normalizePath(path: string, trailingSlash: boolean): string {
  if (!path.startsWith("/") || path.includes("?") || path.includes("#")) {
    throw new TypeError(`Expected an absolute URL path; received ${JSON.stringify(path)}.`);
  }

  if (path !== "/") {
    path = path.replace(/\/+$/, "");
  }

  if (trailingSlash && path !== "/") {
    return `${path}/`;
  }

  return path;
}

function childPath(parent: string, child: string): string {
  if (parent === "/") {
    return `/${child}`;
  }

  return `${parent}/${child}`;
}

function resolveOptions(options: NextjsPresetOptions): ResolvedNextjsOptions {
  const graphqlPath = normalizePath(options.graphqlPath ?? "/api/graphql", false);
  const eventStreamPath = normalizePath(
    options.eventStreamPath ?? childPath(graphqlPath, "events"),
    false,
  );
  const ruruStaticPath = normalizePath(
    options.ruruStaticPath ?? childPath(graphqlPath, "ruru-static"),
    true,
  );
  const ruru = options.ruru ?? process.env.NODE_ENV === "development";

  return {
    graphqlPath,
    eventStreamPath,
    ruruStaticPath,
    ruru,
    schemaWatch: options.schemaWatch ?? ruru,
    graphqlOverGET: options.graphqlOverGET ?? false,
  };
}

/**
 * Create a standalone preset fragment for Next.js Route Handlers.
 * Add it to the application's `extends` array before calling `postgraphile()`;
 * schema watching is selected during PostGraphile construction. This helper
 * starts no service and always disables WebSockets. Explicit application preset
 * settings can override the fragment through normal Graphile composition.
 */
export function makeNextjsPreset(options: NextjsPresetOptions = {}): GraphileConfig.Preset {
  const { graphqlPath, eventStreamPath, ruruStaticPath, ruru, schemaWatch, graphqlOverGET } =
    resolveOptions(options);

  return {
    grafserv: {
      eventStreamPath,
      graphqlPath,
      graphqlOverGET,
      graphiql: ruru,
      graphiqlOnGraphQLGET: ruru,
      graphiqlPath: graphqlPath,
      graphiqlStaticPath: ruruStaticPath,
      watch: schemaWatch,
      websockets: false,
    },
    ruru: {
      endpoint: graphqlPath,
      staticPath: ruruStaticPath,
    },
  };
}
