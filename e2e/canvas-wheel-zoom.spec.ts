import { expect, test, type Locator, type Page } from "@playwright/test";

async function openEditor(page: Page, suppress = true) {
  await page.addInitScript(enabled => {
    const tab = {
      id: "zoom", name: "Zoom", canvasTransform: { x: 0, y: 0, k: 1 },
      diagramData: {
        nodes: [{ id: "box", type: "generic.object.rectangle", x: 100, y: 100, shadow: true }],
        connections: [], groupings: [],
      },
      selectedItemIds: [], selectedItem: null, isConnectMode: false, jsonPanelOpen: false,
    };
    localStorage.setItem("dw:tabs", JSON.stringify([tab]));
    localStorage.setItem("dw:activeTabId", tab.id);
    localStorage.setItem("dw:tutorial:completed:v1", "true");
    localStorage.setItem("dw:suppressShadowsOnAllObjectsDuringCanvasDrag:enabled", String(enabled));
  }, suppress);
  await page.goto("/");
  const canvas = page.getByTestId("editor-canvas");
  await canvas.locator('[data-node-id="box"]').waitFor();
  // The slide strip mounts after the canvas and shifts its vertical zoom anchor.
  await expect(page.getByRole("button", { name: "Duplicate slide", exact: true })).toBeEnabled();
  await expect.poll(async () => (await readView(canvas)).k).toBe(2.5);
  return canvas;
}

function readView(canvas: Locator, deltaY?: number) {
  // Read the anchor and dispatch in one browser task so layout cannot shift in between.
  return canvas.evaluate((el, deltaY) => {
    const rect = el.getBoundingClientRect();
    const matrix = new DOMMatrix(getComputedStyle(el.querySelector("[data-diagram-layer]")!).transform);
    const view = {
      x: matrix.e, y: matrix.f, k: matrix.a,
      anchorX: innerWidth * 0.6 - rect.left, anchorY: innerHeight / 2 - rect.top,
    };
    if (deltaY === undefined) return { ...view, prevented: false };
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY });
    el.dispatchEvent(event);
    return { ...view, prevented: event.defaultPrevented };
  }, deltaY);
}

async function checkZoom(canvas: Locator, base: number, deltaY: number) {
  const before = await readView(canvas, deltaY);
  expect(before.prevented).toBe(true);
  const k = Math.max(0.1, Math.min(2.5, before.k * Math.pow(base, deltaY)));
  await expect.poll(async () => (await readView(canvas)).k).toBeCloseTo(k, 4);
  const after = await readView(canvas);
  expect(after.x).toBeCloseTo(before.anchorX - (before.anchorX - before.x) * k / before.k, 1);
  expect(after.y).toBeCloseTo(before.anchorY - (before.anchorY - before.y) * k / before.k, 1);
}

test("editor zoom preserves the wheel and trackpad rates, anchor and limits without rebinding", async ({page}) => {
  const canvas = await openEditor(page);
  await canvas.evaluate(el => {
    const target: EventTarget = el;
    const add = target.addEventListener.bind(target);
    target.addEventListener = (...args) => {
      if (args[0] === "wheel") el.setAttribute("data-rebound", "true");
      add(...args);
    };
  });
  for (const delta of [100, -1.25, 9000, 9000, -9000, -9000, 70]) {
    await checkZoom(canvas, 0.9975, delta);
  }
  expect(await canvas.getAttribute("data-rebound")).toBeNull();
});

test("viewer retains its separate wheel speed and anchor", async ({page}) => {
  const data = {nodes: [{id: "box", type: "generic.object.rectangle", x: 100, y: 100}], connections: []};
  const encoded = encodeURIComponent(Buffer.from(JSON.stringify(data)).toString("base64"));
  await page.goto("/viewer/?json=" + encoded);
  const canvas = page.locator("#canvas-container");
  await canvas.locator('[data-node-id="box"]').waitFor();
  await expect.poll(async () => (await readView(canvas)).k).toBe(2.5);
  await checkZoom(canvas, 0.995, 120);
  await checkZoom(canvas, 0.995, -2.5);
});

test("wheel zoom reuses the presentation history key until slide content changes", async ({page}) => {
  await page.addInitScript(() => {
    localStorage.setItem("dw:presentationThumbnailUpdates:enabled", "false");
    let count = 0;
    JSON.stringify = new Proxy(JSON.stringify, {
      apply(target, receiver, args) {
        const snapshot = args[0];
        if (snapshot?.v === 1 && snapshot.diagram?.nodes?.length === 0 && snapshot.presentation?.decks?.length) {
          document.documentElement.dataset.historyKeys = String(++count);
        }
        return Reflect.apply(target, receiver, args);
      },
    });
  });
  const canvas = await openEditor(page);
  const keys = () => page.evaluate(() => Number(document.documentElement.dataset.historyKeys ?? 0));
  await expect.poll(keys).toBeGreaterThan(0);
  const before = await keys();
  for (const delta of [80, 40, -40, -80]) await checkZoom(canvas, 0.9975, delta);
  expect(await keys()).toBe(before);
  await page.getByRole("button", {name: "Duplicate slide", exact: true}).click();
  await expect.poll(keys).toBeGreaterThan(before);
});

test("wheel effects recover after a gesture and stay on at a zoom limit", async ({page}) => {
  const canvas = await openEditor(page);
  const active = "data-perf-interacting";
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.45);
  const before = await readView(canvas);
  // The gesture can finish between Playwright polls on a busy browser.
  await canvas.evaluate((el, attribute) => {
    const observer = new MutationObserver(() => {
      if (el.getAttribute(attribute) !== "true") return;
      observer.disconnect();
      el.setAttribute("data-observed-wheel-effect", "true");
    });
    observer.observe(el, { attributes: true, attributeFilter: [attribute] });
  }, active);
  await page.mouse.wheel(0, 120);
  await expect(canvas).toHaveAttribute("data-observed-wheel-effect", "true", {timeout: 2000});
  expect((await readView(canvas)).k).toBeCloseTo(before.k * 0.9975 ** 120, 4);
  await expect(canvas).not.toHaveAttribute(active, "true");
  await checkZoom(canvas, 0.9975, 9000);
  await expect(canvas).not.toHaveAttribute(active, "true");
  await checkZoom(canvas, 0.9975, 9000);
  expect(await canvas.getAttribute(active)).toBeNull();
});

test("opting out keeps effects active and the search overlay blocks zoom", async ({page}) => {
  const canvas = await openEditor(page, false);
  await checkZoom(canvas, 0.9975, 100);
  expect(await canvas.getAttribute("data-perf-interacting")).toBeNull();
  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.45, {button: "right"});
  await expect(page.getByPlaceholder("Search resources...")).toHaveCount(2, {timeout: 3000});
  const before = await readView(canvas, 100);
  expect(before.prevented).toBe(false);
  expect(await readView(canvas)).toEqual(before);
  await page.mouse.click(10, 10);
  await expect(page.getByPlaceholder("Search resources...")).toHaveCount(1);
  await checkZoom(canvas, 0.9975, -100);
});
