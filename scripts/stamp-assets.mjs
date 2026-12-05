// Stamps index.html's references to styles.css, flowers.js and app.js with a short hash of each file
// (e.g. app.js?v=3f9c2a1b7e), so browsers fetch the new file after a change and an open tab can tell that
// the site was updated. Run after editing any of them:  node scripts/stamp-assets.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let html = readFileSync(join(root, "index.html"), "utf8");
for (const file of ["styles.css", "flowers.js", "app.js"]) {
  const hash = createHash("sha1").update(readFileSync(join(root, file))).digest("hex").slice(0, 10);
  const re = new RegExp(`${file.replace(".", "\\.")}\\?v=[\\w-]+`, "g");
  if (!re.test(html)) throw new Error(`index.html does not reference ${file}?v=`);
  html = html.replace(re, `${file}?v=${hash}`);
}
writeFileSync(join(root, "index.html"), html);
console.log("Stamped asset versions in index.html");
