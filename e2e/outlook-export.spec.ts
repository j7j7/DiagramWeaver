import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { getDefaultLayersConfig } from "@/lib/layers-utils";
import { PALETTE } from "./helpers/palette-items";

const layers = getDefaultLayersConfig();
layers.layers.push({ ...layers.layers[0], id: "private", name: "Hidden", visible: false });
const diagram = {
  layers,
  canvasBackgroundColor: "#14172c",
  nodes: [
    {
      id: "start",
      type: "generic.object.rectangle",
      label: "Gateway",
      x: 100,
      y: 100,
      sizeMode: "custom",
      width: 180,
      height: 80,
      backgroundStyle: "solid",
      backgroundColor: "#1d4ed8",
      textColor: "#ffffff",
    },
    { id: "compute", ...PALETTE.ec2, x: 560, y: 100 },
    {
      id: "secret",
      type: "generic.object.rectangle",
      label: "Hidden",
      x: 340,
      y: 100,
      width: 100,
      height: 80,
      layer: "private",
      backgroundStyle: "solid",
      backgroundColor: "#ff00ff",
    },
  ],
  connections: [
    {
      from: "start",
      to: "compute",
      id: "edge",
      color: "#111111",
      arrow: true,
      animation: { enabled: true, speed: 90, shape: "dot", color: "#00cc44", size: 7, autoCount: false, shapeCount: 3 },
    },
  ],
};

async function open(page: Page, data: object = diagram, select = false) {
  await page.addInitScript(() => {
    if (window === window.top) localStorage.setItem("dw:tutorial:completed:v1", "true");
  });
  await page.goto("/");
  await page.getByLabel("Close Diagram 1").waitFor();
  await page
    .locator('input[type=file][accept^=".json"]')
    .first()
    .setInputFiles({
      name: "Architecture.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(data)),
    });
  await page.getByLabel("Close Architecture").waitFor();
  if (select) {
    await page.getByTestId("editor-canvas").locator('[data-node-id="start"]').click();
  }
  await page.locator('[data-tutorial-id="file-menu"]').click();
  await page.getByRole("menuitem", { name: "Export for Outlook" }).click();
  const dialog = page.getByRole("dialog", { name: "Export for Outlook" });
  await expect(dialog).toBeVisible();
  return dialog;
}

async function download(page: Page, format: "PNG" | "GIF" | "HTML" | "EML") {
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download " + format }).click(),
  ]);
  expect(file.suggestedFilename()).toBe("Architecture." + format.toLowerCase());
  return readFile(await file.path());
}

function pixels(data: Buffer) {
  let blue = 0,
    orange = 0,
    hidden = 0,
    green = 0,
    red = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i],
      g = data[i + 1],
      b = data[i + 2];
    if (b > 155 && r < 95 && g < 145) blue++;
    if (r > 190 && g > 75 && g < 180 && b < 65) orange++;
    if (r > 215 && g < 45 && b > 210) hidden++;
    if (r < 65 && g > 155 && b < 135) green++;
    if (r > 200 && g < 55 && b < 65) red++;
  }
  return { blue, orange, hidden, green, red };
}

test("copy and download produce self-contained PNG pixels with icons and no hidden content", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-write", "clipboard-read"]);
  const dialog = await open(page);
  await expect(dialog.getByRole("img")).toBeVisible();
  await dialog.getByRole("button", { name: "Mobile" }).click();
  expect((await dialog.getByRole("img").boundingBox())!.width).toBeLessThanOrEqual(320);
  await context.setOffline(true);
  await dialog.getByRole("button", { name: "Copy for Outlook" }).click();
  await expect(dialog.getByText("Copied", { exact: true })).toBeVisible();
  const copied = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const image = await createImageBitmap(await item.getType("image/png"));
    return [image.width, image.height];
  });
  const png = sharp(await download(page, "PNG"));
  const { data, info } = await png.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  expect(copied).toEqual([1200, info.height]);
  expect(info.width).toBe(1200);
  const colors = pixels(data);
  expect(colors.hidden).toBe(0);
  expect(Math.min(colors.orange, colors.blue)).toBeGreaterThan(100);
});

test("selection crops to one object and keeps transparent padding when clipboard is denied", async ({ page }) => {
  const dialog = await open(
    page,
    { ...diagram, nodes: [{ ...diagram.nodes[0], x: 395, y: 270 }, ...diagram.nodes.slice(1)] },
    true,
  );
  await expect(dialog.getByLabel("Content")).toHaveValue("selection");
  await dialog.getByLabel("Background").selectOption("transparent");
  await dialog.getByLabel("Email width").selectOption("480");
  await dialog.getByLabel("Resolution").selectOption("1");
  await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }) && true);
  await dialog.getByRole("button", { name: "Copy for Outlook" }).click();
  await expect(dialog.getByRole("alert")).toContainText("blocked");
  const { data, info } = await sharp(await download(page, "PNG"))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  expect(info.width).toBe(480);
  expect(info.height).toBe(232);
  expect(data[3]).toBe(0);
  expect(pixels(data).orange).toBe(0);
  expect(pixels(data).blue).toBeGreaterThan(15000);
  await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
  await expect(page.locator("[data-outlook-capture]")).toHaveCount(0);
  await expect(page.getByTestId("editor-canvas").locator('[data-node-id="compute"]')).toBeVisible();
});

test("GIF keeps icons, moves flow markers, preserves the first frame and honors timing", async ({ page }) => {
  const dialog = await open(page);
  await dialog.getByRole("button", { name: "Animated GIF" }).click();
  await dialog.getByLabel("Duration").selectOption("1");
  await dialog.getByLabel("Frame rate").selectOption("4");
  await dialog.getByLabel("Loop animation").uncheck();
  await dialog.getByRole("button", { name: "Create GIF" }).click();
  const file = await download(page, "GIF");
  const gif = sharp(file, { animated: true });
  const metadata = await gif.metadata();
  expect(metadata).toMatchObject({ width: 600, pages: 4, delay: [250, 250, 250, 250] });
  expect(file.includes("NETSCAPE2.0")).toBe(false);
  const bytes = await gif.ensureAlpha().raw().toBuffer();
  const size = bytes.length / 4;
  const frames = [0, 1, 2, 3].map((i) => bytes.subarray(i * size, (i + 1) * size));
  for (const frame of frames) {
    const colors = pixels(frame);
    expect(Math.min(colors.blue, colors.orange, colors.green)).toBeGreaterThan(10);
    expect(colors.hidden).toBe(0);
  }
  expect(frames[0].equals(frames[1])).toBe(false);
  await expect(page.locator("[data-outlook-capture]")).toHaveCount(0);
});

test("a slide sequence animates between slides and leaves the editor on the original slide", async ({ page }) => {
  const dialog = await open(page, {
    ...diagram,
    connections: [],
    presentations: {
      v: 2,
      d: [{ s: [{ t: "Main" }, { t: "Red", d: { o: [[2, "/nodes/0/backgroundColor", "#ff0000"]] } }] }],
    },
  });
  await dialog.getByRole("button", { name: "Animated GIF" }).click();
  await dialog.getByLabel("Content").selectOption("sequence");
  await dialog.getByLabel("To slide").fill("1");
  await expect(dialog.getByRole("button", { name: "Create GIF" })).toBeDisabled();
  await dialog.getByLabel("To slide").fill("2");
  await dialog.getByLabel("Sec / slide").selectOption("1");
  await dialog.getByLabel("Frame rate").selectOption("4");
  await dialog.getByRole("button", { name: "Create GIF" }).click();
  const bytes = await download(page, "GIF");
  const gif = sharp(bytes, { animated: true });
  const metadata = await gif.metadata();
  expect(metadata.loop).toBe(0);
  expect(metadata.pages).toBeGreaterThan(2);
  expect(metadata.delay?.reduce((a, b) => a + b, 0)).toBe(2000);
  const frames = await gif.ensureAlpha().raw().toBuffer();
  const size = frames.length / metadata.pages!;
  expect(pixels(frames.subarray(0, size)).blue).toBeGreaterThan(100);
  expect(pixels(frames.subarray(-size)).red).toBeGreaterThan(100);
  await dialog.getByRole("button", { name: "Close", exact: true }).first().click();
  await expect(page.locator("[data-outlook-capture]")).toHaveCount(0);
});

test("a chart reveal has a complete first and final frame and smaller intermediate steps", async ({ page }) => {
  const dialog = await open(page, {
    nodes: [
      {
        type: "generic.chart.pie",
        id: "pie",
        label: "Share",
        x: 400,
        y: 200,
        width: 220,
        height: 220,
        sizeMode: "custom",
        chart: {
          kind: "pie",
          series: [
            { name: "A", value: 45, color: "#ff0000" },
            { name: "B", value: 55, color: "#1d4ed8" },
          ],
        },
      },
    ],
    connections: [],
  });
  await dialog.getByRole("button", { name: "Animated GIF" }).click();
  await dialog.getByLabel("Duration").selectOption("1");
  await dialog.getByLabel("Frame rate").selectOption("4");
  await dialog.getByLabel("Email width").selectOption("custom");
  await dialog.getByLabel("Custom width").fill("320");
  await dialog.getByRole("button", { name: "Create GIF" }).click();
  const gif = sharp(await download(page, "GIF"), { animated: true });
  const meta = await gif.metadata();
  expect(meta).toMatchObject({ width: 320, pages: 4, loop: 0 });
  const frames = await gif.ensureAlpha().raw().toBuffer();
  const size = frames.length / 4;
  const first = frames.subarray(0, size);
  const colors = pixels(first);
  expect(Math.min(colors.red, colors.blue)).toBeGreaterThan(400);
  const partial = pixels(frames.subarray(size, 2 * size));
  expect(partial.red + partial.blue).toBeLessThan(colors.red + colors.blue);
  expect(first.equals(frames.subarray(-size))).toBe(true);
});

test("oversized GIFs are rejected and cancelling an in-progress export cleans up", async ({ page }) => {
  const dialog = await open(page);
  await dialog.getByRole("button", { name: "Animated GIF" }).click();
  await dialog.getByLabel("Resolution").selectOption("2");
  await dialog.getByLabel("Email width").selectOption("800");
  await dialog.getByLabel("Duration").selectOption("10");
  await dialog.getByLabel("Frame rate").selectOption("15");
  await dialog.getByRole("button", { name: "Create GIF" }).click();
  await expect(dialog.getByRole("alert")).toContainText("smaller GIF");
  await dialog.getByLabel("Resolution").selectOption("1");
  await dialog.getByLabel("Duration").selectOption("3");
  await dialog.getByRole("button", { name: "Create GIF" }).click();
  await expect(dialog.getByRole("status")).toContainText("Rendering frame");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator("[data-outlook-capture]")).toHaveCount(0);
  await expect(page.getByTestId("editor-canvas").locator('[data-node-id="compute"]')).toBeVisible();
  await page.locator('[data-tutorial-id="file-menu"]').click();
  await page.getByRole("menuitem", { name: "Export GIF", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("radio", { name: "GIF (animated)" })).toBeChecked();
});

test("editable email keeps rich text, safe links, sections, chart values and grids as native HTML", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-write", "clipboard-read"]);
  const data = {
    ...diagram,
    globalProperties: { team: "R&D" },
    nodes: [
      ...diagram.nodes,
      {
        id: "title",
        type: "generic.text.textbox",
        x: 100,
        y: 310,
        width: 540,
        height: 60,
        label: "%team% · %slide% of %slides%",
        richLabel: [{ text: "%team% · %slide% of %slides%", bold: true }],
        linkUrl: "https://example.com/report",
      },
      {
        id: "segment",
        ...PALETTE.segmentedRectangle,
        x: 100,
        y: 500,
        width: 480,
        height: 80,
        segmentedRectangleSections: [
          { id: "a", label: "Design", fill: "#ffe066" },
          { id: "b", label: "Build", fill: "#f3b0ce" },
        ],
      },
      {
        id: "chart",
        type: "generic.chart.bar",
        x: 100,
        y: 750,
        width: 420,
        height: 150,
        chart: {
          kind: "bar",
          series: [{ name: "Requests", values: [15, 30], color: "#26ceaa" }],
          categoryLabels: ["May", "June"],
        },
      },
      {
        id: "grid",
        ...PALETTE.gridChart,
        x: 100,
        y: 1100,
        width: 440,
        height: 200,
        chart: { kind: "grid", cols: 2, rows: 1, cells: [{ text: "Approved" }, { text: "Pending" }] },
      },
      {
        id: "untrusted",
        type: "generic.text.text",
        x: 100,
        y: 1500,
        label: '<img src="bad">',
        linkUrl: "javascript:alert(1)",
      },
      {
        id: "progress",
        type: "generic.object.progress-bar",
        x: 100,
        y: 1700,
        width: 240,
        height: 60,
        progressPercent: 73,
        progressShowPercent: true,
      },
    ],
  };
  const dialog = await open(page, data);
  await dialog.getByRole("button", { name: "Editable HTML" }).click();
  await expect(dialog.getByLabel("Resolution")).toHaveCount(0);
  const frame = dialog.frameLocator("iframe");
  await expect(frame.getByText("Gateway")).toBeVisible();
  await expect(frame.getByText("EC2", { exact: true })).toBeVisible();
  await expect(frame.getByText("→")).toBeVisible();
  await expect(frame.getByRole("link")).toHaveAttribute("href", "https://example.com/report");
  await expect(frame.getByRole("link")).toHaveText("R&D · 1 of 1");
  await expect(frame.getByText("Design")).toBeVisible();
  await expect(frame.getByText("Build")).toBeVisible();
  await expect(frame.getByText("Approved")).toBeVisible();
  await expect(frame.getByText("May · Requests")).toBeVisible();
  await expect(frame.getByText("73%")).toBeVisible();
  await expect(frame.locator("img,script")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Mobile" }).click();
  await expect.poll(() => frame.locator("body").evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(320);
  await expect(frame.locator("td.dw-email-column").first()).toHaveCSS("display", "block");
  const html = (await download(page, "HTML")).toString();
  expect(html).toContain("font-weight: bold");
  expect(html).toContain("&lt;img");
  expect(html).not.toMatch(/javascript:|Hidden|aws\/Architecture|<script/i);
  await dialog.getByRole("button", { name: "Copy for Outlook" }).click();
  await expect(dialog.getByRole("button", { name: "Copied" })).toBeVisible();
  const [markup, text] = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    return Promise.all(["text/html", "text/plain"].map(async (t) => (await item.getType(t)).text()));
  });
  expect(markup).toContain("<table");
  expect(markup).toContain("Design");
  expect(text).toContain("R&D");
  expect(text).toContain("June · Requests");
  expect(text).toContain("30");
  expect(text).not.toContain("Hidden");
  const eml = (await download(page, "EML")).toString();
  expect(eml).toContain("multipart/alternative");
  expect(eml).not.toContain("Content-ID");
});

test("hybrid embeds offline icons and complex fills, while keeping text editable and matching EML content IDs", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-write", "clipboard-read"]);
  const dialog = await open(page, {
    ...diagram,
    nodes: [
      ...diagram.nodes,
      {
        ...diagram.nodes[0],
        id: "gradient",
        y: 380,
        label: "Multi-colour",
        backgroundStyle: "gradient",
        backgroundColors: ["#2266aa", "#ef7711"],
      },
      { ...diagram.nodes[0], id: "glass", y: 600, label: "Frosted", backgroundStyle: "frosted" },
      {
        id: "metric",
        type: "generic.card.icon-border",
        x: 100,
        y: 900,
        width: 360,
        height: 160,
        card: {
          templateId: "icon-border",
          elements: {
            id: "root",
            kind: "section",
            layout: { flexDirection: "row" },
            children: [
              { id: "icon", kind: "icon-slot", iconRef: PALETTE.ec2 },
              { id: "value", kind: "text", text: "99.9% uptime", fontWeight: "bold" },
            ],
          },
        },
      },
    ],
  });
  await dialog.getByRole("button", { name: "Hybrid" }).click();
  const frame = dialog.frameLocator("iframe");
  await expect(frame.getByText("Gateway")).toBeVisible({ timeout: 20000 });
  await expect(frame.getByText("99.9% uptime")).toBeVisible();
  await expect(frame.locator("img")).toHaveCount(4);
  const sources = await frame.locator("img").evaluateAll(async (imgs) =>
    Promise.all(
      imgs.map(async (img) => {
        if (!(img instanceof HTMLImageElement)) throw new Error("Expected an inline image");
        await img.decode();
        return img.src;
      }),
    ),
  );
  expect(sources.every((s) => s.startsWith("data:image/png;base64,"))).toBe(true);
  const png = Buffer.from(sources[0].split(",")[1], "base64");
  expect(pixels(await sharp(png).ensureAlpha().raw().toBuffer()).orange).toBeGreaterThan(30);
  const html = (await download(page, "HTML")).toString();
  expect(html).not.toMatch(/Hidden|http:|https:|aws\/Architecture/);
  const eml = (await download(page, "EML")).toString();
  expect(eml).toContain("X-Unsent: 1");
  expect(eml).toContain("multipart/related");
  const htmlPart = eml.split("Content-Type: text/html; charset=UTF-8")[1].split("\r\n\r\n")[1].split("\r\n--")[0];
  const embedded = Buffer.from(htmlPart, "base64").toString();
  expect(embedded).toContain("Gateway");
  expect(embedded).not.toContain("data:image");
  const ids = Array.from(eml.matchAll(/Content-ID: <([^>]+)>/g), (m) => m[1]);
  expect(ids).toHaveLength(4);
  ids.forEach((id) => expect(embedded).toContain('src="cid:' + id + '"'));
  expect(eml.replace(/\r\n/g, "")).toContain(sources[0].split(",")[1]);
  await context.setOffline(true);
  await dialog.getByRole("button", { name: "Copy for Outlook" }).click();
  await expect(dialog.getByRole("button", { name: "Copied" })).toBeVisible();
  const pasted = await page.evaluate(async () =>
    (await (await navigator.clipboard.read())[0].getType("text/html")).text(),
  );
  expect(pasted).toContain("Gateway");
  expect(pasted).toContain(sources[0]);
});

test("switching Outlook formats respects selection and clears stale previews", async ({ page }) => {
  const dialog = await open(
    page,
    { ...diagram, nodes: [{ ...diagram.nodes[0], x: 395, y: 270 }, ...diagram.nodes.slice(1)] },
    true,
  );
  await dialog.getByRole("button", { name: "Hybrid" }).click();
  await expect(dialog.frameLocator("iframe").getByText("Gateway")).toBeVisible();
  expect((await download(page, "HTML")).toString()).not.toContain("EC2");
  await dialog.getByLabel("Content").selectOption("current");
  await expect(dialog.frameLocator("iframe").locator("img")).toHaveCount(1);
  await dialog.getByRole("button", { name: "Editable HTML" }).click();
  await expect(dialog.frameLocator("iframe").getByText("EC2", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Static PNG" }).click();
  await expect(dialog.getByRole("img")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Download PNG" })).toBeEnabled();
  await expect(dialog.locator("iframe")).toHaveCount(0);
});
