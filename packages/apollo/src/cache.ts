import {
  defaultDataIdFromObject,
  type InMemoryCacheConfig,
  type TypePolicies,
} from "@apollo/client";
import type { FieldFunctionOptions } from "@apollo/client/cache";
import { postGraphileNodeIdEncoders, type NodeIdEncoder } from "./node-id.js";
import { postGraphileConnectionPagination } from "./connection-pagination.js";
import type { PostGraphileCacheMetadata, SingularFieldMetadata } from "./types.js";

export interface PostGraphileCacheOptions extends InMemoryCacheConfig {
  /** Encoders for application-defined PostGraphile Node ID codecs, keyed by codec name. */
  readonly nodeIdEncoders?: Readonly<Record<string, NodeIdEncoder>>;
}

/** Validate the version of a serialized metadata artifact and give it its public type. */
export function readPostGraphileCacheMetadata(metadata: unknown): PostGraphileCacheMetadata {
  if (
    typeof metadata !== "object" ||
    metadata === null ||
    !("version" in metadata) ||
    metadata.version !== 2
  ) {
    throw new Error("Unsupported PostGraphile cache metadata version.");
  }
  return metadata as PostGraphileCacheMetadata;
}

function singularFieldPolicy(
  metadata: PostGraphileCacheMetadata,
  field: SingularFieldMetadata,
  encoders: Readonly<Record<string, NodeIdEncoder>>,
) {
  if (typeof field === "string") {
    return {
      read(existing: unknown, { args, toReference }: FieldFunctionOptions) {
        if (existing !== undefined) return existing;
        const nodeId = args?.[field];
        return typeof nodeId === "string" ? toReference(nodeId) : undefined;
      },
    };
  }

  const [typeName, primaryKeyArguments, guards] = field;
  const node = metadata.node!;
  const codecName = node.codecOverrides[typeName] ?? node.defaultCodec;
  const encode = encoders[codecName];
  if (!encode) {
    throw new Error(
      `No Apollo Node ID encoder is registered for PostGraphile codec '${codecName}'. ` +
        `Pass nodeIdEncoders.${codecName} to createPostGraphileCacheConfig().`,
    );
  }
  const identifier = node.identifierOverrides[typeName] ?? typeName;
  return {
    read(existing: unknown, { args, readField, toReference }: FieldFunctionOptions) {
      if (existing !== undefined) return existing;
      if (!args) return undefined;
      const primaryKey = primaryKeyArguments.map((argument) => args[argument]);
      if (primaryKey.some((value) => value == null)) return undefined;
      const nodeId = encode([identifier, ...primaryKey]);
      if (nodeId == null) return undefined;
      const reference = toReference(nodeId);
      if (!reference) return undefined;
      for (const [argument, cachedField] of Object.entries(guards ?? {})) {
        const cachedValue = readField(cachedField, reference);
        if (cachedValue === undefined || cachedValue !== args[argument]) return undefined;
      }
      return reference;
    },
  };
}

/** Options usable with Apollo's ordinary or framework-specific InMemoryCache classes. */
export function createPostGraphileCacheConfig(
  metadata: PostGraphileCacheMetadata,
  options: PostGraphileCacheOptions = {},
): InMemoryCacheConfig {
  readPostGraphileCacheMetadata(metadata);
  const {
    nodeIdEncoders = {},
    typePolicies: overrides = {},
    possibleTypes = {},
    ...config
  } = options;
  const typePolicies: TypePolicies = Object.create(null);
  for (const typeName of metadata.connectionTypes) {
    typePolicies[typeName] = { keyFields: false, merge: true };
  }
  for (const [root, typeName] of Object.entries(metadata.roots)) {
    typePolicies[typeName] = {
      ...typePolicies[typeName],
      ...(root === "query"
        ? { queryType: true }
        : root === "mutation"
          ? { mutationType: true }
          : { subscriptionType: true }),
    };
  }
  for (const [typeName, fields] of Object.entries(metadata.connections)) {
    const policy = (typePolicies[typeName] ??= {});
    policy.fields = Object.fromEntries(
      Object.entries(fields).map(([fieldName, connection]) => [
        fieldName,
        postGraphileConnectionPagination(connection),
      ]),
    );
  }
  const encoders = { ...postGraphileNodeIdEncoders, ...nodeIdEncoders };
  for (const [typeName, fields] of Object.entries(metadata.singularFields)) {
    const policy = (typePolicies[typeName] ??= {});
    policy.fields = {
      ...policy.fields,
      ...Object.fromEntries(
        Object.entries(fields).map(([fieldName, field]) => [
          fieldName,
          singularFieldPolicy(metadata, field, encoders),
        ]),
      ),
    };
  }
  for (const [typeName, policy] of Object.entries(overrides)) {
    typePolicies[typeName] = {
      ...typePolicies[typeName],
      ...policy,
      fields: { ...typePolicies[typeName]?.fields, ...policy.fields },
    };
  }
  return {
    ...config,
    dataIdFromObject:
      config.dataIdFromObject ??
      (metadata.node
        ? (object, context) => {
            if (!context.typename || metadata.node!.types.includes(context.typename)) {
              const nodeId = context.readField(metadata.node!.idField, context.storeObject);
              return typeof nodeId === "string" ? nodeId : undefined;
            }
            return defaultDataIdFromObject(object, context);
          }
        : defaultDataIdFromObject),
    possibleTypes: {
      ...(metadata.node ? { [metadata.node.interfaceType]: [...metadata.node.types] } : {}),
      ...Object.fromEntries(
        Object.entries(metadata.possibleTypes).map(([name, types]) => [name, [...types]]),
      ),
      ...possibleTypes,
    },
    typePolicies,
  };
}
