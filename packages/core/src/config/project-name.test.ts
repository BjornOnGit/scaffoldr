import { describe, expect, test } from 'vitest';
import { validateProjectName } from './project-name.js';

function reasonFor(name: string): string {
  const result = validateProjectName(name);
  if (result.ok) {
    throw new Error(`Expected "${name}" to be rejected`);
  }
  return result.reason;
}

describe('validateProjectName: accepted names', () => {
  test('my-app is ok', () => {
    expect(validateProjectName('my-app')).toEqual({ ok: true });
  });

  test.each([
    'a',
    'app123',
    'a-b-c',
    'my.app',
    'my_app',
    '1app',
    '@acme/site',
    '@my-org/my.docs',
    'a'.repeat(214),
  ])('accepts %j', (name) => {
    expect(validateProjectName(name)).toEqual({ ok: true });
  });
});

describe('validateProjectName: rejected names', () => {
  test('rejects "My App" because of the capital letters', () => {
    expect(reasonFor('My App')).toContain('lowercase');
  });

  test('rejects .hidden because it starts with a dot', () => {
    expect(reasonFor('.hidden')).toContain('dot or an underscore');
  });

  test('rejects an empty name', () => {
    expect(reasonFor('')).toContain('empty');
  });

  test('rejects a name over 214 characters, and accepts exactly 214', () => {
    expect(reasonFor('a'.repeat(215))).toContain('214');
    expect(validateProjectName('a'.repeat(214)).ok).toBe(true);
  });

  test('rejects an underscore at the start', () => {
    expect(reasonFor('_private')).toContain('dot or an underscore');
  });

  test('rejects spaces at the edges and inside', () => {
    expect(reasonFor(' my-app')).toContain('space');
    expect(reasonFor('my-app ')).toContain('space');
    expect(reasonFor('my app')).toContain('lowercase letters, digits');
  });

  test.each(['app!', 'app~', 'app*', "app'", 'app(1)'])('rejects the special character in %j', (name) => {
    expect(reasonFor(name)).toContain('cannot contain');
  });

  test.each(['äpp', 'my-app?', 'my#app', 'my%20app'])('rejects the non URL-safe name %j', (name) => {
    expect(reasonFor(name)).toContain('lowercase letters, digits');
  });

  test('rejects a slash in an unscoped name', () => {
    expect(reasonFor('my/app')).toContain('slash');
  });

  test.each(['@scope', '@/name', '@scope/', '@a/b/c', '@'])('rejects the malformed scoped name %j', (name) => {
    expect(reasonFor(name)).toContain('@scope/name');
  });

  test('rejects a scoped name with a bad part', () => {
    expect(reasonFor('@.scope/name')).toContain('dot or an underscore');
    expect(reasonFor('@scope/_name')).toContain('dot or an underscore');
  });

  test.each(['node_modules', 'favicon.ico'])('rejects the reserved name %s', (name) => {
    expect(reasonFor(name)).toContain('reserved');
  });

  test.each(['http', 'fs', 'path'])('rejects the Node.js built-in module name %s', (name) => {
    expect(reasonFor(name)).toContain('built-in');
  });

  test('allows a built-in module name inside a scope', () => {
    expect(validateProjectName('@acme/http')).toEqual({ ok: true });
  });

  test('always explains the problem with a non-empty reason', () => {
    for (const name of ['', 'My App', '.x', 'a/b', 'http']) {
      expect(reasonFor(name).length).toBeGreaterThan(0);
    }
  });
});