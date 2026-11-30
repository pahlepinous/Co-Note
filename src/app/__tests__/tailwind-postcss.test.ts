import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import postcss, { type AcceptedPlugin } from 'postcss';
import { describe, expect, it } from 'vitest';

const ROOT_DIR = path.resolve(__dirname, '../../..');

async function loadProjectPostcssPlugins(): Promise<AcceptedPlugin[]> {
  const mjsPath = path.join(ROOT_DIR, 'postcss.config.mjs');
  const jsPath = path.join(ROOT_DIR, 'postcss.config.js');
  const configPath = existsSync(mjsPath) ? mjsPath : existsSync(jsPath) ? jsPath : null;
  if (!configPath) return [];

  const mod = await import(pathToFileURL(configPath).href);
  const pluginsObj = (mod.default?.plugins ?? {}) as Record<string, Record<string, unknown>>;
  const req = createRequire(path.join(ROOT_DIR, 'package.json'));

  const plugins: AcceptedPlugin[] = [];
  for (const [name, opts] of Object.entries(pluginsObj)) {
    const loaded = req(name);
    const factory = loaded.default ?? loaded;
    plugins.push(typeof factory === 'function' ? factory(opts) : factory);
  }
  return plugins;
}

describe('Tailwind CSS PostCSS compilation', () => {
  it('compiles src/app/globals.css into Tailwind utility classes using project postcss config', async () => {
    const globalsPath = path.join(ROOT_DIR, 'src/app/globals.css');
    const globalsCss = readFileSync(globalsPath, 'utf8');
    const plugins = await loadProjectPostcssPlugins();

    const result = await postcss(plugins).process(globalsCss, { from: globalsPath });

    expect(result.css).not.toContain('@import "tailwindcss";');
    expect(result.css).toContain('.min-h-screen');
    expect(result.css).toContain('.bg-slate-50');
  });
});
