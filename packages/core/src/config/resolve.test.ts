import { ScaffoldrError } from '@scaffoldr/errors';
import { describe, expect, test } from 'vitest';
import { resolveConfig } from './resolve.js';
import type { PartialScaffoldOptions } from './resolve.js';

const defaults: PartialScaffoldOptions = {
  projectName: 'from-defaults',
  targetDir: './from-defaults',
  blueprint: 'docs',
  slots: {},
  extraModules: [],
  answers: {},
  pm: 'npm',
  install: true,
  git: true,
  monorepo: false,
  yes: false,
  dryRun: false,
};

function errorFrom(run: () => unknown): ScaffoldrError {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ScaffoldrError);
    return error as ScaffoldrError;
  }
  throw new Error('Expected the call to throw');
}

describe('resolveConfig: precedence', () => {
  test('flags win over answers, and answers win over defaults', () => {
    const config = resolveConfig({
      flags: { projectName: 'from-flags' },
      answers: { projectName: 'from-answers', blueprint: 'ticketing', pm: 'pnpm' },
      defaults,
    });

    expect(config.projectName).toBe('from-flags');
    expect(config.blueprint).toBe('ticketing');
    expect(config.pm).toBe('pnpm');
    expect(config.targetDir).toBe('./from-defaults');
  });

  test('defaults fill every option that nothing else sets', () => {
    expect(resolveConfig({ defaults })).toEqual(defaults);
  });

  test('a flag of false still beats a default of true', () => {
    const config = resolveConfig({ flags: { install: false, git: false }, defaults });

    expect(config.install).toBe(false);
    expect(config.git).toBe(false);
  });

  test('a value of undefined counts as not given', () => {
    const config = resolveConfig({
      flags: { projectName: undefined, pm: undefined },
      answers: { projectName: 'from-answers' },
      defaults,
    });

    expect(config.projectName).toBe('from-answers');
    expect(config.pm).toBe('npm');
  });

  test('slots and answers merge key by key, with higher sources winning each key', () => {
    const config = resolveConfig({
      flags: { slots: { payments: 'payments-flutterwave' }, answers: { currency: 'GHS' } },
      answers: { slots: { payments: 'payments-paystack', db: 'db-drizzle' } },
      defaults: {
        ...defaults,
        slots: { db: 'db-prisma', email: 'email-resend' },
        answers: { currency: 'NGN', eventName: 'Detty' },
      },
    });

    expect(config.slots).toEqual({
      db: 'db-drizzle',
      email: 'email-resend',
      payments: 'payments-flutterwave',
    });
    expect(config.answers).toEqual({ currency: 'GHS', eventName: 'Detty' });
  });

  test('extraModules is replaced as a whole, not added together', () => {
    const config = resolveConfig({
      flags: { extraModules: ['seo-basics'] },
      defaults: { ...defaults, extraModules: ['ui-shadcn', 'auth-better-auth'] },
    });

    expect(config.extraModules).toEqual(['seo-basics']);
  });
});

describe('resolveConfig: validation', () => {
  test('throws INVALID_CONFIG when projectName is missing', () => {
    const { projectName, ...withoutName } = defaults;

    const error = errorFrom(() => resolveConfig({ defaults: withoutName }));

    expect(error.code).toBe('INVALID_CONFIG');
    expect(error.message).toContain('  - projectName: ');
    expect(error.hint).toBeTruthy();
  });

  test('shows the reason when projectName is not a valid package name', () => {
    const error = errorFrom(() => resolveConfig({ flags: { projectName: 'My App' }, defaults }));

    expect(error.code).toBe('INVALID_CONFIG');
    expect(error.message).toContain('  - projectName: The project name must be lowercase.');
  });

  test('rejects an unknown package manager, blueprint id and slot module id', () => {
    const error = errorFrom(() =>
      resolveConfig({
        flags: { pm: 'deno' as never, blueprint: 'Bad_ID', slots: { db: 'Not A Module' } },
        defaults,
      }),
    );

    expect(error.message).toContain('  - pm: ');
    expect(error.message).toContain('  - blueprint: ');
    expect(error.message).toContain('  - slots.db: ');
  });

  test('rejects a value of the wrong type', () => {
    const error = errorFrom(() => resolveConfig({ flags: { install: 'yes' as never }, defaults }));

    expect(error.message).toContain('  - install: ');
  });

  test('lists every problem at once and puts them in details', () => {
    const error = errorFrom(() => resolveConfig({ flags: { projectName: '', pm: 'x' as never } }));
    const issues = error.details?.issues as { path: string }[];

    expect(issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining(['projectName', 'pm', 'targetDir', 'blueprint']),
    );
  });

  test('rejects an option name it does not know, naming it', () => {
    const error = errorFrom(() =>
      resolveConfig({ flags: { projectname: 'typo' } as never, defaults }),
    );

    expect(error.code).toBe('INVALID_CONFIG');
    expect(error.message).toBe('Unknown option: projectname.');
    expect(error.details).toEqual({ unknown: ['projectname'] });
  });

  test('rejects with no inputs at all', () => {
    expect(errorFrom(() => resolveConfig({})).code).toBe('INVALID_CONFIG');
  });
});