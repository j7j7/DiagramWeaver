import { test, expect, type Page } from "@playwright/test";
import { EditorPage, DROP_POSITIONS } from "./helpers/editor-page";
import { PALETTE } from "./helpers/palette-items";
import { PerfLogger } from "./helpers/perf-logger";

const save = async (page: Page) =>
  page.keyboard.press(await page.evaluate(() => navigator.userAgent.includes("Mac") ? "Meta+s" : "Control+s"));

async function startDelayedSave(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(window, "showSaveFilePicker", {value: async () => ({
      name: "write.json",
      createWritable: async () => ({
        write: async (text: string) => sessionStorage.setItem("written", text),
        close: () => new Promise<void>(resolve => {
          window.addEventListener("finishWrite", () => resolve(), {once: true});
        }),
      }),
    })});
  });
  await save(page);
  await page.waitForFunction(() => sessionStorage.getItem("written") !== null);
}

test.beforeEach(async ({page}) => {
  await page.addInitScript(() => localStorage.setItem("dw:tutorial:completed:v1", "true"));
});

test("a regular tab named tutorial stays editable and prompts before closing after reload", async ({page}, info) => {
  const editor = new EditorPage(page, new PerfLogger(info.outputDir, "tutorial", {}));
  await editor.gotoEditor();
  await editor.createNewTab();
  await editor.dropViaMobileEvent(PALETTE.roundedRectangle, DROP_POSITIONS.rect1);
  await page.locator(".rounded-t-md").getByText("Diagram 2").dblclick();
  const input = page.getByLabel("Rename Diagram 2");
  await input.fill("tutorial");
  await input.press("Enter");
  await page.getByLabel("Close tutorial").waitFor();
  await page.waitForTimeout(1100);
  await page.reload();
  await page.getByLabel("Close tutorial").click();
  const prompt = page.getByRole("alertdialog");
  await expect(prompt).toBeVisible();
  await prompt.getByRole("button", {name: "Cancel"}).click();
  await page.locator(".rounded-t-md").getByText("tutorial").dblclick();
  await expect(page.getByLabel("Rename tutorial")).toBeVisible();
  await expect(editor.canvas().locator("[data-node-id]")).toHaveCount(1);
});

test("edits during a file write remain unsaved and survive an immediate reload", async ({page}, info) => {
  const editor = new EditorPage(page, new PerfLogger(info.outputDir, "save", {}));
  await editor.gotoEditor();
  await editor.createNewTab();
  await editor.dropViaMobileEvent(PALETTE.roundedRectangle, DROP_POSITIONS.rect1);
  await startDelayedSave(page);
  await editor.dropViaMobileEvent(PALETTE.roundedRectangle, DROP_POSITIONS.rect2);
  await page.evaluate(() => window.dispatchEvent(new Event("finishWrite")));
  await expect(page.getByLabel("Close write")).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("written")!).nodes)).toHaveLength(1);
  await expect(page.locator(".rounded-t-md").filter({hasText: "write"})).toContainText("●");
  page.on("dialog", dialog => dialog.accept());
  await page.reload();
  await expect(editor.canvas().locator("[data-node-id]")).toHaveCount(2);
  await page.getByLabel("Close write").click();
  await expect(page.getByRole("alertdialog")).toBeVisible();
});

test("a failed write with a blocked backup does not dismiss Save and Close", async ({page}, info) => {
  const editor = new EditorPage(page, new PerfLogger(info.outputDir, "failure", {}));
  await editor.gotoEditor();
  await editor.createNewTab();
  await editor.dropViaMobileEvent(PALETTE.roundedRectangle, DROP_POSITIONS.rect1);
  await page.evaluate(() => {
    Object.defineProperty(window, "showSaveFilePicker", {value: async () => ({
      createWritable: async () => ({ write: async () => { throw new Error("Disk full"); } }),
    })});
    document.addEventListener("click", event => {
      if (event.target instanceof HTMLAnchorElement && event.target.download) {
        event.preventDefault();
        sessionStorage.setItem("blocked", "1");
      }
    }, true);
  });
  await page.getByLabel("Close Diagram 2").click();
  const prompt = page.getByRole("alertdialog");
  page.once("dialog", dialog => dialog.accept());
  await prompt.getByRole("button", {name: "Save", exact: true}).click();
  await page.waitForFunction(() => sessionStorage.getItem("blocked") === "1");
  await expect(prompt).toBeVisible();
  await prompt.getByRole("button", {name: "Cancel"}).click();
  await expect(page.locator(".rounded-t-md").filter({hasText: "Diagram 2"})).toContainText("●");
  await expect(editor.canvas().locator("[data-node-id]")).toHaveCount(1);
});

test("submitting unchanged JSON retains alignment guides", async ({page}) => {
  const guides = [{ id: "guide1", orientation: "vertical", position: 120 }];
  await page.addInitScript(guides => {
    const diagramData = {
      nodes: [{id: "n", type: "generic.object.rectangle", label: "Test", x: 80, y: 80}],
      connections: [], groupings: [], canvasGuideLines: guides,
    };
    localStorage.setItem("dw:tabs", JSON.stringify([{
      id: "guideTest", name: "Guides", diagramData, selectedItemIds: [], jsonPanelOpen: true,
      canvasTransform: { x: 0, y: 0, k: 1 },
    }]));
    Object.defineProperty(window, "showSaveFilePicker", {value: async () => ({
      createWritable: async () => ({
        write: async (text: string) => sessionStorage.setItem("submitted", text),
        close: async () => {},
      }),
    })});
  }, guides);
  await page.goto("/");
  await page.getByTitle("Apply JSON changes to canvas").click();
  await page.waitForTimeout(700);
  await save(page);
  await page.waitForFunction(() => sessionStorage.getItem("submitted") !== null);
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("submitted")!).canvasGuideLines)).toEqual(guides);
});

test("adding a slide during a save keeps the presentation marked as modified", async ({page}, info) => {
  const editor = new EditorPage(page, new PerfLogger(info.outputDir, "slides", {}));
  await editor.gotoEditor();
  await page.getByRole("button", { name: "Duplicate slide", exact: true }).waitFor();
  await startDelayedSave(page);
  await page.getByRole("button", { name: "Duplicate slide", exact: true }).click();
  await expect(page.getByTitle("Slide 2", { exact: true })).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("finishWrite")));
  await expect(page.getByLabel("Close write")).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem("written")!).presentations.d[0].s)).toHaveLength(1);
  await expect(page.locator(".rounded-t-md").filter({hasText: "write"})).toContainText("●");
});

test("cancelling a download-only save keeps the tab open and modified", async ({ page }, info) => {
  const editor = new EditorPage(page, new PerfLogger(info.outputDir, "cancel", {}));
  await editor.gotoEditor();
  await editor.createNewTab();
  await editor.dropViaMobileEvent(PALETTE.roundedRectangle, DROP_POSITIONS.rect1);
  await page.evaluate(() => {
    Reflect.deleteProperty(window, "showSaveFilePicker");
    document.addEventListener("click", event => {
      if (event.target instanceof HTMLAnchorElement && event.target.download) event.preventDefault();
    }, true);
  });
  await page.getByLabel("Close Diagram 2").click();
  const prompt = page.getByRole("alertdialog");
  await prompt.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Download cancelled").first()).toBeAttached();
  await expect(prompt).toBeVisible();
  await prompt.getByRole("button", {name: "Cancel"}).click();
  await expect(page.locator(".rounded-t-md").filter({hasText: "Diagram 2"})).toContainText("●");
});

test.describe("blocked downloads", () => {
  test.use({ acceptDownloads: false });
  test("an accepted click followed by a blocked download leaves Save and Close recoverable", async ({ page }, info) => {
    const editor = new EditorPage(page, new PerfLogger(info.outputDir, "blocked", {}));
    await editor.gotoEditor();
    await editor.createNewTab();
    await editor.dropViaMobileEvent(PALETTE.roundedRectangle, DROP_POSITIONS.rect1);
    await page.evaluate(() => Reflect.deleteProperty(window, "showSaveFilePicker"));
    await page.getByLabel("Close Diagram 2").click();
    const download = page.waitForEvent("download");
    await page.getByRole("alertdialog").getByRole("button", { name: "Save", exact: true }).click();
    expect(await (await download).failure()).toBeTruthy();
    await page.getByRole("button", { name: "Keep editing" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(page.locator(".rounded-t-md").filter({hasText: "Diagram 2"})).toContainText("●");
    await expect(editor.canvas().locator("[data-node-id]")).toHaveCount(1);
    await page.getByLabel("Close Diagram 2").click();
    await expect(page.getByRole("alertdialog")).toContainText("Unsaved Changes");
  });
});

test("switching tabs while a pan is pending leaves each diagram's nodes in its own tab", async ({ page }) => {
  await page.addInitScript(() => {
    const node = { id: "original", type: "generic.object.rectangle", x: 50, y: 40, label: "Original" };
    localStorage.setItem("dw:tabs", JSON.stringify(["Original", "Blank"].map((id, index) => ({
      id, name: id, diagramData: {nodes: index ? [] : [node], connections: []},
      selectedItemIds: [], canvasTransform: {x: 0, y: 0, k: 1},
    }))));
  });
  await page.goto("/");
  const canvas = page.getByTestId("editor-canvas");
  await expect(canvas.locator('[data-node-id="original"]')).toHaveCount(1);
  await page.waitForTimeout(900);
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + 75, box.y + 100);
  await page.mouse.down({button: "right"});
  await page.mouse.move(box.x + 125, box.y + 100, {steps: 4});
  await page.mouse.up({button: "right"});
  await page.waitForTimeout(285);
  await page.locator(".rounded-t-md").getByText("Blank").click();
  await expect(canvas.locator("[data-node-id]")).toHaveCount(0);
  await page.waitForTimeout(650);
  await page.locator(".rounded-t-md").getByText("Original").click();
  await expect(canvas.locator('[data-node-id="original"]')).toHaveCount(1, {timeout: 2500});
});

for (const action of ["Duplicate slide", "Add blank slide after current"]) {
  test(`${action} prompts before closing a previously saved diagram`, async ({page}, info) => {
    const editor = new EditorPage(page, new PerfLogger(info.outputDir, "slides", {}));
    await editor.gotoEditor();
    await editor.createNewTab();
    await editor.dropViaMobileEvent(PALETTE.roundedRectangle, DROP_POSITIONS.rect1);
    await page.waitForTimeout(750);
    await startDelayedSave(page);
    await page.evaluate(() => window.dispatchEvent(new Event("finishWrite")));
    await expect(page.getByLabel("Close write")).toBeVisible();
    await expect(page.locator(".rounded-t-md").filter({hasText: "write"})).not.toContainText("●");
    await page.getByRole("button", {name: action, exact: true}).click();
    await expect(page.getByTitle("Slide 2", {exact: true})).toBeVisible();
    await page.getByLabel("Close write").click();
    await expect(page.getByRole("alertdialog")).toBeVisible({timeout: 2500});
  });
}

test("the untouched initial tab closes without a save prompt", async ({page}, info) => {
  const editor = new EditorPage(page, new PerfLogger(info.outputDir, "clean", {}));
  await editor.gotoEditor();
  await page.waitForTimeout(900);
  await editor.createNewTab();
  await page.getByLabel("Close Diagram 1").click();
  await expect(page.getByLabel("Close Diagram 1")).toHaveCount(0, {timeout: 2500});
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
});

test("a slide drag marks a saved deck dirty and undoes as one edit", async ({ page }, info) => {
  const editor = new EditorPage(page, new PerfLogger(info.outputDir, "reorder", {}));
  await editor.gotoEditor();
  await editor.createNewTab();
  const duplicate = page.getByRole("button", { name: "Duplicate slide", exact: true });
  const second = page.getByTitle("Slide 2", { exact: true });
  const third = page.getByTitle("Slide 3", { exact: true });
  await duplicate.click();
  await expect(second).toBeVisible();
  await duplicate.click();
  await expect(third).toBeVisible();
  await startDelayedSave(page);
  await page.evaluate(() => window.dispatchEvent(new Event("finishWrite")));
  await expect(page.getByLabel("Close write")).toBeVisible();
  const tab = page.locator(".rounded-t-md").filter({hasText: "write"});
  await expect(tab).not.toContainText("●");
  await third.dragTo(second, {sourcePosition: {x: 10, y: 94}, targetPosition: {x: 12, y: 90}});
  await expect(third).toContainText("#2", {timeout: 3500});
  await expect(tab).toContainText("●");
  await page.waitForTimeout(600);
  await page.keyboard.press(await page.evaluate(() => navigator.userAgent.includes("Mac") ? "Meta+z" : "Control+z"));
  await expect(third).toContainText("#3", {timeout: 3500});
});
