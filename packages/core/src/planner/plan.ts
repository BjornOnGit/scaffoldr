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
 * Planning so far: loads the blueprint and its layer, starts the module list with the
 * blueprint's default modules, picks one module for every slot, then adds the extra modules.
 *
 * A slot gets the module named in `options.slots`, or else the slot's default. A required slot
 * with neither throws `SLOT_REQUIRED`; an optional one is left empty. A module that is not one
 * of the slot's options, or a slot the blueprint does not have, throws `INVALID_CONFIG`.
 *
 * Extra modules (`options.extraModules`) come last, in the order given, with the reason
 * `extra`. A module that is already in the plan, or that is listed twice, is added once.
 *
 * Missing registry content throws `UNKNOWN_BLUEPRINT`, `UNKNOWN_LAYER` or `UNKNOWN_MODULE`
 * (this includes an extra module that is not in the registry), and an answer that is not a
 * plain JSON value throws `INVALID_CONFIG`.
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

  for (const slotName of Object.keys(options.slots)) {
    if (!(slotName in blueprint.slots)) {
      throw new ScaffoldrError('INVALID_CONFIG', `The blueprint "${blueprint.id}" has no slot "${slotName}".`, {
        hint: `The slots are: ${Object.keys(blueprint.slots).join(', ') || '(none)'}.`,
        details: { slot: slotName, slots: Object.keys(blueprint.slots) },
      });
    }
  }

  for (const [slotName, slot] of Object.entries(blueprint.slots)) {
    const explicit = options.slots[slotName];
    const chosen = explicit ?? slot.default;

    if (chosen === undefined) {
      if (slot.required) {
        throw new ScaffoldrError('SLOT_REQUIRED', `The slot "${slotName}" needs a module.`, {
          hint: `Choose one of: ${slot.options.join(', ')}.`,
          details: { slot: slotName, options: slot.options },
        });
      }
      continue;
    }
    if (!slot.options.includes(chosen)) {
      throw new ScaffoldrError(
        'INVALID_CONFIG',
        `"${chosen}" is not an option for the slot "${slotName}".`,
        {
          hint: `Choose one of: ${slot.options.join(', ')}.`,
          details: { slot: slotName, option: chosen, allowed: slot.options },
        },
      );
    }

    const existing = modules.find((module) => module.id === chosen);
    if (existing !== undefined) {
      // Already in the plan as a default: record which slot it fills, but never list it twice.
      existing.slot = slotName;
      continue;
    }
    const { manifest } = await loadModule(chosen, registry);
    modules.push({ id: manifest.id, version: manifest.version, reason: 'slot', slot: slotName });
  }

  for (const id of options.extraModules) {
    if (modules.some((module) => module.id === id)) {
      // Already planned as a default, a slot choice or an earlier extra: never list it twice.
      continue;
    }
    const { manifest } = await loadModule(id, registry);
    modules.push({ id: manifest.id, version: manifest.version, reason: 'extra', slot: null });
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
