import { ScaffoldrError } from '@scaffoldr/errors';
import { describe, expect, test } from 'vitest';
import { addArrayElement, addImport } from './ast-patch.js';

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

describe('addImport: a new import', () => {
  test('adds a default import after the last import', () => {
    const source = "import a from 'a';\nimport b from 'b';\n\nconst z = 1;\n";

    expect(addImport(source, { module: 'c', default: 'C' })).toBe(
      "import a from 'a';\nimport b from 'b';\nimport C from 'c';\n\nconst z = 1;\n",
    );
  });

  test('adds named imports in one declaration', () => {
    expect(
      addImport("import a from 'a';\n", { module: 'c', named: ['x', 'y'] }),
    ).toBe("import a from 'a';\nimport { x, y } from 'c';\n");
  });

  test('adds a default and named imports together', () => {
    expect(
      addImport("import a from 'a';\n", {
        module: 'c',
        default: 'C',
        named: ['x'],
      }),
    ).toBe("import a from 'a';\nimport C, { x } from 'c';\n");
  });

  test('writes an alias as "name as alias"', () => {
    expect(
      addImport("import a from 'a';\n", { module: 'c', named: ['x as y'] }),
    ).toBe("import a from 'a';\nimport { x as y } from 'c';\n");
  });

  test('copies the quotes and the missing semicolons of the first import', () => {
    expect(
      addImport('import a from "a"\nconst z = 1\n', {
        module: 'c',
        default: 'C',
      }),
    ).toBe('import a from "a"\nimport C from "c"\nconst z = 1\n');
  });

  test('uses single quotes and a semicolon when the file has no imports', () => {
    expect(
      addImport('const z = 1;\n', { module: 'c', default: 'C' }),
    ).toContain("import C from 'c';");
    expect(addImport('', { module: 'c', default: 'C' })).toBe(
      "import C from 'c';\n",
    );
  });

  test('goes after a "use client" directive, not before it', () => {
    const result = addImport("'use client';\n\nconst z = 1;\n", {
      module: 'c',
      default: 'C',
    });

    expect(result.startsWith("'use client';")).toBe(true);
    expect(result).toContain("import C from 'c';");
    expect(result.indexOf('use client')).toBeLessThan(
      result.indexOf('import C'),
    );
  });

  test('does not change the code around the imports', () => {
    const source =
      'import a from \'a\';\n\n// keep\nexport const App = () => <div className="x">{a}</div>;\n';
    const result = addImport(source, { module: 'c', default: 'C' });

    expect(result).toBe(
      "import a from 'a';\nimport C from 'c';\n\n// keep\nexport const App = () => <div className=\"x\">{a}</div>;\n",
    );
  });

  test('a type-only import or a namespace import of the module does not count', () => {
    expect(
      addImport("import type { T } from 'c';\n", { module: 'c', named: ['x'] }),
    ).toBe("import type { T } from 'c';\nimport { x } from 'c';\n");
    expect(
      addImport("import * as ns from 'c';\n", { module: 'c', named: ['x'] }),
    ).toBe("import * as ns from 'c';\nimport { x } from 'c';\n");
  });
});

describe('addImport: merging into an existing import', () => {
  test('adds missing names to the existing declaration', () => {
    expect(
      addImport("import { a } from 'c';\n", { module: 'c', named: ['b', 'd'] }),
    ).toBe("import { a, b, d } from 'c';\n");
  });

  test('adds a default import to a declaration that only has named imports', () => {
    expect(
      addImport("import { a } from 'c';\n", { module: 'c', default: 'C' }),
    ).toBe("import C, { a } from 'c';\n");
  });

  test('adds named imports to a declaration that only has a default import', () => {
    expect(
      addImport("import C from 'c';\n", { module: 'c', named: ['a'] }),
    ).toBe("import C, { a } from 'c';\n");
  });

  test('adds only the names that are missing', () => {
    expect(
      addImport("import { a } from 'c';\n", { module: 'c', named: ['a', 'b'] }),
    ).toBe("import { a, b } from 'c';\n");
  });

  test('keeps a list that spans several lines one name per line, with its trailing comma', () => {
    const source = "import {\n  a,\n  b,\n} from 'c';\n";

    expect(addImport(source, { module: 'c', named: ['d'] })).toBe(
      "import {\n  a,\n  b,\n  d,\n} from 'c';\n",
    );
    expect(
      addImport("import {\n    a,\n    b\n} from 'c';\n", {
        module: 'c',
        named: ['d'],
      }),
    ).toBe("import {\n    a,\n    b,\n    d\n} from 'c';\n");
  });

  test('merges into the first matching declaration and ignores the others', () => {
    const source = "import { a } from 'c';\nimport { b } from 'c';\n";

    expect(addImport(source, { module: 'c', named: ['x'] })).toBe(
      "import { a, x } from 'c';\nimport { b } from 'c';\n",
    );
  });

  test('a name that is in a later declaration of the same module is present', () => {
    const source = "import { a } from 'c';\nimport { b } from 'c';\n";

    expect(addImport(source, { module: 'c', named: ['b'] })).toBe(source);
  });

  test('the module has to match whole', () => {
    expect(
      addImport("import { a } from 'cc';\n", { module: 'c', named: ['a'] }),
    ).toBe("import { a } from 'cc';\nimport { a } from 'c';\n");
  });
});

describe('addImport: already there', () => {
  test('returns the source unchanged when everything is imported', () => {
    const source = "import C, { a, b } from 'c';\n\nconst z = 1;\n";

    expect(
      addImport(source, { module: 'c', default: 'C', named: ['a', 'b'] }),
    ).toBe(source);
  });

  test('applying the same import twice gives the same output as once', () => {
    const spec = { module: 'c', default: 'C', named: ['a', 'b as d'] };
    const once = addImport("import x from 'x';\n", spec);

    expect(addImport(once, spec)).toBe(once);
    expect(once.match(/from 'c'/g)).toHaveLength(1);
  });

  test('a name is the same only with the same alias', () => {
    expect(
      addImport("import { a as b } from 'c';\n", { module: 'c', named: ['a'] }),
    ).toBe("import { a as b, a } from 'c';\n");
    expect(
      addImport("import { a as b } from 'c';\n", {
        module: 'c',
        named: ['a as b'],
      }),
    ).toBe("import { a as b } from 'c';\n");
  });

  test('a name listed twice in the spec is added once', () => {
    expect(
      addImport("import a from 'a';\n", { module: 'c', named: ['x', 'x'] }),
    ).toBe("import a from 'a';\nimport { x } from 'c';\n");
  });
});

describe('addImport: errors', () => {
  test('throws MERGE_CONFLICT for a different default name from the same module', () => {
    const error = errorFrom(() =>
      addImport("import Other from 'c';\n", { module: 'c', default: 'C' }),
    );

    expect(error.code).toBe('MERGE_CONFLICT');
    expect(error.message).toContain('"Other"');
    expect(error.message).toContain('"C"');
  });

  test('throws INVALID_CONFIG when there is nothing to import', () => {
    expect(errorFrom(() => addImport('', { module: 'c' })).code).toBe(
      'INVALID_CONFIG',
    );
    expect(
      errorFrom(() => addImport('', { module: 'c', named: [] })).code,
    ).toBe('INVALID_CONFIG');
  });

  test('throws INVALID_CONFIG for a name that cannot be imported', () => {
    const error = errorFrom(() =>
      addImport('', { module: 'c', named: ['a b c'] }),
    );

    expect(error.code).toBe('INVALID_CONFIG');
    expect(error.message).toContain('"a b c"');
  });
});

const add = (source: string, element: string, variable = 'items') =>
  addArrayElement(source, { variable, element });

describe('addArrayElement: appending', () => {
  test('appends to an array on one line', () => {
    expect(add("const items = ['a', 'b'];\n", "'c'")).toBe(
      "const items = ['a', 'b', 'c'];\n",
    );
  });

  test('appends to an empty array', () => {
    expect(add('const items = [];\n', "'a'")).toBe("const items = ['a'];\n");
    expect(add('const items = [ ];\n', "'a'")).toBe("const items = ['a'];\n");
  });

  test('appends to a one-line array that has a trailing comma', () => {
    expect(add("const items = ['a', 'b',];\n", "'c'")).toBe(
      "const items = ['a', 'b', 'c',];\n",
    );
  });

  test('puts the new element on its own line in a multi-line array', () => {
    expect(add("const items = [\n  'a',\n  'b'\n];\n", "'c'")).toBe(
      "const items = [\n  'a',\n  'b',\n  'c'\n];\n",
    );
  });

  test('keeps the trailing comma of a multi-line array', () => {
    expect(add("const items = [\n  'a',\n  'b',\n];\n", "'c'")).toBe(
      "const items = [\n  'a',\n  'b',\n  'c',\n];\n",
    );
  });

  test('uses the indentation of the last element, tabs included', () => {
    expect(add("const items = [\n\t'a',\n];\n", "'b'")).toBe(
      "const items = [\n\t'a',\n\t'b',\n];\n",
    );
    expect(add("export const items = [\n    'a',\n];\n", "'b'")).toBe(
      "export const items = [\n    'a',\n    'b',\n];\n",
    );
  });

  test('indents every line of a multi-line element', () => {
    const result = add(
      'const items = [\n  { id: 1 },\n];\n',
      '{\n  id: 2,\n  name: "b",\n}',
    );

    expect(result).toBe(
      'const items = [\n  { id: 1 },\n  {\n    id: 2,\n    name: "b",\n  },\n];\n',
    );
  });

  test('uses Windows line endings when the file does', () => {
    expect(add("const items = [\r\n  'a',\r\n];\r\n", "'b'")).toBe(
      "const items = [\r\n  'a',\r\n  'b',\r\n];\r\n",
    );
  });

  test('works with objects, spreads and calls as existing elements', () => {
    expect(
      add('const items = [...base, { a: 1 }, make()];\n', '{ b: 2 }'),
    ).toBe('const items = [...base, { a: 1 }, make(), { b: 2 }];\n');
  });

  test('leaves the rest of the file exactly as written', () => {
    const source =
      "import x from 'x';\n\n// list\nconst other = [1];\nconst items = ['a'];\nexport default function f() {\n  return <div>{items}</div>;\n}\n";
    const result = add(source, "'b'");

    expect(result).toBe(source.replace("['a']", "['a', 'b']"));
  });

  test('works on typed, const and satisfies arrays, and on exports', () => {
    expect(add("const items: string[] = ['a'];\n", "'b'")).toBe(
      "const items: string[] = ['a', 'b'];\n",
    );
    expect(add("export const items = ['a'] as const;\n", "'b'")).toBe(
      "export const items = ['a', 'b'] as const;\n",
    );
    expect(add("const items = ['a'] satisfies string[];\n", "'b'")).toBe(
      "const items = ['a', 'b'] satisfies string[];\n",
    );
    expect(add("let items = ['a'];\n", "'b'")).toBe(
      "let items = ['a', 'b'];\n",
    );
  });

  test('picks the variable by name when there are several arrays', () => {
    const source = "const a = ['x'];\nconst items = ['y'];\n";

    expect(add(source, "'z'")).toBe(
      "const a = ['x'];\nconst items = ['y', 'z'];\n",
    );
  });
});

describe('addArrayElement: already present', () => {
  test('returns the source unchanged when the element is there', () => {
    const source = "const items = ['a', 'b'];\n";

    expect(add(source, "'b'")).toBe(source);
  });

  test('counts an element that differs only in spacing or quote style', () => {
    const source = 'const items = [{name:"a",id:1}];\n';

    expect(add(source, "{ name: 'a', id: 1 }")).toBe(source);
    expect(add('const items = [\n  "a",\n];\n', "'a'")).toBe(
      'const items = [\n  "a",\n];\n',
    );
  });

  test('does not count an element that only starts the same, or has other content', () => {
    expect(add("const items = ['ab'];\n", "'a'")).toBe(
      "const items = ['ab', 'a'];\n",
    );
    expect(add('const items = [{ id: 1 }];\n', '{ id: 2 }')).toBe(
      'const items = [{ id: 1 }, { id: 2 }];\n',
    );
    expect(add('const items = [`a`];\n', "'a'")).toBe(
      "const items = [`a`, 'a'];\n",
    );
  });

  test('applying the same element twice gives the same output as once', () => {
    for (const source of [
      'const items = [];\n',
      "const items = [\n  'a',\n];\n",
      "const items = ['a'];\n",
    ]) {
      const once = add(source, "'z'");

      expect(add(once, "'z'")).toBe(once);
    }
  });
});

describe('addArrayElement: errors', () => {
  test('throws MERGE_CONFLICT when the variable is not found', () => {
    const error = errorFrom(() => add("const other = ['a'];\n", "'b'"));

    expect(error.code).toBe('MERGE_CONFLICT');
    expect(error.message).toContain('"items"');
    expect(error.details).toEqual({ variable: 'items' });
  });

  test('throws MERGE_CONFLICT for a variable that is inside a function', () => {
    const error = errorFrom(() =>
      add("function f() {\n  const items = ['a'];\n}\n", "'b'"),
    );

    expect(error.code).toBe('MERGE_CONFLICT');
  });

  test('throws MERGE_CONFLICT when the value is not an array literal', () => {
    for (const source of [
      'const items = make();\n',
      'const items = { a: 1 };\n',
      'const items = other;\n',
      'let items;\n',
    ]) {
      const error = errorFrom(() => add(source, "'b'"));

      expect(error.code).toBe('MERGE_CONFLICT');
      expect(error.message).toContain('not an array literal');
    }
  });

  test('throws MERGE_CONFLICT for an empty source', () => {
    expect(errorFrom(() => add('', "'a'")).code).toBe('MERGE_CONFLICT');
  });

  test('throws INVALID_CONFIG for an empty element', () => {
    expect(errorFrom(() => add("const items = ['a'];\n", '  ')).code).toBe(
      'INVALID_CONFIG',
    );
  });
});
