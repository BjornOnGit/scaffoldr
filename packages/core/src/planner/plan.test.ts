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

  test('seeds the modules with the blueprint defaults, in order, with their versions', async () => {
    await addLayer('next-app');
    await addBlueprint('ticketing', 'next-app', ['ui-shadcn', 'auth-better-auth', 'seo-basics']);
    await addModule('seo-basics', '1.0.0');
    await addModule('ui-shadcn', '0.3.0');
    await addModule('auth-better-auth', '0.2.1');

    const plan = await buildPlan(options({ blueprint: 'ticketing' }), { registryRoot });

    expect(plan.modules).toEqual([
      { id: 'ui-shadcn', version: '0.3.0', reason: 'default', slot: null },
      { id: 'auth-better-auth', version: '0.2.1', reason: 'default', slot: null },
      { id: 'seo-basics', version: '1.0.0', reason: 'default', slot: null },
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

    expect(plan.modules.at(-1)).toEqual({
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

  test('slot modules come after the default modules', async () => {
    await addLayer('next-app');
    await addBlueprint('ticketing', 'next-app', ['ui-shadcn'], {
      db: { required: true, options: ['db-prisma'], default: 'db-prisma' },
    });
    await addModule('ui-shadcn');
    await addModule('db-prisma');

    const plan = await buildPlan(options({ blueprint: 'ticketing' }), { registryRoot });

    expect(plan.modules.map((module) => [module.id, module.reason])).toEqual([
      ['ui-shadcn', 'default'],
      ['db-prisma', 'slot'],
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
  test('adds extra modules after the defaults and slot modules, in the order given', async () => {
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
      { id: 'db-prisma', version: '0.1.0', reason: 'slot', slot: 'db' },
      { id: 'payments-paystack', version: '0.2.0', reason: 'slot', slot: 'payments' },
      { id: 'seo-basics', version: '1.0.0', reason: 'extra', slot: null },
      { id: 'analytics-plausible', version: '0.2.0', reason: 'extra', slot: null },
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

    expect(plan.modules.map((module) => module.id)).toEqual(['seo-basics', 'analytics-plausible']);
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
      { id: 'ui-shadcn', version: '0.3.0', reason: 'default', slot: null },
      { id: 'seo-basics', version: '1.0.0', reason: 'extra', slot: null },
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
