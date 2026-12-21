import { expect, test, type Locator, type Page } from "@playwright/test";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

async function openResources(page: Page) {
  await page.addInitScript(() => localStorage.setItem("dw:tutorial:completed:v1", "true"));
  await page.goto("/");
  await page.getByLabel("Close Diagram 1").waitFor();
  const toggle = page.getByRole("button", { name: "Toggle sidebar" });
  await toggle.tap();
  const panel = page.locator(".dw-resource-browser-scroll");
  const tile = panel.locator('[data-dw-recording-action="textbox"]');
  await expect(tile).toBeInViewport();
  await expect(tile).toHaveCSS("pointer-events", "auto", { timeout: 3000 });
  await tile.scrollIntoViewIfNeeded();
  return { panel, tile, toggle, nodes: page.getByTestId("editor-canvas").locator("[data-node-id]") };
}

// Real touch input exercises browser scrolling, pointer capture and cancellation together.
async function swipe(page: Page, tile: Locator, dx: number, dy: number) {
  const rect = (await tile.boundingBox())!;
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  const session = await page.context().newCDPSession(page);
  try {
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (let i = 1; i <= 10; i++) {
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove", touchPoints: [{ x: x + dx * i / 10, y: y + dy * i / 10 }],
      });
    }
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } finally {
    await session.detach();
  }
}

test("the mobile resource drawer accepts taps and closes by button or backdrop", async ({ page }) => {
  const { toggle, panel, nodes } = await openResources(page);
  const search = page.getByTestId("resource-search-input");
  await search.tap();
  await expect(search).toBeFocused();
  await page.getByRole("button", { name: "Close sidebar" }).tap();
  await expect(panel).not.toBeInViewport();
  await toggle.tap();
  await expect(panel).toBeInViewport();
  await page.touchscreen.tap(365, 530);
  await expect(panel).not.toBeInViewport();
  await expect(nodes).toHaveCount(0);
});

test("a vertical swipe starting on a mobile resource scrolls without dropping or dragging it", async ({ page }) => {
  const { panel, tile, nodes } = await openResources(page);
  const start = await panel.evaluate(el => el.scrollTop);
  await swipe(page, tile, 3, -148);
  await expect.poll(() => panel.evaluate(el => el.scrollTop)).toBeGreaterThan(start + 50);
  await expect(nodes).toHaveCount(0);
  await expect(page.locator(".dw-palette-drag-preview")).toHaveCount(0);
  await page.getByRole("button", { name: "Close sidebar" }).tap();
  await expect(panel).not.toBeInViewport();
});

test("double tapping Textbox adds one usable text box and reveals the canvas", async ({ page }) => {
  const { panel, tile, toggle, nodes } = await openResources(page);
  await tile.tap();
  await expect(nodes).toHaveCount(0);
  await tile.tap();
  await expect(nodes).toHaveCount(1);
  await expect(nodes).toHaveAttribute("data-node-id", /textbox/);
  await expect(panel).not.toBeInViewport();
  await nodes.first().tap();
  await expect(nodes.first().locator('[contenteditable="true"]')).toBeVisible();
  await toggle.tap();
  await expect(panel).toBeInViewport();
});

test("a sideways touch drag still places a resource on the canvas", async ({ page }) => {
  const { tile, nodes } = await openResources(page);
  const rect = (await tile.boundingBox())!;
  const canvas = (await page.getByTestId("editor-canvas").boundingBox())!;
  const rightEdge = canvas.x + canvas.width;
  await swipe(page, tile, rightEdge - 6 - (rect.x + rect.width / 2), 4);
  await expect(nodes).toHaveCount(1);
  await expect(page.locator(".dw-palette-drag-preview")).toHaveCount(0);
});

test("a cancelled sideways drag inside the drawer leaves the canvas empty", async ({ page }) => {
  const { tile, nodes, panel } = await openResources(page);
  await swipe(page, tile, -82, 2);
  await expect(nodes).toHaveCount(0);
  await expect(panel).toBeInViewport();
  await expect(page.locator(".dw-palette-drag-preview")).toHaveCount(0);
});

test("desktop mouse double click still inserts one item and leaves Resources open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.addInitScript(() => localStorage.setItem("dw:tutorial:completed:v1", "true"));
  await page.goto("/");
  await page.getByLabel("Close Diagram 1").waitFor();
  const tile = page.locator('[data-dw-recording-action="textbox"]');
  await tile.dblclick();
  await expect(page.getByTestId("editor-canvas").locator("[data-node-id]")).toHaveCount(1);
  await expect(tile).toBeInViewport();
});
