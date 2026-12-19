import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { createPresentationPrimarySlide } from "@/lib/presentation-primary-slide";

test("switching tabs while legacy slides load restores the active tab and keeps the other deck", async ({ page }) => {
  const diagrams = ["Alpha", "Beta"];
  const tabs = diagrams.map((id) => {
    const diagramData = { nodes: [], connections: [], groupings: [] };
    return {
      id, name: id, diagramData, hasUnsavedPresentations: id === "Beta", history: [JSON.stringify(diagramData)], historyIndex: 0,
      selectedItem: null, selectedItemIds: [], isConnectMode: false, jsonPanelOpen: false,
      canvasTransform: { x: 0, y: 0, k: 1 },
    };
  });
  const presentations = Object.fromEntries(diagrams.map((id) => {
    const slide = { ...createPresentationPrimarySlide(id), title: `${id} slides` };
    return [id, {
      decks: [{ id, name: id, slides: [slide], createdAt: 1, updatedAt: 1 }],
      activeDeckId: id, activeSlideId: slide.id,
    }];
  }));

  await page.addInitScript(({ tabs, presentations }) => {
    localStorage.setItem("dw:tutorial:completed:v1", "true");
    localStorage.setItem("dw:tabs", JSON.stringify(tabs));
    localStorage.setItem("dw:activeTabId", tabs[0].id);
    localStorage.setItem("dw:presentation:decks-by-tab", JSON.stringify(presentations));

    // Hold the legacy database open callback until the test has switched tabs.
    const open = indexedDB.open.bind(indexedDB);
    indexedDB.open = (name, version) => {
      const request = open(name, version);
      if (name === "DiagramWeaverPresentations") {
        request.addEventListener("success", (event) => {
          event.stopImmediatePropagation();
          sessionStorage.setItem("waitingForSlides", "true");
          window.addEventListener("resumeSlides", () => request.dispatchEvent(new Event("success")), { once: true });
        }, { once: true });
      }
      return request;
    };
  }, { tabs, presentations });

  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => sessionStorage.getItem("waitingForSlides") === "true");
  const tab = (name: string) => page.locator(".rounded-t-md.cursor-pointer").filter({ hasText: name });
  await tab("Beta").click();
  await expect(tab("Beta")).toHaveClass(/bg-background/);
  // Neither direct Save nor closing a tab may act on an empty placeholder deck.
  await page.evaluate(() => {
    Object.defineProperty(window, "showSaveFilePicker", {
      configurable: true, value: async () => { sessionStorage.setItem("earlySave", "yes"); },
    });
  });
  await page.keyboard.press(await page.evaluate(() => navigator.userAgent.includes("Mac") ? "Meta+s" : "Control+s"));
  await expect(page.getByText("Slides are still loading").first()).toBeVisible();
  await tab("Beta").getByLabel("Close Beta").click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(tab("Beta")).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("earlySave"))).toBeNull();
  await page.evaluate(() => window.dispatchEvent(new Event("resumeSlides")));
  await expect(page.getByTitle("Beta slides", { exact: true })).toBeVisible();
  await tab("Alpha").click();
  await expect(page.getByTitle("Alpha slides", { exact: true })).toBeVisible();

  // Save the inactive tab through the actual close dialog and download path.
  await page.evaluate(() => Reflect.deleteProperty(window, "showSaveFilePicker"));
  await tab("Beta").getByLabel("Close Beta").click();
  const download = page.waitForEvent("download");
  await page.getByRole("alertdialog").getByRole("button", { name: "Save", exact: true }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("beta.json");
  const saved = JSON.parse(await readFile(await file.path(), "utf8"));
  expect(saved.presentations.d[0].s[0].t).toBe("Beta slides");
  await expect(tab("Beta")).toContainText("●");
  await page.getByRole("button", { name: "File saved", exact: true }).click();
  await expect(tab("Beta")).toHaveCount(0);
  await expect(page.getByTitle("Alpha slides", { exact: true })).toBeVisible();
});
