import { expect, test } from "@playwright/test";
import { EditorPage } from "./helpers/editor-page";
import { PerfLogger } from "./helpers/perf-logger";

test("resource tiles keep their positions as virtual rows enter and leave the panel", async ({ page }, testInfo) => {
  const editor = new EditorPage(page, new PerfLogger(testInfo.outputDir, "scroll", {}));
  await editor.gotoEditor();
  const panel = page.locator(".dw-resource-browser-scroll");
  const first = panel.locator('[data-dw-recording-action="pie-chart"]');
  await expect(first).toBeVisible();

  for (const mode of ["normal", "compact"]) {
    if (mode === "compact") await page.getByTitle("Switch to compact view").click();
    // Exercise both sides of a column breakpoint and fractional compact tile widths.
    for (const width of [318, 340]) {
      const result = await panel.evaluate(async (root, width) => {
        const settle = () => new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        root.style.width = width + "px";
        root.scrollTop = 0;
        await settle();
        await settle();
        const heights = new Set<number>();
        const seen = new Map<string, { x: number; y: number }>();
        let maxShift = 0;
        let comparisons = 0;
        const steps = Array.from({ length: 16 }, (_, i) => i * 55);
        for (const offset of [...steps, ...steps.slice().reverse()]) {
          root.scrollTop = offset;
          await settle();
          heights.add(root.scrollHeight);
          const viewport = root.getBoundingClientRect();
          for (const tile of root.querySelectorAll<HTMLElement>("[data-dw-recording-action]")) {
            const rect = tile.getBoundingClientRect();
            if (rect.bottom <= viewport.top || rect.top >= viewport.bottom) continue;
            const key = tile.dataset.dwRecordingAction!;
            const x = rect.left - viewport.left;
            const y = rect.top - viewport.top + root.scrollTop;
            const prev = seen.get(key);
            if (prev) {
              comparisons++;
              maxShift = Math.max(maxShift, Math.abs(prev.x - x), Math.abs(prev.y - y));
            }
            seen.set(key, { x, y });
          }
        }
        return { maxShift, comparisons, heights: [...heights] };
      }, width);
      expect(result.comparisons).toBeGreaterThan(0);
      expect(result.heights, mode + " at " + width).toHaveLength(1);
      expect(result.maxShift, mode + " at " + width).toBeLessThan(1);
      await expect(first).toBeVisible();
    }
  }
});
