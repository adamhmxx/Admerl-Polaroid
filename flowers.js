"use strict";
// ---- Clay flower pins: soft, matte, puffy shapes lit like modelling clay ----
const FLOWER_SHAPES = [
  { key:"blossom",   label:"Blossom" },
  { key:"daisy",     label:"Daisy" },
  { key:"sakura",    label:"Sakura" },
  { key:"tulip",     label:"Tulip" },
  { key:"rose",      label:"Rose" },
  { key:"sunflower", label:"Sunflower" },
  { key:"orchid",    label:"Orchid" },
  { key:"jasmine",   label:"Jasmine" },
  { key:"frangipani",label:"Frangipani" },
  { key:"hibiscus",  label:"Hibiscus" },
  { key:"lily",      label:"Lily" },
  { key:"lotus",     label:"Lotus" },
  { key:"hydrangea", label:"Hydrangea" }
];
// Soft, calm pastels: gentle but never washed out.
const FLOWER_COLORS = {
  pink:     { p:"#F2A5C0", c:"#F3CF7E", label:"Bubblegum" },
  peach:    { p:"#F4B49A", c:"#F6D58C", label:"Peach" },
  butter:   { p:"#F3D27E", c:"#EFAE6A", label:"Butter" },
  mint:     { p:"#9DD6BE", c:"#F3CF7E", label:"Mint" },
  sky:      { p:"#9DC3EA", c:"#F3CF7E", label:"Sky" },
  lavender: { p:"#BCA8E8", c:"#F3CF7E", label:"Lavender" },
  coral:    { p:"#F0A1A6", c:"#F6D58C", label:"Coral" },
  cream:    { p:"#F3BA82", c:"#F6DA94", label:"Tangerine" },
  cherry:   { p:"#E08A93", c:"#F3CF7E", label:"Cherry" }
};
function hexRgb(h){ const n = parseInt(h.slice(1), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
function rgbHex(r, g, b){ return "#" + [r, g, b].map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join(""); }
function shade(h, amt){ const [r, g, b] = hexRgb(h); if (amt >= 0) return rgbHex(r + (255 - r) * amt, g + (255 - g) * amt, b + (255 - b) * amt); const k = 1 + amt; return rgbHex(r * k, g * k * .97, b * k); }
function flowerColors(color){
  const preset = FLOWER_COLORS[color];
  const p = preset ? preset.p : (/^#[0-9a-f]{6}$/i.test(color || "") ? color : FLOWER_COLORS.pink.p);
  const c = preset ? preset.c : "#FFE08A";
  return { p, pl: shade(p, .14), pd: shade(p, -.16), pe: shade(p, -.3), c, cl: shade(c, .35), cd: shade(c, -.2) };
}
// Moves a path's points by a "rotate(a cx cy)" or "translate(x y) rotate(a)" transform, so a petal can be drawn
// in place without an SVG transform (lighting and gradients then come from the same side on every petal).
function placePath(d, tf){
  let tx = 0, ty = 0, a = 0, cx = 0, cy = 0, m;
  if ((m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(tf))) { tx = +m[1]; ty = +m[2]; }
  if ((m = /rotate\(([-\d.]+)(?: ([-\d.]+) ([-\d.]+))?\)/.exec(tf))) { a = +m[1] * Math.PI / 180; cx = +(m[2] || 0); cy = +(m[3] || 0); }
  const cos = Math.cos(a), sin = Math.sin(a);
  const nums = d.match(/[A-Za-z]|-?\d*\.?\d+/g), outp = [];
  let pend = null;
  for (const t of nums) {
    if (/[A-Za-z]/.test(t)) { outp.push(t); continue; }
    if (pend === null) { pend = +t; continue; }
    const x = pend - cx, y = +t - cy;
    outp.push((x * cos - y * sin + cx + tx).toFixed(2), (x * sin + y * cos + cy + ty).toFixed(2)); pend = null;
  }
  return outp.join(" ");
}
// The soft clay light used by every piece: a blurred copy of its outline as a height map gives rounded edges
// (diffuse light) and a gentle sheen (specular light).
const clayFilter = id => `<filter id="${id}k" x="-25%" y="-25%" width="150%" height="150%" color-interpolation-filters="sRGB">
      <feGaussianBlur in="SourceAlpha" stdDeviation="3.4" result="h"/>
      <feDiffuseLighting in="h" surfaceScale="3" diffuseConstant="1" lighting-color="#ffffff" result="d"><feDistantLight azimuth="225" elevation="58"/></feDiffuseLighting>
      <feSpecularLighting in="h" surfaceScale="3" specularConstant=".42" specularExponent="9" lighting-color="#ffffff" result="s"><feDistantLight azimuth="225" elevation="64"/></feSpecularLighting>
      <feComposite in="d" in2="SourceAlpha" operator="in" result="d2"/>
      <feComposite in="s" in2="SourceAlpha" operator="in" result="s2"/>
      <feComposite in="SourceGraphic" in2="d2" operator="arithmetic" k1=".46" k2=".6" result="lit"/>
      <feColorMatrix in="lit" type="saturate" values="1.04" result="sat"/>
      <feComposite in="sat" in2="s2" operator="arithmetic" k2="1" k3=".38" result="o"/>
      <feComposite in="o" in2="SourceAlpha" operator="in"/>
    </filter>`;
function flowerSVG(shape, color, uid){
  const k = flowerColors(color), id = "f" + String(uid).replace(/[^\w-]/g, "");
  // Each piece is lit on its own: a blurred copy of its outline acts as a height map, so edges curve away
  // softly (diffuse light) with a broad, dull highlight (specular) - the look of rolled clay, not plastic.
  // One light from the top left for the whole flower: a broad color gradient across it, and on each piece a
  // soft rounded edge (diffuse light on a blurred outline) with a small glossy highlight. No cast shadows.
  const defs = `<defs>
    <radialGradient id="${id}g" gradientUnits="userSpaceOnUse" cx="34" cy="28" r="82"><stop offset="0" stop-color="${k.pl}"/><stop offset=".42" stop-color="${k.p}"/><stop offset="1" stop-color="${k.pd}"/></radialGradient>
    <radialGradient id="${id}gd" gradientUnits="userSpaceOnUse" cx="34" cy="28" r="82"><stop offset="0" stop-color="${shade(k.p, .18)}"/><stop offset=".42" stop-color="${shade(k.p, -.12)}"/><stop offset="1" stop-color="${k.pe}"/></radialGradient>
    <radialGradient id="${id}ge" gradientUnits="userSpaceOnUse" cx="34" cy="28" r="82"><stop offset="0" stop-color="${k.p}"/><stop offset=".42" stop-color="${shade(k.p, -.2)}"/><stop offset="1" stop-color="${shade(k.p, -.4)}"/></radialGradient>
    <radialGradient id="${id}gl" gradientUnits="userSpaceOnUse" cx="34" cy="28" r="82"><stop offset="0" stop-color="${shade(k.p, .4)}"/><stop offset=".42" stop-color="${shade(k.p, .14)}"/><stop offset="1" stop-color="${k.p}"/></radialGradient>
    <radialGradient id="${id}b" cx=".36" cy=".3" r=".8"><stop offset="0" stop-color="${k.cl}"/><stop offset=".5" stop-color="${k.c}"/><stop offset="1" stop-color="${k.cd}"/></radialGradient>
    ${clayFilter(id)}
  </defs>`;
  const ring = (n, el, off = 0) => Array.from({ length: n }, (_, i) => el.replace(/ROT/g, (off + i * 360 / n).toFixed(2))).join("");
  const tone = f => ({ [k.p]: `url(#${id}g)`, PD: `url(#${id}gd)`, PE: `url(#${id}ge)`, PL: `url(#${id}gl)` })[f] || f;
  const piece = (d, fill, tf = "") => `<g filter="url(#${id}k)"><path d="${tf ? placePath(d, tf) : d}" fill="${tone(fill)}"/></g>`;
  const petals = (n, d, fill, off = 0) => Array.from({ length: n }, (_, i) => piece(d, fill, `rotate(${(off + i * 360 / n).toFixed(2)} 50 50)`)).join("");
  const ball = (r, fill, cx = 50, cy = 50) => `<g filter="url(#${id}k)"><circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill === k.c ? `url(#${id}b)` : tone(fill)}"/></g>`;
  let body = "";
  if (shape === "daisy") {
    body = petals(10, "M50 50 C42 44 39 26 42 17 C44 11 56 11 58 17 C61 26 58 44 50 50Z", k.p) + ball(13, k.c);
  } else if (shape === "sakura") {
    const d = "M50 52 C37 46 29 31 33 20 C36 13 43 13 46 18 L50 23 L54 18 C57 13 64 13 67 20 C71 31 63 46 50 52Z";
    const dots = ring(5, `<g transform="rotate(ROT 50 50)"><circle cx="50" cy="39" r="1.9" fill="${k.pd}" opacity=".55"/></g>`, 36);
    body = petals(5, d, k.p) + dots + ball(8.5, k.c);
  } else if (shape === "tulip") {
    const leafL = "M48 72 C38 72 27 80 23 90 C22 94 25 95 29 94 C39 92 47 86 51 78Z", leafR = "M52 72 C62 72 73 80 77 90 C78 94 75 95 71 94 C61 92 53 86 49 78Z";
    const back = "M45 10 C48 7 52 7 55 10 C67 18 73 40 68 61 C64 74 36 74 32 61 C27 40 33 18 45 10Z";
    const left = "M30 25 C45 26 54 48 51 74 C35 77 21 66 21 48 C21 36 24 28 30 25Z";
    const right = "M70 25 C55 26 46 48 49 74 C65 77 79 66 79 48 C79 36 76 28 70 25Z";
    body = piece(leafL, "#94D3A8") + piece(leafR, "#80C697") + piece(back, "PD") + piece(left, k.p) + piece(right, k.p);
  } else if (shape === "rose") {
    body = petals(5, "M50 50 C35 47 25 33 31 21 C36 12 64 12 69 21 C75 33 65 47 50 50Z", "PD") +
      petals(5, "M50 50 C40 47 34 38 38 30 C41 24 59 24 62 30 C66 38 60 47 50 50Z", k.p, 36) +
      ball(13, k.p) +
      `<path d="M50 41 C57 41 60 47 58 52 C56 57 48 58 45 54 C42 50 45 45 50 46 C54 47 54 51 51 52" fill="none" stroke="${k.pd}" stroke-width="1.8" stroke-linecap="round" opacity=".7"/>`;
  } else if (shape === "sunflower") {
    const seeds = Array.from({ length: 22 }, (_, i) => { const a = i * 2.39996, r = 2.7 * Math.sqrt(i + .6); return `<circle cx="${(50 + r * Math.cos(a)).toFixed(2)}" cy="${(50 + r * Math.sin(a)).toFixed(2)}" r="1.15" fill="#4A2C17" opacity=".45"/>`; }).join("");
    const d = "M50 50 C41 43 39 26 45 15 C47 11 53 11 55 15 C61 26 59 43 50 50Z";
    body = petals(11, d, "PD", 16.36) + petals(11, d, k.p) + ball(17, "#A9805F") + seeds;
  } else if (shape === "orchid") {
    const sepal = "M50 50 C43 40 42 22 47 14 C48.5 11 51.5 11 53 14 C58 22 57 40 50 50Z";
    const left = "M50 52 C38 57 19 53 14 41 C10 30 20 21 32 25 C43 29 49 40 50 52Z";
    const right = "M50 52 C62 57 81 53 86 41 C90 30 80 21 68 25 C57 29 51 40 50 52Z";
    const lip = "M50 53 C41 55 36 66 40 75 C43 82 57 82 60 75 C64 66 59 55 50 53Z";
    body = [0, 128, 232].map(a => piece(sepal, "PD", `rotate(${a} 50 50)`)).join("") +
      piece(left, k.p) + piece(right, k.p) + piece(lip, "PE") +
      ball(3.6, k.c, 50, 63) + ball(5.5, "#FFFDF7", 50, 50);
  } else if (shape === "jasmine") {
    body = petals(6, "M50 50 C40 44 36 27 42 16 C46 10 54 10 58 16 C64 27 60 44 50 50Z", k.p, 8) +
      ball(6.5, "PD") + ball(3, k.c);
  } else if (shape === "frangipani") {
    // Kamboja: five long petals that overlap like a pinwheel, with a warm yellow heart.
    const d = "M50 50 C42 49 33 42 31 31 C29 18 40 7 52 9 C61 11 64 21 60 32 C57 40 54 46 50 50Z";
    body = petals(5, d, k.p, 0) + ball(10, shade(k.c, .25)) + ball(6.5, k.c);
  } else if (shape === "hibiscus") {
    const d = "M50 52 C34 50 20 39 22 25 C24 11 43 7 51 15 C59 7 77 12 76 27 C75 41 63 50 50 52Z";
    body = petals(5, d, k.p) + ball(10, "PE") +
      piece("M48 47 L69 22 L73 25 L52 51Z", k.c) + ball(3.4, k.c, 72, 21) + ball(2.6, k.c, 66, 17) + ball(2.6, k.c, 76, 27);
  } else if (shape === "lily") {
    const d = "M50 50 C40 41 39 22 46 10 C48 7 52 7 54 10 C61 22 60 41 50 50Z";
    const stamens = ring(6, `<g transform="rotate(ROT 50 50)"><path d="M50 50 L50 30" stroke="#86C79B" stroke-width="1.4" stroke-linecap="round"/></g>`, 30) +
      Array.from({ length: 6 }, (_, i) => { const a = (30 + i * 60) * Math.PI / 180; return ball(2.6, "#D79A72", +(50 + 19 * Math.sin(a)).toFixed(2), +(50 - 19 * Math.cos(a)).toFixed(2)); }).join("");
    body = petals(3, d, "PD", 60) + petals(3, d, k.p) + stamens + ball(4.5, "#94D3A8");
  } else if (shape === "lotus") {
    const pad = "M12 80 C12 70 88 70 88 80 C88 90 12 90 12 80Z";
    const d = "M50 74 C39 62 39 36 46 22 C48 18 52 18 54 22 C61 36 61 62 50 74Z";
    body = piece(pad, "#94D3A8") +
      [-62, 62].map(a => piece(d, "PD", `rotate(${a} 50 74)`)).join("") +
      [-32, 32].map(a => piece(d, "PD", `rotate(${a} 50 74)`)).join("") +
      piece(d, k.p) + ball(4, k.c, 50, 66);
  } else if (shape === "hydrangea") {
    const fl = [[50, 50], [50, 32], [66, 41], [66, 59], [50, 68], [34, 59], [34, 41], [63, 24], [37, 24], [79, 50], [21, 50], [63, 76], [37, 76]];
    const pet = "M0 0 C-7 -4 -8 -12 0 -14 C8 -12 7 -4 0 0Z";
    body = ball(33, "PD") + fl.slice().reverse().map(([x, y], i) => {
      const f = i % 3 === 0 ? "PL" : i % 3 === 1 ? k.p : "PD", r = (i * 23) % 90;
      return [0, 90, 180, 270].map(a => piece(pet, f, `translate(${x} ${y}) rotate(${a + r})`)).join("") + ball(1.9, k.c, x, y);
    }).join("");
  } else { // blossom
    body = petals(5, "M50 51 C35 47 27 33 31 22 C35 12 65 12 69 22 C73 33 65 47 50 51Z", k.p) + ball(11.5, k.c);
  }
  return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" data-drawn="1" aria-hidden="true">${defs}${body}</svg>`;
}
// The clay lighting is costly to redraw, so each shape + color is drawn once into a picture and reused
// (panning and zooming then stay smooth, also with many flowers on a phone).
const FLOWER_PX = 512, flowerCache = new Map();
function flowerURL(shape, color){
  const key = (shape || "blossom") + "|" + (color || "pink");
  if (!flowerCache.has(key)) flowerCache.set(key, new Promise(res => {
    const src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(flowerSVG(shape, color, "r"));
    const im = new Image();
    im.onload = () => {
      try {
        const cv = document.createElement("canvas"); cv.width = cv.height = FLOWER_PX;
        cv.getContext("2d").drawImage(im, 0, 0, FLOWER_PX, FLOWER_PX);
        cv.toBlob(b => res(b ? URL.createObjectURL(b) : src), "image/png");
      } catch { res(src); }
    };
    im.onerror = () => res(src);
    im.src = src;
  }));
  return flowerCache.get(key);
}
// The empty board's picture: a little clay photo (pastel frame, sky, hills and sun) with a flower pin on top,
// in the flower pins' colors.
function photoIconSVG(uid){
  const id = "p" + uid, C = FLOWER_COLORS;
  const grad = (n, a, b) => `<linearGradient id="${id}${n}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
  const part = inner => `<g filter="url(#${id}k)">${inner}</g>`;
  const pin = flowerSVG("blossom", "butter", id + "f").replace('<svg viewBox="0 0 100 100"', '<svg x="58" y="2" width="30" height="30" viewBox="0 0 100 100"');
  return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" data-drawn="1" aria-hidden="true"><defs>${clayFilter(id)}` +
    grad("f", shade(C.pink.p, .14), shade(C.pink.p, -.08)) + grad("s", shade(C.sky.p, .28), C.sky.p) +
    grad("h", C.mint.p, shade(C.mint.p, -.14)) + grad("h2", shade(C.mint.p, .16), C.mint.p) +
    `<clipPath id="${id}c"><rect x="22" y="23" width="56" height="42" rx="7"/></clipPath></defs>` +
    part(`<rect x="12" y="13" width="76" height="74" rx="14" fill="url(#${id}f)"/>`) +
    part(`<rect x="22" y="23" width="56" height="42" rx="7" fill="url(#${id}s)"/>`) +
    `<g clip-path="url(#${id}c)">` +
      part(`<path d="M18 62 C28 46 38 44 48 54 C56 46 68 43 82 58 L82 70 L18 70Z" fill="url(#${id}h)"/>`) +
      part(`<path d="M18 70 C30 56 44 56 58 66 L58 72 L18 72Z" fill="url(#${id}h2)"/>`) +
    `</g>` +
    part(`<circle cx="38" cy="36" r="6.5" fill="${C.butter.p}"/>`) + pin + `</svg>`;
}
