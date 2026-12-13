import { ScaffoldrError } from '@scaffoldr/errors';
import type { MergeStrategy } from './types.js';

/**
 * For files only one owner writes. The incoming content wins. If a file is already planned
 * (`existing` is defined) and it belongs to someone other than `ctx.owner`, this throws
 * `MERGE_CONFLICT` naming both owners. An existing file whose owner is not known counts as
 * someone else's, because the strategy cannot show it is the same owner.
 */
export const overwrite: MergeStrategy = {
  name: 'overwrite',
  apply(existing, incoming, ctx) {
    if (existing === undefined || ctx.existingOwner === ctx.owner) {
      return incoming;
    }
    const previous =
      ctx.existingOwner === undefined ? 'an owner that is not known' : `"${ctx.existingOwner}"`;
    throw new ScaffoldrError(
      'MERGE_CONFLICT',
      `"${ctx.owner}" cannot overwrite "${ctx.path}": it already belongs to ${previous}.`,
      {
        hint: 'A file with the overwrite strategy can only have one owner. Give one of the modules a different strategy or a different path.',
        details: { path: ctx.path, owner: ctx.owner, existingOwner: ctx.existingOwner ?? null },
      },
    );
  },
};
