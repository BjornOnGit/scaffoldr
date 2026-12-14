import { describe, expect, test } from 'vitest';
import { append } from './append.js';

const ctx = (owner: string) => ({ path: '.gitignore', owner });

describe('append', () => {
  test('is called append', () => {
    expect(append.name).toBe('append');
  });

  test('with no existing file, writes the header and the block', () => {
    expect(append.apply(undefined, 'dist\ncoverage\n', ctx('layer'))).toBe(
      '# --- layer ---\ndist\ncoverage\n',
    );
  });

  test('adds the block after the existing text with one blank line between', () => {
    expect(append.apply('node_modules\n', '.env\n', ctx('auth'))).toBe(
      'node_modules\n\n# --- auth ---\n.env\n',
    );
    expect(append.apply('node_modules\n\n\n', '.env', ctx('auth'))).toBe(
      'node_modules\n\n# --- auth ---\n.env\n',
    );
    expect(append.apply('node_modules', '.env', ctx('auth'))).toBe(
      'node_modules\n\n# --- auth ---\n.env\n',
    );
  });

  test('an empty or blank existing file gets no leading blank line', () => {
    expect(append.apply('', 'a', ctx('m'))).toBe('# --- m ---\na\n');
    expect(append.apply('\n\n', 'a', ctx('m'))).toBe('# --- m ---\na\n');
  });

  test('applying the same text twice gives the same output as once', () => {
    const once = append.apply(
      'node_modules\n',
      '.env\n.env.local\n',
      ctx('auth'),
    );

    expect(append.apply(once, '.env\n.env.local\n', ctx('auth'))).toBe(once);
    expect(once.match(/# --- auth ---/g)).toHaveLength(1);
  });

  test('a changed block from the same owner replaces the old one', () => {
    const once = append.apply('node_modules\n', 'a\nb\nc\n', ctx('auth'));

    expect(append.apply(once, 'x\n', ctx('auth'))).toBe(
      'node_modules\n\n# --- auth ---\nx\n',
    );
  });

  test('different owners get their own blocks, in the order they were applied', () => {
    const one = append.apply('base\n', 'a\n', ctx('one'));
    const two = append.apply(one, 'b\n', ctx('two'));

    expect(two).toBe('base\n\n# --- one ---\na\n\n# --- two ---\nb\n');
  });

  test('replacing an earlier block keeps the blocks around it', () => {
    const three = [
      'base',
      '',
      '# --- one ---',
      'a',
      '',
      '# --- two ---',
      'b',
      '',
      '# --- three ---',
      'c',
      '',
    ].join('\n');
    const changed = append.apply(three, 'a1\na2\n', ctx('two'));

    expect(changed).toBe(
      [
        'base',
        '',
        '# --- one ---',
        'a',
        '',
        '# --- two ---',
        'a1',
        'a2',
        '',
        '# --- three ---',
        'c',
        '',
      ].join('\n'),
    );
    expect(append.apply(changed, 'a1\na2\n', ctx('two'))).toBe(changed);
  });

  test('replacing the first block of a file that starts with it', () => {
    const source = '# --- one ---\na\n\n# --- two ---\nb\n';

    expect(append.apply(source, 'z', ctx('one'))).toBe(
      '# --- one ---\nz\n\n# --- two ---\nb\n',
    );
  });

  test('text before the block is kept exactly, including odd lines', () => {
    const before = '# my own comment\n\n  indented\n';
    const once = append.apply(before, 'a', ctx('m'));

    expect(once.startsWith(before.trimEnd())).toBe(true);
    expect(append.apply(once, 'b', ctx('m')).startsWith(before.trimEnd())).toBe(
      true,
    );
  });

  test('an empty block is just the header, and is still idempotent', () => {
    const once = append.apply('base\n', '', ctx('m'));

    expect(once).toBe('base\n\n# --- m ---\n');
    expect(append.apply(once, '', ctx('m'))).toBe(once);
  });

  test('a comment that is not a header does not end a block', () => {
    const once = append.apply('base\n', '# a note\nvalue\n', ctx('m'));

    expect(append.apply(once, 'new\n', ctx('m'))).toBe(
      'base\n\n# --- m ---\nnew\n',
    );
  });

  test('a file whose block is last and has no final line break is replaced cleanly', () => {
    expect(append.apply('base\n\n# --- m ---\nold', 'new', ctx('m'))).toBe(
      'base\n\n# --- m ---\nnew\n',
    );
  });

  test('uses Windows line endings when the file does', () => {
    const once = append.apply('base\r\n', 'a\nb\n', ctx('m'));

    expect(once).toBe('base\r\n\r\n# --- m ---\r\na\r\nb\r\n');
    expect(append.apply(once, 'a\nb\n', ctx('m'))).toBe(once);
    expect(append.apply(once, 'c', ctx('m'))).toBe(
      'base\r\n\r\n# --- m ---\r\nc\r\n',
    );
  });

  test('owners are compared whole, so "auth" does not match "auth-extra"', () => {
    const once = append.apply('', 'a', ctx('auth-extra'));
    const both = append.apply(once, 'b', ctx('auth'));

    expect(both).toBe('# --- auth-extra ---\na\n\n# --- auth ---\nb\n');
  });
});
