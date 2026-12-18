import { expect, test, type Page } from "@playwright/test";
import { EditorPage, DROP_POSITIONS } from "./helpers/editor-page";
import { PALETTE } from "./helpers/palette-items";
import { PerfLogger } from "./helpers/perf-logger";

async function slideCommand(page: Page, command: "Copy Slide" | "Paste Slide") {
  await page.getByRole("menuitem", { name: "Edit", exact: true }).click();
  await page.getByRole("menuitem", { name: command, exact: true }).click();
}

test("paste uses the latest slide copied in another window without system clipboard access", async ({ context, page }, info) => {
  await context.addInitScript(() => {
    localStorage.setItem("dw:tutorial:completed:v1", "true");
    Object.defineProperty(navigator, "clipboard", { value: undefined });
  });
  const other = await context.newPage();
  const logger = new PerfLogger(info.outputDir, "clipboard", {});
  const first = new EditorPage(page, logger);
  const second = new EditorPage(other, logger);
  await first.gotoEditor();
  await second.gotoEditor();
  const clipboardCount = () => page.evaluate(() => JSON.parse(localStorage.getItem("dw:clipboard:slide") ?? "null")?.diagram.nodes.length);
  await first.dropViaMobileEvent(PALETTE.roundedRectangle, DROP_POSITIONS.rect1);
  await slideCommand(page, "Copy Slide");
  await expect.poll(clipboardCount).toBe(1);
  await second.dropViaMobileEvent(PALETTE.roundedRectangle, DROP_POSITIONS.rect1);
  await second.dropViaMobileEvent(PALETTE.roundedRectangle, DROP_POSITIONS.rect2);
  await slideCommand(other, "Copy Slide");
  await expect.poll(clipboardCount).toBe(2);
  await slideCommand(page, "Paste Slide");
  await expect.poll(() => first.getNodeIds(), { timeout: 3000 }).toEqual(await second.getNodeIds());
});
