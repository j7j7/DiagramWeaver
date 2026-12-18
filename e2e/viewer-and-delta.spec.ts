import { expect, test } from '@playwright/test';
import { applyDiagramDelta, computeDiagramDelta } from '@/lib/presentation-delta';
import type { DiagramData, DiagramDeltaOperation } from '@/lib/types';
import { encodeViewerJson } from '@/lib/viewer-url';
import { decodeJsonParam, loadViewerData, parseViewerParams } from '@/lib/viewer-utils';

const base: DiagramData = { nodes: [], connections: [], globalProperties: { label: 'Before' } };

test('viewer links retain Unicode, mixed scripts and long strings through the full inline loader', async () => {
  const diagram = { ...base, globalProperties: { label: '香港 🚀 Café'.repeat(2000) } };
  const json = JSON.stringify(diagram);
  const { encoded, jsonSize } = encodeViewerJson(json);
  expect(jsonSize).toBe(Buffer.byteLength(json, 'utf8'));
  const params = parseViewerParams(new URLSearchParams('json=' + encodeURIComponent(encoded)));
  const loaded = await loadViewerData(params);
  expect(loaded.diagramData.globalProperties).toEqual(diagram.globalProperties);
});

test('viewer keeps ASCII, original Latin-1 and URL-safe links readable', () => {
  expect(encodeViewerJson(JSON.stringify(base)).encoded).toBe(btoa(JSON.stringify(base)));
  for (const label of ['Café', 'Ã©', 'ÿÿÿ + /']) {
    const json = JSON.stringify({ label });
    expect(decodeJsonParam(btoa(json))).toEqual({ label });
    expect(decodeJsonParam(Buffer.from(json, 'latin1').toString('base64url'))).toEqual({ label });
  }
  expect(() => decodeJsonParam('!')).toThrow(/Failed to decode/);
});

test('imported slide changes stay within ordinary diagram fields and valid array positions', () => {
  const operations: DiagramDeltaOperation[] = [
    { op: 'add', path: '/globalProperties/constructor', value: 'ignored' },
    { op: 'replace', path: '/nodes/length', value: 10 },
    { op: 'add', path: '/nodes/9', value: {} },
    { op: 'remove', path: '/nodes/length' },
    { op: 'replace', path: '/globalProperties/label', value: 'After' },
  ];
  const result = applyDiagramDelta(base, { version: '1.0', compressed: true, operations });
  expect(result).toEqual({ ...base, globalProperties: { label: 'After' } });
  expect(base.globalProperties?.label).toBe('Before');
});

test('escaped and reserved user-defined names survive generated slide changes', () => {
  for (const key of ['a/b~c', 'constructor', 'prototype', 'toString']) {
    const changed = { ...base, globalProperties: { ...base.globalProperties, [key]: 'After' } };
    expect(applyDiagramDelta(base, computeDiagramDelta(base, changed))).toEqual(changed);
    expect(applyDiagramDelta(changed, computeDiagramDelta(changed, base))).toEqual(base);
  }
});

test('the editor opens a Unicode diagram in the read-only viewer', async ({ page }) => {
  const label = '香港 🚀 Café';
  await page.addInitScript((label) => {
    localStorage.setItem('dw:tutorial:completed:v1', 'true');
    const diagramData = {
      nodes: [{ id: 'unicode', type: 'generic.object.rectangle', label, x: 80, y: 80 }],
      connections: [], groupings: [],
    };
    localStorage.setItem('dw:tabs', JSON.stringify([{
      id: 'share', name: 'Share', diagramData, selectedItemIds: [], canvasTransform: { x: 0, y: 0, k: 1 },
    }]));
  }, label);
  await page.goto('/');
  await expect(page.getByLabel('Close Share')).toBeVisible();
  await page.getByRole('menuitem', { name: 'File', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Copy Viewer URL' }).click();
  const popup = page.waitForEvent('popup');
  await page.getByTitle('Open in new tab', { exact: true }).click();
  const viewer = await popup;
  await expect(viewer.locator('[data-node-id="unicode"]')).toContainText(label);
  await viewer.close();
});
