import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { parseDiagramJsonSync } from '@/lib/diagram-json-import';
import { assertImportJsonSize, IMPORT_MAX_JSON_BYTES, readImportJsonResponse } from '@/lib/import-json-limits';
import { fetchRemoteJson, validateAndConvertJson } from '@/lib/viewer-utils';

test('editor and viewer reject malformed imports before applying empty defaults', () => {
  for (const parse of [parseDiagramJsonSync, validateAndConvertJson]) {
    for (const input of [null, false, 0, 'text', [], { nodes: false }, { connections: null }, { zones: {} },
      { nodes: [], groupings: '' }, { zones: [null] }, { zones: [{ children: false }] }]) {
      expect(() => parse(input)).toThrow(/Invalid diagram format/);
    }
    for (const input of [{}, { nodes: [] }, { connections: [] }, { zones: [] }]) {
      expect(parse(input)).toMatchObject({ nodes: [], connections: [] });
    }
    const legacy = JSON.parse(readFileSync('public/examples/example2.json', 'utf8'));
    expect(parse(legacy).nodes).toHaveLength(11);
    const flat = {
      nodes: [{ id: 'a', type: 'generic.object.rectangle', label: 'A', x: 2, y: 3 }],
      zones: [{ id: 'z', children: ['a'], x: 10, y: 20 }],
    };
    expect(parse(flat).nodes[0]).toMatchObject({ id: 'a', x: 12, y: 23 });
  }
});

test('the JSON byte cap accepts the exact limit and preserves UTF-8 split across chunks', async () => {
  expect(() => assertImportJsonSize(IMPORT_MAX_JSON_BYTES)).not.toThrow();
  expect(() => assertImportJsonSize(IMPORT_MAX_JSON_BYTES + 1)).toThrow(/5MB/);
  const bytes = new TextEncoder().encode('"🦄"');
  const response = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, 3));
      controller.enqueue(bytes.slice(3));
      controller.enqueue(new Uint8Array(IMPORT_MAX_JSON_BYTES - bytes.length).fill(32));
      controller.close();
    },
  }));
  expect(JSON.parse(await readImportJsonResponse(response))).toBe('🦄');
});

test('remote imports cancel oversized responses before consuming the rest of the stream', async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const length of [String(IMPORT_MAX_JSON_BYTES + 1), null, '1']) {
      let pulls = 0;
      let cancelled = false;
      const headers = new Headers({ 'Content-Type': 'application/json' });
      if (length) headers.set('Content-Length', length);
      globalThis.fetch = async () => new Response(new ReadableStream({
        pull(controller) {
          pulls++;
          if (pulls > 2) return controller.close();
          controller.enqueue(new Uint8Array(pulls === 1 ? IMPORT_MAX_JSON_BYTES : 1));
        },
        cancel() { cancelled = true; },
      }, { highWaterMark: 0 }), { headers });
      await expect(fetchRemoteJson('https://example.org/diagram.json')).rejects.toThrow(/5MB/);
      expect(cancelled).toBe(true);
      expect(pulls).toBe(Number(length) > IMPORT_MAX_JSON_BYTES ? 0 : 2);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('viewer rejects oversized local JSON before starting a file read', async ({ page }) => {
  await page.goto('/viewer/?file=');
  await expect(page.getByText('Open diagram JSON', { exact: true })).toBeVisible();
  await page.evaluate(() => {
    const read = FileReader.prototype.readAsText;
    FileReader.prototype.readAsText = function (file, encoding) {
      sessionStorage.setItem('fileReadStarted', 'yes');
      read.call(this, file, encoding);
    };
  });
  const input = page.locator('input[type=file]');
  await input.setInputFiles({ name: 'oversized.json', mimeType: 'application/json', buffer: Buffer.alloc(IMPORT_MAX_JSON_BYTES + 1) });
  await expect(page.getByText(/JSON size exceeds maximum import limit/)).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('fileReadStarted'))).toBeNull();
  await input.setInputFiles({ name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('null') });
  await expect(page.getByText(/Invalid diagram format/)).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('fileReadStarted'))).toBe('yes');
});

test('editor rejects oversized files before reading, then opens a valid compact presentation', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('dw:tutorial:completed:v1', 'true'));
  await page.goto('/');
  await page.getByLabel('Close Diagram 1').waitFor();
  await page.evaluate(() => {
    const read = FileReader.prototype.readAsText;
    FileReader.prototype.readAsText = function (file, encoding) {
      sessionStorage.setItem('fileReadStarted', 'yes');
      read.call(this, file, encoding);
    };
  });
  const input = page.locator('input[type=file][accept^=".json"]').first();
  await input.setInputFiles({ name: 'huge.json', mimeType: 'application/json', buffer: Buffer.alloc(IMPORT_MAX_JSON_BYTES + 1) });
  await expect(page.getByText(/JSON size exceeds maximum import limit/).first()).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('fileReadStarted'))).toBeNull();
  const diagram = {
    nodes: [{id: 'base', type: 'generic.object.rectangle', x: 100, y: 100, label: 'Hello'}],
    connections: [], presentations: {v: 2, d: [{s: [{t: 'First'}, {t: 'Second', r: {n: ['base']}}]}]},
  };
  await input.setInputFiles({ name: 'valid.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(diagram)) });
  await expect(page.getByLabel('Close valid')).toBeVisible();
  await page.getByTitle('Second', { exact: true }).click();
  await expect(page.getByTestId('editor-canvas').locator('[data-node-id="base"]')).toHaveCount(1);
  expect(await page.evaluate(() => sessionStorage.getItem('fileReadStarted'))).toBe('yes');
});
