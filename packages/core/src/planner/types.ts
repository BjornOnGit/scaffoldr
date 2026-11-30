/** Any value that survives `JSON.stringify` and `JSON.parse` unchanged. */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

/** Why a module is part of the plan. */
export type ModuleReason = 'default' | 'slot' | 'extra' | 'dependency';

export interface PlannedModule {
  id: string;
  version: string;
  reason: ModuleReason;
  /** The slot this module fills, or `null` when it was not picked for a slot. */
  slot: string | null;
}

/**
 * What a run is going to do, decided before anything is rendered or written.
 * It only holds JSON values, so `--dry-run --json` can print it as it is.
 */
export interface Plan {
  blueprint: string;
  layer: string;
  /** In the order they will be applied. */
  modules: PlannedModule[];
  answers: Record<string, JsonValue>;
  monorepo: boolean;
}