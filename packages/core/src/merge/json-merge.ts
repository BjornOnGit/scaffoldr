import { ScaffoldrError } from '@scaffoldr/errors';
import { subset, validRange } from 'semver';
import type { JsonValue } from '../planner/types.js';
import type { MergeContext, MergeStrategy } from './types.js';

type JsonObject = { [key: string]: JsonValue };

/** The top-level sections of a `package.json` whose values are version ranges. */
const dependencySections: ReadonlySet<string> = new Set([
  'dependencies',
  'devDependencies',
  'peerDependencies',
]);

function isObject(value: JsonValue): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A string that is the same for two values exactly when they are equal, whatever their key order. */
function canonical(value: JsonValue): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonical).join(',')}]`;
  }
  if (isObject(value)) {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key] as JsonValue)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

function parse(text: string, source: string, ctx: MergeContext): JsonValue {
  try {
    return JSON.parse(text);
  } catch {
    throw new ScaffoldrError(
      'MERGE_CONFLICT',
      `Cannot merge "${ctx.path}": the content from ${source} is not valid JSON.`,
      {
        hint: 'Fix the JSON in that file, then try again.',
        details: { path: ctx.path, source },
      },
    );
  }
}

/** The items of `existing`, then the items of `incoming` that are not in it yet, each kept once. */
function union(existing: JsonValue[], incoming: JsonValue[]): JsonValue[] {
  const seen = new Set<string>();
  const result: JsonValue[] = [];
  for (const item of [...existing, ...incoming]) {
    const key = canonical(item);
    if (!seen.has(key)) {
      seen.add(key);
      result.push(item);
    }
  }
  return result;
}

/**
 * Chooses between the two ranges two sources ask for. A range that is inside the other (every
 * version it allows is also allowed by the other) satisfies both, so that one is kept: the
 * existing one when they allow the same versions. Ranges that overlap only partly, ranges that
 * do not overlap and values that are not semver ranges at all cannot be reconciled and throw
 * `MERGE_CONFLICT`.
 */
function pickRange(
  existing: string,
  incoming: string,
  section: string,
  name: string,
  ctx: MergeContext,
): string {
  if (existing === incoming) {
    return existing;
  }
  if (validRange(existing) !== null && validRange(incoming) !== null) {
    if (subset(existing, incoming)) {
      return existing;
    }
    if (subset(incoming, existing)) {
      return incoming;
    }
  }
  const previous = ctx.existingOwner === undefined ? 'the existing file' : `"${ctx.existingOwner}"`;
  throw new ScaffoldrError(
    'MERGE_CONFLICT',
    `Cannot merge "${ctx.path}": "${name}" in ${section} is "${existing}" from ${previous} and "${incoming}" from "${ctx.owner}", and neither range contains the other.`,
    {
      hint: 'Change one of the modules so that both ask for compatible versions of the package.',
      details: {
        path: ctx.path,
        section,
        package: name,
        existing,
        incoming,
        existingOwner: ctx.existingOwner ?? null,
        owner: ctx.owner,
      },
    },
  );
}

/**
 * Merges two `scripts` objects. A script both sides define with the same text is kept once. With
 * different text, the existing script stays and the incoming one is added under
 * `<name>:<owner>`. If that name is already taken by different text, nothing can be kept without
 * losing a script, so this throws `MERGE_CONFLICT`.
 */
function mergeScripts(existing: JsonObject, incoming: JsonObject, ctx: MergeContext): JsonObject {
  const result = new Map<string, JsonValue>(Object.entries(existing));
  for (const [name, script] of Object.entries(incoming)) {
    const current = result.get(name);
    if (current === undefined || typeof current !== 'string' || typeof script !== 'string') {
      result.set(name, script);
      continue;
    }
    if (current === script) {
      continue;
    }
    const namespaced = `${name}:${ctx.owner}`;
    const taken = result.get(namespaced);
    if (taken === undefined) {
      result.set(namespaced, script);
    } else if (taken !== script) {
      throw new ScaffoldrError(
        'MERGE_CONFLICT',
        `Cannot merge "${ctx.path}": the script "${name}" differs, and "${namespaced}" already exists with other text.`,
        {
          hint: 'Rename one of the scripts so the two modules do not collide.',
          details: { path: ctx.path, script: name, namespaced, owner: ctx.owner },
        },
      );
    }
  }
  // `Object.fromEntries` makes plain own properties, so a key named `__proto__` stays data.
  return Object.fromEntries(result);
}

function mergeValues(
  existing: JsonValue,
  incoming: JsonValue,
  path: string,
  unionPaths: ReadonlySet<string>,
  ctx: MergeContext,
): JsonValue {
  if (isObject(existing) && isObject(incoming)) {
    if (path === 'scripts') {
      return mergeScripts(existing, incoming, ctx);
    }
    const keys = [
      ...Object.keys(existing),
      ...Object.keys(incoming).filter((key) => !Object.hasOwn(existing, key)),
    ];
    // `Object.fromEntries` makes plain own properties, so a key named `__proto__` stays data.
    return Object.fromEntries(
      keys.map((key): [string, JsonValue] => {
        const before = Object.hasOwn(existing, key) ? existing[key] : undefined;
        const after = Object.hasOwn(incoming, key) ? incoming[key] : undefined;
        if (before === undefined) {
          return [key, after as JsonValue];
        }
        if (after === undefined) {
          return [key, before];
        }
        if (dependencySections.has(path) && typeof before === 'string' && typeof after === 'string') {
          return [key, pickRange(before, after, path, key, ctx)];
        }
        return [
          key,
          mergeValues(before, after, path === '' ? key : `${path}.${key}`, unionPaths, ctx),
        ];
      }),
    );
  }
  if (Array.isArray(existing) && Array.isArray(incoming) && unionPaths.has(path)) {
    return union(existing, incoming);
  }
  return incoming;
}

/**
 * Deep-merges two JSON documents. Objects are merged key by key: the keys of `existing` keep
 * their place and new keys of `incoming` follow. Anywhere else the incoming value wins,
 * including arrays, except arrays at a path listed in `ctx.options.arrayUnion`, which are
 * joined. The result is formatted with two spaces and ends with a newline.
 *
 * In the top-level `dependencies`, `devDependencies` and `peerDependencies`, a package both
 * sides ask for keeps the range that satisfies both (`^1.2.0` and `^1.4.0` give `^1.4.0`); ranges
 * that cannot be reconciled throw `MERGE_CONFLICT`.
 *
 * In the top-level `scripts`, a script both sides define with the same text is kept once. With
 * different text the existing one stays and the incoming one is added as `<name>:<owner>`.
 *
 * Text that is not valid JSON throws `MERGE_CONFLICT` naming the side it came from.
 */
export const jsonMerge: MergeStrategy = {
  name: 'json-merge',
  apply(existing, incoming, ctx) {
    const next = parse(incoming, `"${ctx.owner}"`, ctx);
    const merged =
      existing === undefined
        ? next
        : mergeValues(
            parse(
              existing,
              ctx.existingOwner === undefined ? 'the existing file' : `"${ctx.existingOwner}"`,
              ctx,
            ),
            next,
            '',
            new Set(ctx.options?.arrayUnion ?? []),
            ctx,
          );
    return `${JSON.stringify(merged, null, 2)}\n`;
  },
};
