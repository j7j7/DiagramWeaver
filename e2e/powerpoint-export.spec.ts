import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import JSZip from "@/vendor/powerpoint/jszip";
import { getDefaultLayersConfig } from "@/lib/layers-utils";
import { PALETTE } from "./helpers/palette-items";

const layers = getDefaultLayersConfig();
layers.layers.push({ ...layers.layers[0], id: "private", name: "Hidden", visible: false });
const diagram = {
  layers,
  nodes: [
    {
      id: "gateway", type: "generic.object.rectangle", label: "API & gateway", x: 100, y: 100,
      width: 180, height: 80, backgroundStyle: "solid", backgroundColor: "#dbeafe",
      borderStyle: "solid", borderColor: "#1d4ed8", textColor: "#1e3a8a", fontSize: 18,
    },
    {
      id: "shield", type: "generic.icon.shield", iconType: "lucide", iconName: "Shield",
      iconColor: "#dc2626", iconColorEnabled: true, label: "Shield", x: 400, y: 100,
    },
    { id: "compute", ...PALETTE.ec2, x: 600, y: 100 },
    { id: "caption", type: "generic.text.textbox", label: "Slide %slide% of %slides%", x: 100, y: 300, fontSize: 24 },
    {
      id: "circle", type: "generic.object.circle", label: "Cache", x: 600, y: 300,
      width: 100, height: 100, backgroundStyle: "solid", backgroundColor: "#ccfbf1",
      borderColor: "#0f766e", borderStyle: "solid",
    },
    { id: "secret", type: "generic.text.text", label: "Hidden node", x: 100, y: 500, layer: "private" },
  ],
  connections: [
    { id: "a", from: "gateway", to: "shield", arrow: true, text: "Verify", color: "#059669" },
    { id: "b", from: "shield", to: "compute", arrow: true },
  ],
};

async function openDiagram(page: Page, data: object) {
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
}

async function openExport(page: Page) {
  await page.locator('[data-tutorial-id="file-menu"]').click();
  await page.getByRole("menuitem", { name: "Export PowerPoint" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("radio", { name: "PowerPoint (.pptx)" })).toBeChecked();
  return dialog;
}

async function downloadDeck(page: Page) {
  const [file] = await Promise.all([
    page.waitForEvent("download", { timeout: 30000 }),
    page.getByRole("dialog").getByRole("button", { name: "Export", exact: true }).click(),
  ]);
  expect(file.suggestedFilename()).toBe("Architecture.pptx");
  await expect(page.locator("[data-pptx-host]")).toHaveCount(0);
  return JSZip.loadAsync(await readFile(await file.path()));
}

// Check the embedded pixels too. A valid image relationship can still point at a blank icon.
async function inspectPictures(page: Page, deck: JSZip) {
  const files = deck.file(/^ppt\/media\/.*\.png$/);
  return page.evaluate(async (images) => Promise.all(images.map(async (base64) => {
    const image = new Image();
    image.src = "data:image/png;base64," + base64;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    const { data } = ctx.getImageData(0, 0, image.width, image.height);
    let red = 0, orange = 0, green = 0, transparent = 0, caption = 0;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
      if (a === 0) transparent++;
      if (r > 190 && g < 70 && b < 70) red++;
      if (r > 200 && g > 80 && g < 170 && b < 55) orange++;
      if (r < 30 && g > 120 && b > 80) green++;
      if (i > data.length * 0.75 && a > 150 && r < 100 && g < 100 && b < 100) caption++;
    }
    return { red, orange, green, transparent, caption, width: image.width, height: image.height };
  })), await Promise.all(files.map((file) => file.async("base64"))));
}

test("editable PowerPoint keeps shapes, icons, labels and the connection layer separate", async ({ page }) => {
  await openDiagram(page, diagram);
  const canvas = page.getByTestId("editor-canvas");
  const layer = canvas.locator("[data-diagram-layer]");
  // Import schedules a fit-to-view after the tab opens. Capture the settled transform.
  await expect.poll(() => layer.evaluate(el => getComputedStyle(el).transform)).not.toBe("matrix(1, 0, 0, 1, 0, 0)");
  const dialog = await openExport(page);
  const before = await layer.evaluate(el => getComputedStyle(el).transform);
  await dialog.getByRole("radio", { name: "Editable items" }).click();
  const deck = await downloadDeck(page);
  const xml = await deck.file("ppt/slides/slide1.xml")!.async("text");
  expect(xml).toContain("API &amp; gateway");
  expect(xml).toContain("Slide 1 of 1");
  expect(xml).toContain('prst="ellipse"');
  expect(xml).toContain('val="DBEAFE"');
  expect(xml).not.toContain("Hidden node");
  expect(xml.match(/<p:sp>/g)).toHaveLength(3);
  expect(xml.match(/<p:pic>/g)).toHaveLength(3);
  const frameHeights = await page.evaluate((xml) => {
    const doc = new DOMParser().parseFromString(xml, "application/xml");
    return Array.from(doc.getElementsByTagName("p:sp"), (shape) =>
      Number(shape.getElementsByTagName("a:ext")[0].getAttribute("cy")));
  }, xml);
  expect(frameHeights[1]).toBeGreaterThan(frameHeights[0]); // Auto-sized textbox has a 120px inner frame.
  const images = await inspectPictures(page, deck);
  expect(images).toHaveLength(3);
  expect(images.every((img) => img.transparent > 100)).toBe(true);
  expect(images.some((img) => img.green > 100 && !img.red && !img.orange)).toBe(true);
  expect(images.some((img) => img.red > 100 && img.caption > 50)).toBe(true);
  expect(images.some((img) => img.orange > 100 && img.caption > 50)).toBe(true);
  await expect(layer).toHaveCSS("transform", before);
});

test("PowerPoint deck preserves picture content, slide order, range and original numbering", async ({ page }) => {
  await openDiagram(page, { ...diagram, presentations: { v: 2, d: [{ s: [
    { t: "Master" },
    { t: "Second", d: { o: [[2, "/nodes/0/label", "Second gateway"]] } },
    { t: "Third", d: { o: [[2, "/nodes/0/label", "Third gateway"]] } },
  ] }] } });
  const dialog = await openExport(page);
  await expect(dialog.getByRole("radio", { name: "Match appearance" })).toBeChecked();
  await dialog.getByRole("radio", { name: /Low \(1x\)/ }).click();
  const pictures = await downloadDeck(page);
  const images = await inspectPictures(page, pictures);
  expect(images).toHaveLength(3);
  for (const img of images) {
    expect(img).toMatchObject({ width: 1280, height: 720 });
    expect(Math.min(img.red, img.orange, img.green)).toBeGreaterThan(80);
  }
  await openExport(page);
  await dialog.getByRole("radio", { name: "Editable items" }).click();
  await dialog.getByRole("radio", { name: "Range" }).click();
  await dialog.getByLabel("From", { exact: true }).fill("2");
  await dialog.getByLabel("To", { exact: true }).fill("1");
  await expect(dialog.getByRole("button", { name: "Export", exact: true })).toBeDisabled();
  await dialog.getByLabel("To", { exact: true }).fill("3");
  const deck = await downloadDeck(page);
  expect(deck.file(/^ppt\/slides\/slide\d+\.xml$/)).toHaveLength(2);
  for (const [index, label] of ["Second gateway", "Third gateway"].entries()) {
    const xml = await deck.file(`ppt/slides/slide${index + 1}.xml`)!.async("text");
    expect(xml).toContain(label);
    expect(xml).toContain(`Slide ${index + 2} of 3`);
  }
  await expect(page.getByTestId("editor-canvas").getByText("API & gateway")).toBeVisible();
});

test("cancelling the PowerPoint picker leaves the editor available for another export", async ({ page }) => {
  await openDiagram(page, diagram);
  await page.evaluate(() => {
    window.showSaveFilePicker = async (options) => {
      sessionStorage.setItem("pickedName", options?.suggestedName ?? "");
      throw new DOMException("Cancelled", "AbortError");
    };
  });
  const dialog = await openExport(page);
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => sessionStorage.getItem("pickedName"))).toBe("Architecture.pptx");
  await expect(page.getByText("PowerPoint export failed")).toHaveCount(0);
  await expect(page.locator("[data-pptx-host]")).toHaveCount(0);
  await openExport(page);
  await page.evaluate(() => {
    Object.defineProperty(window, "showSaveFilePicker", {
      value: async () => ({
        createWritable: async () => ({
          async write(blob: Blob) {
            sessionStorage.setItem("savedType", blob.type);
            sessionStorage.setItem("signature", await blob.slice(0, 2).text());
          },
          async close() { sessionStorage.setItem("closed", "yes"); },
        }),
      }),
    });
  });
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => [sessionStorage.savedType, sessionStorage.signature, sessionStorage.closed]))
    .toEqual(["application/vnd.openxmlformats-officedocument.presentationml.presentation", "PK", "yes"]);
});

test("gradient and mesh shapes keep their colours and frosted glass samples the original backdrop", async ({ page }) => {
  const style = { sizeMode: "custom", borderStyle: "none", textPosition: "center", textColor: "#ffffff" };
  await openDiagram(page, {
    canvasBackgroundColor: "#101B33",
    nodes: [
      {
        ...style, id: "base", type: "generic.object.rounded-rectangle", x: 40, y: 110, width: 440, height: 310,
        backgroundStyle: "gradient", backgroundColors: ["#3730a3", "#0891b2"], gradientAngle: 45,
      },
      {
        ...style, id: "light", type: "generic.object.circle", x: 90, y: 138, width: 200, height: 200,
        backgroundStyle: "solid", backgroundColor: "#fdba74",
      },
      {
        ...style, id: "glass", type: "generic.object.rounded-rectangle", x: 130, y: 202, width: 310, height: 170,
        backgroundStyle: "frosted", frostedDiffusion: 0.85, frostedTransparency: 0.5, label: "Glass",
      },
      {
        ...style, id: "hex", type: "generic.object.hexagon", x: 525, y: 132, width: 234, height: 246,
        backgroundStyle: "gradient", backgroundColors: ["#fdba74", "#db2777"], gradientAngle: 45, label: "Linear",
      },
      {
        ...style, id: "star", type: "generic.object.star", x: 790, y: 124, width: 260, height: 260,
        backgroundStyle: "mesh_gradient", backgroundColor: "#06b6d4", label: "Mesh",
      },
    ],
    connections: [],
  });
  const dialog = await openExport(page);
  await dialog.getByRole("radio", { name: "Editable items" }).click();
  const deck = await downloadDeck(page);
  const xml = await deck.file("ppt/slides/slide1.xml")!.async("text");
  expect(xml).toContain('val="101B33"');
  const images = await Promise.all(deck.file(/^ppt\/media\/.*\.png$/).map((file) => file.async("base64")));
  expect(images).toHaveLength(4);
  const samples = await page.evaluate(async (images) => Promise.all(images.map(async (base64) => {
    const image = new Image();
    image.src = "data:image/png;base64," + base64;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 100;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0, 100, 100);
    function pixel(x: number, y: number) {
      return Array.from(ctx.getImageData(x, y, 1, 1).data);
    }
    return { left: pixel(23, 31), right: pixel(77, 31), top: pixel(50, 34), bottom: pixel(50, 62), corner: pixel(0, 0) };
  })), images);
  const [base, glass, linear, mesh] = samples;
  for (const img of samples) expect(img.corner[3]).toBe(0);
  expect(base.right[1] - base.left[1]).toBeGreaterThan(20);
  // The orange circle contributes warm light on the left, smoothly fading into blue.
  expect(glass.left[0] - glass.right[0]).toBeGreaterThan(50);
  expect(glass.left[0]).toBeLessThan(235);
  expect(glass.left[3]).toBeGreaterThan(240);
  expect(linear.left[1] - linear.right[1]).toBeGreaterThan(30);
  expect(mesh.top[3]).toBe(255);
  expect(mesh.bottom[3]).toBe(255);
  expect(mesh.top).not.toEqual(mesh.bottom);
});

test("a shadowed shape retains the soft falloff below its picture", async ({ page }) => {
  await openDiagram(page, {
    nodes: [
      { ...diagram.nodes[0], sizeMode: "custom", shadow: true },
      { ...diagram.nodes[4], sizeMode: "custom" },
    ],
    connections: [],
  });
  const dialog = await openExport(page);
  await dialog.getByRole("radio", { name: "Editable items" }).click();
  const deck = await downloadDeck(page);
  const pictures = deck.file(/^ppt\/media\/.*\.png$/);
  expect(pictures).toHaveLength(1);
  const [near, edge] = await page.evaluate(async (base64) => {
    const img = new Image();
    img.src = "data:image/png;base64," + base64;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const alphaAt = (y: number) => ctx.getImageData(img.width / 2, y, 1, 1).data[3];
    return [alphaAt(img.height * 0.7), alphaAt(img.height - 1)];
  }, await pictures[0].async("base64"));
  expect(near).toBeGreaterThan(8);
  expect(edge).toBeLessThan(4);
});

for (const mode of ["Match appearance", "Editable items"]) {
  test(`PowerPoint preserves segmented rectangle label alignment in ${mode}`, async ({ page }) => {
    await openDiagram(page, {
      canvasBackgroundColor: "#ffffff",
      nodes: [{
        id: "bar", ...PALETTE.segmentedRectangle, x: 100, y: 100, width: 600, height: 150,
        sizeMode: "custom", borderStyle: "none", textColor: "#000000", fontSize: 18,
        textJustify: "center", textVerticalPosition: "middle",
        segmentedRectangleSections: ["top", "middle", "bottom"].map((align) => ({
          id: align, fillStyle: "solid", fill: "#66dddd", label: "Section\nOne",
          richLabel: [{ text: "Section" }, { text: "\n" }, { text: "One" }],
          labelVerticalAlign: align,
        })),
      }],
      connections: [],
    });
    const dialog = await openExport(page);
    await dialog.getByRole("radio", { name: mode }).click();
    await dialog.getByRole("radio", { name: /Low \(1x\)/ }).click();
    const deck = await downloadDeck(page);
    const pictures = deck.file(/^ppt\/media\/.*\.png$/);
    expect(pictures).toHaveLength(1);

    // Measure the ink in the actual embedded picture, relative to the coloured band.
    const centres = await page.evaluate(async (base64) => {
      const image = new Image();
      image.src = "data:image/png;base64," + base64;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(image, 0, 0);
      const { data, width, height } = ctx.getImageData(0, 0, image.width, image.height);
      const ink = Array.from({ length: 3 }, () => ({ top: height, bottom: -1 }));
      let top = height, bottom = -1;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          if (data[i + 3] < 200 || data[i] > 130) continue;
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
          if (data[i + 1] > 60) continue;
          const section = ink[Math.floor(x * 3 / width)];
          section.top = Math.min(section.top, y);
          section.bottom = Math.max(section.bottom, y);
        }
      }
      return ink.map((box) => {
        if (box.bottom < box.top) throw new Error("Missing segment label");
        return ((box.top + box.bottom) / 2 - top) / (bottom - top);
      });
    }, await pictures[0].async("base64"));
    expect(centres[0]).toBeLessThan(0.25);
    expect(centres[1]).toBeCloseTo(0.5, 1);
    expect(centres[2]).toBeGreaterThan(0.75);
  });
}
