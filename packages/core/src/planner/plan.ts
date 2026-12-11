import { ScaffoldrError } from '@scaffoldr/errors';
import { loadBlueprint, loadLayer, loadModule } from '@scaffoldr/registry-client';
import type { LoadOptions } from '@scaffoldr/registry-client';
import type { ModuleManifest } from '@scaffoldr/schema';
import type { ScaffoldOptions } from '../config/types.js';
import type { JsonValue, Plan, PlannedModule } from './types.js';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** True when `id` matches `pattern`: `*` stands for any run of characters, the rest is literal. */
function matchesPattern(pattern: string, id: string): boolean {
  const source = pattern
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${source}$`).test(id);
}

/**
 * Orders `modules` so that every module comes after the modules its `requires` entries match.
 * Among modules that are ready at the same time the smaller id (plain string order) goes first,
 * so the result does not depend on the order the modules arrived in. A cycle throws
 * `DEPENDENCY_CYCLE` naming the modules in it.
 */
function orderModules(
  modules: PlannedModule[],
  manifests: Map<string, ModuleManifest>,
): PlannedModule[] {
  // What each module must come after: every other planned module that one of its entries matches.
  const after = new Map<string, Set<string>>();
  for (const planned of modules) {
    const dependencies = new Set<string>();
    for (const required of manifests.get(planned.id)?.requires ?? []) {
      for (const other of modules) {
        if (other.id !== planned.id && matchesPattern(required, other.id)) {
          dependencies.add(other.id);
        }
      }
    }
    after.set(planned.id, dependencies);
  }

  const ordered: PlannedModule[] = [];
  const done = new Set<string>();
  let remaining = [...modules];
  while (remaining.length > 0) {
    const ready = remaining
      .filter((planned) => [...(after.get(planned.id) ?? [])].every((id) => done.has(id)))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const next = ready[0];
    if (next === undefined) {
      throwCycle(remaining, after);
      return ordered;
    }
    ordered.push(next);
    done.add(next.id);
    remaining = remaining.filter((planned) => planned !== next);
  }
  return ordered;
}

/** Throws `DEPENDENCY_CYCLE` for the first cycle found among `stuck`, which all wait on something. */
function throwCycle(stuck: PlannedModule[], after: Map<string, Set<string>>): never {
  const stuckIds = new Set(stuck.map((planned) => planned.id));
  const start = [...stuckIds].sort()[0] as string;
  const path: string[] = [];
  let current = start;
  while (!path.includes(current)) {
    path.push(current);
    // Every stuck module waits on at least one other stuck module; follow the smallest one.
    current = [...(after.get(current) ?? [])].filter((id) => stuckIds.has(id)).sort()[0] as string;
  }
  const cycle = [...path.slice(path.indexOf(current)), current];
  throw new ScaffoldrError(
    'DEPENDENCY_CYCLE',
    `These modules require each other in a cycle: ${cycle.join(' -> ')}.`,
    {
      hint: 'Each arrow means "requires". Remove one of the requires entries in the cycle.',
      details: { cycle },
    },
  );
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
 * Last, it checks that every planned module supports the plan's layer, that every `requires`
 * entry is met and that no two planned modules conflict.
 *
 * A slot gets the module named in `options.slots`, or else the slot's default. A required slot
 * with neither throws `SLOT_REQUIRED`; an optional one is left empty. A module that is not one
 * of the slot's options, or a slot the blueprint does not have, throws `INVALID_CONFIG`.
 *
 * Extra modules (`options.extraModules`) are added after the defaults and slot modules with the
 * reason `extra`. A module that is already in the plan, or that is listed twice, is added once.
 *
 * A module whose `supports.layers` is not empty must list the plan's layer, or the plan throws
 * `INVALID_CONFIG` naming the module. An empty list means the module has no layer restriction.
 *
 * Every `requires` entry of a planned module must match the id of another planned module; `*`
 * stands for any run of characters (`db-*` matches `db-prisma`). An entry nothing matches throws
 * `MODULE_REQUIRES`, and the hint names the blueprint slot whose options match it, if there is one.
 *
 * The modules come back in dependency order: a module with `requires` entries comes after every
 * planned module they match (a `*` entry counts every match). When several modules are ready at
 * once the smaller id goes first, so the same set of modules always gives the same order. Modules
 * that require each other in a cycle throw `DEPENDENCY_CYCLE`.
 *
 * A planned module that lists another planned module's id in `conflicts` throws
 * `MODULE_CONFLICT` naming both. One side declaring it is enough; the ids are compared exactly.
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
  // Every manifest loaded below, by module id, so the checks at the end need no second load.
  const manifests = new Map<string, ModuleManifest>();
  for (const id of blueprint.defaults) {
    const { manifest } = await loadModule(id, registry);
    manifests.set(manifest.id, manifest);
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
    manifests.set(manifest.id, manifest);
    modules.push({ id: manifest.id, version: manifest.version, reason: 'slot', slot: slotName });
  }

  for (const id of options.extraModules) {
    if (modules.some((module) => module.id === id)) {
      // Already planned as a default, a slot choice or an earlier extra: never list it twice.
      continue;
    }
    const { manifest } = await loadModule(id, registry);
    manifests.set(manifest.id, manifest);
    modules.push({ id: manifest.id, version: manifest.version, reason: 'extra', slot: null });
  }

  for (const planned of modules) {
    const supported = manifests.get(planned.id)?.supports.layers ?? [];
    if (supported.length > 0 && !supported.includes(layer.id)) {
      throw new ScaffoldrError(
        'INVALID_CONFIG',
        `The module "${planned.id}" does not support the layer "${layer.id}".`,
        {
          hint: `"${planned.id}" works with these layers: ${supported.join(', ')}.`,
          details: { module: planned.id, layer: layer.id, supports: supported },
        },
      );
    }
  }

  for (const planned of modules) {
    for (const required of manifests.get(planned.id)?.requires ?? []) {
      const met = modules.some(
        (other) => other.id !== planned.id && matchesPattern(required, other.id),
      );
      if (met) {
        continue;
      }
      const slots = Object.entries(blueprint.slots).filter(([, slot]) =>
        slot.options.some((option) => matchesPattern(required, option)),
      );
      const slotNames = slots.map(([name]) => name);
      const hint =
        slots.length === 0
          ? `Add a module that matches "${required}".`
          : `Choose a module for the slot${slots.length === 1 ? '' : 's'} ${slotNames
              .map((name) => `"${name}"`)
              .join(', ')}.`;
      throw new ScaffoldrError(
        'MODULE_REQUIRES',
        `The module "${planned.id}" needs a module that matches "${required}", and the plan has none.`,
        { hint, details: { module: planned.id, requires: required, slots: slotNames } },
      );
    }
  }

  for (const planned of modules) {
    for (const conflicting of manifests.get(planned.id)?.conflicts ?? []) {
      if (conflicting === planned.id || !modules.some((other) => other.id === conflicting)) {
        continue;
      }
      throw new ScaffoldrError(
        'MODULE_CONFLICT',
        `The module "${planned.id}" conflicts with the module "${conflicting}".`,
        {
          hint: `Use only one of "${planned.id}" and "${conflicting}".`,
          details: { module: planned.id, conflictsWith: conflicting },
        },
      );
    }
  }

  const answers: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(options.answers)) {
    answers[key] = toJsonValue(value, key);
  }

  return {
    blueprint: blueprint.id,
    layer: layer.id,
    modules: orderModules(modules, manifests),
    answers,
    monorepo: options.monorepo,
  };
}
