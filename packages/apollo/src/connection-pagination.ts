import type { FieldPolicy, Reference, StoreObject } from "@apollo/client";

type Node = StoreObject | Reference | string | number | boolean | null;
interface Edge {
  readonly [key: string]: unknown;
  readonly cursor?: string | null;
  readonly node?: Node;
}
interface PageInfo {
  readonly [key: string]: unknown;
  readonly startCursor?: string | null;
  readonly endCursor?: string | null;
  readonly hasNextPage?: boolean;
  readonly hasPreviousPage?: boolean;
}
interface Connection {
  readonly [key: string]: unknown;
  readonly edges?: readonly Edge[];
  readonly nodes?: readonly Node[];
  readonly pageInfo?: PageInfo | null;
}
interface PaginationArguments {
  readonly after?: string;
  readonly before?: string;
  readonly first?: number;
  readonly last?: number;
  readonly offset: number;
}
interface Window {
  readonly arguments: PaginationArguments;
  readonly edges?: readonly Edge[];
  readonly pageInfo?: PageInfo | null;
  readonly value: Omit<Connection, "edges" | "nodes" | "pageInfo">;
}
interface StoredConnection {
  readonly __pgKitConnection: true;
  readonly value: Omit<Connection, "edges" | "nodes" | "pageInfo">;
  readonly windows: readonly Window[];
}
interface PositionedWindow {
  readonly start: number;
  readonly window: Window;
}

function paginationArguments(args: Record<string, unknown> | null): PaginationArguments {
  return {
    ...(typeof args?.after === "string" ? { after: args.after } : {}),
    ...(typeof args?.before === "string" ? { before: args.before } : {}),
    ...(typeof args?.first === "number" ? { first: args.first } : {}),
    ...(typeof args?.last === "number" ? { last: args.last } : {}),
    offset: typeof args?.offset === "number" ? args.offset : 0,
  };
}

function argumentsKey(args: PaginationArguments): string {
  return JSON.stringify([args.after, args.before, args.first, args.last, args.offset]);
}

function edgeCursor(edge: Edge | undefined): string | undefined {
  return typeof edge?.cursor === "string" ? edge.cursor : undefined;
}

function incomingEdges(connection: Connection): readonly Edge[] | undefined {
  if (connection.edges) {
    return connection.edges.map((edge, index) => {
      const node = connection.nodes?.[index];
      return {
        ...edge,
        ...(node === undefined ? {} : { node }),
        ...(edge.cursor == null && index === 0 && connection.pageInfo?.startCursor
          ? { cursor: connection.pageInfo.startCursor }
          : {}),
        ...(edge.cursor == null &&
        index === connection.edges!.length - 1 &&
        connection.pageInfo?.endCursor
          ? { cursor: connection.pageInfo.endCursor }
          : {}),
      };
    });
  }
  if (!connection.nodes) return undefined;
  return connection.nodes.map((node, index) => ({
    node,
    ...(index === 0 && connection.pageInfo?.startCursor
      ? { cursor: connection.pageInfo.startCursor }
      : {}),
    ...(index === connection.nodes!.length - 1 && connection.pageInfo?.endCursor
      ? { cursor: connection.pageInfo.endCursor }
      : {}),
  }));
}

function windowValue(connection: Connection): Window["value"] {
  const value: Record<string, unknown> = {};
  for (const [name, field] of Object.entries(connection)) {
    if (name !== "edges" && name !== "nodes" && name !== "pageInfo") value[name] = field;
  }
  return value;
}

function positionWindows(windows: readonly Window[]): readonly PositionedWindow[] {
  const positioned = new Map<Window, number>();
  const cursorPositions = new Map<string, number>();

  function place(window: Window, start: number): boolean {
    if (start < 0 || positioned.has(window)) return false;
    positioned.set(window, start);
    window.edges?.forEach((edge, index) => {
      const cursor = edgeCursor(edge);
      if (cursor && !cursorPositions.has(cursor)) cursorPositions.set(cursor, start + index);
    });
    return true;
  }

  for (const window of windows) {
    const args = window.arguments;
    if (!args.after && !args.before && args.last === undefined) place(window, args.offset);
    else if (
      !args.after &&
      !args.before &&
      args.last !== undefined &&
      typeof window.value.totalCount === "number" &&
      window.edges
    )
      place(window, window.value.totalCount - args.offset - window.edges.length);
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const window of windows) {
      if (positioned.has(window) || !window.edges) continue;
      const args = window.arguments;
      if (args.after) {
        const position = cursorPositions.get(args.after);
        if (position !== undefined) changed = place(window, position + 1 + args.offset) || changed;
      } else if (args.before) {
        const position = cursorPositions.get(args.before);
        if (position !== undefined)
          changed = place(window, position - args.offset - window.edges.length) || changed;
      }
    }
  }

  return windows.flatMap((window) => {
    const start = positioned.get(window);
    return start === undefined ? [] : [{ start, window }];
  });
}

function collectionView(windows: readonly Window[]) {
  const positioned = positionWindows(windows);
  const edges = new Map<number, Edge>();
  const cursorPositions = new Map<string, number>();
  let knownEnd: number | undefined;

  // Windows are newest first, so refreshed observations win where they overlap.
  for (const { start, window } of positioned) {
    window.edges?.forEach((edge, index) => {
      const position = start + index;
      if (!edges.has(position)) edges.set(position, edge);
      const cursor = edgeCursor(edge);
      if (cursor && !cursorPositions.has(cursor)) cursorPositions.set(cursor, position);
    });
    if (window.pageInfo?.hasNextPage === false && window.edges)
      knownEnd ??= start + window.edges.length;
  }

  return { cursorPositions, edges, knownEnd, positioned };
}

function requestedRange(
  args: PaginationArguments,
  cursorPositions: ReadonlyMap<string, number>,
  knownEnd: number | undefined,
): { start: number; end: number } | undefined {
  if (args.first !== undefined) {
    const boundary = args.after ? cursorPositions.get(args.after) : -1;
    if (boundary === undefined) return undefined;
    const start = boundary + 1 + args.offset;
    return { start, end: start + args.first };
  }
  if (args.last !== undefined) {
    const boundary = args.before ? cursorPositions.get(args.before) : knownEnd;
    if (boundary === undefined) return undefined;
    const end = Math.max(0, boundary - args.offset);
    return { start: Math.max(0, end - args.last), end };
  }
  return undefined;
}

function pageInfoForRange(
  start: number,
  edges: readonly Edge[],
  positioned: readonly PositionedWindow[],
  knownEnd: number | undefined,
): PageInfo {
  const end = start + edges.length;
  const startWindow = positioned.find(({ start: windowStart }) => windowStart === start)?.window;
  const endWindow = positioned.find(
    ({ start: windowStart, window }) => windowStart + (window.edges?.length ?? 0) === end,
  )?.window;
  const hasNextPage = knownEnd === undefined ? endWindow?.pageInfo?.hasNextPage : end < knownEnd;
  return {
    ...startWindow?.pageInfo,
    ...endWindow?.pageInfo,
    startCursor: edgeCursor(edges[0]) ?? startWindow?.pageInfo?.startCursor ?? null,
    endCursor: edgeCursor(edges.at(-1)) ?? endWindow?.pageInfo?.endCursor ?? null,
    hasPreviousPage: start > 0,
    ...(hasNextPage === undefined ? {} : { hasNextPage }),
  };
}

function nodesFromEdges(edges: readonly Edge[]): readonly Node[] | undefined {
  const nodes: Node[] = [];
  for (const edge of edges) {
    if (!("node" in edge)) return undefined;
    nodes.push(edge.node ?? null);
  }
  return nodes;
}

/** Store cursor and offset windows together and read only complete, exact windows. */
export function postGraphileConnectionPagination(
  keyArgs: readonly string[],
): FieldPolicy<StoredConnection | null, Connection | null, Connection | null> {
  return {
    keyArgs,
    read(existing, { args, canRead }) {
      if (existing === null || !existing) return existing;
      const requested = paginationArguments(args);
      const exact = existing.windows.find(
        (window) => argumentsKey(window.arguments) === argumentsKey(requested),
      );
      const view = collectionView(existing.windows);
      const range = requestedRange(requested, view.cursorPositions, view.knownEnd);
      const edgesAreReadable = (edges: readonly Edge[] | undefined) =>
        !edges?.some((edge) => edge.node && typeof edge.node === "object" && !canRead(edge.node));

      let edges: readonly Edge[] | undefined;
      let pageInfo: PageInfo | null | undefined;
      let value: Window["value"] | undefined;
      if (range) {
        const available: Edge[] = [];
        for (let position = range.start; position < range.end; position++) {
          const edge = view.edges.get(position);
          if (!edge) break;
          available.push(edge);
        }
        if (!edgesAreReadable(available)) return undefined;
        const complete =
          available.length === range.end - range.start ||
          (view.knownEnd !== undefined && range.start + available.length === view.knownEnd);
        if (complete) {
          edges = available;
          pageInfo = pageInfoForRange(range.start, available, view.positioned, view.knownEnd);
          value = existing.value;
        } else if (exact && edgesAreReadable(exact.edges)) {
          edges = exact.edges;
          pageInfo = exact.pageInfo;
          value = existing.value;
        } else {
          return undefined;
        }
      } else if (exact) {
        if (!edgesAreReadable(exact.edges)) return undefined;
        edges = exact.edges;
        pageInfo = exact.pageInfo;
        value = existing.value;
      } else {
        return undefined;
      }

      if (!edges) return { ...value, ...(pageInfo === undefined ? {} : { pageInfo }) };
      const nodes = nodesFromEdges(edges);
      return {
        ...value,
        edges,
        ...(nodes ? { nodes } : {}),
        ...(pageInfo === undefined ? {} : { pageInfo }),
      };
    },
    merge(existing, incoming, { args }) {
      if (incoming === null) return null;
      const state: StoredConnection = existing ?? {
        __pgKitConnection: true,
        value: {},
        windows: [],
      };
      const request = paginationArguments(args);
      const key = argumentsKey(request);
      const previous = state.windows.find((item) => argumentsKey(item.arguments) === key);
      const edges = incomingEdges(incoming);
      const windowEdges = edges ?? previous?.edges;
      const pageInfo =
        incoming.pageInfo === undefined
          ? previous?.pageInfo
          : { ...previous?.pageInfo, ...incoming.pageInfo };
      const window: Window = {
        arguments: request,
        ...(windowEdges ? { edges: windowEdges } : {}),
        ...(pageInfo === undefined ? {} : { pageInfo }),
        value: { ...previous?.value, ...windowValue(incoming) },
      };
      const resetsKnownCoverage =
        windowEdges !== undefined && !request.after && !request.before && request.offset === 0;
      const retainedWindows = resetsKnownCoverage
        ? []
        : state.windows.filter((item) => argumentsKey(item.arguments) !== key);
      return {
        __pgKitConnection: true,
        value: {
          ...(resetsKnownCoverage ? {} : state.value),
          ...windowValue(incoming),
        },
        windows: [window, ...retainedWindows],
      };
    },
  };
}
