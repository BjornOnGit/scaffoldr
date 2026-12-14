import type { MergeStrategy } from './types.js';

/** A block header: `# --- <owner> ---`. */
const header = /^# --- (.+) ---$/;

function ownerOf(line: string): string | undefined {
  return header.exec(line.trimEnd())?.[1];
}

/**
 * For files such as `.gitignore`. The incoming text goes at the end of the file as a block that
 * starts with the header line `# --- <owner> ---`, after one blank line. Applying again with the
 * same owner replaces that owner's block where it is: a block runs from its header to the next
 * header line (or the end of the file), and the lines before it and the blocks after it are kept
 * as they are. A new block is never merged into the existing text, so a line the user already
 * has is not checked for.
 *
 * The result always ends with one line break. Trailing line breaks of `incoming` are ignored, and
 * a line of `incoming` that itself looks like a header would end the block early on the next
 * application, so snippets must not contain one. The new lines end the way the existing text
 * does (`\r\n` if it has any, else `\n`).
 */
export const append: MergeStrategy = {
  name: 'append',
  apply(existing, incoming, ctx) {
    const eol = existing?.includes('\r\n') ? '\r\n' : '\n';
    const body = incoming.trimEnd();
    const block = [
      `# --- ${ctx.owner} ---`,
      ...(body === '' ? [] : body.split(/\r?\n/)),
    ];

    const lines = (existing ?? '').split(/\r?\n/);
    const start = lines.findIndex((line) => ownerOf(line) === ctx.owner);

    if (start === -1) {
      const before = (existing ?? '').trimEnd();
      return `${before === '' ? '' : `${before}${eol}${eol}`}${block.join(eol)}${eol}`;
    }

    const next = lines.findIndex(
      (line, i) => i > start && ownerOf(line) !== undefined,
    );
    const head = lines.slice(0, start);
    const rest = next === -1 ? [] : ['', ...lines.slice(next)];
    // `rest` ends with the empty string a final line break leaves behind, or the file ends here.
    return [...head, ...block, ...(rest.length === 0 ? [''] : rest)].join(eol);
  },
};
