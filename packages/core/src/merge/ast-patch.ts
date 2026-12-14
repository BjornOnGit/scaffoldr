import { ScaffoldrError } from '@scaffoldr/errors';
import {
  type ArrayLiteralExpression,
  type ImportDeclaration,
  Node,
  Project,
  type SourceFile,
} from 'ts-morph';

/** What to import. At least one of `named` and `default` has to be given. */
export interface ImportSpec {
  /** The module specifier, such as `react` or `./lib/paystack`. */
  module: string;
  /** Names to import, each as `name` or `name as alias`. */
  named?: readonly string[] | undefined;
  /** The local name of the default import. */
  default?: string | undefined;
}

interface NamedImport {
  name: string;
  alias: string | undefined;
}

function parseNamed(entry: string): NamedImport {
  const match = /^\s*(\S+)(?:\s+as\s+(\S+))?\s*$/.exec(entry);
  if (match === null) {
    throw new ScaffoldrError(
      'INVALID_CONFIG',
      `"${entry}" is not a name that can be imported.`,
      {
        hint: 'Write each name as "name" or "name as alias".',
        details: { entry },
      },
    );
  }
  return { name: match[1] as string, alias: match[2] };
}

function parseSource(source: string): SourceFile {
  // `.tsx` reads both TypeScript and JSX. Only the import lines are changed, so a syntax the
  // parser does not like elsewhere in the file does not matter.
  return new Project({ useInMemoryFileSystem: true }).createSourceFile(
    'file.tsx',
    source,
  );
}

/** A plain `import ... from 'module'`: not `import type`, and without `* as ns`. */
function isPlainImportOf(
  declaration: ImportDeclaration,
  module: string,
): boolean {
  return (
    declaration.getModuleSpecifierValue() === module &&
    !declaration.isTypeOnly() &&
    declaration.getNamespaceImport() === undefined
  );
}

function hasNamed(
  declaration: ImportDeclaration,
  wanted: NamedImport,
): boolean {
  return declaration
    .getNamedImports()
    .some(
      (existing) =>
        existing.getName() === wanted.name &&
        (existing.getAliasNode()?.getText() ?? undefined) === wanted.alias,
    );
}

/** The line a new import goes on: after the last import, or after the directives such as "use client". */
function insertionIndex(file: SourceFile): number {
  const statements = file.getStatements();
  const lastImport = file.getImportDeclarations().at(-1);
  if (lastImport !== undefined) {
    return statements.indexOf(lastImport) + 1;
  }
  let index = 0;
  for (const statement of statements) {
    if (
      !Node.isExpressionStatement(statement) ||
      !Node.isStringLiteral(statement.getExpression())
    ) {
      break;
    }
    index += 1;
  }
  return index;
}

function spell(name: NamedImport): string {
  return name.alias === undefined ? name.name : `${name.name} as ${name.alias}`;
}

/**
 * Adds names to an existing import. A list written on one line stays on one line. A list that
 * spans several lines keeps one name per line, with the indentation and the trailing comma it
 * already uses.
 */
function addNames(
  declaration: ImportDeclaration,
  names: readonly NamedImport[],
): void {
  const bindings = declaration.getImportClause()?.getNamedBindings();
  if (names.length === 0) {
    return;
  }
  if (
    bindings === undefined ||
    !Node.isNamedImports(bindings) ||
    !bindings.getText().includes('\n')
  ) {
    for (const name of names) {
      declaration.addNamedImport(
        name.alias === undefined
          ? name.name
          : { name: name.name, alias: name.alias },
      );
    }
    return;
  }
  const indent = /\n([ \t]+)\S/.exec(bindings.getText())?.[1] ?? '  ';
  const trailingComma = /,\s*}$/.test(bindings.getText());
  const all = [
    ...bindings.getElements().map((element) => element.getText()),
    ...names.map(spell),
  ];
  bindings.replaceWithText(
    `{\n${all.map((text) => `${indent}${text}`).join(',\n')}${trailingComma ? ',' : ''}\n}`,
  );
}

/**
 * Adds an import to a TypeScript or JavaScript file, unless it is already there.
 *
 * If the file has a plain import from `module` (not `import type`, and not `* as ns`), the missing
 * names go into the first such declaration and the rest of the file is left as written. Otherwise
 * a new import line is added after the last import, or after any directives (`"use client"`) if
 * there are no imports. A new line uses the quotes and the semicolon style of the first existing
 * import, and single quotes with a semicolon when there is none.
 *
 * Throws `MERGE_CONFLICT` when the file already imports a different default name from `module`,
 * and `INVALID_CONFIG` when `spec` names nothing to import or a name that is not valid.
 */
export function addImport(source: string, spec: ImportSpec): string {
  const wanted = [...new Set(spec.named ?? [])].map(parseNamed);
  if (wanted.length === 0 && spec.default === undefined) {
    throw new ScaffoldrError(
      'INVALID_CONFIG',
      `Nothing to import from "${spec.module}": give a default name or a list of names.`,
      { details: { module: spec.module } },
    );
  }

  const file = parseSource(source);
  const candidates = file
    .getImportDeclarations()
    .filter((d) => isPlainImportOf(d, spec.module));

  if (spec.default !== undefined) {
    const have = candidates
      .map((d) => d.getDefaultImport()?.getText())
      .find((name) => name !== undefined);
    if (have !== undefined && have !== spec.default) {
      throw new ScaffoldrError(
        'MERGE_CONFLICT',
        `Cannot import "${spec.default}" from "${spec.module}": the file already imports "${have}" as its default.`,
        {
          details: {
            module: spec.module,
            existing: have,
            incoming: spec.default,
          },
        },
      );
    }
  }

  const needDefault =
    spec.default !== undefined &&
    !candidates.some((d) => d.getDefaultImport() !== undefined);
  const needNamed = wanted.filter(
    (name) => !candidates.some((d) => hasNamed(d, name)),
  );
  if (!needDefault && needNamed.length === 0) {
    return source;
  }

  const target = candidates[0];
  if (target !== undefined) {
    if (needDefault) {
      target.setDefaultImport(spec.default as string);
    }
    addNames(target, needNamed);
    return file.getFullText();
  }

  const first = file.getImportDeclarations()[0];
  const quote = first?.getModuleSpecifier().getText().startsWith('"')
    ? '"'
    : "'";
  const semicolon =
    first === undefined || first.getText().trimEnd().endsWith(';') ? ';' : '';
  const names = needNamed.map(spell);
  const clauses = [
    ...(needDefault ? [spec.default as string] : []),
    ...(names.length > 0 ? [`{ ${names.join(', ')} }`] : []),
  ];
  file.insertStatements(
    insertionIndex(file),
    `import ${clauses.join(', ')} from ${quote}${spec.module}${quote}${semicolon}`,
  );
  return file.getFullText();
}

/** What to add to an array. */
export interface ArrayElementSpec {
  /** The name of a top-level variable whose value is an array literal. */
  variable: string;
  /** The source text of the new element, such as `'foo'` or `{ path: '/x' }`. */
  element: string;
}

/** The array literal inside `[...] as const`, `[...] satisfies T`, `([...])` and similar. */
function unwrapToArray(node: Node): ArrayLiteralExpression | undefined {
  let current = node;
  while (
    Node.isAsExpression(current) ||
    Node.isSatisfiesExpression(current) ||
    Node.isParenthesizedExpression(current) ||
    Node.isNonNullExpression(current) ||
    Node.isTypeAssertion(current)
  ) {
    current = current.getExpression();
  }
  return Node.isArrayLiteralExpression(current) ? current : undefined;
}

/**
 * The text with its whitespace taken out, and with `'...'` and `"..."` strings written one way, so
 * that two elements which differ only in spacing or quote style count as the same.
 */
function canonical(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i] as string;
    if (char === "'" || char === '"' || char === '`') {
      let end = i + 1;
      while (end < text.length && text[end] !== char) {
        end += text[end] === '\\' ? 2 : 1;
      }
      const body = text.slice(i + 1, end);
      out += char === '`' ? `\`${body}\`` : `"${body}"`;
      i = end;
    } else if (!/\s/.test(char)) {
      out += char;
    }
  }
  return out;
}

/**
 * Adds `element` to the end of an array that a top-level variable holds, unless an element that
 * is the same apart from spacing and quote style is already in it. The rest of the file is left
 * as written.
 *
 * A one-line array stays on one line (`[a, b]` becomes `[a, b, c]`). In an array that spans
 * several lines the new element goes on its own line with the indentation of the last element, and
 * keeps the trailing comma if the array has one. A multi-line `element` has each of its lines
 * indented the same way. The array may be written `[...] as const`, `[...] satisfies T`, or have
 * a type on the variable.
 *
 * Throws `MERGE_CONFLICT` when there is no top-level variable with that name or its value is not
 * an array literal, and `INVALID_CONFIG` when `element` is empty.
 */
export function addArrayElement(
  source: string,
  spec: ArrayElementSpec,
): string {
  const element = spec.element.trim();
  if (element === '') {
    throw new ScaffoldrError(
      'INVALID_CONFIG',
      'Cannot add an empty element to an array.',
      {
        details: { variable: spec.variable },
      },
    );
  }

  const file = parseSource(source);
  const declaration = file.getVariableDeclaration(spec.variable);
  if (declaration === undefined) {
    throw new ScaffoldrError(
      'MERGE_CONFLICT',
      `Cannot add to "${spec.variable}": the file has no top-level variable with that name.`,
      { details: { variable: spec.variable } },
    );
  }
  const initializer = declaration.getInitializer();
  const array =
    initializer === undefined ? undefined : unwrapToArray(initializer);
  if (array === undefined) {
    throw new ScaffoldrError(
      'MERGE_CONFLICT',
      `Cannot add to "${spec.variable}": its value is not an array literal.`,
      { details: { variable: spec.variable } },
    );
  }

  const wanted = canonical(element);
  const elements = array.getElements();
  if (elements.some((existing) => canonical(existing.getText()) === wanted)) {
    return source;
  }

  const last = elements.at(-1);
  const close = array.getEnd() - 1;
  if (last === undefined) {
    return `${source.slice(0, array.getStart() + 1)}${element}${source.slice(close)}`;
  }

  const afterLast = source.slice(last.getEnd(), close);
  const comma = afterLast.indexOf(',');
  const multiline = source.slice(array.getStart(), close).includes('\n');
  if (!multiline) {
    return comma === -1
      ? `${source.slice(0, last.getEnd())}, ${element}${source.slice(last.getEnd())}`
      : `${source.slice(0, last.getEnd() + comma + 1)} ${element},${source.slice(last.getEnd() + comma + 1)}`;
  }

  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const lineStart = source.lastIndexOf('\n', last.getStart()) + 1;
  const indent =
    /^[ \t]*/.exec(source.slice(lineStart, last.getStart()))?.[0] ?? '';
  const text = element.split(/\r?\n/).join(`${eol}${indent}`);
  return comma === -1
    ? `${source.slice(0, last.getEnd())},${eol}${indent}${text}${source.slice(last.getEnd())}`
    : `${source.slice(0, last.getEnd() + comma + 1)}${eol}${indent}${text},${source.slice(last.getEnd() + comma + 1)}`;
}
