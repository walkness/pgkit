import { postgraphile } from "postgraphile";
import { afterEach, describe, expect, it, vi } from "vitest";

import { makeNextGrafserv, makeNextjsPreset } from "./index.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("makeNextjsPreset", () => {
  it("applies safe defaults for a production route handler", () => {
    const preset = makeNextjsPreset({ ruru: false });

    expect(preset.extends).toBeUndefined();
    expect(preset.grafserv).toMatchObject({
      graphqlPath: "/api/graphql",
      eventStreamPath: "/api/graphql/events",
      graphiqlStaticPath: "/api/graphql/ruru-static/",
      graphqlOverGET: false,
      graphiql: false,
      watch: false,
      websockets: false,
    });
    expect(preset.ruru).toMatchObject({
      endpoint: "/api/graphql",
      staticPath: "/api/graphql/ruru-static/",
    });
  });

  it("supports explicit paths, Ruru, schema watching, and GraphQL GET", () => {
    const preset = makeNextjsPreset({
      graphqlPath: "/gql/",
      eventStreamPath: "/gql/watch/",
      ruruStaticPath: "/assets/ruru",
      ruru: true,
      schemaWatch: true,
      graphqlOverGET: true,
    });

    expect(preset.grafserv).toMatchObject({
      graphqlPath: "/gql",
      eventStreamPath: "/gql/watch",
      graphiqlStaticPath: "/assets/ruru/",
      graphqlOverGET: true,
      graphiql: true,
      watch: true,
      websockets: false,
    });
  });

  it("rejects values that are not URL paths", () => {
    expect(() => makeNextjsPreset({ graphqlPath: "api/graphql" })).toThrow(/absolute URL path/);
    expect(() => makeNextjsPreset({ eventStreamPath: "/events?watch=1" })).toThrow(
      /absolute URL path/,
    );
    expect(() => makeNextjsPreset({ ruruStaticPath: "/assets#ruru" })).toThrow(/absolute URL path/);
  });

  it("keeps root endpoints and their child asset paths normalized", () => {
    const preset = makeNextjsPreset({ graphqlPath: "/", ruru: false });

    expect(preset.grafserv).toMatchObject({
      graphqlPath: "/",
      eventStreamPath: "/events",
      graphiqlStaticPath: "/ruru-static/",
    });
  });

  it("enables Ruru and schema watching by default only in development", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(makeNextjsPreset().grafserv).toMatchObject({
      graphiql: true,
      watch: true,
    });

    vi.stubEnv("NODE_ENV", "production");
    expect(makeNextjsPreset().grafserv).toMatchObject({
      graphiql: false,
      watch: false,
    });
  });

  it("allows schema watching to be configured independently of Ruru", () => {
    const preset = makeNextjsPreset({ ruru: false, schemaWatch: true });

    expect(preset.grafserv).toMatchObject({ graphiql: false, watch: true });
  });
});

describe("PostGraphile composition", () => {
  it("attaches the Next.js adapter through createServ", async () => {
    const instance = postgraphile({
      extends: [makeNextjsPreset({ ruru: false })],
    });
    const server = instance.createServ(makeNextGrafserv());

    expect(typeof server.handleRequest).toBe("function");
    await instance.release();
  });
});
