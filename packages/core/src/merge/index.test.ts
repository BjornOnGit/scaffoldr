import { ScaffoldrError } from '@scaffoldr/errors';
import { describe, expect, test } from 'vitest';
import { createStrategyLookup, getStrategy } from './index.js';
import type { MergeStrategy } from './types.js';

const overwrite: MergeStrategy = { name: 'overwrite', apply: (_existing, incoming) => incoming };
const append: MergeStrategy = {
  name: 'append',
  apply: (existing, incoming) => (existing ?? '') + incoming,
};

function errorFrom(run: () => unknown): ScaffoldrError {
  try {
    run();
  } catch (error) {
    if (error instanceof ScaffoldrError) {
      return error;
    }
    throw error;
  }
  throw new Error('Expected the call to throw, but it did not.');
}

describe('createStrategyLookup', () => {
  const lookup = createStrategyLookup([overwrite, append]);

  test('resolves every known name to its strategy', () => {
    expect(lookup('overwrite')).toBe(overwrite);
    expect(lookup('append')).toBe(append);
  });

  test('a resolved strategy can be applied', () => {
    const ctx = { path: '.gitignore', owner: 'seo-basics' };

    expect(lookup('append').apply('a\n', 'b\n', ctx)).toBe('a\nb\n');
  });

  test('throws INVALID_CONFIG for an unknown name and lists the known ones', () => {
    const error = errorFrom(() => lookup('json-merge'));

    expect(error.code).toBe('INVALID_CONFIG');
    expect(error.message).toContain('"json-merge"');
    expect(error.hint).toContain('append, overwrite');
    expect(error.details).toEqual({ strategy: 'json-merge', available: ['append', 'overwrite'] });
  });

  test('throws for an empty name and for a name in the wrong case', () => {
    expect(errorFrom(() => lookup('')).code).toBe('INVALID_CONFIG');
    expect(errorFrom(() => lookup('Overwrite')).code).toBe('INVALID_CONFIG');
  });

  test('refuses two strategies with the same name', () => {
    expect(() => createStrategyLookup([overwrite, overwrite])).toThrow(
      'Two merge strategies are named "overwrite".',
    );
  });

  test('an empty lookup says there are no strategies', () => {
    const error = errorFrom(() => createStrategyLookup([])('overwrite'));

    expect(error.hint).toContain('(none)');
  });
});

describe('getStrategy', () => {
  test('resolves overwrite, json-merge, env-merge, inject, append and prisma-merge', () => {
    expect(getStrategy('overwrite').name).toBe('overwrite');
    expect(getStrategy('json-merge').name).toBe('json-merge');
    expect(getStrategy('env-merge').name).toBe('env-merge');
    expect(getStrategy('inject').name).toBe('inject');
    expect(getStrategy('append').name).toBe('append');
    expect(getStrategy('prisma-merge').name).toBe('prisma-merge');
  });

  test('throws INVALID_CONFIG for a name that is not a strategy at all', () => {
    const error = errorFrom(() => getStrategy('does-not-exist'));

    expect(error.code).toBe('INVALID_CONFIG');
    expect(error.message).toContain('"does-not-exist"');
  });
});
