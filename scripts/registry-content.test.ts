import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadBlueprint, loadLayer } from '@scaffoldr/registry-client';
import { describe, expect, test } from 'vitest';
// The render code is not exported from `core` yet, so the tests read it from source.
import { VFS } from '../packages/core/src/vfs/vfs.js';
import { renderDirectory } from '../packages/core/src/render/directory.js';
import { buildPlan } from '../packages/core/src/planner/plan.js';

const registryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'registry');

describe('layer astro-starlight', () => {
  test('loads from the real registry and passes the layer schema', async () => {
    const { manifest, dir } = await loadLayer('astro-starlight', { registryRoot });

    expect(manifest.id).toBe('astro-starlight');
    expect(manifest.name).toBe('Astro Starlight');
    expect(path.basename(dir)).toBe('astro-starlight');
  });

  test('has the nav and env-schema injection points', async () => {
    const { manifest } = await loadLayer('astro-starlight', { registryRoot });

    expect(manifest.injectionPoints).toEqual(['nav', 'env-schema']);
  });

  test('depends on astro and @astrojs/starlight', async () => {
    const { manifest } = await loadLayer('astro-starlight', { registryRoot });

    expect(Object.keys(manifest.packageJson?.dependencies ?? {})).toEqual([
      'astro',
      '@astrojs/starlight',
    ]);
  });

  test('requires a Node version that astro supports', async () => {
    const { manifest } = await loadLayer('astro-starlight', { registryRoot });

    expect(manifest.engines.node).toBe('>=22.23.4');
  });
});

describe('layer astro-starlight: files/', () => {
  async function render(ctx: Record<string, unknown>): Promise<VFS> {
    const { dir } = await loadLayer('astro-starlight', { registryRoot });
    const vfs = new VFS();
    await renderDirectory(path.join(dir, 'files'), ctx, 'astro-starlight', vfs);
    return vfs;
  }

  function text(vfs: VFS, file: string): string {
    const content = vfs.get(file)?.content;
    if (typeof content !== 'string') {
      throw new Error(`${file} is missing or not text`);
    }
    return content;
  }

  test('renders the expected files, with _gitignore renamed and .hbs stripped', async () => {
    const vfs = await render({ projectName: 'my-docs' });

    expect(vfs.list()).toEqual([
      '.gitignore',
      'astro.config.mjs',
      'package.json',
      'src/content.config.ts',
      'src/content/docs/index.mdx',
      'tsconfig.json',
    ]);
  });

  test('package.json renders as valid JSON with the project name and scripts', async () => {
    const pkg = JSON.parse(text(await render({ projectName: 'my-docs' }), 'package.json'));

    expect(pkg.name).toBe('my-docs');
    expect(Object.keys(pkg.scripts)).toEqual(['dev', 'build', 'preview']);
    expect(pkg.scripts.dev).toBe('astro dev');
  });

  test('package.json stays valid JSON even for an awkward project name', async () => {
    const pkg = JSON.parse(text(await render({ projectName: 'a"b\\c' }), 'package.json'));

    expect(pkg.name).toBe('a"b\\c');
  });

  test('astro.config.mjs uses the project name and keeps the nav injection marker', async () => {
    const config = text(await render({ projectName: 'my-docs' }), 'astro.config.mjs');

    expect(config).toContain('title: "my-docs",');
    expect(config).toContain('// scaffoldr:inject nav');
  });

  test('content.config.ts is copied unchanged and defines the docs collection', async () => {
    const config = text(await render({ projectName: 'x-y' }), 'src/content.config.ts');

    expect(config).toContain("import { docsLoader } from '@astrojs/starlight/loaders';");
    expect(config).toContain("import { docsSchema } from '@astrojs/starlight/schema';");
    expect(config).toContain('docs: defineCollection({ loader: docsLoader(), schema: docsSchema() })');
  });

  test('the welcome page uses the project name and has valid frontmatter', async () => {
    const page = text(await render({ projectName: 'my-docs' }), 'src/content/docs/index.mdx');

    expect(page.startsWith('---\ntitle: "my-docs"\n')).toBe(true);
    expect(page).toContain('Welcome to **my-docs**.');
    expect(page).not.toContain('{{');
  });

  test('the welcome page title stays a valid quoted string for an awkward project name', async () => {
    const page = text(await render({ projectName: 'a"b' }), 'src/content/docs/index.mdx');
    const titleLine = page.split('\n')[1] ?? '';

    expect(JSON.parse(titleLine.replace('title: ', ''))).toBe('a"b');
  });

  test('.gitignore ignores node_modules, dist and .astro', async () => {
    const lines = text(await render({ projectName: 'x-y' }), '.gitignore').split('\n');

    expect(lines).toEqual(expect.arrayContaining(['node_modules', 'dist', '.astro']));
  });

  test('fails when projectName is missing', async () => {
    await expect(render({})).rejects.toMatchObject({ code: 'INVALID_CONFIG' });
  });
});

describe('blueprint docs', () => {
  test('loadBlueprint("docs") works against the real registry', async () => {
    const { manifest, dir } = await loadBlueprint('docs', { registryRoot });

    expect(manifest.id).toBe('docs');
    expect(manifest.name).toBe('Documentation Site');
    expect(path.basename(dir)).toBe('docs');
  });

  test('uses the astro-starlight layer, which exists in the registry', async () => {
    const { manifest } = await loadBlueprint('docs', { registryRoot });

    expect(manifest.layer).toBe('astro-starlight');
    expect((await loadLayer(manifest.layer, { registryRoot })).manifest.id).toBe('astro-starlight');
  });

  test('has no default modules and no slots', async () => {
    const { manifest } = await loadBlueprint('docs', { registryRoot });

    expect(manifest.defaults).toEqual([]);
    expect(manifest.slots).toEqual({});
  });

  test('asks one question, siteTitle, with the --site-title flag', async () => {
    const { manifest } = await loadBlueprint('docs', { registryRoot });

    expect(manifest.questions).toEqual([
      { id: 'siteTitle', type: 'text', message: 'Site title?', flag: '--site-title' },
    ]);
  });

  test('its guide renders under guides/, where the layer sidebar looks, with the site title', async () => {
    const { dir } = await loadBlueprint('docs', { registryRoot });
    const vfs = new VFS();
    await renderDirectory(path.join(dir, 'files'), { siteTitle: 'My Docs' }, 'docs', vfs);

    expect(vfs.list()).toEqual(['src/content/docs/guides/getting-started.mdx']);
    const page = vfs.get('src/content/docs/guides/getting-started.mdx')?.content;
    expect(page).toContain('Welcome to the My Docs documentation.');
    expect(page).not.toContain('{{');
  });

  test('the guide needs siteTitle, so a missing answer fails', async () => {
    const { dir } = await loadBlueprint('docs', { registryRoot });

    await expect(
      renderDirectory(path.join(dir, 'files'), {}, 'docs', new VFS()),
    ).rejects.toMatchObject({ code: 'INVALID_CONFIG' });
  });
});
describe('plan for the docs blueprint, from the real registry', () => {
  test('uses the astro-starlight layer and has no modules', async () => {
    const plan = await buildPlan(
      {
        projectName: 'my-docs',
        targetDir: './my-docs',
        blueprint: 'docs',
        slots: {},
        extraModules: [],
        answers: { siteTitle: 'My Docs' },
        pm: 'npm',
        install: true,
        git: true,
        monorepo: false,
        yes: false,
        dryRun: false,
      },
      { registryRoot },
    );

    expect(plan).toEqual({
      blueprint: 'docs',
      layer: 'astro-starlight',
      modules: [],
      answers: { siteTitle: 'My Docs' },
      monorepo: false,
    });
  });
});
