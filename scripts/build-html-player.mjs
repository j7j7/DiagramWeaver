// Build the existing React presentation player as a single, self-contained browser script.
// Use the compiler shipped with Next so corporate builds need no extra packages.
import { createRequire } from "node:module";
import fs from "node:fs/promises";
import path from "node:path";
import postcss from "postcss";
import tailwind from "tailwindcss";

const require = createRequire(import.meta.url);
const { webpack } = require("next/dist/compiled/webpack/webpack");

async function build() {
  const output = path.resolve(".next/cache/html-player");
  const compiler = webpack({
    mode: "production",
    entry: "./src/html-player.tsx",
    output: { path: output, filename: "player.js", publicPath: "" },
    resolve: { extensions: [".ts", ".tsx", ".js", ".mjs", ".json"], alias: { "@": path.resolve("src") } },
    module: { rules: [{ test: /\.tsx?$/, loader: require.resolve("./html-player-loader.js") }] },
    plugins: [new webpack.optimize.LimitChunkCountPlugin({ maxChunks: 1 })],
    performance: false,
    optimization: { minimize: false },
  });
  await new Promise((resolve, reject) => {
    compiler.run((error, stats) => {
      compiler.close(() => {});
      if (error) return reject(error);
      if (stats.hasErrors()) return reject(new Error(stats.toString({ all: false, errors: true })));
      resolve();
    });
  });
  const { minify, loadBindings } = require("next/dist/build/swc");
  await loadBindings();
  const { code: script } = await minify(await fs.readFile(path.join(output, "player.js"), "utf8"), {
    format: { comments: "some", inlineScript: true },
  });
  const source = "src/app/globals.css";
  const { css } = await postcss([tailwind("./tailwind.config.ts")]).process(await fs.readFile(source, "utf8"), { from: source });
  await fs.writeFile("public/dw-html-player.json", JSON.stringify({ script, css }));
}

build().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
