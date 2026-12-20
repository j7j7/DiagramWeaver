import { expect, test, type Page } from "@playwright/test";
import { USER_DEFINED_OBJECTS_STORAGE_KEY as key } from "@/lib/user-defined-objects";
import { PALETTE } from "./helpers/palette-items";

async function openLibrary(page: Page) {
  await page.goto("/");
  await page.getByLabel("Close Diagram 1").waitFor();
  await page.locator('[data-tutorial-id="edit-menu"]').click();
  await page.getByRole("menuitem", { name: /Manage user-defined objects/ }).click();
  return page.getByRole("dialog");
}

function readLibrary(page: Page) {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)!), key);
}

async function saveEdit(page: Page) {
  await page.locator('[data-tutorial-id="edit-menu"]').click();
  await page.getByRole("menuitem", { name: "Save user-defined object", exact: true }).click();
}

test.beforeEach(async ({ context }) => {
  await context.addInitScript(key => {
    localStorage.setItem("dw:tutorial:completed:v1", "true");
    if (localStorage.getItem(key)) return;
    const entry = (id: string) => ({
      id, name: id, createdAt: 1, updatedAt: 1,
      iconSvg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"/>',
      template: {
        width: 80, height: 80, connections: [],
        nodes: [{ id: "n", type: "generic.object.rectangle", label: id, x: 0, y: 0 }],
      },
    });
    localStorage.setItem(key, JSON.stringify({ Alpha: entry("Alpha"), Beta: entry("Beta") }));
  }, key);
});

test("a stale window merges independent changes and refreshes after deletion", async ({ page, context }) => {
  const first = await openLibrary(page);
  const other = await context.newPage();
  // Keep the second window stale until its write to prove the merge does not rely on event timing.
  await other.addInitScript(key => {
    // The synchronous fallback also needs to merge when Web Locks are unavailable.
    Object.defineProperty(navigator, "locks", { value: undefined });
    window.addEventListener("storage", event => {
      if (event.key === key) event.stopImmediatePropagation();
    }, { capture: true });
  }, key);
  const second = await openLibrary(other);
  await first.getByRole("button", { name: "Alpha" }).click();
  await first.getByRole("textbox").fill("New Alpha");
  await first.getByRole("textbox").press("Enter");
  await expect(first.getByText("New Alpha")).toBeVisible();
  await second.getByRole("button", { name: "Beta" }).click();
  await second.getByRole("textbox").fill("New Beta");
  await second.getByRole("textbox").press("Enter");
  await expect(first.getByText("New Beta")).toBeVisible();
  await expect(second.getByText("New Alpha")).toBeVisible();
  expect(await readLibrary(page)).toMatchObject({ Alpha: { name: "New Alpha" }, Beta: { name: "New Beta" } });
  await second.getByRole("listitem").filter({ hasText: "New Alpha" }).getByTitle("Delete").click();
  await expect(first.getByText("New Alpha")).toHaveCount(0);
  expect(Object.keys(await readLibrary(page))).toEqual(["Beta"]);
});

test("a newer library edit survives both a stale rename and an open object editor", async ({ page, context }) => {
  const first = await openLibrary(page);
  const other = await context.newPage();
  const second = await openLibrary(other);
  await first.getByRole("button", { name: "Alpha" }).click();
  await first.getByRole("textbox").fill("Stale");
  await second.getByRole("button", { name: "Alpha" }).click();
  await second.getByRole("textbox").fill("Latest");
  await second.getByRole("textbox").press("Enter");
  await expect(second.getByText("Latest")).toBeVisible();
  await first.getByRole("textbox").press("Enter");
  await expect(first.getByText("Latest")).toBeVisible();
  await first.getByRole("listitem").filter({ hasText: "Latest" }).getByTitle("Edit in new tab").click();
  const edit = page.getByLabel("Close Edit: Latest");
  await expect(edit).toBeVisible();
  await second.getByRole("button", { name: "Latest" }).click();
  await second.getByRole("textbox").fill("Newest");
  await second.getByRole("textbox").press("Enter");
  await expect(second.getByText("Newest")).toBeVisible();
  await saveEdit(page);
  await expect(page.getByText("Object changed elsewhere", { exact: true }).first()).toBeVisible();
  await expect(edit).toBeVisible();
  expect((await readLibrary(page)).Alpha.name).toBe("Newest");
});

for (const action of ["switch tabs", "edit the diagram"]) {
  test(`a waiting library save cannot close a tab after users ${action}`, async ({ page }) => {
    const dialog = await openLibrary(page);
    await dialog.getByRole("listitem").filter({ hasText: "Alpha" }).getByTitle("Edit in new tab").click();
    await expect(page.getByLabel("Close Edit: Alpha")).toBeVisible();
    await page.evaluate(key => new Promise<void>(resolve => {
      void navigator.locks.request(key, () => new Promise<void>(release => {
        window.addEventListener("resumeSave", () => release(), { once: true });
        resolve();
      }));
    }), key);
    await saveEdit(page);
    if (action === "switch tabs") {
      await page.locator(".rounded-t-md").getByText("Diagram 1").click();
    } else {
      const canvas = page.getByTestId("editor-canvas");
      await canvas.evaluate((el, item) => {
        const box = el.getBoundingClientRect();
        el.dispatchEvent(new CustomEvent("mobileDrop", {
          detail: { itemType: "diagram_node", item, clientX: box.x + 300, clientY: box.y + 200 },
        }));
      }, PALETTE.roundedRectangle);
      await expect(canvas.locator("[data-node-id]")).toHaveCount(2);
    }
    await page.evaluate(() => window.dispatchEvent(new Event("resumeSave")));
    await expect(page.getByText("Diagram changed", { exact: true }).first()).toBeVisible();
    await expect(page.getByLabel("Close Edit: Alpha")).toBeVisible();
    expect((await readLibrary(page)).Alpha.updatedAt).toBe(1);
  });
}

test("startup merges the latest embedded versions from all tabs together", async ({ page }) => {
  await page.addInitScript(key => {
    const library = JSON.parse(localStorage.getItem(key)!);
    const tabs = [2, 3].map(n => ({
      id: "tab" + n, name: "Diagram " + n, selectedItemIds: [], jsonPanelOpen: false,
      diagramData: {
        nodes: [], connections: [],
        userDefinedObjects: {
          Alpha: { ...library.Alpha, name: "Version " + n, updatedAt: n },
          ["extra" + n]: { ...library.Beta, id: "extra" + n, name: "Extra " + n },
        },
      },
    }));
    localStorage.setItem("dw:tabs", JSON.stringify(tabs));
    localStorage.setItem("dw:activeTabId", tabs[0].id);
  }, key);
  await page.goto("/");
  await expect.poll(() => readLibrary(page)).toMatchObject({
    Alpha: { name: "Version 3" }, Beta: { name: "Beta" },
    extra2: { name: "Extra 2" }, extra3: { name: "Extra 3" },
  });
});
