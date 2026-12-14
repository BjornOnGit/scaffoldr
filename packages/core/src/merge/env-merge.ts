import { ScaffoldrError } from '@scaffoldr/errors';
import type { MergeContext, MergeStrategy } from './types.js';

/** One variable from an env file, with the comment lines written directly above it. */
interface EnvEntry {
  key: string;
  /** The comment lines directly above the variable, with no blank line between. */
  comments: string[];
  /** The variable's own line or lines, exactly as written. A quoted value can span several. */
  lines: string[];
}

/** `KEY=value`, with an optional `export ` in front and optional spaces around the key. */
const assignment = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.]*)\s*=(.*)$/;

/** Where the quoted value that starts in `rest` ends. -1 when the quote is never closed. */
function closingQuote(rest: string, quote: string): number {
  for (let i = 1; i < rest.length; i += 1) {
    if (rest[i] === '\\' && quote === '"') {
      i += 1;
    } else if (rest[i] === quote) {
      return i;
    }
  }
  return -1;
}

function isComment(line: string): boolean {
  return line.trimStart().startsWith('#');
}

/**
 * Splits env text into its variables. Blank lines end a comment block, so a comment only travels
 * with a variable when it sits directly above it. With `strict` set, a line that is not blank, not
 * a comment and not `KEY=value` throws `MERGE_CONFLICT`; without it such a line is skipped, which
 * is how a file the user has edited is read.
 */
function parseEnv(
  text: string,
  strict: boolean,
  source: string,
  ctx: MergeContext,
): EnvEntry[] {
  const lines = text.split(/\r?\n/);
  const entries: EnvEntry[] = [];
  let comments: string[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] as string;

    if (line.trim() === '') {
      comments = [];
      continue;
    }
    if (isComment(line)) {
      comments.push(line);
      continue;
    }

    const match = assignment.exec(line);
    if (match === null) {
      if (strict) {
        throw new ScaffoldrError(
          'MERGE_CONFLICT',
          `Cannot merge "${ctx.path}": line ${index + 1} of the content from ${source} is not a KEY=value line.`,
          {
            hint: 'Each line of an env file must be blank, a # comment, or KEY=value.',
            details: { path: ctx.path, source, line: index + 1 },
          },
        );
      }
      comments = [];
      continue;
    }

    const rest = (match[2] as string).trimStart();
    const own = [line];
    const quote = rest[0];
    if ((quote === '"' || quote === "'") && closingQuote(rest, quote) === -1) {
      // The value runs onto the next lines until its closing quote. If none is found the value
      // is only this one line.
      let joined = rest;
      for (let next = index + 1; next < lines.length; next += 1) {
        joined += `\n${lines[next] as string}`;
        own.push(lines[next] as string);
        if (closingQuote(joined, quote) !== -1) {
          index = next;
          break;
        }
        if (next === lines.length - 1) {
          own.length = 1;
        }
      }
    }

    entries.push({ key: match[1] as string, comments, lines: own });
    comments = [];
  }

  return entries;
}

/**
 * For `.env.example` files. Variables are matched by key. A key the existing file already has is
 * left alone, whatever its value, and every other line of the existing file is kept exactly as it
 * is. Keys that are new are added at the end under a `# <owner>` header, each with the comment
 * lines written directly above it. A key listed twice in the incoming text is added once, with
 * the first value. When nothing is new the existing text is returned unchanged.
 *
 * Comments that are not directly above a variable (a file banner, a commented-out `# KEY=value`)
 * are not carried over from the incoming text. Lines that are not `KEY=value` throw `MERGE_CONFLICT`
 * when they are in the incoming text; in the existing text they are kept and ignored.
 */
export const envMerge: MergeStrategy = {
  name: 'env-merge',
  apply(existing, incoming, ctx) {
    const known = new Set(
      existing === undefined
        ? []
        : parseEnv(existing, false, 'the existing file', ctx).map((e) => e.key),
    );

    const added: EnvEntry[] = [];
    for (const entry of parseEnv(incoming, true, `"${ctx.owner}"`, ctx)) {
      if (!known.has(entry.key)) {
        known.add(entry.key);
        added.push(entry);
      }
    }

    if (added.length === 0) {
      return existing ?? '';
    }

    const eol = existing?.includes('\r\n') ? '\r\n' : '\n';
    const block = [
      `# ${ctx.owner}`,
      ...added.flatMap((entry) => [...entry.comments, ...entry.lines]),
    ];
    const body = existing?.trimEnd() ?? '';

    return `${body === '' ? '' : `${body}${eol}${eol}`}${block.join(eol)}${eol}`;
  },
};
