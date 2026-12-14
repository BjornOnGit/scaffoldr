import { ScaffoldrError } from '@scaffoldr/errors';
import type { MergeStrategy } from './types.js';

/** Where a marker comment sits in a file. */
export interface Marker {
  /** The marker's line number in the source, counting from 0. */
  index: number;
  /** The whitespace in front of the comment, exactly as written (spaces, tabs, or both). */
  indentation: string;
}

/** Escapes `text` so it is matched literally inside a regular expression. */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Finds the first line that is the injection marker for `point`, in any of these comment styles:
 *
 * - `// scaffoldr:inject <point>`
 * - `{/* scaffoldr:inject <point> *\/}`
 * - `# scaffoldr:inject <point>`
 * - `<!-- scaffoldr:inject <point> -->`
 *
 * The comment has to be the whole line, apart from the indentation in front and spaces after. A
 * line with code before the comment, or with other words after the point, is not a marker. The
 * point must match in full, so `providers` does not find `providers-extra`, and it is matched as
 * plain text, so `a.b` does not find `axb`. Lines may end in `\n` or `\r\n`. Returns `undefined`
 * when no line matches, and for an empty `point`.
 */
export function findMarker(source: string, point: string): Marker | undefined {
  if (point === '') {
    return undefined;
  }

  const marker = `scaffoldr:inject\\s+${escapeRegExp(point)}`;
  const styles = [
    `//\\s*${marker}`,
    `#\\s*${marker}`,
    `\\{/\\*\\s*${marker}\\s*\\*/\\}`,
    `<!--\\s*${marker}\\s*-->`,
  ];
  // Indentation, then one whole comment, then only spaces (or the `\r` of a `\r\n`) to the end.
  const line = new RegExp(`^([ \\t]*)(?:${styles.join('|')})\\s*$`);

  const lines = source.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const match = line.exec(lines[index] as string);
    if (match !== null) {
      return { index, indentation: match[1] as string };
    }
  }
  return undefined;
}

/**
 * Puts the lines of `snippet` on the lines right after `marker`, which `findMarker` found in
 * `source`. The marker stays where it is, so the next insertion lands in the same place. Every
 * line that is not blank starts with the marker's indentation, in front of whatever indentation
 * the snippet line has itself; blank lines stay empty. One final line break in `snippet` is
 * ignored, and an empty `snippet` leaves `source` as it is. The new lines end the way the rest
 * of the file does (`\r\n` if `source` has any, else `\n`).
 */
export function insertAfterMarker(
  source: string,
  marker: Marker,
  snippet: string,
): string {
  if (snippet === '') {
    return source;
  }

  const eol = source.includes('\r\n') ? '\r\n' : '\n';
  const body = snippet.replace(/\r?\n$/, '');
  const added = body
    .split(/\r?\n/)
    .map((text) => (text.trim() === '' ? '' : marker.indentation + text));

  const parts = source.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const markerPart = parts[marker.index] as string;
  // A marker on the last line may have no line break after it. Then it gets one, and the file
  // still ends without one, as before.
  const endsHere = !markerPart.endsWith('\n');
  const inserted = added.map((text, i) =>
    endsHere && i === added.length - 1 ? text : text + eol,
  );
  parts.splice(marker.index + 1, 0, ...inserted);
  if (endsHere) {
    parts[marker.index] = markerPart + eol;
  }
  return parts.join('');
}

/** A `scaffoldr:begin <owner>` or `scaffoldr:end <owner>` comment line, in any of the four styles. */
function parseBlockLine(
  line: string,
): { kind: 'begin' | 'end'; owner: string } | undefined {
  const text = line.trim();
  const inner =
    /^\/\/\s*(.*)$/.exec(text)?.[1] ??
    /^#\s*(.*)$/.exec(text)?.[1] ??
    /^\{\/\*\s*(.*?)\s*\*\/\}$/.exec(text)?.[1] ??
    /^<!--\s*(.*?)\s*-->$/.exec(text)?.[1];
  const match =
    inner === undefined ? null : /^scaffoldr:(begin|end)\s+(\S+)$/.exec(inner);
  return match === null
    ? undefined
    : { kind: match[1] as 'begin' | 'end', owner: match[2] as string };
}

/** Returns a function that writes text as a comment in the same style as the marker line. */
function commentLike(markerLine: string): (text: string) => string {
  const text = markerLine.trimStart();
  if (text.startsWith('{/*')) {
    return (inner) => `{/* ${inner} */}`;
  }
  if (text.startsWith('<!--')) {
    return (inner) => `<!-- ${inner} -->`;
  }
  if (text.startsWith('#')) {
    return (inner) => `# ${inner}`;
  }
  return (inner) => `// ${inner}`;
}

/**
 * Fills an injection point. `ctx.options.point` names the point, `existing` is the file that holds
 * its marker, and `incoming` is the snippet.
 *
 * The snippet goes in a block right after the marker, between `scaffoldr:begin <owner>` and
 * `scaffoldr:end <owner>` comments written in the marker's own comment style. The marker stays.
 * Blocks sit one after another under the marker; applying again with the same owner replaces that
 * owner's block where it is, so the output is the same however often it is applied. A new owner's
 * block goes first, directly under the marker. Only the blocks under this marker are looked at,
 * so one owner can fill several points in a file.
 *
 * Throws `MARKER_NOT_FOUND` (naming the point) when there is no existing file or no marker for the
 * point, `INVALID_CONFIG` when no point is given, and `MERGE_CONFLICT` when a block under the
 * marker has a begin comment and no end comment.
 */
export const inject: MergeStrategy = {
  name: 'inject',
  apply(existing, incoming, ctx) {
    const point = ctx.options?.point;
    if (point === undefined || point === '') {
      throw new ScaffoldrError(
        'INVALID_CONFIG',
        `Cannot inject into "${ctx.path}": no injection point was given.`,
        {
          hint: 'Set the point of the file entry, for example "providers".',
          details: { path: ctx.path },
        },
      );
    }
    if (existing === undefined) {
      throw new ScaffoldrError(
        'MARKER_NOT_FOUND',
        `Marker "${point}" was not found: "${ctx.path}" does not exist yet.`,
        {
          hint: 'A layer or blueprint has to supply the file, with the marker in it, before a module injects into it.',
          details: { path: ctx.path, point },
        },
      );
    }
    const marker = findMarker(existing, point);
    if (marker === undefined) {
      throw new ScaffoldrError(
        'MARKER_NOT_FOUND',
        `Marker "${point}" was not found in "${ctx.path}".`,
        {
          hint: `Add a line such as "// scaffoldr:inject ${point}" where the code should go.`,
          details: { path: ctx.path, point },
        },
      );
    }

    const lines = existing.split('\n').map((line) => line.replace(/\r$/, ''));
    const wrap = commentLike(lines[marker.index] as string);
    const body = incoming.replace(/\r?\n$/, '');
    const block = [
      wrap(`scaffoldr:begin ${ctx.owner}`),
      ...(body === '' ? [] : [body]),
      wrap(`scaffoldr:end ${ctx.owner}`),
    ].join('\n');

    // Walk the blocks that follow the marker, looking for this owner's.
    let start = marker.index + 1;
    while (start < lines.length) {
      const head = parseBlockLine(lines[start] as string);
      if (head?.kind !== 'begin') {
        break;
      }
      const end = lines.findIndex(
        (line, i) =>
          i > start &&
          parseBlockLine(line)?.kind === 'end' &&
          parseBlockLine(line)?.owner === head.owner,
      );
      if (end === -1) {
        throw new ScaffoldrError(
          'MERGE_CONFLICT',
          `Cannot inject into "${ctx.path}": the block of "${head.owner}" at line ${start + 1} has no end comment.`,
          {
            hint: `Add "scaffoldr:end ${head.owner}" after the block, or remove its begin comment.`,
            details: {
              path: ctx.path,
              point,
              owner: head.owner,
              line: start + 1,
            },
          },
        );
      }
      if (head.owner === ctx.owner) {
        const parts = existing.match(/[^\n]*\n|[^\n]+$/g) ?? [];
        const endsFile =
          end === parts.length - 1 && !(parts[end] as string).endsWith('\n');
        const without = [
          ...parts.slice(0, start),
          ...parts.slice(end + 1),
        ].join('');
        const replaced = insertAfterMarker(
          without,
          { index: start - 1, indentation: marker.indentation },
          block,
        );
        // The old block was the last thing in a file with no final line break: keep it that way.
        return endsFile ? replaced.replace(/\r?\n$/, '') : replaced;
      }
      start = end + 1;
    }

    return insertAfterMarker(existing, marker, block);
  },
};
