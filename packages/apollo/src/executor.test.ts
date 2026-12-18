import { ApolloClient, InMemoryCache } from "@apollo/client";
import { ApolloLink } from "@apollo/client/link";
import type { TypedDocumentNode } from "@graphql-typed-document-node/core";
import { postgraphile } from "postgraphile";
import { constant, context, lambda, makeGrafastSchema } from "postgraphile/grafast";
import { GraphQLError, parse, type ValidationRule } from "postgraphile/graphql";
import { PostGraphileAmberPreset } from "postgraphile/presets/amber";
import { extendSchema } from "postgraphile/utils";
import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import {
  createPostGraphileExecutor,
  createPostGraphileRequestContext,
  PostGraphileDirectLink,
  type DirectExecutor,
} from "./server.js";

afterEach(() => vi.restoreAllMocks());

function fixture() {
  return postgraphile({
    extends: [PostGraphileAmberPreset],
    plugins: [
      extendSchema(
        {
          typeDefs: `extend type Query { greeting(name: String!): String! marker: String boom: String }
        extend type Mutation { change: String }`,
          objects: {
            Query: {
              plans: {
                greeting(_parent, args) {
                  return lambda(args.getRaw("name"), (name) => `Hello ${String(name)}`, true);
                },
                marker() {
                  return lambda(
                    context(),
                    (ctx) => ctx.pgSettings?.["application.marker"] ?? null,
                    true,
                  );
                },
                boom() {
                  return lambda(constant(null), () => {
                    throw new Error("private SQL detail");
                  });
                },
              },
            },
            Mutation: {
              plans: {
                change() {
                  return constant("changed");
                },
              },
            },
          },
        },
        "PgKitApolloExecutionFixture",
      ),
    ],
    grafast: {
      context: (request) => ({
        pgSettings: { "application.marker": request.http?.getHeader("x-marker") },
      }),
    },
  });
}

describe("direct Grafast execution", () => {
  it("executes typed variables, operation selection, mutations, and preset context", async () => {
    const instance = fixture();
    try {
      const execute = createPostGraphileExecutor({ postgraphile: instance });
      const document = parse(
        "query Greeting($name: String!) { greeting(name: $name) marker }",
      ) as TypedDocumentNode<{ greeting: string; marker: string | null }, { name: string }>;
      const result = await execute({
        document,
        variables: { name: "Ada" },
        requestContext: createPostGraphileRequestContext(
          new Request("https://app.example/graphql", { headers: { "x-marker": "preserved" } }),
        ),
      });
      expect(result).toMatchObject({ data: { greeting: "Hello Ada", marker: "preserved" } });
      expectTypeOf(result.data).toEqualTypeOf<
        { greeting: string; marker: string | null } | null | undefined
      >();
      // @ts-expect-error Typed documents reject incorrectly typed variables.
      const invalidVariables = () => execute({ document, variables: { name: 42 } });
      expectTypeOf(invalidVariables).toBeFunction();
      expect(
        await execute({
          document: parse('query A { greeting(name: "A") } query B { greeting(name: "B") }'),
          operationName: "B",
        }),
      ).toMatchObject({ data: { greeting: "Hello B" } });
      expect(await execute({ document: parse("mutation { change }") })).toMatchObject({
        data: { change: "changed" },
      });
    } finally {
      await instance.release();
    }
  });

  it("returns validation and variable errors without executing fields", async () => {
    const instance = fixture();
    try {
      const execute = createPostGraphileExecutor({ postgraphile: instance });
      expect((await execute({ document: parse("{ unknown }") })).errors?.[0]?.message).toContain(
        "unknown",
      );
      expect(
        (await execute({ document: parse("query($name: String!) { greeting(name: $name) }") }))
          .errors?.[0]?.message,
      ).toContain("name");
    } finally {
      await instance.release();
    }
  });

  it("preserves partial results and masks errors without retaining original exceptions", async () => {
    const instance = fixture();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const result = await createPostGraphileExecutor({ postgraphile: instance })({
        document: parse('{ greeting(name: "Ada") boom }'),
      });
      expect(result.data).toMatchObject({ greeting: "Hello Ada", boom: null });
      expect(result.errors?.[0]?.message).not.toContain("private SQL");
      expect(result.errors?.[0]?.path).toEqual(["boom"]);
      expect(result.errors?.[0]).not.toHaveProperty("originalError");
      expect(log).toHaveBeenCalled();
    } finally {
      await instance.release();
    }
  });

  it("honors a mask function returning formatted errors", async () => {
    const instance = fixture();
    try {
      const schemaResult = await instance.getSchemaResult();
      const execute = createPostGraphileExecutor({
        postgraphile: {
          getSchemaResult: () => ({
            ...schemaResult,
            resolvedPreset: {
              ...schemaResult.resolvedPreset,
              grafserv: {
                maskError: (error: GraphQLError) => ({
                  message: "public",
                  path: error.path!,
                  extensions: { code: "APP_ERROR" },
                }),
              },
            },
          }),
        },
      });
      expect(await execute({ document: parse("{ boom }") })).toMatchObject({
        errors: [{ message: "public", path: ["boom"], extensions: { code: "APP_ERROR" } }],
      });
    } finally {
      await instance.release();
    }
  });

  it("bounds validation caching and invalidates it when the schema changes", async () => {
    const first = fixture();
    const second = fixture();
    let active = first;
    const rule: ValidationRule = vi.fn(() => ({}));
    const schemaProvider = { getSchemaResult: () => active.getSchemaResult() };
    try {
      const execute = createPostGraphileExecutor({
        postgraphile: schemaProvider,
        validationRules: [rule],
        validationCacheSize: 1,
      });
      const one = parse('{ greeting(name: "one") }');
      await execute({ document: one });
      await execute({ document: one });
      expect(rule).toHaveBeenCalledTimes(1);
      await execute({ document: parse('{ greeting(name: "two") }') });
      await execute({ document: one });
      expect(rule).toHaveBeenCalledTimes(3);
      active = second;
      await execute({ document: one });
      expect(rule).toHaveBeenCalledTimes(4);
      expect(() =>
        createPostGraphileExecutor({ postgraphile: schemaProvider, validationCacheSize: -1 }),
      ).toThrow(/validationCacheSize/);
    } finally {
      await first.release();
      await second.release();
    }
  });

  it("rejects subscriptions before running their resolver", async () => {
    const resolve = vi.fn(() => "event");
    const schema = makeGrafastSchema({
      typeDefs: "type Query { value: String } type Subscription { event: String }",
      objects: {
        Query: {
          plans: {
            value() {
              return constant("value");
            },
          },
        },
        Subscription: { plans: { event: { resolve } } },
      },
    });
    const instance = fixture();
    try {
      const result = await instance.getSchemaResult();
      const execute = createPostGraphileExecutor({
        postgraphile: { getSchemaResult: () => ({ ...result, schema }) },
      });
      await expect(execute({ document: parse("subscription { event }") })).rejects.toThrow(
        /Subscriptions/,
      );
      expect(resolve).not.toHaveBeenCalled();
    } finally {
      await instance.release();
    }
  });
});

describe("Apollo direct link", () => {
  it("delivers data and GraphQL errors through Apollo's standard error policy", async () => {
    const instance = fixture();
    try {
      const client = new ApolloClient({
        cache: new InMemoryCache(),
        link: new PostGraphileDirectLink({
          execute: createPostGraphileExecutor({ postgraphile: instance }),
          requestContext: (operation) =>
            createPostGraphileRequestContext(
              new Request("https://app.example/graphql", {
                headers: { "x-marker": String(operation.getContext().marker) },
              }),
            ),
        }),
      });
      const result = await client.query({
        query: parse('{ greeting(name: "Ada") marker }'),
        context: { marker: "selected" },
      });
      expect(result.data).toMatchObject({ greeting: "Hello Ada", marker: "selected" });
      const invalid = await client.query({ query: parse("{ unknown }"), errorPolicy: "all" });
      expect(invalid.error?.message).toContain("unknown");
      client.stop();
    } finally {
      await instance.release();
    }
  });

  it("does not execute after cancellation while resolving host context", async () => {
    const execute = vi.fn<DirectExecutor>();
    let resolve!: (context: Partial<Grafast.RequestContext>) => void;
    const context = new Promise<Partial<Grafast.RequestContext>>((done) => {
      resolve = done;
    });
    const requested = vi.fn(() => context);
    const next = vi.fn();
    const observable = ApolloLink.execute(
      new PostGraphileDirectLink({ execute, requestContext: requested }),
      { query: parse("{ value }") },
      { client: {} as ApolloClient },
    );
    const subscription = observable.subscribe({ next });
    await Promise.resolve();
    expect(requested).toHaveBeenCalledOnce();
    subscription.unsubscribe();
    resolve({});
    await Promise.resolve();
    await Promise.resolve();
    expect(execute).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it("delivers executor failures through the link error channel", async () => {
    const execute = vi.fn<DirectExecutor>().mockRejectedValue(new Error("runtime unavailable"));
    const client = new ApolloClient({
      cache: new InMemoryCache(),
      link: new PostGraphileDirectLink({ execute }),
    });
    try {
      await expect(client.query({ query: parse("{ value }") })).rejects.toThrow(
        "runtime unavailable",
      );
    } finally {
      client.stop();
    }
  });
});

describe("direct Web request context", () => {
  it("normalizes headers and preserves host context and repeated query parameters", async () => {
    const request = new Request("https://app.example/custom?tag=one&tag=two", {
      method: "POST",
      headers: { Cookie: "session=one", Authorization: "Bearer example" },
      body: "untouched",
    });
    const context = createPostGraphileRequestContext(request, {
      pgKitResponse: {
        committed: false,
        setHeader: vi.fn(),
        appendHeader: vi.fn(),
        appendCookie: vi.fn(),
      },
    });
    expect(context.http?.getHeader("cookie")).toBe("session=one");
    expect(context.http?.getHeader("authorization")).toBe("Bearer example");
    expect(context.http?.isSecure).toBe(true);
    expect(context.http?.path).toBe("/custom");
    expect(context.http?.getQueryParams()).toEqual({ tag: ["one", "two"] });
    expect(context.pgKitResponse?.committed).toBe(false);
    expect(request.bodyUsed).toBe(false);
    expect(await request.text()).toBe("untouched");
  });
});
