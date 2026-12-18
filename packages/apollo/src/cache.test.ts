import { InMemoryCache, gql } from "@apollo/client";
import { describe, expect, it } from "vitest";
import {
  createPostGraphileCacheConfig,
  readPostGraphileCacheMetadata,
  type PostGraphileCacheMetadata,
} from "./index.js";

const metadata: PostGraphileCacheMetadata = {
  version: 2,
  roots: { query: "RootRead" },
  node: {
    interfaceType: "Node",
    idField: "globalId",
    types: ["Thing", "Container"],
    defaultCodec: "base64JSON",
    codecOverrides: {},
    identifierOverrides: {},
  },
  possibleTypes: { SearchResult: ["Thing"] },
  connectionTypes: ["ThingConnection"],
  connections: {
    RootRead: { things: ["tenantId", "search", "condition", "orderBy"] },
    Container: { things: ["search"] },
  },
  singularFields: {
    RootRead: {
      node: "globalId",
      thingByGlobalId: "globalId",
      thingByDatabaseId: ["Thing", ["databaseId"]],
      thingByTenantIdAndDatabaseId: ["Thing", ["databaseId"], { tenantId: "tenantId" }],
    },
  },
};

const Edges = gql`
  query Edges(
    $tenantId: String
    $search: String
    $condition: String
    $orderBy: String
    $first: Int
    $last: Int
    $after: String
    $before: String
    $offset: Int
  ) {
    things(
      tenantId: $tenantId
      search: $search
      condition: $condition
      orderBy: $orderBy
      first: $first
      last: $last
      after: $after
      before: $before
      offset: $offset
    ) {
      __typename
      edges {
        cursor
        node {
          __typename
          globalId
          label
        }
      }
      pageInfo {
        startCursor
        endCursor
        hasNextPage
        hasPreviousPage
      }
      totalCount
    }
  }
`;
const Nodes = gql`
  query Nodes($tenantId: String, $first: Int, $after: String) {
    things(tenantId: $tenantId, first: $first, after: $after) {
      __typename
      nodes {
        __typename
        globalId
        label
      }
      pageInfo {
        startCursor
        endCursor
        hasNextPage
        hasPreviousPage
      }
      totalCount
    }
  }
`;
const EdgesWithoutCursors = gql`
  query EdgesWithoutCursors($tenantId: String, $first: Int, $after: String) {
    things(tenantId: $tenantId, first: $first, after: $after) {
      __typename
      edges {
        node {
          __typename
          globalId
          label
        }
      }
      pageInfo {
        startCursor
        endCursor
        hasNextPage
        hasPreviousPage
      }
      totalCount
    }
  }
`;
const BareEdges = gql`
  query BareEdges(
    $tenantId: String
    $condition: String
    $orderBy: String
    $first: Int
    $after: String
    $offset: Int
  ) {
    things(
      tenantId: $tenantId
      condition: $condition
      orderBy: $orderBy
      first: $first
      after: $after
      offset: $offset
    ) {
      __typename
      edges {
        cursor
        node {
          __typename
          globalId
          label
        }
      }
    }
  }
`;
const BareNestedEdges = gql`
  query BareNestedEdges($parent: String!, $first: Int) {
    container(id: $parent) {
      __typename
      globalId
      things(first: $first) {
        __typename
        edges {
          cursor
          node {
            __typename
            globalId
            label
          }
        }
      }
    }
  }
`;
const Count = gql`
  query Count($tenantId: String) {
    things(tenantId: $tenantId) {
      __typename
      totalCount
    }
  }
`;

function connection(id: string, representation: "edges" | "nodes" = "edges", hasNextPage = false) {
  const node = { __typename: "Thing", globalId: id, label: id };
  return {
    __typename: "ThingConnection",
    ...(representation === "edges" ? { edges: [{ cursor: id, node }] } : { nodes: [node] }),
    pageInfo: { startCursor: id, endCursor: id, hasNextPage, hasPreviousPage: id !== "one" },
    totalCount: 2,
  };
}

type EdgeResult = {
  things: {
    edges: Array<{ cursor: string; node: { globalId: string } | null }>;
    totalCount: number;
    pageInfo: {
      startCursor: string;
      endCursor: string;
      hasNextPage: boolean;
      hasPreviousPage: boolean;
    };
  };
};
type NodeResult = { things: { nodes: Array<{ globalId: string }>; totalCount: number } };

describe("PostGraphile cache configuration", () => {
  it("reads versioned serialized metadata", () => {
    expect(readPostGraphileCacheMetadata(JSON.parse(JSON.stringify(metadata)))).toEqual(metadata);
    expect(() => readPostGraphileCacheMetadata({ version: 1 })).toThrow(
      /Unsupported PostGraphile cache metadata version/,
    );
  });
  it("caches metadata-only queries and scalar connection nodes", () => {
    const cache = new InMemoryCache(createPostGraphileCacheConfig(metadata));
    const info = gql`
      query {
        things {
          __typename
          pageInfo {
            startCursor
            endCursor
          }
        }
      }
    `;
    cache.writeQuery({
      query: info,
      data: {
        things: {
          __typename: "ThingConnection",
          pageInfo: { startCursor: "one", endCursor: "one" },
        },
      },
    });
    expect(cache.readQuery({ query: info })).toEqual({
      things: { __typename: "ThingConnection", pageInfo: { startCursor: "one", endCursor: "one" } },
    });
    const query = gql`
      query Scalar($after: String) {
        things(after: $after) {
          __typename
          nodes
          edges {
            cursor
            node
          }
          pageInfo {
            startCursor
            endCursor
          }
        }
      }
    `;
    for (const id of ["one", "two"]) {
      cache.writeQuery({
        query,
        variables: id === "one" ? {} : { after: "one" },
        data: {
          things: {
            __typename: "ThingConnection",
            nodes: [id],
            edges: [{ cursor: id, node: id }],
            pageInfo: { startCursor: id, endCursor: id },
          },
        },
      });
    }
    expect(cache.readQuery<{ things: { nodes: string[] } }>({ query })?.things.nodes).toEqual([
      "one",
    ]);
  });
  it("normalizes renamed identity fields, fragments, and aliased IDs", () => {
    const cache = new InMemoryCache(createPostGraphileCacheConfig(metadata));
    const query = gql`
      query {
        thing {
          __typename
          identity: globalId
          label
        }
      }
    `;
    cache.writeQuery({
      query,
      data: { thing: { __typename: "Thing", identity: "one", label: "Ada" } },
    });
    const id = cache.identify({ __typename: "Thing", globalId: "one" });
    expect(id).toBe("one");
    expect(
      cache.readFragment({
        id: id!,
        fragment: gql`
          fragment Name on Node {
            ... on Thing {
              globalId
              label
            }
          }
        `,
      }),
    ).toMatchObject({ globalId: "one", label: "Ada" });
    expect(cache.identify({ __typename: "Thing", label: "no identity" })).toBeUndefined();
    expect(cache.identify({ __typename: "Other", id: "one" })).toBe("Other:one");
    expect(() =>
      cache.writeQuery({
        query: gql`
          query {
            thing {
              __typename
              label
            }
          }
        `,
        data: { thing: { __typename: "Thing", label: "focused" } },
      }),
    ).not.toThrow();
  });

  it("reads singular Node and primary-key lookups from normalized entities", () => {
    const cache = new InMemoryCache(createPostGraphileCacheConfig(metadata));
    const nodeId = btoa(JSON.stringify(["Thing", "database-one"]));
    cache.writeFragment({
      id: nodeId,
      fragment: gql`
        fragment CachedThing on Thing {
          __typename
          globalId
          databaseId
          tenantId
          label
        }
      `,
      data: {
        __typename: "Thing",
        globalId: nodeId,
        databaseId: "database-one",
        tenantId: "tenant-one",
        label: "cached",
      },
    });
    const byNodeId = gql`
      query ByNodeId($globalId: ID!) {
        thingByGlobalId(globalId: $globalId) {
          label
        }
      }
    `;
    const byDatabaseId = gql`
      query ByDatabaseId($databaseId: String!) {
        thingByDatabaseId(databaseId: $databaseId) {
          label
        }
      }
    `;
    expect(
      cache.readQuery<{ thingByGlobalId: { label: string } }>({
        query: byNodeId,
        variables: { globalId: nodeId },
      }),
    ).toEqual({ thingByGlobalId: { __typename: "Thing", label: "cached" } });
    expect(
      cache.readQuery<{ thingByDatabaseId: { label: string } }>({
        query: byDatabaseId,
        variables: { databaseId: "database-one" },
      }),
    ).toEqual({ thingByDatabaseId: { __typename: "Thing", label: "cached" } });
  });

  it("only uses a scoped singular reference when cached guard fields agree", () => {
    const cache = new InMemoryCache(createPostGraphileCacheConfig(metadata));
    const nodeId = btoa(JSON.stringify(["Thing", "database-one"]));
    cache.restore({
      [nodeId]: {
        __typename: "Thing",
        globalId: nodeId,
        tenantId: "tenant-one",
        label: "cached",
      },
    });
    const query = gql`
      query Scoped($tenantId: String!, $databaseId: String!) {
        thingByTenantIdAndDatabaseId(tenantId: $tenantId, databaseId: $databaseId) {
          label
        }
      }
    `;
    expect(
      cache.readQuery({
        query,
        variables: { tenantId: "tenant-one", databaseId: "database-one" },
      }),
    ).toEqual({
      thingByTenantIdAndDatabaseId: { __typename: "Thing", label: "cached" },
    });
    expect(
      cache.readQuery({
        query,
        variables: { tenantId: "other", databaseId: "database-one" },
      }),
    ).toBeNull();
  });

  it("requires an encoder for custom Node ID codecs", () => {
    const customMetadata: PostGraphileCacheMetadata = {
      ...metadata,
      node: { ...metadata.node!, codecOverrides: { Thing: "custom" } },
    };
    expect(() => createPostGraphileCacheConfig(customMetadata)).toThrow(
      /No Apollo Node ID encoder.*custom/,
    );
    const cache = new InMemoryCache(
      createPostGraphileCacheConfig(customMetadata, {
        nodeIdEncoders: { custom: (value) => JSON.stringify(value) },
      }),
    );
    expect(cache.identify({ __typename: "Thing", globalId: "custom-id" })).toBe("custom-id");
  });

  it("reuses an exact short response without treating it as a collection boundary", () => {
    const cache = new InMemoryCache(createPostGraphileCacheConfig(metadata));
    cache.writeQuery({
      query: BareEdges,
      variables: { first: 5, tenantId: "A" },
      data: {
        things: {
          __typename: "ThingConnection",
          edges: ["one", "two"].map((id) => ({
            cursor: id,
            node: { __typename: "Thing", globalId: id, label: id },
          })),
        },
      },
    });

    expect(
      cache
        .readQuery<EdgeResult>({
          query: BareEdges,
          variables: { first: 5, tenantId: "A" },
        })
        ?.things.edges.map((edge) => edge.node?.globalId),
    ).toEqual(["one", "two"]);
    expect(
      cache.readQuery({ query: BareEdges, variables: { first: 3, tenantId: "A" } }),
    ).toBeNull();
    expect(
      cache.readQuery({
        query: BareEdges,
        variables: { after: "one", first: 5, tenantId: "A" },
      }),
    ).toBeNull();
    expect(
      cache.readQuery({
        query: BareEdges,
        variables: { first: 5, offset: 1, tenantId: "A" },
      }),
    ).toBeNull();
    expect(
      cache.readQuery({ query: BareEdges, variables: { first: 5, tenantId: "B" } }),
    ).toBeNull();
    expect(
      cache.readQuery({
        query: BareEdges,
        variables: { condition: "OTHER", first: 5, tenantId: "A" },
      }),
    ).toBeNull();
    expect(
      cache.readQuery({
        query: BareEdges,
        variables: { first: 5, orderBy: "OTHER", tenantId: "A" },
      }),
    ).toBeNull();
  });

  it("does not reuse a short exact response for another parent", () => {
    const cache = new InMemoryCache(createPostGraphileCacheConfig(metadata));
    cache.writeQuery({
      query: BareNestedEdges,
      variables: { first: 5, parent: "A" },
      data: {
        container: {
          __typename: "Container",
          globalId: "A",
          things: {
            __typename: "ThingConnection",
            edges: ["one", "two"].map((id) => ({
              cursor: id,
              node: { __typename: "Thing", globalId: id, label: id },
            })),
          },
        },
      },
    });
    cache.writeQuery({
      query: BareNestedEdges,
      variables: { first: 5, parent: "B" },
      data: { container: { __typename: "Container", globalId: "B" } },
    });

    expect(
      cache
        .readQuery<{ container: { things: { edges: Array<{ node: { globalId: string } }> } } }>({
          query: BareNestedEdges,
          variables: { first: 5, parent: "A" },
        })
        ?.container.things.edges.map((edge) => edge.node.globalId),
    ).toEqual(["one", "two"]);
    expect(
      cache.readQuery({
        query: BareNestedEdges,
        variables: { first: 5, parent: "B" },
      }),
    ).toBeNull();
  });

  it("reuses empty exact responses across extraction without covering other requests", () => {
    const cache = new InMemoryCache(createPostGraphileCacheConfig(metadata));
    cache.writeQuery({
      query: BareEdges,
      variables: { first: 5, tenantId: "A" },
      data: { things: { __typename: "ThingConnection", edges: [] } },
    });
    const restored = new InMemoryCache(createPostGraphileCacheConfig(metadata)).restore(
      cache.extract(),
    );

    expect(
      restored.readQuery({ query: BareEdges, variables: { first: 5, tenantId: "A" } }),
    ).toEqual({ things: { __typename: "ThingConnection", edges: [] } });
    expect(
      restored.readQuery({ query: BareEdges, variables: { first: 4, tenantId: "A" } }),
    ).toBeNull();
  });

  it("does not reuse an exact short response after one of its entities is evicted", () => {
    const cache = new InMemoryCache(createPostGraphileCacheConfig(metadata));
    cache.writeQuery({
      query: BareEdges,
      variables: { first: 5 },
      data: { things: connection("one") },
    });
    cache.evict({ id: "one" });

    expect(cache.readQuery({ query: BareEdges, variables: { first: 5 } })).toBeNull();
  });

  it("returns exact cursor windows and reuses adjacent pages for a larger request", () => {
    const cache = new InMemoryCache(createPostGraphileCacheConfig(metadata));
    cache.writeQuery({
      query: Edges,
      variables: { first: 1, tenantId: "A" },
      data: { things: connection("one", "edges", true) },
    });
    cache.writeQuery({
      query: Edges,
      variables: { after: "one", first: 1, tenantId: "A" },
      data: { things: connection("two") },
    });

    expect(
      cache
        .readQuery<EdgeResult>({
          query: Edges,
          variables: { first: 1, tenantId: "A" },
        })
        ?.things.edges.map((edge) => edge.node?.globalId),
    ).toEqual(["one"]);
    expect(
      cache
        .readQuery<EdgeResult>({
          query: Edges,
          variables: { after: "one", first: 1, tenantId: "A" },
        })
        ?.things.edges.map((edge) => edge.node?.globalId),
    ).toEqual(["two"]);
    expect(
      cache
        .readQuery<EdgeResult>({
          query: Edges,
          variables: { first: 2, tenantId: "A" },
        })
        ?.things.edges.map((edge) => edge.node?.globalId),
    ).toEqual(["one", "two"]);
    expect(
      cache
        .readQuery<EdgeResult>({
          query: Edges,
          variables: { first: 50, tenantId: "A" },
        })
        ?.things.edges.map((edge) => edge.node?.globalId),
    ).toEqual(["one", "two"]);
    expect(
      cache.readQuery({
        query: Edges,
        variables: { after: "unknown", first: 1, tenantId: "A" },
      }),
    ).toBeNull();
  });

  it("positions edge pages from pageInfo when edge cursors were not selected", () => {
    const cache = new InMemoryCache(createPostGraphileCacheConfig(metadata));
    cache.writeQuery({
      query: EdgesWithoutCursors,
      variables: { first: 1, tenantId: "A" },
      data: { things: connection("one", "edges", true) },
    });
    cache.writeQuery({
      query: EdgesWithoutCursors,
      variables: { after: "one", first: 1, tenantId: "A" },
      data: { things: connection("two") },
    });

    expect(
      cache
        .readQuery<EdgeResult>({
          query: EdgesWithoutCursors,
          variables: { first: 2, tenantId: "A" },
        })
        ?.things.edges.map((edge) => edge.node?.globalId),
    ).toEqual(["one", "two"]);
  });

  it("uses offset and cursor coordinates over the same stored collection", () => {
    const cache = new InMemoryCache(createPostGraphileCacheConfig(metadata));
    cache.writeQuery({
      query: Edges,
      variables: { first: 1, offset: 0 },
      data: { things: connection("one", "edges", true) },
    });
    cache.writeQuery({
      query: Edges,
      variables: { first: 1, offset: 1 },
      data: { things: connection("two") },
    });

    expect(
      cache
        .readQuery<EdgeResult>({ query: Edges, variables: { first: 2, offset: 0 } })
        ?.things.edges.map((edge) => edge.node?.globalId),
    ).toEqual(["one", "two"]);
    expect(
      cache
        .readQuery<EdgeResult>({
          query: Edges,
          variables: { after: "one", first: 1 },
        })
        ?.things.edges.map((edge) => edge.node?.globalId),
    ).toEqual(["two"]);
  });

  it("misses incomplete ranges instead of returning partial windows", () => {
    const cache = new InMemoryCache(createPostGraphileCacheConfig(metadata));
    cache.writeQuery({
      query: Edges,
      variables: { first: 1, offset: 0 },
      data: { things: connection("one", "edges", true) },
    });
    cache.writeQuery({
      query: Edges,
      variables: { first: 1, offset: 2 },
      data: {
        things: {
          ...connection("three", "edges", true),
          totalCount: 3,
        },
      },
    });

    expect(cache.readQuery({ query: Edges, variables: { first: 3, offset: 0 } })).toBeNull();
  });

  it("reuses backward cursor windows without enlarging exact reads", () => {
    const cache = new InMemoryCache(createPostGraphileCacheConfig(metadata));
    cache.writeQuery({
      query: Edges,
      variables: { last: 1 },
      data: { things: connection("two") },
    });
    cache.writeQuery({
      query: Edges,
      variables: { before: "two", last: 1 },
      data: { things: connection("one", "edges", true) },
    });

    expect(
      cache
        .readQuery<EdgeResult>({ query: Edges, variables: { last: 1 } })
        ?.things.edges.map((edge) => edge.node?.globalId),
    ).toEqual(["two"]);
    expect(
      cache
        .readQuery<EdgeResult>({ query: Edges, variables: { last: 2 } })
        ?.things.edges.map((edge) => edge.node?.globalId),
    ).toEqual(["one", "two"]);
  });

  it("reuses nodes-only windows when their page boundaries establish adjacency", () => {
    const cache = new InMemoryCache(createPostGraphileCacheConfig(metadata));
    cache.writeQuery({
      query: Nodes,
      variables: { first: 1, tenantId: "A" },
      data: { things: connection("one", "nodes", true) },
    });
    cache.writeQuery({
      query: Nodes,
      variables: { after: "one", first: 1, tenantId: "A" },
      data: { things: connection("two", "nodes") },
    });

    expect(
      cache
        .readQuery<NodeResult>({
          query: Nodes,
          variables: { first: 2, tenantId: "A" },
        })
        ?.things.nodes.map((node) => node.globalId),
    ).toEqual(["one", "two"]);
  });

  it("preserves focused connection fields across page observations", () => {
    const cache = new InMemoryCache(createPostGraphileCacheConfig(metadata));
    cache.writeQuery({
      query: Edges,
      variables: { first: 1, tenantId: "A" },
      data: { things: connection("one", "edges", true) },
    });
    cache.writeQuery({
      query: Count,
      variables: { tenantId: "A" },
      data: { things: { __typename: "ThingConnection", totalCount: 7 } },
    });

    expect(
      cache.readQuery<EdgeResult>({
        query: Edges,
        variables: { first: 1, tenantId: "A" },
      })?.things.totalCount,
    ).toBe(7);
  });

  it("leaves nodes incomplete when edge nodes were not selected", () => {
    const cache = new InMemoryCache(createPostGraphileCacheConfig(metadata));
    const cursors = gql`
      query {
        things {
          __typename
          edges {
            cursor
          }
        }
      }
    `;
    const nodes = gql`
      query {
        things {
          __typename
          nodes {
            __typename
            globalId
            label
          }
        }
      }
    `;
    cache.writeQuery({
      query: cursors,
      data: { things: { __typename: "ThingConnection", edges: [{ cursor: "one" }] } },
    });
    expect(cache.diff({ query: cursors, optimistic: false }).complete).toBe(true);
    expect(cache.diff({ query: nodes, optimistic: false, returnPartialData: true }).complete).toBe(
      false,
    );
    expect(cache.readQuery({ query: nodes })).toBeNull();

    cache.writeQuery({ query: nodes, data: { things: connection("one", "nodes") } });
    expect(cache.diff({ query: nodes, optimistic: false }).complete).toBe(true);
  });

  it.each(["tenantId", "search", "condition", "orderBy"])(
    "separates collections by %s",
    (argument) => {
      const cache = new InMemoryCache(createPostGraphileCacheConfig(metadata));
      for (const value of ["A", "B"])
        cache.writeQuery({
          query: Edges,
          variables: { [argument]: value, first: 1 },
          data: { things: connection(value) },
        });
      expect(
        cache
          .readQuery<EdgeResult>({
            query: Edges,
            variables: { [argument]: "A", first: 1 },
          })
          ?.things.edges.map((edge) => edge.node?.globalId),
      ).toEqual(["A"]);
    },
  );

  it("treats an evicted entity as an incomplete window and preserves null nodes", () => {
    const cache = new InMemoryCache(createPostGraphileCacheConfig(metadata));
    const page = connection("one");
    cache.writeQuery({
      query: Edges,
      variables: { first: 2 },
      data: {
        things: {
          ...page,
          edges: [...("edges" in page ? page.edges : []), { cursor: "null", node: null }],
        },
      },
    });
    cache.evict({ id: cache.identify({ __typename: "Thing", globalId: "one" })! });
    expect(cache.readQuery({ query: Edges, variables: { first: 2 } })).toBeNull();

    cache.writeQuery({
      query: Edges,
      variables: { first: 1 },
      data: {
        things: {
          __typename: "ThingConnection",
          edges: [{ cursor: "null", node: null }],
          pageInfo: {
            startCursor: "null",
            endCursor: "null",
            hasNextPage: false,
            hasPreviousPage: false,
          },
          totalCount: 1,
        },
      },
    });
    expect(
      cache.readQuery<EdgeResult>({ query: Edges, variables: { first: 1 } })?.things.edges,
    ).toEqual([{ cursor: "null", node: null }]);
  });

  it("keeps nested collections separate by normalized parent", () => {
    const query = gql`
      query Nested($parent: String, $first: Int, $after: String) {
        container(id: $parent) {
          __typename
          globalId
          things(first: $first, after: $after) {
            __typename
            nodes {
              __typename
              globalId
              label
            }
            pageInfo {
              startCursor
              endCursor
              hasNextPage
              hasPreviousPage
            }
            totalCount
          }
        }
      }
    `;
    const cache = new InMemoryCache(createPostGraphileCacheConfig(metadata));
    for (const [parent, id, after] of [
      ["A", "one", null],
      ["A", "two", "one"],
      ["B", "other", null],
    ]) {
      cache.writeQuery({
        query,
        variables: { after, first: 1, parent },
        data: {
          container: {
            __typename: "Container",
            globalId: parent,
            things: connection(id!, "nodes"),
          },
        },
      });
    }
    type Nested = { container: { things: { nodes: Array<{ globalId: string }> } } };
    expect(
      cache
        .readQuery<Nested>({ query, variables: { first: 2, parent: "A" } })
        ?.container.things.nodes.map((node) => node.globalId),
    ).toEqual(["one", "two"]);
    expect(
      cache
        .readQuery<Nested>({ query, variables: { first: 1, parent: "B" } })
        ?.container.things.nodes.map((node) => node.globalId),
    ).toEqual(["other"]);
  });

  it("preserves sparse connection state across extraction and restoration", () => {
    const cache = new InMemoryCache(createPostGraphileCacheConfig(metadata));
    for (const [after, id] of [
      [null, "one"],
      ["one", "two"],
    ] as const)
      cache.writeQuery({
        query: Edges,
        variables: { after, first: 1 },
        data: { things: connection(id, "edges", id === "one") },
      });

    const restored = new InMemoryCache(createPostGraphileCacheConfig(metadata)).restore(
      cache.extract(),
    );
    expect(
      restored
        .readQuery<EdgeResult>({ query: Edges, variables: { first: 2 } })
        ?.things.edges.map((edge) => edge.node?.globalId),
    ).toEqual(["one", "two"]);
  });

  it("invalidates dependent coverage when a collection boundary is refreshed", () => {
    const cache = new InMemoryCache(createPostGraphileCacheConfig(metadata));
    cache.writeQuery({
      query: Edges,
      variables: { first: 1 },
      data: { things: connection("one", "edges", true) },
    });
    cache.writeQuery({
      query: Edges,
      variables: { after: "one", first: 1 },
      data: { things: connection("two") },
    });
    cache.writeQuery({
      query: Edges,
      variables: { first: 1 },
      data: { things: connection("fresh", "edges", true) },
    });

    expect(cache.readQuery({ query: Edges, variables: { first: 2 } })).toBeNull();
    expect(
      cache
        .readQuery<EdgeResult>({ query: Edges, variables: { first: 1 } })
        ?.things.edges.map((edge) => edge.node?.globalId),
    ).toEqual(["fresh"]);
  });

  it("merges explicit overrides without dropping other generated policies", () => {
    const config = createPostGraphileCacheConfig(metadata, {
      resultCaching: false,
      possibleTypes: { Other: ["Thing"] },
      typePolicies: {
        Thing: { keyFields: ["custom"] },
        RootRead: { fields: { things: { keyArgs: ["search"] }, extra: { merge: false } } },
      },
    });
    expect(config.resultCaching).toBe(false);
    expect(config.possibleTypes?.Node).toEqual(["Thing", "Container"]);
    expect(config.possibleTypes?.Other).toEqual(["Thing"]);
    expect(config.typePolicies?.RootRead?.queryType).toBe(true);
    expect(config.typePolicies?.RootRead?.fields?.things).toEqual({ keyArgs: ["search"] });
    expect(config.typePolicies?.Container?.fields?.things).toBeDefined();
    expect(config.typePolicies?.Thing?.keyFields).toEqual(["custom"]);
    expect(config).not.toHaveProperty("pagination");
  });
});
