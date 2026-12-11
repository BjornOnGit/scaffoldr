import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ScaffoldrError } from '@scaffoldr/errors';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { ScaffoldOptions } from '../config/types.js';
import { buildPlan } from './plan.js';

let registryRoot: string;

beforeEach(async () => {
  registryRoot = await mkdtemp(path.join(tmpdir(), 'scaffoldr-plan-'));
});

afterEach(async () => {
  await rm(registryRoot, { recursive: true, force: true });
});

async function add(kind: string, id: string, fileName: string, json: object): Promise<void> {
  const dir = path.join(registryRoot, kind, id);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, fileName), JSON.stringify(json));
}

const addLayer = (id: string) =>
  add('layers', id, 'layer.json', {
    id,
    name: id,
    engines: { node: '>=20', scaffoldr: '^0.1.0' },
    injectionPoints: [],
  });

const addBlueprint = (
  id: string,
  layer: string,
  defaults: string[] = [],
  slots: Record<string, unknown> = {},
) =>
  add('blueprints', id, 'blueprint.json', {
    id,
    name: id,
    description: id,
    layer,
    defaults,
    slots,
    questions: [],
  });

const addModule = (id: string, version = '0.1.0') =>
  add('modules', id, 'module.json', { id, name: id, version, supports: {} });

function options(overrides: Partial<ScaffoldOptions> = {}): ScaffoldOptions {
  return {
    projectName: 'my-site',
    targetDir: './my-site',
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
    ...overrides,
  };
}

async function errorFrom(promise: Promise<unknown>): Promise<ScaffoldrError> {
  const error = await promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ScaffoldrError);
  return error as ScaffoldrError;
}

describe('buildPlan: blueprint and layer', () => {
  test('the docs plan has layer astro-starlight and zero modules', async () => {
    await addLayer('astro-starlight');
    await addBlueprint('docs', 'astro-starlight');

    const plan = await buildPlan(options(), { registryRoot });

    expect(plan.blueprint).toBe('docs');
    expect(plan.layer).toBe('astro-starlight');
    expect(plan.modules).toEqual([]);
  });

  test('seeds the modules with the blueprint defaults and their versions', async () => {
    await addLayer('next-app');
    await addBlueprint('ticketing', 'next-app', ['ui-shadcn', 'auth-better-auth', 'seo-basics']);
    await addModule('seo-basics', '1.0.0');
    await addModule('ui-shadcn', '0.3.0');
    await addModule('auth-better-auth', '0.2.1');

    const plan = await buildPlan(options({ blueprint: 'ticketing' }), { registryRoot });

    expect(plan.modules).toEqual([
      { id: 'auth-better-auth', version: '0.2.1', reason: 'default', slot: null },
      { id: 'seo-basics', version: '1.0.0', reason: 'default', slot: null },
      { id: 'ui-shadcn', version: '0.3.0', reason: 'default', slot: null },
    ]);
  });

  test('passes the monorepo flag through', async () => {
    await addLayer('astro-starlight');
    await addBlueprint('docs', 'astro-starlight');

    expect((await buildPlan(options({ monorepo: true }), { registryRoot })).monorepo).toBe(true);
    expect((await buildPlan(options({ monorepo: false }), { registryRoot })).monorepo).toBe(false);
  });

  test('copies the answers into the plan', async () => {
    await addLayer('astro-starlight');
    await addBlueprint('docs', 'astro-starlight');
    const answers = { siteTitle: 'My Docs', year: 2026, beta: false, tags: ['a', 'b'], extra: null };

    const plan = await buildPlan(options({ answers }), { registryRoot });

    expect(plan.answers).toEqual(answers);
    expect(plan.answers).not.toBe(answers);
  });

  test('the plan survives JSON.stringify and JSON.parse unchanged', async () => {
    await addLayer('next-app');
    await addBlueprint('ticketing', 'next-app', ['ui-shadcn']);
    await addModule('ui-shadcn');

    const plan = await buildPlan(
      options({ blueprint: 'ticketing', answers: { eventName: 'Detty', nested: { n: 1 } } }),
      { registryRoot },
    );

    expect(JSON.parse(JSON.stringify(plan))).toEqual(plan);
  });
});

describe('buildPlan: errors', () => {
  test('throws UNKNOWN_BLUEPRINT for a blueprint that does not exist', async () => {
    await addLayer('astro-starlight');
    await addBlueprint('docs', 'astro-starlight');

    const error = await errorFrom(buildPlan(options({ blueprint: 'ecommerce' }), { registryRoot }));

    expect(error.code).toBe('UNKNOWN_BLUEPRINT');
  });

  test('throws UNKNOWN_LAYER when the blueprint points at a missing layer', async () => {
    await addBlueprint('docs', 'astro-starlight');

    const error = await errorFrom(buildPlan(options(), { registryRoot }));

    expect(error.code).toBe('UNKNOWN_LAYER');
    expect(error.details).toMatchObject({ id: 'astro-starlight' });
  });

  test('throws UNKNOWN_MODULE when a default module does not exist', async () => {
    await addLayer('next-app');
    await addBlueprint('ticketing', 'next-app', ['ui-shadcn', 'ghost-module']);
    await addModule('ui-shadcn');

    const error = await errorFrom(buildPlan(options({ blueprint: 'ticketing' }), { registryRoot }));

    expect(error.code).toBe('UNKNOWN_MODULE');
    expect(error.details).toMatchObject({ id: 'ghost-module' });
  });

  test.each([
    ['a function', { callback: () => 1 }, 'callback'],
    ['undefined', { missing: undefined }, 'missing'],
    ['a Date', { when: new Date() }, 'when'],
    ['NaN', { n: Number.NaN }, 'n'],
    ['a nested bad value', { outer: { inner: [1, () => 2] } }, 'outer.inner[1]'],
  ])('throws INVALID_CONFIG for an answer that is %s', async (_label, answers, where) => {
    await addLayer('astro-starlight');
    await addBlueprint('docs', 'astro-starlight');

    const error = await errorFrom(buildPlan(options({ answers }), { registryRoot }));

    expect(error.code).toBe('INVALID_CONFIG');
    expect(error.details).toMatchObject({ answer: where });
  });
});

// A blueprint like ticketing: db has a default, payments is required with no default,
// email is optional with no default.
const ticketingSlots = {
  db: { required: true, options: ['db-prisma', 'db-drizzle'], default: 'db-prisma' },
  payments: {
    required: true,
    options: ['payments-paystack', 'payments-flutterwave'],
  },
  email: { required: false, options: ['email-resend'] },
};

async function addTicketing(): Promise<void> {
  await addLayer('next-app');
  await addBlueprint('ticketing', 'next-app', [], ticketingSlots);
  await addModule('db-prisma', '0.1.0');
  await addModule('db-drizzle', '0.4.0');
  await addModule('payments-paystack', '0.2.0');
  await addModule('payments-flutterwave', '0.3.0');
  await addModule('email-resend', '0.1.5');
}

describe('buildPlan: slots', () => {
  test('uses the explicit option for a slot', async () => {
    await addTicketing();

    const plan = await buildPlan(
      options({
        blueprint: 'ticketing',
        slots: { db: 'db-drizzle', payments: 'payments-flutterwave' },
      }),
      { registryRoot },
    );

    expect(plan.modules).toEqual([
      { id: 'db-drizzle', version: '0.4.0', reason: 'slot', slot: 'db' },
      { id: 'payments-flutterwave', version: '0.3.0', reason: 'slot', slot: 'payments' },
    ]);
  });

  test('falls back to the slot default when no option is given', async () => {
    await addTicketing();

    const plan = await buildPlan(
      options({ blueprint: 'ticketing', slots: { payments: 'payments-paystack' } }),
      { registryRoot },
    );

    expect(plan.modules[0]).toEqual({
      id: 'db-prisma',
      version: '0.1.0',
      reason: 'slot',
      slot: 'db',
    });
  });

  test('throws SLOT_REQUIRED for a required slot with no option and no default', async () => {
    await addTicketing();

    const error = await errorFrom(buildPlan(options({ blueprint: 'ticketing' }), { registryRoot }));

    expect(error.code).toBe('SLOT_REQUIRED');
    expect(error.message).toContain('"payments"');
    expect(error.hint).toContain('payments-paystack');
    expect(error.details).toEqual({
      slot: 'payments',
      options: ['payments-paystack', 'payments-flutterwave'],
    });
  });

  test('throws INVALID_CONFIG for an option outside the slot list', async () => {
    await addTicketing();

    const error = await errorFrom(
      buildPlan(
        options({
          blueprint: 'ticketing',
          slots: { db: 'db-mongo', payments: 'payments-paystack' },
        }),
        { registryRoot },
      ),
    );

    expect(error.code).toBe('INVALID_CONFIG');
    expect(error.message).toContain('"db-mongo"');
    expect(error.details).toEqual({
      slot: 'db',
      option: 'db-mongo',
      allowed: ['db-prisma', 'db-drizzle'],
    });
  });

  test('an optional slot with no option and no default stays empty', async () => {
    await addTicketing();

    const plan = await buildPlan(
      options({ blueprint: 'ticketing', slots: { payments: 'payments-paystack' } }),
      { registryRoot },
    );

    expect(plan.modules.map((module) => module.id)).toEqual(['db-prisma', 'payments-paystack']);
  });

  test('an optional slot is filled when an option is given', async () => {
    await addTicketing();

    const plan = await buildPlan(
      options({
        blueprint: 'ticketing',
        slots: { payments: 'payments-paystack', email: 'email-resend' },
      }),
      { registryRoot },
    );

    expect(plan.modules.find((module) => module.id === 'email-resend')).toEqual({
      id: 'email-resend',
      version: '0.1.5',
      reason: 'slot',
      slot: 'email',
    });
  });

  test('rejects a slot the blueprint does not have, naming the slots it has', async () => {
    await addTicketing();

    const error = await errorFrom(
      buildPlan(
        options({
          blueprint: 'ticketing',
          slots: { payments: 'payments-paystack', search: 'search-algolia' },
        }),
        { registryRoot },
      ),
    );

    expect(error.code).toBe('INVALID_CONFIG');
    expect(error.message).toContain('no slot "search"');
    expect(error.hint).toContain('db, payments, email');
  });

  test('defaults and slot modules are told apart by their reason', async () => {
    await addLayer('next-app');
    await addBlueprint('ticketing', 'next-app', ['ui-shadcn'], {
      db: { required: true, options: ['db-prisma'], default: 'db-prisma' },
    });
    await addModule('ui-shadcn');
    await addModule('db-prisma');

    const plan = await buildPlan(options({ blueprint: 'ticketing' }), { registryRoot });

    expect(plan.modules.map((module) => [module.id, module.reason])).toEqual([
      ['db-prisma', 'slot'],
      ['ui-shadcn', 'default'],
    ]);
  });

  test('a module that is both a default and a slot choice is listed once', async () => {
    await addLayer('next-app');
    await addBlueprint('ticketing', 'next-app', ['db-prisma'], {
      db: { required: true, options: ['db-prisma', 'db-drizzle'], default: 'db-prisma' },
    });
    await addModule('db-prisma');
    await addModule('db-drizzle');

    const plan = await buildPlan(options({ blueprint: 'ticketing' }), { registryRoot });

    expect(plan.modules).toEqual([
      { id: 'db-prisma', version: '0.1.0', reason: 'default', slot: 'db' },
    ]);
  });

  test('throws UNKNOWN_MODULE when a slot option has no module in the registry', async () => {
    await addLayer('next-app');
    await addBlueprint('ticketing', 'next-app', [], {
      db: { required: true, options: ['db-prisma'], default: 'db-prisma' },
    });

    const error = await errorFrom(buildPlan(options({ blueprint: 'ticketing' }), { registryRoot }));

    expect(error.code).toBe('UNKNOWN_MODULE');
  });

  test('a plan with slots still survives a JSON round trip', async () => {
    await addTicketing();

    const plan = await buildPlan(
      options({ blueprint: 'ticketing', slots: { payments: 'payments-paystack' } }),
      { registryRoot },
    );

    expect(JSON.parse(JSON.stringify(plan))).toEqual(plan);
  });
});

describe('buildPlan: extra modules', () => {
  test('adds extra modules next to the defaults and slot modules, marked as extra', async () => {
    await addTicketing();
    await addModule('seo-basics', '1.0.0');
    await addModule('analytics-plausible', '0.2.0');

    const plan = await buildPlan(
      options({
        blueprint: 'ticketing',
        slots: { payments: 'payments-paystack' },
        extraModules: ['seo-basics', 'analytics-plausible'],
      }),
      { registryRoot },
    );

    expect(plan.modules).toEqual([
      { id: 'analytics-plausible', version: '0.2.0', reason: 'extra', slot: null },
      { id: 'db-prisma', version: '0.1.0', reason: 'slot', slot: 'db' },
      { id: 'payments-paystack', version: '0.2.0', reason: 'slot', slot: 'payments' },
      { id: 'seo-basics', version: '1.0.0', reason: 'extra', slot: null },
    ]);
  });

  test('throws UNKNOWN_MODULE for an extra module that is not in the registry', async () => {
    await addLayer('astro-starlight');
    await addBlueprint('docs', 'astro-starlight');

    const error = await errorFrom(
      buildPlan(options({ extraModules: ['ghost-module'] }), { registryRoot }),
    );

    expect(error.code).toBe('UNKNOWN_MODULE');
    expect(error.details).toMatchObject({ id: 'ghost-module' });
  });

  test('an extra module listed twice is added once', async () => {
    await addLayer('astro-starlight');
    await addBlueprint('docs', 'astro-starlight');
    await addModule('seo-basics', '1.0.0');
    await addModule('analytics-plausible', '0.2.0');

    const plan = await buildPlan(
      options({ extraModules: ['seo-basics', 'analytics-plausible', 'seo-basics'] }),
      { registryRoot },
    );

    expect(plan.modules.map((module) => module.id)).toEqual(['analytics-plausible', 'seo-basics']);
  });

  test('an extra module that is already a default keeps its default entry', async () => {
    await addLayer('next-app');
    await addBlueprint('ticketing', 'next-app', ['ui-shadcn']);
    await addModule('ui-shadcn', '0.3.0');
    await addModule('seo-basics', '1.0.0');

    const plan = await buildPlan(
      options({ blueprint: 'ticketing', extraModules: ['ui-shadcn', 'seo-basics'] }),
      { registryRoot },
    );

    expect(plan.modules).toEqual([
      { id: 'seo-basics', version: '1.0.0', reason: 'extra', slot: null },
      { id: 'ui-shadcn', version: '0.3.0', reason: 'default', slot: null },
    ]);
  });

  test('an extra module that is already chosen for a slot keeps its slot entry', async () => {
    await addTicketing();

    const plan = await buildPlan(
      options({
        blueprint: 'ticketing',
        slots: { payments: 'payments-paystack' },
        extraModules: ['db-prisma', 'payments-paystack'],
      }),
      { registryRoot },
    );

    expect(plan.modules).toEqual([
      { id: 'db-prisma', version: '0.1.0', reason: 'slot', slot: 'db' },
      { id: 'payments-paystack', version: '0.2.0', reason: 'slot', slot: 'payments' },
    ]);
  });

  test('no extra modules leaves the plan as it was', async () => {
    await addLayer('astro-starlight');
    await addBlueprint('docs', 'astro-starlight');

    const plan = await buildPlan(options({ extraModules: [] }), { registryRoot });

    expect(plan.modules).toEqual([]);
  });

  test('a plan with extra modules still survives a JSON round trip', async () => {
    await addLayer('astro-starlight');
    await addBlueprint('docs', 'astro-starlight');
    await addModule('seo-basics', '1.0.0');

    const plan = await buildPlan(options({ extraModules: ['seo-basics'] }), { registryRoot });

    expect(JSON.parse(JSON.stringify(plan))).toEqual(plan);
  });
});

describe('buildPlan: layer support', () => {
  const addModuleForLayers = (id: string, layers: string[]) =>
    add('modules', id, 'module.json', {
      id,
      name: id,
      version: '0.1.0',
      supports: { layers },
    });

  test.each([
    ['a default', { defaults: ['ui-vue'], slots: {}, extra: [] }],
    [
      'a slot choice',
      {
        defaults: [],
        slots: { ui: { required: true, options: ['ui-vue'], default: 'ui-vue' } },
        extra: [],
      },
    ],
    ['an extra', { defaults: [], slots: {}, extra: ['ui-vue'] }],
  ])('throws INVALID_CONFIG naming a module that does not support the layer (%s)', async (_source, setup) => {
    await addLayer('next-app');
    await addBlueprint('ticketing', 'next-app', setup.defaults, setup.slots);
    await addModuleForLayers('ui-vue', ['nuxt-app', 'vite-app']);

    const error = await errorFrom(
      buildPlan(options({ blueprint: 'ticketing', extraModules: setup.extra }), { registryRoot }),
    );

    expect(error.code).toBe('INVALID_CONFIG');
    expect(error.message).toContain('"ui-vue"');
    expect(error.message).toContain('"next-app"');
    expect(error.hint).toContain('nuxt-app, vite-app');
    expect(error.details).toEqual({
      module: 'ui-vue',
      layer: 'next-app',
      supports: ['nuxt-app', 'vite-app'],
    });
  });

  test('accepts modules that list the layer or list no layers at all', async () => {
    await addLayer('next-app');
    await addBlueprint('ticketing', 'next-app', ['ui-shadcn']);
    await addModuleForLayers('ui-shadcn', ['vite-app', 'next-app']);
    await addModule('seo-basics', '1.0.0');

    const plan = await buildPlan(
      options({ blueprint: 'ticketing', extraModules: ['seo-basics'] }),
      { registryRoot },
    );

    expect(plan.modules.map((module) => module.id)).toEqual(['seo-basics', 'ui-shadcn']);
  });
});

describe('buildPlan: requires', () => {
  const addModuleRequiring = (id: string, requires: string[]) =>
    add('modules', id, 'module.json', {
      id,
      name: id,
      version: '0.1.0',
      requires,
      supports: {},
    });

  test('passes when a planned module has exactly the required id', async () => {
    await addLayer('next-app');
    await addBlueprint('ticketing', 'next-app', ['db-prisma']);
    await addModule('db-prisma');
    await addModuleRequiring('payments-paystack', ['db-prisma']);

    const plan = await buildPlan(
      options({ blueprint: 'ticketing', extraModules: ['payments-paystack'] }),
      { registryRoot },
    );

    expect(plan.modules.map((module) => module.id)).toEqual(['db-prisma', 'payments-paystack']);
  });

  test('throws MODULE_REQUIRES and names the slot that would satisfy the entry', async () => {
    await addLayer('next-app');
    await addBlueprint('ticketing', 'next-app', [], {
      db: { required: false, options: ['db-prisma', 'db-drizzle'] },
    });
    await addModule('db-prisma');
    await addModule('db-drizzle');
    await addModuleRequiring('payments-paystack', ['db-*']);

    const error = await errorFrom(
      buildPlan(options({ blueprint: 'ticketing', extraModules: ['payments-paystack'] }), {
        registryRoot,
      }),
    );

    expect(error.code).toBe('MODULE_REQUIRES');
    expect(error.message).toContain('"payments-paystack"');
    expect(error.message).toContain('"db-*"');
    expect(error.hint).toContain('slot "db"');
    expect(error.details).toEqual({
      module: 'payments-paystack',
      requires: 'db-*',
      slots: ['db'],
    });
  });

  test('names the pattern in the hint when no slot of the blueprint matches it', async () => {
    await addLayer('astro-starlight');
    await addBlueprint('docs', 'astro-starlight');
    await addModuleRequiring('search-pagefind', ['analytics-*']);

    const error = await errorFrom(
      buildPlan(options({ extraModules: ['search-pagefind'] }), { registryRoot }),
    );

    expect(error.code).toBe('MODULE_REQUIRES');
    expect(error.hint).toContain('"analytics-*"');
    expect(error.details).toMatchObject({ slots: [] });
  });

  test('a wildcard entry is met by any planned module that matches it', async () => {
    await addLayer('next-app');
    await addBlueprint('ticketing', 'next-app', [], {
      db: { required: true, options: ['db-prisma', 'db-drizzle'], default: 'db-prisma' },
    });
    await addModule('db-prisma');
    await addModule('db-drizzle');
    await addModuleRequiring('payments-paystack', ['db-*']);

    for (const db of ['db-prisma', 'db-drizzle']) {
      const plan = await buildPlan(
        options({
          blueprint: 'ticketing',
          slots: { db },
          extraModules: ['payments-paystack'],
        }),
        { registryRoot },
      );

      expect(plan.modules.map((module) => module.id)).toEqual([db, 'payments-paystack']);
    }
  });

  test('a wildcard matches the whole id, not just a part of it', async () => {
    await addLayer('astro-starlight');
    await addBlueprint('docs', 'astro-starlight');
    await addModule('mydb-prisma');
    await addModuleRequiring('payments-paystack', ['db-*']);

    const error = await errorFrom(
      buildPlan(options({ extraModules: ['mydb-prisma', 'payments-paystack'] }), {
        registryRoot,
      }),
    );

    expect(error.code).toBe('MODULE_REQUIRES');
  });
});

describe('buildPlan: conflicts', () => {
  const addModuleConflicting = (id: string, conflicts: string[]) =>
    add('modules', id, 'module.json', {
      id,
      name: id,
      version: '0.1.0',
      conflicts,
      supports: {},
    });

  test('passes when no planned module conflicts with another', async () => {
    await addLayer('next-app');
    await addBlueprint('ticketing', 'next-app', ['payments-paystack']);
    await addModuleConflicting('payments-paystack', ['payments-flutterwave', 'payments-monnify']);
    await addModule('email-resend');

    const plan = await buildPlan(
      options({ blueprint: 'ticketing', extraModules: ['email-resend'] }),
      { registryRoot },
    );

    expect(plan.modules.map((module) => module.id)).toEqual(['email-resend', 'payments-paystack']);
  });

  test('throws MODULE_CONFLICT naming both modules when a planned module lists another', async () => {
    await addLayer('next-app');
    await addBlueprint('ticketing', 'next-app', ['payments-paystack']);
    await addModuleConflicting('payments-paystack', ['payments-flutterwave']);
    await addModuleConflicting('payments-flutterwave', ['payments-paystack']);

    const error = await errorFrom(
      buildPlan(options({ blueprint: 'ticketing', extraModules: ['payments-flutterwave'] }), {
        registryRoot,
      }),
    );

    expect(error.code).toBe('MODULE_CONFLICT');
    expect(error.message).toContain('"payments-paystack"');
    expect(error.message).toContain('"payments-flutterwave"');
    expect(error.details).toEqual({
      module: 'payments-paystack',
      conflictsWith: 'payments-flutterwave',
    });
  });

  test.each([
    ['the earlier module declares it', ['payments-flutterwave'], [], 'payments-paystack'],
    ['the later module declares it', [], ['payments-paystack'], 'payments-flutterwave'],
  ])('throws when only one side declares the conflict (%s)', async (_side, first, second, declarer) => {
    await addLayer('next-app');
    await addBlueprint('ticketing', 'next-app', ['payments-paystack']);
    await addModuleConflicting('payments-paystack', first);
    await addModuleConflicting('payments-flutterwave', second);

    const error = await errorFrom(
      buildPlan(options({ blueprint: 'ticketing', extraModules: ['payments-flutterwave'] }), {
        registryRoot,
      }),
    );

    expect(error.code).toBe('MODULE_CONFLICT');
    expect(error.details).toMatchObject({ module: declarer });
    expect(error.message).toContain('"payments-paystack"');
    expect(error.message).toContain('"payments-flutterwave"');
  });

  test('a conflict with a module that is not in the plan is ignored', async () => {
    await addLayer('astro-starlight');
    await addBlueprint('docs', 'astro-starlight');
    await addModuleConflicting('payments-paystack', ['payments-monnify']);

    const plan = await buildPlan(options({ extraModules: ['payments-paystack'] }), {
      registryRoot,
    });

    expect(plan.modules.map((module) => module.id)).toEqual(['payments-paystack']);
  });
});

describe('buildPlan: ordering', () => {
  const addModuleRequiring = (id: string, requires: string[]) =>
    add('modules', id, 'module.json', {
      id,
      name: id,
      version: '0.1.0',
      requires,
      supports: {},
    });

  const planIds = async (extraModules: string[]) => {
    const plan = await buildPlan(options({ extraModules }), { registryRoot });
    return plan.modules.map((module) => module.id);
  };

  beforeEach(async () => {
    await addLayer('astro-starlight');
    await addBlueprint('docs', 'astro-starlight');
  });

  test('puts a module after the modules it requires, even against alphabetical order', async () => {
    await addModule('zeta-core');
    await addModuleRequiring('mid-layer', ['zeta-core']);
    await addModuleRequiring('alpha-app', ['mid-layer']);

    expect(await planIds(['alpha-app', 'mid-layer', 'zeta-core'])).toEqual([
      'zeta-core',
      'mid-layer',
      'alpha-app',
    ]);
  });

  test('puts a module with a wildcard entry after every module that matches it', async () => {
    await addModule('db-drizzle');
    await addModule('db-prisma');
    await addModuleRequiring('alpha-pay', ['db-*']);

    expect(await planIds(['alpha-pay', 'db-prisma', 'db-drizzle'])).toEqual([
      'db-drizzle',
      'db-prisma',
      'alpha-pay',
    ]);
  });

  test('breaks ties alphabetically, whatever order the modules were given in', async () => {
    await addModule('zz-base');
    await addModuleRequiring('aa-needs-base', ['zz-base']);
    await addModule('bb-free');
    await addModule('cc-free');
    const given = ['zz-base', 'aa-needs-base', 'bb-free', 'cc-free'];
    const expected = ['bb-free', 'cc-free', 'zz-base', 'aa-needs-base'];

    expect(await planIds(given)).toEqual(expected);
    expect(await planIds([...given].reverse())).toEqual(expected);
    expect(await planIds(['cc-free', 'aa-needs-base', 'bb-free', 'zz-base'])).toEqual(expected);
  });

  test('throws DEPENDENCY_CYCLE naming the modules that require each other', async () => {
    await addModuleRequiring('a-mod', ['b-mod']);
    await addModuleRequiring('b-mod', ['c-mod']);
    await addModuleRequiring('c-mod', ['a-mod']);
    await addModule('x-free');

    const error = await errorFrom(
      buildPlan(options({ extraModules: ['x-free', 'c-mod', 'b-mod', 'a-mod'] }), {
        registryRoot,
      }),
    );

    expect(error.code).toBe('DEPENDENCY_CYCLE');
    expect(error.message).toContain('a-mod -> b-mod -> c-mod -> a-mod');
    expect(error.details).toEqual({ cycle: ['a-mod', 'b-mod', 'c-mod', 'a-mod'] });
  });

  test('a module that only waits on a cycle is not named as part of it', async () => {
    await addModuleRequiring('a-tail', ['b-loop']);
    await addModuleRequiring('b-loop', ['c-loop']);
    await addModuleRequiring('c-loop', ['b-loop']);

    const error = await errorFrom(
      buildPlan(options({ extraModules: ['a-tail', 'b-loop', 'c-loop'] }), { registryRoot }),
    );

    expect(error.code).toBe('DEPENDENCY_CYCLE');
    expect(error.details).toEqual({ cycle: ['b-loop', 'c-loop', 'b-loop'] });
  });
});
