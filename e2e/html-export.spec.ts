import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { getDefaultLayersConfig } from "@/lib/layers-utils";
import { PALETTE } from "./helpers/palette-items";

const layers = getDefaultLayersConfig();
layers.layers.push({ ...layers.layers[0], id: "private", name: "Hidden", visible: false });
const diagram = {
  layers,
  nodes: [
    { id: "gateway", type: "generic.object.rectangle", label: "API & gateway", x: 100, y: 100,
      width: 180, height: 80, backgroundStyle: "solid", backgroundColor: "#dbeafe", metaData: { private: "Private note" } },
    { id: "compute", ...PALETTE.ec2, x: 600, y: 100 },
    { id: "caption", type: "generic.text.textbox", label: "Slide %slide% of %slides%", x: 100, y: 300, fontSize: 24 },
    { id: "secret", type: "generic.text.text", label: "Hidden node", x: 100, y: 500, layer: "private" },
  ],
  connections: [{ id: "a", from: "gateway", to: "compute", arrow: true, text: "Verify", color: "#059669", animation: { enabled: true, speed: 70, shape: "dot" } }],
};

async function openExport(page: Page, data: object) {
  await page.addInitScript(() => {
    localStorage.setItem("dw:tutorial:completed:v1", "true");
    Reflect.deleteProperty(window, "showSaveFilePicker");
  });
  await page.goto("/");
  await page.getByLabel("Close Diagram 1").waitFor();
  await page.locator('input[type=file][accept^=".json"]').first().setInputFiles({
    name: "Architecture.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)),
  });
  await page.getByLabel("Close Architecture").waitFor();
  await page.locator('[data-tutorial-id="file-menu"]').click();
  await page.getByRole("menuitem", { name: "Export HTML" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("radio", { name: "HTML (.html)" })).toBeChecked();
  await expect(dialog.getByText("Quality", { exact: true })).toBeHidden();
  return dialog;
}

async function downloadAndOpen(page: Page) {
  const [file] = await Promise.all([
    page.waitForEvent("download", { timeout: 30000 }),
    page.getByRole("dialog").getByRole("button", { name: "Export", exact: true }).click(),
  ]);
  expect(file.suggestedFilename()).toBe("Architecture.html");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const path = test.info().outputPath(file.suggestedFilename());
  await file.saveAs(path);
  const html = await readFile(path, "utf8");
  expect(html).not.toContain("Hidden node");
  expect(html).not.toContain("Private note");
  expect(html).not.toContain("<script src=");
  await page.goto(pathToFileURL(path).href);
  await expect(page).toHaveTitle("Architecture");
  await expect(page.locator("#canvas-container")).toBeVisible();
  await expect(page.locator('script[src],link[rel="stylesheet"]')).toHaveCount(0);
}

test("HTML opens from disk and keeps the exporting installation's icon URL", async ({ page }) => {
  await openExport(page, diagram);
  const url = new URL("/resources/" + PALETTE.ec2.file, page.url()).href;
  await downloadAndOpen(page);
  const canvas = page.locator("#canvas-container");
  await expect(canvas).toContainText("API & gateway");
  await expect(canvas).toContainText("Verify");
  const icon = canvas.locator("img");
  await expect(icon).toHaveAttribute("src", url);
  await expect.poll(() => icon.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  await expect(icon).toBeInViewport();
  const marker = canvas.locator("animateMotion").first();
  const position = () => marker.evaluate((el) => (el.parentElement as unknown as SVGGElement).getCTM()!.e);
  const start = await position();
  await expect.poll(position).not.toBeCloseTo(start, 1);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Resume presentation" }).click();
  await expect(icon).toBeInViewport();
});

test("an exported range keeps slide numbering, transitions, playback controls and autoplay", async ({ page }) => {
  const dialog = await openExport(page, { ...diagram, presentations: { v: 2, d: [{ s: [
    { t: "Main" },
    { t: "Second", d: { o: [[2, "/nodes/0/label", "Second gateway"]] } },
    { t: "Third", d: { o: [[2, "/nodes/0/label", "Third gateway"], [2, "/nodes/0/x", 300]] } },
  ] }] } });
  await dialog.getByRole("radio", { name: "Range" }).click();
  await dialog.getByLabel("From", { exact: true }).fill("2");
  await dialog.getByLabel("To", { exact: true }).fill("3");
  await downloadAndOpen(page);
  const canvas = page.locator("#canvas-container");
  await expect(canvas).toContainText("Slide 2 of 3");
  await expect(canvas).toContainText("Second gateway");
  await expect(page.locator("#presentation")).not.toContainText("API & gateway");
  const gateway = page.locator('[data-node-id="gateway"]').first();
  await expect(gateway).toBeInViewport();
  // Observe intermediate positions in the actual viewer transition, even on a busy runner.
  const positions = await page.evaluate(async () => {
    const x = () => document.querySelector('[data-node-id="gateway"]')!.getBoundingClientRect().x;
    const seen = new Set([Math.round(x())]);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    const until = performance.now() + 1300;
    while (performance.now() < until) {
      await new Promise(requestAnimationFrame);
      seen.add(Math.round(x()));
    }
    return seen.size;
  });
  expect(positions).toBeGreaterThan(2);
  await expect(canvas).toContainText("Third gateway");
  await expect(canvas).toContainText("Slide 3 of 3");
  await page.getByRole("button", { name: "Prev", exact: true }).click();
  await expect(canvas).toContainText("Second gateway");
  await page.getByRole("button", { name: "More playback options" }).click();
  await page.getByRole("checkbox", { name: "Auto-play" }).check();
  await expect(canvas).toContainText("Third gateway", { timeout: 8000 });
});

test.describe("simulated reverse proxy", () => {
  // Route the nested deployment in Playwright instead of the PWA's network-only worker.
  test.use({ serviceWorkers: "block" });

  test("a nested installation resolves icons automatically and preserves custom images and literal labels", async ({ page }) => {
    const literal = "</script><script>window.injection=true</script>";
    const custom = "https://images.example.test/custom.svg?variant=1&v=2";
    await page.route(custom, (route) => route.fulfill({ path: "public/resources/" + PALETTE.ec2.file }));
    await openExport(page, { ...diagram, nodes: [...diagram.nodes,
      { type: "generic.icon.custom", id: "custom", imageUrl: custom, label: literal, x: 400, y: 290 },
    ] });
    const base = new URL("/teams/diagrams/", page.url());
    const path = "resources/" + PALETTE.ec2.file;
    const runtime = await page.request.get("/dw-html-player.json");
    await page.route(new URL("dw-html-player.json", base).href, (route) => route.fulfill({ response: runtime }));
    await page.route(new URL("/" + path, base).href, (route) => route.fulfill({ status: 404 }));
    await page.route(new URL(path, base).href, (route) => route.fulfill({ path: "public/" + path }));
    await page.evaluate((url) => history.replaceState(null, "", url), base.href + "?scope=test#draft");
    await downloadAndOpen(page);
    const icons = page.locator("#canvas-container img");
    await expect(icons).toHaveCount(2);
    const sources = await icons.evaluateAll((imgs: HTMLImageElement[]) => imgs.map((img) => img.src));
    expect(sources.sort()).toEqual([new URL(path, base).href, custom].sort());
    await expect.poll(() => icons.evaluateAll((imgs: HTMLImageElement[]) => imgs.every((img) => img.naturalWidth > 0))).toBe(true);
    expect(await page.evaluate(() => "injection" in window)).toBe(false);
    expect(await page.locator("#presentation").textContent()).toContain("\\u003c/script>");
  });
});

test("the save picker writes HTML with resolved catalog icons and sampled bevel colors", async ({ page }) => {
  const dialog = await openExport(page, {
    nodes: [{ id: "compute", type: PALETTE.ec2.type, label: "Server", x: 100, y: 100,
      iconBevel: true, iconBevelMatchIconBackground: true }],
    connections: [],
  });
  await page.evaluate(() => {
    Object.defineProperty(window, "showSaveFilePicker", {
      value: async (options: { suggestedName: string }) => ({
        createWritable: async () => ({
          async write(blob: Blob) {
            const doc = new DOMParser().parseFromString(await blob.text(), "text/html");
            const data = JSON.parse(doc.getElementById("presentation")!.textContent!);
            sessionStorage.setItem("saved", JSON.stringify({
              name: options.suggestedName, type: blob.type, url: data.icons[0][1],
              bevel: data.diagrams[0].nodes[0].iconBevelBlockColor,
            }));
          },
          async close() { sessionStorage.setItem("closed", "yes"); },
        }),
      }),
    });
  });
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => sessionStorage.closed)).toEqual("yes");
  expect(await page.evaluate(() => JSON.parse(sessionStorage.saved))).toEqual({
    name: "Architecture.html", type: "text/html", bevel: expect.stringMatching(/^#[0-9a-f]{6}$/i),
    url: new URL("/resources/" + PALETTE.ec2.file, page.url()).href,
  });
});
