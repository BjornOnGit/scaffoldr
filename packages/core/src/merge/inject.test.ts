import { ScaffoldrError } from '@scaffoldr/errors';
import { describe, expect, test } from 'vitest';
import { findMarker, inject, insertAfterMarker } from './inject.js';

describe('findMarker: comment styles', () => {
  test('finds a // marker', () => {
    const source =
      'const a = 1;\n// scaffoldr:inject providers\nconst b = 2;\n';

    expect(findMarker(source, 'providers')).toEqual({
      index: 1,
      indentation: '',
    });
  });

  test('finds a {/* */} marker', () => {
    const source = '<div>\n  {/* scaffoldr:inject nav */}\n</div>\n';

    expect(findMarker(source, 'nav')).toEqual({ index: 1, indentation: '  ' });
  });

  test('finds a # marker', () => {
    const source = 'A=1\n# scaffoldr:inject env\nB=2\n';

    expect(findMarker(source, 'env')).toEqual({ index: 1, indentation: '' });
  });

  test('finds a <!-- --> marker', () => {
    const source = '<head>\n    <!-- scaffoldr:inject head -->\n</head>\n';

    expect(findMarker(source, 'head')).toEqual({
      index: 1,
      indentation: '    ',
    });
  });

  test('accepts no space, or extra spaces, inside the comment', () => {
    expect(findMarker('//scaffoldr:inject a', 'a')?.index).toBe(0);
    expect(findMarker('#   scaffoldr:inject   a', 'a')?.index).toBe(0);
    expect(findMarker('{/*scaffoldr:inject a*/}', 'a')?.index).toBe(0);
    expect(findMarker('<!--   scaffoldr:inject a   -->', 'a')?.index).toBe(0);
  });

  test('does not accept a closer that belongs to another style', () => {
    expect(findMarker('{/* scaffoldr:inject a -->', 'a')).toBeUndefined();
    expect(findMarker('<!-- scaffoldr:inject a */}', 'a')).toBeUndefined();
    expect(findMarker('{/* scaffoldr:inject a', 'a')).toBeUndefined();
    expect(findMarker('<!-- scaffoldr:inject a', 'a')).toBeUndefined();
  });

  test('does not find a style that is not listed', () => {
    expect(findMarker('/* scaffoldr:inject a */', 'a')).toBeUndefined();
    expect(findMarker('-- scaffoldr:inject a', 'a')).toBeUndefined();
  });
});

describe('findMarker: indentation', () => {
  test('returns the indentation exactly as written', () => {
    expect(findMarker('\t\t// scaffoldr:inject a', 'a')?.indentation).toBe(
      '\t\t',
    );
    expect(findMarker(' \t # scaffoldr:inject a', 'a')?.indentation).toBe(
      ' \t ',
    );
    expect(findMarker('      // scaffoldr:inject a', 'a')?.indentation).toBe(
      '      ',
    );
  });

  test('returns an empty string when the marker is not indented', () => {
    expect(findMarker('// scaffoldr:inject a', 'a')?.indentation).toBe('');
  });
});

describe('findMarker: missing markers', () => {
  test('returns undefined when the point is not in the source', () => {
    expect(
      findMarker('// scaffoldr:inject providers\n', 'nav'),
    ).toBeUndefined();
  });

  test('returns undefined for an empty source and for a source with no marker', () => {
    expect(findMarker('', 'a')).toBeUndefined();
    expect(
      findMarker('const a = 1;\n// just a comment\n', 'a'),
    ).toBeUndefined();
  });

  test('returns undefined for an empty point, even next to a marker with no point', () => {
    expect(
      findMarker('// scaffoldr:inject \n// scaffoldr:inject\n', ''),
    ).toBeUndefined();
  });

  test('does not find the begin and end comments of a block', () => {
    const source =
      '// scaffoldr:begin payments\ncode\n// scaffoldr:end payments\n';

    expect(findMarker(source, 'payments')).toBeUndefined();
  });
});

describe('findMarker: which line counts', () => {
  test('matches the whole point only', () => {
    const source =
      '// scaffoldr:inject providers-extra\n// scaffoldr:inject providers\n';

    expect(findMarker(source, 'providers')?.index).toBe(1);
    expect(findMarker(source, 'provider')).toBeUndefined();
    expect(findMarker(source, 'extra')).toBeUndefined();
  });

  test('matches the point as plain text, not as a pattern', () => {
    expect(findMarker('// scaffoldr:inject axb', 'a.b')).toBeUndefined();
    expect(findMarker('// scaffoldr:inject a.b', 'a.b')?.index).toBe(0);
    expect(findMarker('// scaffoldr:inject a+', 'a+')?.index).toBe(0);
    expect(findMarker('// scaffoldr:inject (x)', '(x)')?.index).toBe(0);
    expect(findMarker('// scaffoldr:inject anything', '.*')).toBeUndefined();
  });

  test('returns the first marker when a point appears more than once', () => {
    const source = '// scaffoldr:inject a\nx\n  # scaffoldr:inject a\n';

    expect(findMarker(source, 'a')).toEqual({ index: 0, indentation: '' });
  });

  test('finds different points on different lines', () => {
    const source = '// scaffoldr:inject a\n// scaffoldr:inject b\n';

    expect(findMarker(source, 'a')?.index).toBe(0);
    expect(findMarker(source, 'b')?.index).toBe(1);
  });

  test('the comment has to be the whole line', () => {
    expect(
      findMarker('const x = 1; // scaffoldr:inject a', 'a'),
    ).toBeUndefined();
    expect(findMarker('// scaffoldr:inject a and more', 'a')).toBeUndefined();
    expect(
      findMarker('<div>{/* scaffoldr:inject a */}</div>', 'a'),
    ).toBeUndefined();
    expect(
      findMarker('const s = "// scaffoldr:inject a";', 'a'),
    ).toBeUndefined();
  });

  test('spaces after the marker are allowed', () => {
    expect(findMarker('// scaffoldr:inject a   \n', 'a')?.index).toBe(0);
    expect(findMarker('{/* scaffoldr:inject a */}  \n', 'a')?.index).toBe(0);
  });

  test('counts lines the same way with Windows line endings', () => {
    const source = 'one\r\ntwo\r\n  // scaffoldr:inject a\r\nfour\r\n';

    expect(findMarker(source, 'a')).toEqual({ index: 2, indentation: '  ' });
  });

  test('the first line and the last line (with no final newline) both work', () => {
    expect(findMarker('// scaffoldr:inject a\nx', 'a')?.index).toBe(0);
    expect(findMarker('x\n// scaffoldr:inject a', 'a')?.index).toBe(1);
  });
});

function insert(source: string, point: string, snippet: string): string {
  const marker = findMarker(source, point);
  if (marker === undefined) {
    throw new Error('The test source has no marker.');
  }
  return insertAfterMarker(source, marker, snippet);
}

describe('insertAfterMarker', () => {
  test("lands right after the marker with the marker's indentation", () => {
    const source =
      'export function App() {\n  return (\n    // scaffoldr:inject providers\n  );\n}\n';

    expect(insert(source, 'providers', '<Theme />\n<Auth />\n')).toBe(
      'export function App() {\n  return (\n    // scaffoldr:inject providers\n    <Theme />\n    <Auth />\n  );\n}\n',
    );
  });

  test('keeps the marker, so a second insertion goes in the same place', () => {
    const once = insert('  # scaffoldr:inject a\nend\n', 'a', 'one\n');
    const twice = insert(once, 'a', 'two\n');

    expect(twice).toBe('  # scaffoldr:inject a\n  two\n  one\nend\n');
  });

  test('works for every comment style and keeps tabs', () => {
    expect(insert('\t<!-- scaffoldr:inject h -->\n', 'h', '<meta />')).toBe(
      '\t<!-- scaffoldr:inject h -->\n\t<meta />\n',
    );
    expect(insert('  {/* scaffoldr:inject n */}\n', 'n', '<Link />')).toBe(
      '  {/* scaffoldr:inject n */}\n  <Link />\n',
    );
  });

  test("keeps the snippet's own indentation on top of the marker's", () => {
    expect(
      insert('  // scaffoldr:inject a\n', 'a', 'if (x) {\n  y();\n}\n'),
    ).toBe('  // scaffoldr:inject a\n  if (x) {\n    y();\n  }\n');
  });

  test('blank snippet lines stay empty, with no trailing spaces', () => {
    expect(insert('  // scaffoldr:inject a\n', 'a', 'x\n\ny\n')).toBe(
      '  // scaffoldr:inject a\n  x\n\n  y\n',
    );
  });

  test('one final line break in the snippet is ignored, a second one is a blank line', () => {
    expect(insert('// scaffoldr:inject a\nz\n', 'a', 'x')).toBe(
      '// scaffoldr:inject a\nx\nz\n',
    );
    expect(insert('// scaffoldr:inject a\nz\n', 'a', 'x\n')).toBe(
      '// scaffoldr:inject a\nx\nz\n',
    );
    expect(insert('// scaffoldr:inject a\nz\n', 'a', 'x\n\n')).toBe(
      '// scaffoldr:inject a\nx\n\nz\n',
    );
  });

  test('an empty snippet changes nothing', () => {
    const source = '// scaffoldr:inject a\nz\n';

    expect(insert(source, 'a', '')).toBe(source);
  });

  test("only the marker's line is the anchor when the file has several markers", () => {
    const source = '// scaffoldr:inject a\n// scaffoldr:inject b\n';

    expect(insert(source, 'b', 'x')).toBe(
      '// scaffoldr:inject a\n// scaffoldr:inject b\nx\n',
    );
  });

  test('a marker on the last line with no final line break', () => {
    expect(insert('a\n  # scaffoldr:inject p', 'p', 'x\ny')).toBe(
      'a\n  # scaffoldr:inject p\n  x\n  y',
    );
  });

  test('uses Windows line endings when the file does', () => {
    expect(insert('a\r\n  // scaffoldr:inject p\r\nb\r\n', 'p', 'x\ny\n')).toBe(
      'a\r\n  // scaffoldr:inject p\r\n  x\r\n  y\r\nb\r\n',
    );
    // A file with no Windows line endings stays that way, even if the snippet has them.
    expect(insert('// scaffoldr:inject p\n', 'p', 'x\r\ny')).toBe(
      '// scaffoldr:inject p\nx\ny\n',
    );
  });

  test('the marker on the first line works', () => {
    expect(insert('// scaffoldr:inject a\nrest\n', 'a', 'x')).toBe(
      '// scaffoldr:inject a\nx\nrest\n',
    );
  });
});

function ctxFor(owner: string, point = 'providers') {
  return { path: 'src/app.tsx', owner, options: { point } };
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

describe('inject strategy', () => {
  const file = 'a\n  // scaffoldr:inject providers\nb\n';

  test('is called inject', () => {
    expect(inject.name).toBe('inject');
  });

  test('wraps the snippet in begin and end comments after the marker', () => {
    expect(inject.apply(file, '<Theme />\n', ctxFor('theme'))).toBe(
      'a\n  // scaffoldr:inject providers\n  // scaffoldr:begin theme\n  <Theme />\n  // scaffoldr:end theme\nb\n',
    );
  });

  test("writes the begin and end comments in the marker's style", () => {
    expect(inject.apply('# scaffoldr:inject p\n', 'x', ctxFor('m', 'p'))).toBe(
      '# scaffoldr:inject p\n# scaffoldr:begin m\nx\n# scaffoldr:end m\n',
    );
    expect(
      inject.apply('<!-- scaffoldr:inject p -->\n', 'x', ctxFor('m', 'p')),
    ).toBe(
      '<!-- scaffoldr:inject p -->\n<!-- scaffoldr:begin m -->\nx\n<!-- scaffoldr:end m -->\n',
    );
    expect(
      inject.apply('  {/* scaffoldr:inject p */}\n', 'x', ctxFor('m', 'p')),
    ).toBe(
      '  {/* scaffoldr:inject p */}\n  {/* scaffoldr:begin m */}\n  x\n  {/* scaffoldr:end m */}\n',
    );
  });

  test('applying the same snippet twice gives the same output as once', () => {
    const once = inject.apply(file, '<Theme />\n', ctxFor('theme'));
    const twice = inject.apply(once, '<Theme />\n', ctxFor('theme'));

    expect(twice).toBe(once);
    expect(twice.match(/scaffoldr:begin theme/g)).toHaveLength(1);
  });

  test('a changed snippet from the same owner replaces its block', () => {
    const once = inject.apply(file, 'one\ntwo\nthree\n', ctxFor('theme'));
    const changed = inject.apply(once, 'only\n', ctxFor('theme'));

    expect(changed).toBe(
      'a\n  // scaffoldr:inject providers\n  // scaffoldr:begin theme\n  only\n  // scaffoldr:end theme\nb\n',
    );
  });

  test('blocks of different owners sit side by side, newest first', () => {
    const first = inject.apply(file, 'A', ctxFor('one'));
    const both = inject.apply(first, 'B', ctxFor('two'));

    expect(both).toBe(
      'a\n  // scaffoldr:inject providers\n  // scaffoldr:begin two\n  B\n  // scaffoldr:end two\n  // scaffoldr:begin one\n  A\n  // scaffoldr:end one\nb\n',
    );
  });

  test('replacing the older block leaves the other block and the order alone', () => {
    const both = inject.apply(
      inject.apply(file, 'A', ctxFor('one')),
      'B',
      ctxFor('two'),
    );
    const changed = inject.apply(both, 'A2', ctxFor('one'));

    expect(changed).toBe(both.replace('  A\n', '  A2\n'));
    expect(inject.apply(changed, 'A2', ctxFor('one'))).toBe(changed);
  });

  test('one owner can fill two points, and each is replaced on its own', () => {
    const source = '// scaffoldr:inject a\nmid\n// scaffoldr:inject b\n';
    const both = inject.apply(
      inject.apply(source, '1', ctxFor('m', 'a')),
      '2',
      ctxFor('m', 'b'),
    );
    const changed = inject.apply(both, '1b', ctxFor('m', 'a'));

    expect(both).toBe(
      '// scaffoldr:inject a\n// scaffoldr:begin m\n1\n// scaffoldr:end m\nmid\n// scaffoldr:inject b\n// scaffoldr:begin m\n2\n// scaffoldr:end m\n',
    );
    expect(changed).toBe(both.replace('\n1\n', '\n1b\n'));
  });

  test('an empty snippet gives an empty block, and is still idempotent', () => {
    const once = inject.apply(file, '', ctxFor('m'));

    expect(once).toContain('  // scaffoldr:begin m\n  // scaffoldr:end m\n');
    expect(inject.apply(once, '', ctxFor('m'))).toBe(once);
  });

  test('is idempotent when the block ends a file that has no final line break', () => {
    const source = 'a\n// scaffoldr:inject p';
    const once = inject.apply(source, 'x', ctxFor('m', 'p'));
    const changed = inject.apply(once, 'y', ctxFor('m', 'p'));

    expect(once).toBe(
      'a\n// scaffoldr:inject p\n// scaffoldr:begin m\nx\n// scaffoldr:end m',
    );
    expect(inject.apply(once, 'x', ctxFor('m', 'p'))).toBe(once);
    expect(changed).toBe(once.replace('x', 'y'));
  });

  test('is idempotent with Windows line endings', () => {
    const source = 'a\r\n  // scaffoldr:inject p\r\nb\r\n';
    const once = inject.apply(source, 'x\ny', ctxFor('m', 'p'));

    expect(once).toBe(
      'a\r\n  // scaffoldr:inject p\r\n  // scaffoldr:begin m\r\n  x\r\n  y\r\n  // scaffoldr:end m\r\nb\r\n',
    );
    expect(inject.apply(once, 'x\ny', ctxFor('m', 'p'))).toBe(once);
  });

  test('code between the marker and a block is not touched, and a block elsewhere is ignored', () => {
    const source =
      '// scaffoldr:inject p\ncode\n// scaffoldr:begin m\nold\n// scaffoldr:end m\n';
    const result = inject.apply(source, 'new', ctxFor('m', 'p'));

    expect(result).toBe(
      '// scaffoldr:inject p\n// scaffoldr:begin m\nnew\n// scaffoldr:end m\ncode\n// scaffoldr:begin m\nold\n// scaffoldr:end m\n',
    );
  });

  test('throws MARKER_NOT_FOUND naming the point when the file has no such marker', () => {
    const error = errorFrom(() =>
      inject.apply(file, 'x', ctxFor('m', 'routes')),
    );

    expect(error.code).toBe('MARKER_NOT_FOUND');
    expect(error.message).toContain('"routes"');
    expect(error.message).toContain('"src/app.tsx"');
    expect(error.details).toEqual({ path: 'src/app.tsx', point: 'routes' });
  });

  test('throws MARKER_NOT_FOUND when there is no existing file', () => {
    const error = errorFrom(() => inject.apply(undefined, 'x', ctxFor('m')));

    expect(error.code).toBe('MARKER_NOT_FOUND');
    expect(error.message).toContain('"providers"');
  });

  test('throws INVALID_CONFIG when no point is given', () => {
    const noOptions = { path: 'src/app.tsx', owner: 'm' };
    const emptyPoint = {
      path: 'src/app.tsx',
      owner: 'm',
      options: { point: '' },
    };

    expect(errorFrom(() => inject.apply(file, 'x', noOptions)).code).toBe(
      'INVALID_CONFIG',
    );
    expect(errorFrom(() => inject.apply(file, 'x', emptyPoint)).code).toBe(
      'INVALID_CONFIG',
    );
  });

  test('throws MERGE_CONFLICT when a block under the marker has no end comment', () => {
    const broken = '// scaffoldr:inject p\n// scaffoldr:begin other\ncode\n';
    const error = errorFrom(() => inject.apply(broken, 'x', ctxFor('m', 'p')));

    expect(error.code).toBe('MERGE_CONFLICT');
    expect(error.message).toContain('"other"');
    expect(error.message).toContain('line 2');
  });
});
