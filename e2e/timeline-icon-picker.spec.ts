import { expect, test } from "@playwright/test";
import { EditorPage } from "./helpers/editor-page";
import { PerfLogger } from "./helpers/perf-logger";

test("paging through icons keeps the segment order and reopens on the selected icon", async ({ page }, testInfo) => {
  const editor = new EditorPage(page, new PerfLogger(testInfo.outputDir, "icon-pages", {}));
  await editor.gotoEditor();
  await page.getByRole("button", { name: "Skip tutorial" }).waitFor({ timeout: 5000 }).catch(() => {});
  await editor.dismissTutorialOverlay();
  await editor.createNewTab();
  await editor.dropViaMobileEvent({
    type: "generic.object.history-timeline", label: "History timeline",
    provider: "generic", category: "object", file: "history-timeline.png",
  }, { x: 825, y: 250 });

  const openChartData = async () => {
    await editor.canvas().getByText("2025", { exact: true }).click({ button: "right", force: true });
    await page.getByText("Chart data", { exact: true }).first().click();
  };
  await openChartData();
  const trigger = page.getByRole("button", { name: "Segment 1 icon", exact: true });
  const picker = page.getByRole("group", { name: "Segment 1 icons", exact: true });
  const iconButton = (name: string) => picker.getByRole("button", { name, exact: true });
  const titles = page.getByPlaceholder("Title", { exact: true });
  await trigger.click();
  await expect(iconButton("Previous icon page")).toBeDisabled();
  await expect(iconButton("Route")).toBeVisible();
  await iconButton("Next icon page").click();
  await expect(iconButton("Route")).toHaveCount(0);
  await expect(iconButton("Checkered flag")).toBeVisible();
  await iconButton("Previous icon page").click();
  await expect(iconButton("Route")).toBeVisible();
  await iconButton("Next icon page").click();
  await iconButton("Checkered flag").click();
  await expect(titles.nth(0)).toHaveValue("2025");
  await expect(titles.nth(1)).toHaveValue("2026");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(editor.canvas().locator(".lucide-flag-checkered")).toHaveCount(2);
  await openChartData();
  await trigger.click();
  await expect(iconButton("Checkered flag")).toHaveAttribute("aria-pressed", "true");
  await iconButton("None").click();
  await expect(editor.canvas().locator(".lucide-flag-checkered")).toHaveCount(0);
  await page.getByRole("button", { name: "Move segment down" }).first().click();
  await expect(titles.nth(0)).toHaveValue("2026");
  await expect(titles.nth(1)).toHaveValue("2025");
});
