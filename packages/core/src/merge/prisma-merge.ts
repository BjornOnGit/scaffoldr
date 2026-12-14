import { ScaffoldrError } from '@scaffoldr/errors';
import type { MergeContext, MergeStrategy } from './types.js';

/** The kinds of top-level block `prisma-merge` knows. */
export type PrismaBlockKind = 'generator' | 'datasource' | 'model' | 'enum';

/** One top-level block of a Prisma schema. */
export interface PrismaBlock {
  kind: PrismaBlockKind;
  /** The name after the keyword: `User` in `model User {`. */
  name: string;
  /** The block exactly as written, from its keyword to its closing brace. */
  text: string;
  /**
   * The comment lines directly above the block, with no blank line between, such as `/// A user`.
   * Joined with `\n`; empty when there are none.
   */
  comments: string;
}

const kinds: readonly string[] = ['generator', 'datasource', 'model', 'enum'];

const blockStart =
  /(generator|datasource|model|enum|view|type)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{/y;

function lineAt(source: string, position: number): number {
  let line = 1;
  for (let i = 0; i < position; i += 1) {
    if (source[i] === '\n') {
      line += 1;
    }
  }
  return line;
}

function fail(message: string, path: string | undefined, line: number): never {
  throw new ScaffoldrError('MERGE_CONFLICT', message, {
    hint: 'A Prisma schema is a list of generator, datasource, model and enum blocks.',
    details: { ...(path === undefined ? {} : { path }), line },
  });
}

/** The position of the `}` that closes a block whose `{` is just before `from`, or -1. */
function closingBrace(source: string, from: number): number {
  let depth = 1;
  for (let i = from; i < source.length; i += 1) {
    const char = source[i];
    if (char === '"') {
      i += 1;
      while (i < source.length && source[i] !== '"' && source[i] !== '\n') {
        i += source[i] === '\\' ? 2 : 1;
      }
    } else if (char === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') {
        i += 1;
      }
    } else if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
}

/**
 * Splits a Prisma schema into its top-level `generator`, `datasource`, `model` and `enum` blocks,
 * in the order they are written. Each block keeps its text exactly as written. Braces inside
 * strings and `//` comments (including `///` doc comments) do not count when finding the end of a
 * block.
 *
 * Comment lines directly above a block (no blank line between) belong to it and are returned in
 * `comments`. Other comments between blocks, and blank lines, are not part of any block and are
 * not returned. The same name can appear twice; deciding what that means is left to the caller.
 *
 * Throws `MERGE_CONFLICT`, with the line number, for a `view` or `type` block, for any other text
 * outside a block, and for a block that is never closed. `path` is only used in those errors.
 */
export function parsePrismaSchema(
  source: string,
  path?: string,
): PrismaBlock[] {
  const blocks: PrismaBlock[] = [];
  const where = path ?? 'the Prisma schema';
  let pending: string[] = [];
  // True until something other than spaces has been read on the current line.
  let lineEmpty = true;
  let i = 0;

  while (i < source.length) {
    const char = source[i];
    if (char === ' ' || char === '\t' || char === '\r') {
      i += 1;
    } else if (char === '\n') {
      // A blank line ends a run of comments.
      if (lineEmpty) {
        pending = [];
      }
      lineEmpty = true;
      i += 1;
    } else if (char === '/' && source[i + 1] === '/') {
      const lineEnd = source.indexOf('\n', i);
      const end = lineEnd === -1 ? source.length : lineEnd;
      pending.push(source.slice(i, end).trimEnd());
      lineEmpty = false;
      i = end;
    } else {
      lineEmpty = false;
      blockStart.lastIndex = i;
      const match = blockStart.exec(source);
      const line = lineAt(source, i);
      if (match === null) {
        const lineEnd = source.indexOf('\n', i);
        const text = source
          .slice(i, lineEnd === -1 ? source.length : lineEnd)
          .trim();
        fail(
          `Cannot read ${where}: line ${line} is not a block ("${text}").`,
          path,
          line,
        );
      }
      const kind = match[1] as string;
      const name = match[2] as string;
      if (!kinds.includes(kind)) {
        fail(
          `Cannot merge ${where}: "${kind} ${name}" at line ${line} is a "${kind}" block, which is not supported.`,
          path,
          line,
        );
      }
      const end = closingBrace(source, i + match[0].length);
      if (end === -1) {
        fail(
          `Cannot read ${where}: "${kind} ${name}" at line ${line} is never closed.`,
          path,
          line,
        );
      }
      blocks.push({
        kind: kind as PrismaBlockKind,
        name,
        text: source.slice(i, end + 1),
        comments: pending.join('\n'),
      });
      pending = [];
      i = end + 1;
    }
  }

  return blocks;
}

/** Reads one side of a merge. A parse error says which side it was. */
function parseSide(
  source: string,
  ctx: MergeContext,
  side: string,
): PrismaBlock[] {
  try {
    return parsePrismaSchema(source, ctx.path);
  } catch (error) {
    if (error instanceof ScaffoldrError && error.code === 'MERGE_CONFLICT') {
      throw new ScaffoldrError(
        'MERGE_CONFLICT',
        `${error.message} (the ${side})`,
        {
          ...(error.hint === undefined ? {} : { hint: error.hint }),
          ...(error.details === undefined
            ? {}
            : { details: { ...error.details, side } }),
        },
      );
    }
    throw error;
  }
}

/** The text with all whitespace runs made into one space, so spacing alone is not a difference. */
function normalized(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** The order of the groups in the output. */
const groupOrder: readonly PrismaBlockKind[] = [
  'generator',
  'datasource',
  'enum',
  'model',
];

/**
 * For `prisma/schema.prisma`. Reads the blocks of the existing schema and of the incoming one and
 * writes them out together, in this order: generators, datasources, enums, models. Within a group
 * the blocks are sorted by name (plain `<` comparison, so capital letters come first). Blocks are
 * written separated by one blank line, each with the comment lines that were directly above it,
 * and the output ends with one line break.
 *
 * A block that is in both with the same kind and name and the same text (ignoring spacing) is
 * written once, with the existing comments if it has any. A block that is in both with different
 * text throws `MERGE_CONFLICT` naming the block and both owners. Models and enums share one set of
 * names, as in Prisma, so a model and an enum with the same name also conflict. Generators with
 * different names are both kept. Each block's own text is kept as written, but the blocks are
 * moved into the order above, and blank lines and comments that are not directly above a block
 * are dropped.
 *
 * Applying the same incoming schema again gives the same output. See `parsePrismaSchema` for the
 * errors for text that is not a schema.
 */
export const prismaMerge: MergeStrategy = {
  name: 'prisma-merge',
  apply(existing, incoming, ctx) {
    const eol = existing?.includes('\r\n') ? '\r\n' : '\n';
    const existingOwner = ctx.existingOwner ?? 'the existing file';
    const sources: { blocks: PrismaBlock[]; owner: string }[] = [
      ...(existing === undefined
        ? []
        : [
            {
              blocks: parseSide(existing, ctx, 'existing file'),
              owner: existingOwner,
            },
          ]),
      { blocks: parseSide(incoming, ctx, 'incoming schema'), owner: ctx.owner },
    ];

    // Models and enums share a namespace; generators and datasources each have their own.
    const space = (block: PrismaBlock) =>
      block.kind === 'model' || block.kind === 'enum' ? 'type' : block.kind;
    const merged = new Map<string, { block: PrismaBlock; owner: string }>();

    for (const { blocks, owner } of sources) {
      for (const block of blocks) {
        const key = `${space(block)}:${block.name}`;
        const have = merged.get(key);
        if (have === undefined) {
          merged.set(key, { block, owner });
        } else if (
          have.block.kind === block.kind &&
          normalized(have.block.text) === normalized(block.text)
        ) {
          if (have.block.comments === '' && block.comments !== '') {
            merged.set(key, {
              block: { ...have.block, comments: block.comments },
              owner: have.owner,
            });
          }
        } else {
          throw new ScaffoldrError(
            'MERGE_CONFLICT',
            `Cannot merge "${ctx.path}": ${block.kind} "${block.name}" is defined differently by "${have.owner}" and "${owner}".`,
            {
              hint: 'Make the two definitions identical, or give one of them another name.',
              details: {
                path: ctx.path,
                kind: block.kind,
                name: block.name,
                owners: [have.owner, owner],
              },
            },
          );
        }
      }
    }

    const ordered = [...merged.values()]
      .map((entry) => entry.block)
      .sort(
        (a, b) =>
          groupOrder.indexOf(a.kind) - groupOrder.indexOf(b.kind) ||
          (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
      );
    if (ordered.length === 0) {
      return '';
    }
    const written = ordered.map((block) =>
      block.comments === ''
        ? block.text
        : `${block.comments.split('\n').join(eol)}${eol}${block.text}`,
    );
    return `${written.join(`${eol}${eol}`)}${eol}`;
  },
};
