import type { FileStrategy } from '@scaffoldr/schema';

/** Settings a file entry can pass to its strategy. Each strategy reads only the ones it knows. */
export interface MergeOptions {
  /**
   * `json-merge` only. The arrays to join instead of replace, each named by its path from the
   * root of the document with dots between keys, such as `include` or `compilerOptions.lib`.
   */
  arrayUnion?: readonly string[] | undefined;
  /** `inject` only. The injection point to fill, such as `providers`. Required by `inject`. */
  point?: string | undefined;
}

/** What a strategy is told about the file it is writing. */
export interface MergeContext {
  /** The file's path in the project, relative to its root and written with forward slashes. */
  path: string;
  /** Who supplies `incoming`: the id of the module, layer or blueprint. */
  owner: string;
  /** Who supplied `existing`. Not set when there is no existing file. */
  existingOwner?: string | undefined;
  /** Settings for the strategy. */
  options?: MergeOptions | undefined;
}

/**
 * One way of combining a file that is already planned with the same file from another source.
 * Strategies are pure: they take text and return text, and never touch the disk.
 */
export interface MergeStrategy {
  /** The name a file entry uses to ask for this strategy. */
  name: FileStrategy;
  /**
   * Returns the content the file should have. `existing` is `undefined` when nothing is planned
   * for the path yet. A strategy that cannot combine the two throws `MERGE_CONFLICT`.
   */
  apply(existing: string | undefined, incoming: string, ctx: MergeContext): string;
}
