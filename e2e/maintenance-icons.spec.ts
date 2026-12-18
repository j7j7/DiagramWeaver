import { expect, test } from '@playwright/test';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';

test('maintenance restricts SVG changes to registered icons and keeps the catalog in sync on failure', async ({}, testInfo) => {
  // Run the actual server with a disposable catalog and an isolated environment.
  const root = testInfo.outputPath('maintenance');
  const script = join(root, 'scripts/maintenance-server.mjs');
  const catalog = join(root, 'public/resources/resource-generic.json');
  const icons = join(root, 'public/resources/generic/llm');
  mkdirSync(dirname(script), { recursive: true });
  mkdirSync(icons, { recursive: true });
  copyFileSync('scripts/maintenance-server.mjs', script);
  cpSync(dirname(require.resolve('dotenv/package.json')), join(root, 'node_modules/dotenv'), { recursive: true });
  writeFileSync(catalog, JSON.stringify({ categories: {}, totalResources: 0 }));

  // Inject a deterministic commit failure in this child only, even when running as root.
  const preload = join(root, 'catalog-failure.cjs');
  const failCommit = join(root, 'fail-commit');
  writeFileSync(preload, `
    const fs = require('node:fs');
    const rename = fs.renameSync;
    fs.renameSync = (from, to) => {
      if (to.endsWith('resource-generic.json') && fs.existsSync('fail-commit')) throw Error('Catalog commit failed');
      return rename(from, to);
    };
    const write = fs.writeFileSync;
    fs.writeFileSync = (file, ...args) => {
      if (typeof file === 'number' && fs.existsSync('fail-svg')) {
        fs.writeSync(file, '<svg>');
        throw Error('SVG write failed');
      }
      return write(file, ...args);
    };
    require('node:module').syncBuiltinESMExports();
  `);
  const password = randomUUID();
  const child = spawn(process.execPath, ['--require', preload, script], {
    cwd: root,
    env: { NODE_ENV: 'test', MAINTENANCE_PASSWORD: password, MAINTENANCE_PORT: '0', OLLAMA_URL: 'http://127.0.0.1:0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  try {
    const output = createInterface({ input: child.stdout });
    let origin = '';
    for await (const line of output) {
      if (line.includes('maintenance API listening on')) {
        origin = line.split(' ').pop()!;
        break;
      }
    }
    expect(origin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    let token = '';
    const request = (endpoint: string, body: object) => fetch(origin + '/api/maintenance/' + endpoint, {
      method: endpoint === 'icons' ? 'DELETE' : 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    token = (await (await request('auth', { password })).json()).token;
    const icon = { name: 'Cloud', svg: '<svg><rect/></svg>' };
    const fileName = 'cloud.svg';
    const path = join(icons, fileName);
    expect((await request('confirm-icon', icon)).status).toBe(200);
    expect((await request('confirm-icon', icon)).status).toBe(409);
    const replacement = { ...icon, svg: '<svg><circle/></svg>', replace: true, replaceFileName: fileName };
    expect((await request('confirm-icon', replacement)).status).toBe(200);
    expect(readFileSync(path, 'utf8')).toContain('<circle/>');
    expect(JSON.parse(readFileSync(catalog, 'utf8')).totalResources).toBe(1);

    // A renamed icon keeps its original filename. A conflicting slug must not create a stray file.
    expect((await request('confirm-icon', { ...replacement, name: 'Rain' })).status).toBe(200);
    expect((await request('generate-icon', { name: 'RAIN!', description: 'Rain cloud' })).status).toBe(409);
    expect((await request('confirm-icon', { ...icon, name: 'RAIN!' })).status).toBe(409);
    expect(existsSync(join(icons, 'rain.svg'))).toBe(false);
    expect((await request('confirm-icon', { ...icon, name: 'Sun' })).status).toBe(200);
    const before = readFileSync(catalog, 'utf8');
    const original = readFileSync(path, 'utf8');
    expect((await request('confirm-icon', { ...replacement, name: 'Sun', svg: icon.svg })).status).toBe(409);
    expect(readFileSync(path, 'utf8')).toBe(original);
    expect(readFileSync(catalog, 'utf8')).toBe(before);

    const newIcon = { ...icon, name: 'Snow' };
    const failSvg = join(root, 'fail-svg');
    writeFileSync(failSvg, '');
    expect((await request('confirm-icon', newIcon)).status).toBe(500);
    expect((await request('confirm-icon', { ...replacement, svg: icon.svg })).status).toBe(500);
    expect(readFileSync(path, 'utf8')).toBe(original);
    expect(existsSync(join(icons, 'snow.svg'))).toBe(false);
    expect(readFileSync(catalog, 'utf8')).toBe(before);
    unlinkSync(failSvg);

    writeFileSync(failCommit, '');
    expect((await request('confirm-icon', newIcon)).status).toBe(500);
    expect((await request('confirm-icon', { ...replacement, svg: icon.svg })).status).toBe(500);
    expect((await request('icons', { fileName })).status).toBe(500);
    expect(readFileSync(path, 'utf8')).toBe(original);
    expect(readFileSync(catalog, 'utf8')).toBe(before);
    expect(readdirSync(icons).sort()).toEqual(['cloud.svg', 'sun.svg']);
    expect(readdirSync(dirname(catalog)).sort()).toEqual(['generic', 'resource-generic.json']);
    unlinkSync(failCommit);
    expect((await request('confirm-icon', newIcon)).status).toBe(200);
    for (const file of ['sun.svg', 'snow.svg']) {
      expect((await request('icons', { fileName: file })).status).toBe(200);
    }

    const other = join(icons, 'unlisted.svg');
    writeFileSync(other, 'untouched');
    for (const name of ['unlisted.svg', 'other/cloud.svg', 'other\\cloud.svg', 'cloud.png']) {
      expect((await request('confirm-icon', { ...replacement, replaceFileName: name })).status).toBe(400);
      expect((await request('icons', { fileName: name })).status).toBe(400);
    }
    expect((await request('icons', { fileName })).status).toBe(200);
    expect(existsSync(path)).toBe(false);
    expect(JSON.parse(readFileSync(catalog, 'utf8')).totalResources).toBe(0);
    if (process.platform !== 'win32') {
      symlinkSync(other, path);
      expect((await request('confirm-icon', icon)).status).toBe(400);
    }
    expect(readFileSync(other, 'utf8')).toBe('untouched');
  } finally {
    child.kill();
  }
});
