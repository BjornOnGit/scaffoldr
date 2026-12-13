import { ScaffoldrError } from '@scaffoldr/errors';
import { describe, expect, test } from 'vitest';
import { jsonMerge } from './json-merge.js';
import type { MergeContext } from './types.js';

const ctx: MergeContext = { path: 'package.json', owner: 'b-mod', existingOwner: 'a-mod' };

function merge(existing: unknown, incoming: unknown, context: MergeContext = ctx): unknown {
  const text = jsonMerge.apply(JSON.stringify(existing), JSON.stringify(incoming), context);
  return JSON.parse(text);
}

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

describe('json-merge: objects', () => {
  test('is called json-merge', () => {
    expect(jsonMerge.name).toBe('json-merge');
  });

  test('merges nested objects key by key', () => {
    const existing = { name: 'app', compilerOptions: { strict: true, target: 'ES2022' } };
    const incoming = { compilerOptions: { target: 'ESNext', jsx: 'preserve' }, private: true };

    expect(merge(existing, incoming)).toEqual({
      name: 'app',
      compilerOptions: { strict: true, target: 'ESNext', jsx: 'preserve' },
      private: true,
    });
  });

  test('keeps the existing keys in place and puts new keys after them', () => {
    const text = jsonMerge.apply('{"b":1,"a":2}', '{"c":3,"a":9}', ctx);

    expect(Object.keys(JSON.parse(text))).toEqual(['b', 'a', 'c']);
  });

  test('the incoming value wins for plain values, nulls and values of another type', () => {
    expect(merge({ a: 1, b: 'x', c: { d: 1 }, e: [1] }, { a: 2, b: null, c: 'flat', e: { f: 1 } })).toEqual({
      a: 2,
      b: null,
      c: 'flat',
      e: { f: 1 },
    });
  });

  test('formats the result with two spaces and a trailing newline', () => {
    expect(jsonMerge.apply('{"a":{"b":1}}', '{"c":2}', ctx)).toBe(
      '{\n  "a": {\n    "b": 1\n  },\n  "c": 2\n}\n',
    );
  });

  test('formats the incoming document alone when there is no existing file', () => {
    expect(jsonMerge.apply(undefined, '{"a":[1,2]}', { path: 'x.json', owner: 'a-mod' })).toBe(
      '{\n  "a": [\n    1,\n    2\n  ]\n}\n',
    );
  });

  test('a key named __proto__ stays data and does not change any prototype', () => {
    const text = jsonMerge.apply('{"a":1}', '{"__proto__":{"polluted":true}}', ctx);
    const result = JSON.parse(text) as Record<string, unknown>;

    expect(Object.hasOwn(result, '__proto__')).toBe(true);
    expect('polluted' in {}).toBe(false);
    expect('polluted' in result).toBe(false);
  });
});

describe('json-merge: arrays', () => {
  test('replaces an array with the incoming one by default', () => {
    expect(merge({ files: ['a', 'b'] }, { files: ['c'] })).toEqual({ files: ['c'] });
  });

  test('joins arrays at the paths listed in arrayUnion, existing items first', () => {
    const context = { ...ctx, options: { arrayUnion: ['include', 'compilerOptions.lib'] } };
    const existing = { include: ['src', 'lib'], compilerOptions: { lib: ['es2022'], types: ['node'] } };
    const incoming = { include: ['lib', 'tests'], compilerOptions: { lib: ['dom', 'es2022'], types: ['vitest'] } };

    expect(merge(existing, incoming, context)).toEqual({
      include: ['src', 'lib', 'tests'],
      compilerOptions: { lib: ['es2022', 'dom'], types: ['vitest'] },
    });
  });

  test('treats objects with the same content as the same item, whatever their key order', () => {
    const context = { ...ctx, options: { arrayUnion: ['plugins'] } };

    expect(merge({ plugins: [{ a: 1, b: 2 }] }, { plugins: [{ b: 2, a: 1 }, { a: 3 }] }, context)).toEqual({
      plugins: [{ a: 1, b: 2 }, { a: 3 }],
    });
  });

  test('a listed path only joins when both sides are arrays', () => {
    const context = { ...ctx, options: { arrayUnion: ['files'] } };

    expect(merge({ files: 'a' }, { files: ['b'] }, context)).toEqual({ files: ['b'] });
    expect(merge({ files: ['a'] }, { files: 'b' }, context)).toEqual({ files: 'b' });
  });

  test('a name listed in arrayUnion does not reach arrays with the same key deeper down', () => {
    const context = { ...ctx, options: { arrayUnion: ['files'] } };

    expect(merge({ nested: { files: ['a'] } }, { nested: { files: ['b'] } }, context)).toEqual({
      nested: { files: ['b'] },
    });
  });
});

describe('json-merge: invalid input', () => {
  test('throws MERGE_CONFLICT naming the incoming owner when the incoming text is not JSON', () => {
    const error = errorFrom(() => jsonMerge.apply('{}', '{ nope', ctx));

    expect(error.code).toBe('MERGE_CONFLICT');
    expect(error.message).toContain('"package.json"');
    expect(error.message).toContain('"b-mod"');
    expect(error.message).toContain('not valid JSON');
  });

  test('throws MERGE_CONFLICT naming the existing owner when the existing text is not JSON', () => {
    const error = errorFrom(() => jsonMerge.apply('{ nope', '{}', ctx));

    expect(error.code).toBe('MERGE_CONFLICT');
    expect(error.message).toContain('"a-mod"');
  });

  test('says "the existing file" when the existing owner is not known', () => {
    const error = errorFrom(() => jsonMerge.apply('{ nope', '{}', { path: 'x.json', owner: 'b-mod' }));

    expect(error.message).toContain('the existing file');
  });
});

describe('json-merge: dependency ranges', () => {
  const sections = ['dependencies', 'devDependencies', 'peerDependencies'];

  test.each(sections)('keeps the higher of two nested ranges in %s', (section) => {
    expect(merge({ [section]: { zod: '^1.2.0' } }, { [section]: { zod: '^1.4.0' } })).toEqual({
      [section]: { zod: '^1.4.0' },
    });
    expect(merge({ [section]: { zod: '^1.4.0' } }, { [section]: { zod: '^1.2.0' } })).toEqual({
      [section]: { zod: '^1.4.0' },
    });
  });

  test('keeps the range that is inside the other, whatever its style', () => {
    expect(merge({ dependencies: { a: '^1.2.0' } }, { dependencies: { a: '1.3.0' } })).toEqual({
      dependencies: { a: '1.3.0' },
    });
    expect(merge({ dependencies: { a: '~1.4.2' } }, { dependencies: { a: '^1.4.0' } })).toEqual({
      dependencies: { a: '~1.4.2' },
    });
    expect(merge({ dependencies: { a: '*' } }, { dependencies: { a: '^2.0.0' } })).toEqual({
      dependencies: { a: '^2.0.0' },
    });
  });

  test('keeps the existing range when both allow the same versions', () => {
    expect(
      merge({ dependencies: { a: '^1.2.0' } }, { dependencies: { a: '>=1.2.0 <2.0.0' } }),
    ).toEqual({ dependencies: { a: '^1.2.0' } });
  });

  test('keeps packages only one side asks for and merges the rest of the file normally', () => {
    const existing = { name: 'app', dependencies: { a: '^1.0.0' } };
    const incoming = { name: 'other', dependencies: { b: '^2.0.0' } };

    expect(merge(existing, incoming)).toEqual({
      name: 'other',
      dependencies: { a: '^1.0.0', b: '^2.0.0' },
    });
  });

  test('throws MERGE_CONFLICT naming the package and both ranges for ranges that do not overlap', () => {
    const error = errorFrom(() =>
      jsonMerge.apply('{"dependencies":{"react":"^1.0.0"}}', '{"dependencies":{"react":"^2.0.0"}}', ctx),
    );

    expect(error.code).toBe('MERGE_CONFLICT');
    expect(error.message).toContain('"react"');
    expect(error.message).toContain('"^1.0.0"');
    expect(error.message).toContain('"^2.0.0"');
    expect(error.message).toContain('"a-mod"');
    expect(error.message).toContain('"b-mod"');
    expect(error.details).toEqual({
      path: 'package.json',
      section: 'dependencies',
      package: 'react',
      existing: '^1.0.0',
      incoming: '^2.0.0',
      existingOwner: 'a-mod',
      owner: 'b-mod',
    });
  });

  test('throws for ranges that overlap only partly', () => {
    const run = () =>
      jsonMerge.apply('{"devDependencies":{"a":"^1.2.0"}}', '{"devDependencies":{"a":"<1.5.0"}}', ctx);

    expect(errorFrom(run).code).toBe('MERGE_CONFLICT');
  });

  test('accepts the same value that is not a semver range, and throws for two different ones', () => {
    expect(merge({ dependencies: { a: 'workspace:*' } }, { dependencies: { a: 'workspace:*' } })).toEqual({
      dependencies: { a: 'workspace:*' },
    });

    const run = () =>
      jsonMerge.apply('{"dependencies":{"a":"latest"}}', '{"dependencies":{"a":"^1.0.0"}}', ctx);

    expect(errorFrom(run).code).toBe('MERGE_CONFLICT');
  });

  test('only the top-level sections get this treatment', () => {
    expect(merge({ pnpm: { dependencies: { a: '^1.0.0' } } }, { pnpm: { dependencies: { a: '^2.0.0' } } })).toEqual({
      pnpm: { dependencies: { a: '^2.0.0' } },
    });
    expect(merge({ resolutions: { a: '^1.0.0' } }, { resolutions: { a: '^2.0.0' } })).toEqual({
      resolutions: { a: '^2.0.0' },
    });
  });
});

describe('json-merge: scripts', () => {
  test('merges identical scripts into one', () => {
    expect(merge({ scripts: { build: 'tsc' } }, { scripts: { build: 'tsc' } })).toEqual({
      scripts: { build: 'tsc' },
    });
  });

  test('keeps the first script and adds the new one as <name>:<owner> when the text differs', () => {
    const text = jsonMerge.apply(
      '{"scripts":{"dev":"vite","build":"tsc"}}',
      '{"scripts":{"dev":"next dev","build":"tsc","lint":"biome lint ."}}',
      ctx,
    );
    const scripts = JSON.parse(text).scripts;

    expect(scripts).toEqual({
      dev: 'vite',
      build: 'tsc',
      'dev:b-mod': 'next dev',
      lint: 'biome lint .',
    });
    expect(Object.keys(scripts)).toEqual(['dev', 'build', 'dev:b-mod', 'lint']);
  });

  test('namespaces every script that differs', () => {
    expect(
      merge(
        { scripts: { dev: 'a', test: 'b' } },
        { scripts: { dev: 'c', test: 'd' } },
        { path: 'package.json', owner: 'tests-vitest' },
      ),
    ).toEqual({
      scripts: { dev: 'a', test: 'b', 'dev:tests-vitest': 'c', 'test:tests-vitest': 'd' },
    });
  });

  test('merging the same file twice does not add the namespaced script twice', () => {
    const once = jsonMerge.apply('{"scripts":{"dev":"vite"}}', '{"scripts":{"dev":"next dev"}}', ctx);
    const twice = jsonMerge.apply(once, '{"scripts":{"dev":"next dev"}}', ctx);

    expect(twice).toBe(once);
  });

  test('throws MERGE_CONFLICT when the namespaced name is taken by other text', () => {
    const run = () =>
      jsonMerge.apply(
        '{"scripts":{"dev":"vite","dev:b-mod":"old"}}',
        '{"scripts":{"dev":"next dev"}}',
        ctx,
      );
    const error = errorFrom(run);

    expect(error.code).toBe('MERGE_CONFLICT');
    expect(error.message).toContain('"dev"');
    expect(error.message).toContain('"dev:b-mod"');
    expect(error.details).toEqual({
      path: 'package.json',
      script: 'dev',
      namespaced: 'dev:b-mod',
      owner: 'b-mod',
    });
  });

  test('a value that is not text is replaced by the incoming one, like any other key', () => {
    expect(merge({ scripts: { dev: { x: 1 } } }, { scripts: { dev: 'vite' } })).toEqual({
      scripts: { dev: 'vite' },
    });
  });

  test('only the top-level scripts get this treatment', () => {
    expect(merge({ nested: { scripts: { dev: 'a' } } }, { nested: { scripts: { dev: 'b' } } })).toEqual({
      nested: { scripts: { dev: 'b' } },
    });
  });

  test('takes the incoming scripts as they are when there is no existing file', () => {
    expect(jsonMerge.apply(undefined, '{"scripts":{"dev":"vite"}}', { path: 'package.json', owner: 'a-mod' })).toBe(
      '{\n  "scripts": {\n    "dev": "vite"\n  }\n}\n',
    );
  });
});
