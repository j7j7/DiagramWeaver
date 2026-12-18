import { expect, test } from '@playwright/test';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';

test('maintenance only replaces and removes registered SVG files in the icon folder', async ({}, testInfo) => {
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

  const password = randomUUID();
  const child = spawn(process.execPath, [script], {
    cwd: root,
    env: { NODE_ENV: 'test', MAINTENANCE_PASSWORD: password, MAINTENANCE_PORT: '0' },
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
