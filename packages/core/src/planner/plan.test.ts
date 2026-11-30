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

const addBlueprint = (id: string, layer: string, defaults: string[] = []) =>
  add('blueprints', id, 'blueprint.json', {
    id,
    name: id,
    description: id,
    layer,
    defaults,
    slots: {},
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
