import type {} from "postgraphile";
import {
  GraphQLSchema,
  getNamedType,
  getNullableType,
  isAbstractType,
  isListType,
  isObjectType,
} from "postgraphile/graphql";
import type {
  ConnectionMetadata,
  PostGraphileCacheMetadata,
  SingularFieldMetadata,
} from "./types.js";

const paginationArguments = new Set(["first", "last", "after", "before", "offset"]);
type SingularFields = Record<string, Record<string, SingularFieldMetadata>>;
type Identifiers = Record<string, string>;
const singularFieldsByBuild = new WeakMap<object, SingularFields>();
const identifiersByBuild = new WeakMap<object, Identifiers>();

function sortedRecord<T>(record: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));
}

function addSingularField(
  build: GraphileBuild.Build,
  typeName: string,
  fieldName: string,
  metadata: SingularFieldMetadata,
): void {
  const byType = singularFieldsByBuild.get(build) ?? Object.create(null);
  if (!singularFieldsByBuild.has(build)) singularFieldsByBuild.set(build, byType);
  (byType[typeName] ??= Object.create(null))[fieldName] = metadata;
}

/** Mark Graphile's connection types during schema construction, preserving final inflection. */
export const PgKitApolloMetadataPlugin: GraphileConfig.Plugin = {
  name: "PgKitApolloMetadataPlugin",
  schema: {
    hooks: {
      GraphQLObjectType(config, _build, { scope }) {
        if (!scope.isConnectionType) return config;
        return {
          ...config,
          extensions: {
            ...config.extensions,
            pgKitApolloConnection: true,
          },
        };
      },
      GraphQLObjectType_fields_field(field, build, { Self, scope }) {
        if (!scope.isRootQuery) return field;
        const nodeIdFieldName = build.inflection.nodeIdFieldName();
        if (scope.isRootNodeField || scope.nodeAccessorTypeName) {
          addSingularField(build, Self.name, scope.fieldName, nodeIdFieldName);
          return field;
        }
        if (!scope.isPgRowByUniqueConstraintField) return field;
        const resource = scope.pgFieldResource;
        const unique = scope.pgFieldResourceUnique;
        if (!resource || !unique) return field;
        const primary = resource.uniques?.find(
          (candidate: { isPrimary?: boolean }) => candidate.isPrimary === true,
        );
        if (
          !primary ||
          !primary.attributes.every((attribute: string) => unique.attributes.includes(attribute))
        ) {
          return field;
        }
        const resultType = getNamedType(field.type);
        if (!isObjectType(resultType)) return field;
        const handler = build.getNodeIdHandler?.(resultType.name);
        if (!handler) return field;
        const identifier =
          build.options.pgV4UseTableNameForNodeIdentifier && resource.extensions?.pg?.name
            ? build.inflection.pluralize(resource.extensions.pg.name)
            : resultType.name;
        const markers = primary.attributes.map(
          (_attribute: string, index: number) => `__pgkit_pk_${index}__`,
        );
        try {
          const candidate = [identifier, ...markers];
          if (!handler.match(candidate)) return field;
          const identifiers = handler.getIdentifiers(candidate);
          if (
            identifiers.length !== markers.length ||
            identifiers.some((value, index) => value !== markers[index])
          ) {
            return field;
          }
        } catch {
          return field;
        }
        const attributeFieldName = (attributeName: string) =>
          build.inflection.attribute({ attributeName, codec: resource.codec });
        const primaryKeyArguments = primary.attributes.map(attributeFieldName);
        const primaryAttributes = new Set(primary.attributes);
        const guards = Object.fromEntries(
          unique.attributes
            .filter((attribute) => !primaryAttributes.has(attribute))
            .map((attribute) => {
              const fieldName = attributeFieldName(attribute);
              return [fieldName, fieldName];
            }),
        );
        addSingularField(
          build,
          Self.name,
          scope.fieldName,
          Object.keys(guards).length > 0
            ? [resultType.name, primaryKeyArguments, guards]
            : [resultType.name, primaryKeyArguments],
        );
        if (identifier !== resultType.name) {
          const identifiers = identifiersByBuild.get(build) ?? Object.create(null);
          if (!identifiersByBuild.has(build)) identifiersByBuild.set(build, identifiers);
          identifiers[resultType.name] = identifier;
        }
        return field;
      },
      finalize(schema, build) {
        const roots: PostGraphileCacheMetadata["roots"] = {
          ...(schema.getQueryType() ? { query: schema.getQueryType()!.name } : {}),
          ...(schema.getMutationType() ? { mutation: schema.getMutationType()!.name } : {}),
          ...(schema.getSubscriptionType()
            ? { subscription: schema.getSubscriptionType()!.name }
            : {}),
        };
        const possibleTypes: Record<string, string[]> = Object.create(null);
        const connections: Record<string, Record<string, ConnectionMetadata>> = Object.create(null);
        const connectionTypes: string[] = [];
        const nodeInterfaceType = build.inflection.builtin("Node");
        const nodeInterface = schema.getType(nodeInterfaceType);
        const nodeTypes =
          nodeInterface && isAbstractType(nodeInterface)
            ? schema
                .getPossibleTypes(nodeInterface)
                .map((type) => type.name)
                .sort()
            : [];
        const defaultCodec = build.options.defaultNodeIdCodec ?? "base64JSON";
        const codecOverrides: Record<string, string> = Object.create(null);
        for (const typeName of nodeTypes) {
          const codecName = build.getNodeIdHandler?.(typeName)?.codec.name;
          if (codecName && codecName !== defaultCodec) codecOverrides[typeName] = codecName;
        }
        for (const type of Object.values(schema.getTypeMap()).sort((a, b) =>
          a.name.localeCompare(b.name),
        )) {
          if (isAbstractType(type) && type.name !== nodeInterfaceType) {
            possibleTypes[type.name] = schema
              .getPossibleTypes(type)
              .map((t) => t.name)
              .sort();
          }
          if (!isObjectType(type)) continue;
          if (type.extensions.pgKitApolloConnection === true) connectionTypes.push(type.name);
          for (const field of Object.values(type.getFields())) {
            if (isListType(getNullableType(field.type))) continue;
            const resultType = getNamedType(field.type);
            if (resultType.extensions.pgKitApolloConnection !== true) continue;
            connections[type.name] ??= Object.create(null);
            connections[type.name]![field.name] = field.args
              .map((arg) => arg.name)
              .filter((name) => !paginationArguments.has(name))
              .sort();
          }
        }
        const metadata: PostGraphileCacheMetadata = {
          version: 2,
          roots,
          ...(nodeTypes.length > 0
            ? {
                node: {
                  interfaceType: nodeInterfaceType,
                  idField: build.inflection.nodeIdFieldName(),
                  types: nodeTypes,
                  defaultCodec,
                  codecOverrides: sortedRecord(codecOverrides),
                  identifierOverrides: sortedRecord(identifiersByBuild.get(build) ?? {}),
                },
              }
            : {}),
          possibleTypes,
          connectionTypes,
          connections,
          singularFields: Object.fromEntries(
            Object.entries(singularFieldsByBuild.get(build) ?? {})
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([typeName, fields]) => [typeName, sortedRecord(fields)]),
          ),
        };
        return new GraphQLSchema({
          ...schema.toConfig(),
          extensions: { ...schema.extensions, pgKitApollo: metadata },
        });
      },
    },
  },
};

/** Explicitly extend the application's existing preset; creates no runtime or database objects. */
export const PgKitApolloPreset: GraphileConfig.Preset = { plugins: [PgKitApolloMetadataPlugin] };

/** Return JSON-compatible metadata for a server cache or an application-owned browser artifact. */
export function getPostGraphileCacheMetadata(schema: GraphQLSchema): PostGraphileCacheMetadata {
  const metadata = schema.extensions.pgKitApollo as PostGraphileCacheMetadata | undefined;
  if (metadata?.version !== 2) {
    throw new Error(
      "Compose PgKitApolloPreset into PostGraphile before reading Apollo cache metadata.",
    );
  }
  return metadata;
}
