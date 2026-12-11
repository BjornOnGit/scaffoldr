import type { LoadOptions } from '@scaffoldr/registry-client';
import { resolveConfig } from './config/resolve.js';
import type { ScaffoldOptions } from './config/types.js';
import { buildPlan } from './planner/plan.js';
import type { Plan } from './planner/types.js';

/** What `plan` needs: the same complete options a scaffold run uses, after flags and prompts. */
export type PlanOptions = ScaffoldOptions;

/**
 * Works out what a scaffold run would generate, without writing anything. This is what
 * `--dry-run` shows and what `scaffold` builds on.
 *
 * The options are checked first (`resolveConfig`), so a bad value fails with `INVALID_CONFIG`
 * before any registry content is read. Then `buildPlan` loads the blueprint, its layer and the
 * modules from the registry and returns the `Plan`: the chosen modules in dependency order, the
 * answers and the monorepo flag. The plan is plain JSON, so it can be printed with `--json`.
 *
 * `registry` says where the registry is; by default it is found the way `getRegistryRoot` does.
 */
export async function plan(options: PlanOptions, registry: LoadOptions = {}): Promise<Plan> {
  return buildPlan(resolveConfig({ flags: options }), registry);
}
