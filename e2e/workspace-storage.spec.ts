import { test, expect, type Page } from "@playwright/test";

const diagramData = { nodes: [], connections: [], groupings: [] };
const tab = {
  id: "draft", name: "Draft", diagramData, savedDataHash: "earlier file",
  history: [JSON.stringify(diagramData)], historyIndex: 0,
  selectedItem: null, selectedItemIds: [], isConnectMode: false, jsonPanelOpen: false,
  canvasTransform: { x: 0, y: 0, k: 1 },
};

async function seed(page: Page) {
  await page.addInitScript((tab) => {
    localStorage.setItem("dw:tutorial:completed:v1", "true");
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "true");
    localStorage.setItem("dw:tabs", JSON.stringify([tab]));
    localStorage.setItem("dw:activeTabId", tab.id);
  }, tab);
}

async function stored(page: Page) {
  return page.evaluate(() => new Promise<{ name?: string; revision?: number; decks?: unknown }>((resolve, reject) => {
    const open = indexedDB.open("DiagramWeaver");
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction("tabs", "readonly");
      const store = tx.objectStore("tabs");
      const tabs = store.get("tabs");
      const revision = store.get("workspace:revision");
      const decks = store.get("presentation:decks-by-tab");
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => {
        db.close();
        resolve({ name: tabs.result?.[0]?.name, revision: revision.result, decks: decks.result });
      };
    };
    open.onerror = () => reject(open.error);
  }));
}

async function rename(page: Page, to: string, from = "Draft") {
  await page.locator(".rounded-t-md").getByText(from).dblclick();
  const input = page.getByLabel(`Rename ${from}`);
  await input.fill(to);
  await input.press("Enter");
}

test("migrates tabs and slides atomically and preserves the modified flag after reload", async ({ page }) => {
  await seed(page);
  await page.goto("/");
  await expect.poll(() => page.evaluate(() => localStorage.getItem("dw:tabs"))).toBeNull();
  expect(await stored(page)).toMatchObject({ name: "Draft", decks: expect.any(Object) });
  await page.reload();
  await expect(page.locator(".rounded-t-md").getByText("Draft")).toContainText("●");
  await expect(page.getByText(/Autosave failed|Autosave is paused/)).toHaveCount(0);
});

test("aborted migration keeps the legacy copy and rolls back the entire transaction", async ({ page }) => {
  await seed(page);
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      const result = put.call(this, value, key);
      if (key === "presentation:decks-by-tab") this.transaction.abort();
      return result;
    };
  });
  await page.goto("/");
  await expect(page.getByText(/Autosave failed/)).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("dw:tabs"))).toContain("Draft");
  expect((await stored(page)).name).toBeUndefined();
});

test("a failed read never replaces the saved workspace with an empty tab", async ({ page }) => {
  await seed(page);
  await page.goto("/");
  await expect(page.getByLabel("Close Draft")).toBeVisible();
  await expect.poll(async () => (await stored(page)).name).toBe("Draft");
  await page.addInitScript(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      const request = get.call(this, key);
      if (key === "tabs" && this.transaction.mode === "readonly" && !sessionStorage.getItem("aborted")) {
        sessionStorage.setItem("aborted", "1");
        this.transaction.abort();
      }
      return request;
    };
  });
  await page.reload();
  await expect(page.getByText(/Could not restore the workspace/)).toBeVisible();
  await page.waitForTimeout(1200);
  expect((await stored(page)).name).toBe("Draft");
});

test("local fallback retries without either history copy and restores usable tabs", async ({ page }) => {
  await seed(page);
  await page.addInitScript(() => {
    Object.defineProperty(window, "indexedDB", { value: undefined });
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "dw:tabs" && JSON.parse(value).tabs?.[0].history) {
        sessionStorage.setItem("quota", "hit");
        throw new DOMException("Full", "QuotaExceededError");
      }
      return set.call(this, key, value);
    };
  });
  await page.goto("/");
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("quota"))).toBe("hit");
  const row = await page.evaluate(() => JSON.parse(localStorage.getItem("dw:tabs")!).tabs[0]);
  expect(row.history).toBeUndefined();
  expect(row.historyRef).toBeUndefined();
  await page.reload();
  await expect(page.getByLabel("Close Draft")).toBeVisible();
  await expect(page.getByText(/Autosave failed/)).toHaveCount(0);
});

test("a stale window cannot overwrite a newer tab or its slides", async ({ page, context }) => {
  await seed(page);
  await page.goto("/");
  await expect(page.getByLabel("Close Draft")).toBeVisible();
  await expect.poll(async () => (await stored(page)).name).toBe("Draft");
  const second = await context.newPage();
  await second.goto("/");
  await rename(second, "Newer");
  await expect.poll(async () => (await stored(second)).name).toBe("Newer");
  const before = await stored(second);
  await rename(page, "Stale");
  await expect(page.getByText(/Another window saved/)).toBeVisible();
  await expect(page.getByLabel("Close Stale")).toBeVisible();
  const after = await stored(second);
  expect(after.name).toBe("Newer");
  expect(after.decks).toEqual(before.decks);
});

test("opening the same workspace for viewing does not take autosave from the first window", async ({ page, context }) => {
  await seed(page);
  await page.goto("/");
  await expect(page.getByLabel("Close Draft")).toBeVisible();
  await expect.poll(async () => (await stored(page)).name).toBe("Draft");
  const other = await context.newPage();
  await other.goto("/");
  await expect(other.getByLabel("Close Draft")).toBeVisible();
  await other.waitForTimeout(1500);
  await rename(page, "Original");
  await expect.poll(async () => (await stored(page)).name, { timeout: 5000 }).toBe("Original");
});

test("invalid stored slides pause autosave and keep both original records", async ({ page }) => {
  await seed(page);
  await page.addInitScript(() => {
    localStorage.setItem("dw:presentation:decks-by-tab", JSON.stringify({ draft: { decks: "invalid" } }));
  });
  await page.goto("/");
  await expect(page.getByText(/Could not restore the workspace/)).toBeVisible();
  await rename(page, "Temporary");
  await page.waitForTimeout(1000);
  expect(await page.evaluate(() => localStorage.getItem("dw:tabs"))).toContain("Draft");
  expect(await page.evaluate(() => localStorage.getItem("dw:presentation:decks-by-tab"))).toContain("invalid");
  expect((await stored(page)).name).toBeUndefined();
});

test("a damaged presentation cannot replace another tab's valid slides on manual save", async ({ page }) => {
  await page.addInitScript(tab => {
    localStorage.setItem("dw:tutorial:completed:v1", "true");
    localStorage.setItem("dw:tabs", JSON.stringify([tab, { ...tab, id: "other", name: "Other" }]));
    localStorage.setItem("dw:presentation:decks-by-tab", JSON.stringify({
      draft: { decks: "invalid" },
      other: { activeDeckId: "deck", decks: [{
        id: "deck", name: "Slides", createdAt: 1, updatedAt: 1,
        slides: [{ id: "second", title: "Keep this slide", diagramDelta: { version: "1.0", operations: [] }, createdAt: 1 }],
      }] },
    }));
    Object.defineProperty(window, "showSaveFilePicker", { value: async () => ({
      createWritable: async () => ({
        write: async (text: string) => sessionStorage.setItem("export", text),
        close: async () => {},
      }),
    }) });
  }, tab);
  await page.goto("/");
  await expect(page.getByText(/Could not restore the workspace/)).toBeVisible();
  const save = await page.evaluate(() => navigator.userAgent.includes("Mac") ? "Meta+s" : "Control+s");
  await page.keyboard.press(save);
  await expect(page.getByText("Could not restore slides").first()).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("export"))).toBeNull();
  await page.locator(".rounded-t-md").filter({ hasText: "Other" }).click();
  await expect(page.getByTitle("Keep this slide", { exact: true })).toBeVisible();
  await page.keyboard.press(save);
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("export"))).toContain("Keep this slide");
  expect(await page.evaluate(() => localStorage.getItem("dw:presentation:decks-by-tab"))).toContain("invalid");
});

test("a reload before the autosave timer fires recovers the latest edit and commits it", async ({ page }) => {
  await seed(page);
  await page.goto("/");
  await expect(page.getByLabel("Close Draft")).toBeVisible();
  await expect.poll(async () => (await stored(page)).name).toBe("Draft");
  await rename(page, "Recovered");
  await expect(page.getByLabel("Close Recovered")).toBeVisible();
  page.on("dialog", dialog => dialog.accept());
  await page.reload();
  await expect(page.getByLabel("Close Recovered")).toBeVisible();
  await expect.poll(async () => (await stored(page)).name).toBe("Recovered");
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("dw:pending-workspace"))).toBeNull();
});

async function holdWriteResult(page: Page, result: "complete" | "abort") {
  await page.evaluate(result => {
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (...args) {
      const tx = transaction.apply(this, args);
      if (this.name === "DiagramWeaver" && tx.mode === "readwrite") {
        // Let the database finish while the editor still considers this write in flight.
        tx.addEventListener(result, event => {
          event.stopImmediatePropagation();
          sessionStorage.setItem("write-held", result);
        }, { once: true });
      }
      return tx;
    };
  }, result);
}

test("reload recovers an edit made while the previous write awaits acknowledgement", async ({ page }) => {
  await seed(page);
  await page.goto("/");
  await expect(page.getByLabel("Close Draft")).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("dw:tabs"))).toBeNull();
  await holdWriteResult(page, "complete");
  await rename(page, "Committed");
  await expect.poll(async () => (await stored(page)).name).toBe("Committed");
  await rename(page, "Recovered", "Committed");
  await expect(page.getByLabel("Close Recovered")).toBeVisible();
  page.on("dialog", dialog => dialog.accept());
  await page.reload();
  await expect(page.getByLabel("Close Recovered")).toBeVisible();
  await expect.poll(async () => (await stored(page)).name).toBe("Recovered");
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem("dw:pending-workspace"))).toBeNull();
});

test("a pending autosave from a stale window cannot override a newer workspace on reload", async ({ page, context }) => {
  await seed(page);
  await page.goto("/");
  await expect(page.getByLabel("Close Draft")).toBeVisible();
  await expect.poll(async () => (await stored(page)).name).toBe("Draft");
  const other = await context.newPage();
  await other.goto("/");
  await rename(other, "Latest");
  await expect.poll(async () => (await stored(other)).name).toBe("Latest");
  await holdWriteResult(page, "abort");
  await rename(page, "Stale");
  await page.waitForFunction(() => sessionStorage.getItem("write-held") === "abort");
  await rename(page, "Still stale", "Stale");
  await expect(page.getByLabel("Close Still stale")).toBeVisible();
  page.on("dialog", dialog => dialog.accept());
  await page.reload();
  await expect(page.getByLabel("Close Latest")).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem("dw:pending-workspace"))).toBeNull();
});

test("closing the first-run tutorial leaves the user's existing diagram intact", async ({page}) => {
  await page.addInitScript(tab => {
    const node = {id: "user-node", type: "generic.object.rectangle", label: "Work", x: 70, y: 70};
    localStorage.setItem("dw:tabs", JSON.stringify([{ ...tab, diagramData: {
      ...tab.diagramData, nodes: [node], viewState: { x: 5, y: 10, k: 1 },
    }}]));
  }, tab);
  await page.goto("/");
  const canvas = page.getByTestId("editor-canvas");
  await expect(canvas.locator('[data-node-id="tutorial-orient-label"]')).toHaveCount(1);
  await page.getByRole("button", { name: "Skip tutorial" }).click();
  await expect(page.getByLabel("Close tutorial", { exact: true })).toHaveCount(0);
  await page.waitForTimeout(900);
  await expect(canvas.locator('[data-node-id="user-node"]')).toHaveCount(1, { timeout: 2500 });
  await expect(canvas.locator('[data-node-id="tutorial-orient-label"]')).toHaveCount(0);
});
