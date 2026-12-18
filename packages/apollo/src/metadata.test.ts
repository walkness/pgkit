import { postgraphile } from "postgraphile";
import { constant } from "postgraphile/grafast";
import { PostGraphileAmberPreset } from "postgraphile/presets/amber";
import { describe, expect, it } from "vitest";
import { getPostGraphileCacheMetadata, PgKitApolloPreset } from "./server.js";

const fixture: GraphileConfig.Plugin = {
  name: "PgKitApolloMetadataFixture",
  inflection: {
    replace: {
      builtin(previous, _preset, name) {
        return name === "Query" ? "RootRead" : previous!(name);
      },
      nodeIdFieldName() {
        return "globalId";
      },
    },
  },
  schema: {
    hooks: {
      init(_, build) {
        build.registerCursorConnection({
          typeName: "String",
          connectionTypeName: "Results",
          edgeTypeName: "ResultEdge",
        });
        build.registerObjectType(
          "Container",
          {},
          () => ({
            fields: () => ({
              nested: {
                type: build.getOutputTypeByName("Results"),
                args: {
                  first: { type: build.graphql.GraphQLInt },
                  after: { type: build.getInputTypeByName("Cursor") },
                  organizationId: { type: build.graphql.GraphQLString },
                  search: { type: build.graphql.GraphQLString },
                },
              },
            }),
          }),
          "Apollo nested connection fixture",
        );
        build.registerNodeIdHandler!({
          typeName: "Container",
          codec: build.getNodeIdCodec!("base64JSON"),
          match(value: unknown) {
            return Array.isArray(value) && value[0] === "Container";
          },
          getIdentifiers() {
            return ["one"];
          },
          plan() {
            return constant(["Container", "one"]);
          },
          getSpec() {
            return constant("one");
          },
          get() {
            return constant({ globalId: "one" });
          },
        });
        build.registerObjectType(
          "FakeConnection",
          {},
          () => ({ fields: { value: { type: build.graphql.GraphQLString } } }),
          "Apollo non-connection fixture",
        );
        return _;
      },
      GraphQLObjectType_fields(fields, build, { scope }) {
        if (!scope.isRootQuery) return fields;
        return {
          ...fields,
          container: { type: build.getOutputTypeByName("Container") },
          fake: { type: build.getOutputTypeByName("FakeConnection") },
          results: {
            type: build.getOutputTypeByName("Results"),
            args: {
              first: { type: build.graphql.GraphQLInt },
              last: { type: build.graphql.GraphQLInt },
              after: { type: build.getInputTypeByName("Cursor") },
              before: { type: build.getInputTypeByName("Cursor") },
              offset: { type: build.graphql.GraphQLInt },
              condition: { type: build.graphql.GraphQLString },
              filter: { type: build.graphql.GraphQLString },
              orderBy: { type: build.graphql.GraphQLString },
              tenantId: { type: build.graphql.GraphQLString },
            },
          },
        };
      },
    },
  },
};

describe("Apollo schema metadata", () => {
  it("uses schema hooks and final inflection for root, nested, and custom connections", async () => {
    const instance = postgraphile({
      extends: [PostGraphileAmberPreset, PgKitApolloPreset],
      plugins: [fixture],
    });
    try {
      const schema = await instance.getSchema();
      const metadata = getPostGraphileCacheMetadata(schema);
      expect(metadata.roots.query).toBe("RootRead");
      expect(metadata.connectionTypes).toContain("Results");
      expect(metadata.connectionTypes).not.toContain("FakeConnection");
      expect(metadata.connections.RootRead?.results).toEqual([
        "condition",
        "filter",
        "orderBy",
        "tenantId",
      ]);
      expect(metadata.connections.Container?.nested).toEqual(["organizationId", "search"]);
      expect(metadata.node).toMatchObject({
        interfaceType: "Node",
        idField: "globalId",
        defaultCodec: "base64JSON",
      });
      expect(metadata.node?.types).toContain("RootRead");
      expect(metadata.node?.types).toContain("Container");
      expect(metadata.possibleTypes.Node).toBeUndefined();
      expect(metadata.singularFields.RootRead?.node).toBe("globalId");
      expect(
        Object.values(metadata.singularFields.RootRead ?? {}).filter(
          (field) => typeof field === "string",
        ),
      ).toContain("globalId");
      expect(JSON.parse(JSON.stringify(metadata))).toEqual(metadata);
    } finally {
      await instance.release();
    }
  });

  it("requires explicit composition", async () => {
    const instance = postgraphile({ extends: [PostGraphileAmberPreset] });
    try {
      const schema = await instance.getSchema();
      expect(() => getPostGraphileCacheMetadata(schema)).toThrow(/Compose PgKitApolloPreset/);
    } finally {
      await instance.release();
    }
  });
});
