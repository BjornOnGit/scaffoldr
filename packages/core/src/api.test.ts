import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ScaffoldrError } from '@scaffoldr/errors';
import { describe, expect, test } from 'vitest';
import { plan } from './api.js';
import type { PlanOptions } from './api.js';

// `src/` sits three folders below the repo root, which holds the real `registry/`.
const registryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'registry');

const docsOptions: PlanOptions = {
  projectName: 'my-docs',
  targetDir: '/tmp/my-docs',
  blueprint: 'docs',
  slots: {},
  extraModules: [],
  answers: { siteTitle: 'My Docs' },
  pm: 'pnpm',
  install: true,
  git: true,
  monorepo: false,
  yes: true,
  dryRun: true,
};

describe('plan', () => {
  test('plans the docs blueprint from the real registry', async () => {
    const result = await plan(docsOptions, { registryRoot });

    expect(result).toMatchInlineSnapshot(`
      {
        "answers": {
          "siteTitle": "My Docs",
        },
        "blueprint": "docs",
        "layer": "astro-starlight",
        "modules": [],
        "monorepo": false,
      }
    `);
  });

  test('checks the options before it reads the registry', async () => {
    let error: unknown;
    try {
      await plan({ ...docsOptions, targetDir: '' }, { registryRoot });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(ScaffoldrError);
    expect((error as ScaffoldrError).code).toBe('INVALID_CONFIG');
    expect((error as ScaffoldrError).message).toContain('targetDir');
  });
});
