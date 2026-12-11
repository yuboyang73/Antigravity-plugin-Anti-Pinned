import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");

fs.mkdirSync(distDir, { recursive: true });

await esbuild.build({
  entryPoints: [path.join(rootDir, "src", "server.ts")],
  outfile: path.join(distDir, "server.cjs"),
  bundle: true,
  platform: "node",
  target: "node20",
  format: "cjs",
  sourcemap: false,
  minify: false,
});

const jsResult = await esbuild.build({
  entryPoints: [path.join(rootDir, "src", "app.ts")],
  bundle: true,
  write: false,
  platform: "browser",
  target: ["es2022"],
  format: "iife",
  minify: true,
});

const bundledJs = jsResult.outputFiles[0].text;
const cssText = fs.readFileSync(path.join(rootDir, "src", "styles.css"), "utf-8");
const templateHtml = fs.readFileSync(path.join(rootDir, "src", "app.html"), "utf-8");

const safeCss = cssText.replace(/<\/style>/gi, "<\\/style>");
const safeJs = bundledJs.replace(/<\/script>/gi, "<\\/script>");

const finalHtml = templateHtml
  .replace("/*__INLINE_CSS__*/", () => safeCss)
  .replace("/*__INLINE_JS__*/", () => safeJs);

const outHtmlPath = path.join(distDir, "app.html");
fs.writeFileSync(outHtmlPath, finalHtml, "utf-8");

const htmlSizeKb = (Buffer.byteLength(finalHtml, "utf-8") / 1024).toFixed(1);
const serverSizeKb = (fs.statSync(path.join(distDir, "server.cjs")).size / 1024).toFixed(1);
console.log(`Built dist/server.cjs (${serverSizeKb} KiB) and dist/app.html (${htmlSizeKb} KiB)`);
