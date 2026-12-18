import type { TypedDocumentNode } from "@graphql-typed-document-node/core";
import type { PostGraphileInstance } from "postgraphile";
import { execute, hookArgs } from "postgraphile/grafast";
import { defaultMaskError } from "postgraphile/grafserv";
import {
  GraphQLError,
  getOperationAST,
  specifiedRules,
  validate,
  visit,
  type DocumentNode,
  type FormattedExecutionResult,
  type ValidationRule,
} from "postgraphile/graphql";

export interface DirectExecutionRequest<
  TData = Record<string, unknown>,
  TVariables = Record<string, unknown>,
> {
  readonly document: TypedDocumentNode<TData, TVariables>;
  readonly variables?: TVariables;
  readonly operationName?: string;
  readonly requestContext?: Partial<Grafast.RequestContext>;
}

export interface PostGraphileExecutor {
  <
    TData = Record<string, unknown>,
    TVariables extends Record<string, unknown> = Record<string, unknown>,
  >(
    request: DirectExecutionRequest<TData, TVariables>,
  ): Promise<FormattedExecutionResult<TData>>;
}

/** Untyped execution contract for composing a custom Apollo terminating link. */
export type DirectExecutor = (request: DirectExecutionRequest) => Promise<FormattedExecutionResult>;

export interface PostGraphileExecutorOptions {
  /** The application owns this instance and its release lifecycle. */
  readonly postgraphile: Pick<PostGraphileInstance, "getSchemaResult">;
  /** Extra rules run alongside GraphQL's standard validation rules. */
  readonly validationRules?: readonly ValidationRule[];
  /** Bounded document-validation cache per schema; zero disables it. Default: 100. */
  readonly validationCacheSize?: number;
}

/** Execute documents through Grafast, including preset context hooks and error masking. */
export function createPostGraphileExecutor(
  options: PostGraphileExecutorOptions,
): PostGraphileExecutor {
  const cacheSize = options.validationCacheSize ?? 100;
  if (!Number.isSafeInteger(cacheSize) || cacheSize < 0) {
    throw new Error("validationCacheSize must be a non-negative safe integer.");
  }
  const caches = new WeakMap<object, Map<DocumentNode, readonly GraphQLError[]>>();

  return async <TData, TVariables extends Record<string, unknown>>(
    request: DirectExecutionRequest<TData, TVariables>,
  ): Promise<FormattedExecutionResult<TData>> => {
    const { schema, resolvedPreset } = await options.postgraphile.getSchemaResult();
    const maskError = resolvedPreset.grafserv?.maskError ?? defaultMaskError;
    const formatErrors = (errors: readonly GraphQLError[]) =>
      errors.map((error) => {
        const masked = maskError(error);
        if (masked instanceof GraphQLError) return masked.toJSON();
        return {
          message: masked.message,
          ...(masked.locations === undefined ? {} : { locations: masked.locations }),
          ...(masked.path === undefined ? {} : { path: masked.path }),
          ...(masked.extensions === undefined ? {} : { extensions: masked.extensions }),
        };
      });
    let cache = caches.get(schema);
    if (!cache && cacheSize > 0) {
      cache = new Map();
      caches.set(schema, cache);
    }
    let errors = cache?.get(request.document);
    if (!errors) {
      errors = validate(
        schema,
        request.document,
        options.validationRules ? [...specifiedRules, ...options.validationRules] : undefined,
      );
      if (cache) {
        if (cache.size >= cacheSize) cache.delete(cache.keys().next().value!);
        cache.set(request.document, errors);
      }
    }
    if (errors.length) return { errors: formatErrors(errors) };
    if (getOperationAST(request.document, request.operationName)?.operation === "subscription") {
      throw new Error("Subscriptions are not supported by the direct PostGraphile executor.");
    }
    visit(request.document, {
      Directive(node) {
        if (node.name.value === "defer" || node.name.value === "stream") {
          throw new Error(
            "Incremental GraphQL responses are not supported by the direct PostGraphile executor.",
          );
        }
      },
    });
    let result;
    try {
      const args = await hookArgs({
        schema,
        document: request.document,
        resolvedPreset,
        ...(request.variables === undefined ? {} : { variableValues: request.variables }),
        ...(request.operationName === undefined ? {} : { operationName: request.operationName }),
        requestContext: request.requestContext ?? {},
      });
      result = await execute(args);
    } catch (error) {
      const executionError =
        error instanceof GraphQLError
          ? error
          : new GraphQLError("GraphQL execution failed.", {
              originalError: error instanceof Error ? error : new Error(String(error)),
            });
      return { errors: formatErrors([executionError]) };
    }
    if (Symbol.asyncIterator in result) {
      await result.return();
      throw new Error(
        "Incremental GraphQL responses are not supported by the direct PostGraphile executor.",
      );
    }
    return {
      ...result,
      ...(result.errors ? { errors: formatErrors(result.errors) } : {}),
    } as FormattedExecutionResult<TData>;
  };
}
