import { ScaffoldrError } from '@scaffoldr/errors';
import { loadBlueprint, loadLayer, loadModule } from '@scaffoldr/registry-client';
import type { LoadOptions } from '@scaffoldr/registry-client';
import type { ScaffoldOptions } from '../config/types.js';
import type { JsonValue, Plan, PlannedModule } from './types.js';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Returns `value` as a `JsonValue`, or throws `INVALID_CONFIG` naming where it is not one. */
function toJsonValue(value: unknown, where: string): JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item, index) => toJsonValue(item, `${where}[${index}]`));
  }
  if (isPlainObject(value)) {
    const copy: Record<string, JsonValue> = {};
    for (const [key, item] of Object.entries(value)) {
      copy[key] = toJsonValue(item, `${where}.${key}`);
    }
    return copy;
  }
  throw new ScaffoldrError('INVALID_CONFIG', `The answer "${where}" cannot be saved in a plan.`, {
    hint: 'Answers can only be text, numbers, true or false, null, lists and plain objects.',
    details: { answer: where, type: typeof value },
  });
}

/**
 * Step 1 of planning: loads the blueprint, then its layer, and starts the module list with
 * the blueprint's default modules in their listed order.
 *
 * Throws `UNKNOWN_BLUEPRINT`, `UNKNOWN_LAYER` or `UNKNOWN_MODULE` when something the registry
 * points at is missing, and `INVALID_CONFIG` when an answer is not a plain JSON value.
 */
export async function buildPlan(
  options: ScaffoldOptions,
  registry: LoadOptions = {},
): Promise<Plan> {
  const { manifest: blueprint } = await loadBlueprint(options.blueprint, registry);
  const { manifest: layer } = await loadLayer(blueprint.layer, registry);

  const modules: PlannedModule[] = [];
  for (const id of blueprint.defaults) {
    const { manifest } = await loadModule(id, registry);
    modules.push({ id: manifest.id, version: manifest.version, reason: 'default', slot: null });
  }

  const answers: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(options.answers)) {
    answers[key] = toJsonValue(value, key);
  }

  return {
    blueprint: blueprint.id,
    layer: layer.id,
    modules,
    answers,
    monorepo: options.monorepo,
  };
}
