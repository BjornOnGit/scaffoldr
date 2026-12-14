import { ScaffoldrError } from '@scaffoldr/errors';
import { append } from './append.js';
import { envMerge } from './env-merge.js';
import { inject } from './inject.js';
import { jsonMerge } from './json-merge.js';
import { prismaMerge } from './prisma-merge.js';
import { overwrite } from './overwrite.js';
import type { MergeStrategy } from './types.js';

export type { MergeContext, MergeOptions, MergeStrategy } from './types.js';

/**
 * Makes a `getStrategy`-style lookup over `strategies`. Two strategies with the same name are a
 * mistake in the code that lists them, so that throws a plain `Error`.
 */
export function createStrategyLookup(
  strategies: readonly MergeStrategy[],
): (name: string) => MergeStrategy {
  const byName = new Map<string, MergeStrategy>();
  for (const strategy of strategies) {
    if (byName.has(strategy.name)) {
      throw new Error(`Two merge strategies are named "${strategy.name}".`);
    }
    byName.set(strategy.name, strategy);
  }

  return (name) => {
    const found = byName.get(name);
    if (found !== undefined) {
      return found;
    }
    const available = [...byName.keys()].sort();
    throw new ScaffoldrError('INVALID_CONFIG', `There is no merge strategy named "${name}".`, {
      hint: `The available strategies are: ${available.join(', ') || '(none)'}.`,
      details: { strategy: name, available },
    });
  };
}

/** The strategies `core` ships. Each strategy task adds its own to this list. */
const builtinStrategies: readonly MergeStrategy[] = [overwrite, jsonMerge, envMerge, inject, append, prismaMerge];

/** Returns the built-in merge strategy called `name`. Throws `INVALID_CONFIG` for any other name. */
export const getStrategy: (name: string) => MergeStrategy = createStrategyLookup(builtinStrategies);
