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
  // Wait until the restored tab has finished its initial fit.
  await expect.poll(async () => (await readView(canvas)).k).toBe(2.5);
  return canvas;
}

function readView(canvas: Locator) {
  return canvas.evaluate(el => {
    const rect = el.getBoundingClientRect();
    const matrix = new DOMMatrix(getComputedStyle(el.querySelector("[data-diagram-layer]")!).transform);
    return {
      x: matrix.e, y: matrix.f, k: matrix.a,
      anchorX: innerWidth * 0.6 - rect.left, anchorY: innerHeight / 2 - rect.top,
    };
  });
}

function wheel(canvas: Locator, deltaY: number) {
  return canvas.evaluate((el, deltaY) => {
    const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY });
    el.dispatchEvent(event);
    return event.defaultPrevented;
  }, deltaY);
}

async function checkZoom(canvas: Locator, base: number, deltaY: number) {
  const before = await readView(canvas);
  expect(await wheel(canvas, deltaY)).toBe(true);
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
  const before = await readView(canvas);
  expect(await wheel(canvas, 100)).toBe(false);
  expect(await readView(canvas)).toEqual(before);
  await page.mouse.click(10, 10);
  await expect(page.getByPlaceholder("Search resources...")).toHaveCount(1);
  await checkZoom(canvas, 0.9975, -100);
});
