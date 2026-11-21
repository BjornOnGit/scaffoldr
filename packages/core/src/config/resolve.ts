import { ScaffoldrError } from '@scaffoldr/errors';
import { idSchema } from '@scaffoldr/schema';
import { z } from 'zod';
import type { ScaffoldOptions } from './types.js';
import { validateProjectName } from './project-name.js';

export type PartialScaffoldOptions = Partial<ScaffoldOptions>;

export interface ConfigInputs {
  /** Values given directly, such as CLI flags. Highest priority. */
  flags?: PartialScaffoldOptions;
  /** Values collected from prompts or a config file. */
  answers?: PartialScaffoldOptions;
  /** Fallback values. Lowest priority. */
  defaults?: PartialScaffoldOptions;
}

const optionKeys = [
  'projectName',
  'targetDir',
  'blueprint',
  'slots',
  'extraModules',
  'answers',
  'pm',
  'install',
  'git',
  'monorepo',
  'yes',
  'dryRun',
] as const;

const optionsSchema: z.ZodType<ScaffoldOptions> = z.strictObject({
  projectName: z.string().superRefine((name, context) => {
    const check = validateProjectName(name);
    if (!check.ok) {
      context.addIssue({ code: 'custom', message: check.reason });
    }
  }),
  targetDir: z.string().min(1),
  blueprint: idSchema,
  slots: z.record(idSchema, idSchema),
  extraModules: z.array(idSchema),
  answers: z.record(z.string(), z.unknown()),
  pm: z.enum(['npm', 'pnpm', 'yarn', 'bun']),
  install: z.boolean(),
  git: z.boolean(),
  monorepo: z.boolean(),
  yes: z.boolean(),
  dryRun: z.boolean(),
});

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The sources in priority order, highest first. A value of `undefined` counts as "not given". */
function merge(sources: PartialScaffoldOptions[]): Record<string, unknown> {
  const merged: Record<string, unknown> = {};

  for (const key of optionKeys) {
    const given = sources.map((source) => source[key]).filter((value) => value !== undefined);
    if (given.length === 0) {
      continue;
    }
    if ((key === 'slots' || key === 'answers') && given.every(isPlainObject)) {
      // Objects are merged key by key, so a higher source only replaces the keys it sets.
      merged[key] = Object.assign({}, ...[...given].reverse());
    } else {
      merged[key] = given[0];
    }
  }
  return merged;
}

/**
 * Combines the inputs into one complete `ScaffoldOptions`.
 *
 * For each option the first source that gives a value wins: flags, then answers, then defaults.
 * `slots` and `answers` are merged key by key; every other option, including `extraModules`,
 * is replaced as a whole. Throws `INVALID_CONFIG`, listing every problem, if an option is
 * missing, has the wrong type or value, or is not a known option name.
 */
export function resolveConfig(inputs: ConfigInputs): ScaffoldOptions {
  const sources = [inputs.flags ?? {}, inputs.answers ?? {}, inputs.defaults ?? {}];

  const unknown = [...new Set(sources.flatMap((source) => Object.keys(source)))]
    .filter((key) => !(optionKeys as readonly string[]).includes(key))
    .sort();
  if (unknown.length > 0) {
    throw new ScaffoldrError(
      'INVALID_CONFIG',
      `Unknown option${unknown.length === 1 ? '' : 's'}: ${unknown.join(', ')}.`,
      { hint: `The known options are: ${optionKeys.join(', ')}.`, details: { unknown } },
    );
  }

  const result = optionsSchema.safeParse(merge(sources));
  if (!result.success) {
    const issues = result.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    const lines = issues.map((issue) => `  - ${issue.path === '' ? '(root)' : issue.path}: ${issue.message}`);
    throw new ScaffoldrError('INVALID_CONFIG', `The configuration is not valid:\n${lines.join('\n')}`, {
      hint: 'Fix the options listed above, then try again.',
      details: { issues },
    });
  }
  return result.data;
}