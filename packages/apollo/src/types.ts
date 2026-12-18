/** Serializable schema facts used to construct Apollo cache policies at runtime. */
export interface PostGraphileCacheMetadata {
  readonly version: 2;
  readonly roots: {
    readonly query?: string;
    readonly mutation?: string;
    readonly subscription?: string;
  };
  readonly node?: NodeMetadata;
  readonly possibleTypes: Readonly<Record<string, readonly string[]>>;
  readonly connectionTypes: readonly string[];
  readonly connections: Readonly<Record<string, Readonly<Record<string, ConnectionMetadata>>>>;
  readonly singularFields: Readonly<
    Record<string, Readonly<Record<string, SingularFieldMetadata>>>
  >;
}

export interface NodeMetadata {
  readonly interfaceType: string;
  readonly idField: string;
  readonly types: readonly string[];
  readonly defaultCodec: string;
  readonly codecOverrides: Readonly<Record<string, string>>;
  readonly identifierOverrides: Readonly<Record<string, string>>;
}

/** Arguments that identify a collection rather than a page within it. */
export type ConnectionMetadata = readonly string[];

export type SingularFieldMetadata = NodeIdSingularFieldMetadata | PrimaryKeySingularFieldMetadata;

/** The Node ID argument name for a direct Node accessor. */
export type NodeIdSingularFieldMetadata = string;

/** Compact tuple: returned type, primary-key arguments, and optional argument-to-field guards. */
export type PrimaryKeySingularFieldMetadata = readonly [
  typeName: string,
  /** Lookup arguments in the primary-key order expected by the Node ID handler. */
  primaryKeyArguments: readonly string[],
  /** Additional unique arguments that must agree with fields already present on the entity. */
  guards?: Readonly<Record<string, string>>,
];
