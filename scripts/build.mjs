// Builds the site into dist/ for Vercel: index.html as is, styles.css, flowers.js and app.js minified.
// The readable files stay in the repo; this only makes what browsers download smaller.
import { mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { transformSync } from "esbuild";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "dist");
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
writeFileSync(join(out, "index.html"), readFileSync(join(root, "index.html")));
for (const [file, loader] of [["styles.css", "css"], ["flowers.js", "js"], ["app.js", "js"]]) {
  const src = readFileSync(join(root, file), "utf8");
  // Plain scripts (not modules): top-level names stay as they are, since flowers.js and app.js share them.
  const { code } = transformSync(src, { loader, minify: true, target: loader === "css" ? ["chrome100", "safari15"] : "es2020", legalComments: "none" });
  writeFileSync(join(out, file), code);
  console.log(`${file}: ${(src.length / 1024).toFixed(1)} KB -> ${(code.length / 1024).toFixed(1)} KB`);
}
