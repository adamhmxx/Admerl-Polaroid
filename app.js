(() => {
"use strict";
const $ = s => document.querySelector(s);
const vp = $("#viewport"), world = $("#world");
const secLayer = $("#layer-sections"), itemLayer = $("#layer-items");
const marqueeEl = $("#marquee"), ctxEl = $("#ctx"), lbEl = $("#lb"), zoomPctEl = $("#zoomPct");
$("#emptyIcon").src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(photoIconSVG("e"));

/* ---------------- state ---------------- */
const cam = { x: 0, y: 0, s: 1 };
const items = new Map();          // id -> item data
const els = new Map();            // id -> element
const busy = new Set();           // ids being manipulated locally (ignore remote echoes)
let selected = new Set();
let tool = "select";
let mode = "loading";             // loading | db | local
let db = null, assets = null;
let maxZ = 0;
let spaceDown = false;
let gesture = null;
const touches = new Map();
let firstLoad = true;

// Vintage inks. Keys are kept from the first palette so existing notes and strokes keep a sensible color.
const NOTE_COLORS = { ink:"#2B2622", sepia:"#7B5232", red:"#8A3B32", blue:"#2F4A6D", green:"#4B6043", mustard:"#A8843A", violet:"#5E4B6B", gray:"#8A7F72" };
const NOTE_NAMES = { ink:"Iron gall", sepia:"Sepia", red:"Oxblood", blue:"Navy", green:"Olive", mustard:"Ochre", violet:"Plum", gray:"Taupe" };
const isHex = c => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c);
const colorOf = c => NOTE_COLORS[c] || (isHex(c) ? c : NOTE_COLORS.ink);
// Film looks. Every entry uses the same six functions so the develop animation can interpolate.
const FILMS = [
  { key:"none",  label:"Original", css:"brightness(1) saturate(1) contrast(1) sepia(0) grayscale(0) hue-rotate(0deg)" },
  { key:"warm",  label:"Warm",     css:"brightness(1.04) saturate(1.15) contrast(1.04) sepia(.22) grayscale(0) hue-rotate(-4deg)" },
  { key:"faded", label:"Faded",    css:"brightness(1.08) saturate(.72) contrast(.82) sepia(.08) grayscale(0) hue-rotate(0deg)" },
  { key:"mono",  label:"Mono",     css:"brightness(1.02) saturate(1) contrast(1.12) sepia(0) grayscale(1) hue-rotate(0deg)" },
  { key:"cool",  label:"Cool",     css:"brightness(1.03) saturate(.9) contrast(1.03) sepia(0) grayscale(0) hue-rotate(10deg)" }
];
const TAPE_COLORS = { cream:"rgba(238,224,186,.88)", rose:"rgba(232,184,184,.85)", sage:"rgba(186,206,176,.85)", sky:"rgba(180,202,224,.85)", lilac:"rgba(206,190,220,.85)", stone:"rgba(214,211,209,.9)" };
const tapeColor = it => TAPE_COLORS[it.color] || TAPE_COLORS.cream;
// Smallest width an item can be resized to.
const minSize = it => it.type !== "deco" ? 120 : it.kind === "flower" ? 24 : 40;
const filmOf = it => (FILMS.find(f => f.key === it.filter) || FILMS[0]);
const TAPES = ["rgba(253,235,140,.72)","rgba(251,207,226,.72)","rgba(199,220,253,.72)","rgba(231,229,228,.85)","rgba(194,239,207,.72)"];
const hashId = id => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };
let penColor = "ink";

const SAMPLE = [
  { id:"ex-sec-1", type:"section", x:0, y:0, w:900, h:540, title:"Example · Travel", color:"blue", z:1 },
  { id:"ex-sec-2", type:"section", x:980, y:0, w:640, h:540, title:"Example · Family & friends", color:"yellow", z:2 },
  { id:"ex-note-1", type:"note", x:56, y:70, w:230, rot:-1.5, color:"ink", z:3,
    text:"This is an example. Double-click a chapter title to rename it, then drag photos into it." },
  { id:"ex-note-2", type:"note", x:1036, y:70, w:230, rot:2, color:"blue", z:4,
    text:"Add photos with the Add photo button, drag files onto the canvas, or paste with ⌘V." }
];

/* ---------------- online backend (Supabase, used outside claude.ai) ---------------- */
// open: true = anyone with the link can edit (no sign-in). Set to false to require editor sign-in again.
const SUPA = { url: "https://wtiqrzcnbhtvbmdcymqe.supabase.co", key: "sb_publishable_Y3o4IvEfav97Mz8GTxOdlw_iaHyd5t0", bucket: "photos", open: true };
let sb = null, authUser = null, canEdit = true;
const readOnly = () => mode === "supa" && !canEdit;
const supaPhotoUrl = path => `${SUPA.url}/storage/v1/object/public/${SUPA.bucket}/${encodeURIComponent(path)}`;

/* ---------------- helpers ---------------- */
const uid = () => (crypto.randomUUID ? crypto.randomUUID().replace(/-/g,"").slice(0,16) : Math.random().toString(36).slice(2) + Date.now().toString(36));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const randRot = () => +((Math.random() * 7 - 3.5).toFixed(2));
const lsGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); return true; } catch { return false; } };
const toWorld = (sx, sy) => ({ x: (sx - cam.x) / cam.s, y: (sy - cam.y) / cam.s });
const isEditable = n => n && (n.isContentEditable || n.tagName === "INPUT" || n.tagName === "TEXTAREA");
// Escapes text before it goes inside an HTML attribute, so stored data can never break out of it.
const escAttr = s => String(s == null ? "" : s).replace(/[&"'<>]/g, ch => ({ "&":"&amp;", '"':"&quot;", "'":"&#39;", "<":"&lt;", ">":"&gt;" })[ch]);
function fmtDate(ms){
  const d = new Date(ms || Date.now());
  const p = n => String(n).padStart(2,"0");
  return `${p(d.getDate())}.${p(d.getMonth()+1)}.${String(d.getFullYear()).slice(2)}`;
}
function clean(it){
  const o = {};
  for (const k in it) if (k !== "id" && !k.startsWith("_")) o[k] = it[k];
  return o;
}
const HANDLES = ["tl","tr","bl","br"].map(c => `<div class="handle ${c}" data-c="${c}"></div>`).join("");
// Rotate zones on the four corners (desktop), each with a small rotate arrow.
const ROT_ZONES = ["tl","tr","bl","br"].map(c => `<div class="rot ${c}" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12a7 7 0 1 1-2.05-4.95"/><path d="M19 4.5v4h-4"/></svg></div>`).join("");
// Resize handles and rotate zones are only shown on an item under the pointer or a picked one, so they are
// added to an item the first time it needs them. Kept on every item, they made each zoom restyle thousands
// of hidden elements.
function addGrips(el){
  if (!el || el._grips) return;
  el._grips = true;
  if (el.classList.contains("polaroid") || el.classList.contains("deco")) el.insertAdjacentHTML("afterbegin", ROT_ZONES);
  if (!el.classList.contains("stroke")) el.insertAdjacentHTML("beforeend", HANDLES);
}
// An item's size on the board. Measuring forces the browser to lay out the page, so the size is kept on the
// element until the item is drawn again (render) or the fonts change.
function bounds(it){
  if (it.type === "section") return { x: it.x, y: it.y, w: it.w, h: it.h };
  const el = els.get(it.id);
  if (!el) return { x: it.x, y: it.y, w: it.w, h: it.w * 1.2 };
  if (!el._size) el._size = [el.offsetWidth, el.offsetHeight];
  return { x: it.x, y: it.y, w: el._size[0], h: el._size[1] };
}
if (document.fonts) document.fonts.addEventListener("loadingdone", () => { for (const el of els.values()) el._size = null; });
function childrenOf(sid){
  const s = items.get(sid); const out = [];
  if (!s) return out;
  for (const it of items.values()) {
    if (it.type === "section") continue;
    const b = bounds(it), cx = b.x + b.w/2, cy = b.y + b.h/2;
    if (cx >= s.x && cx <= s.x + s.w && cy >= s.y && cy <= s.y + s.h) out.push(it.id);
  }
  return out;
}

/* ---------------- dot grid: wave + hover glow ---------------- */
// Dots brighten in soft bands that roll from the bottom-left to the top-right, forever;
// the dots around the pointer light up more than the rest.
const dotsCv = document.getElementById("dots"), dctx = dotsCv.getContext("2d");
let dotW = 0, dotH = 0, dotDpr = 1;
const dotPal = { base: [168,162,158], hot: [87,83,78] };
const glow = { x: -1e4, y: -1e4, on: 0, target: 0 };
// Phones draw the dots at 1x: they are tiny either way, and it is a quarter of the work.
const coarsePointer = matchMedia("(pointer: coarse)");
function sizeDots(){
  dotDpr = coarsePointer.matches ? 1 : Math.min(2, devicePixelRatio || 1);
  dotW = vp.clientWidth; dotH = vp.clientHeight;
  dotsCv.width = Math.round(dotW * dotDpr); dotsCv.height = Math.round(dotH * dotDpr);
}
vp.addEventListener("pointermove", e => { glow.x = e.clientX; glow.y = e.clientY; glow.target = 1; });
vp.addEventListener("pointerdown", e => { glow.x = e.clientX; glow.y = e.clientY; glow.target = 1; });
vp.addEventListener("pointerover", e => { if (e.pointerType === "mouse" && e.target.closest) addGrips(e.target.closest(".item, .section")); });
vp.addEventListener("pointerleave", () => { glow.target = 0; });
addEventListener("pointerup", e => { if (e.pointerType === "touch") glow.target = 0; });
addEventListener("resize", () => { sizeDots(); });
const dotStillMq = matchMedia("(prefers-reduced-motion: reduce)");
const DOT_LV = 14, DOT_R = 150, DOT_A0 = 0.5, DOT_A1 = 0.15, DOT_R0 = 1.05, TAU = Math.PI * 2;
const WAVE_K = 1 / (Math.SQRT2 * 460), WAVE_SPEED = 0.32;
let dotKey = "", dotLast = 0, waveW = new Float64Array(0);
// The wave pauses while the board is panned or zoomed and travels with the board meanwhile (waveShift), so it
// carries on from the same place afterwards. waveClock only runs while the board is still.
let waveClock = 0, waveShift = 0, waveTick = 0, camMovedAt = -1e9, prevCam = null, dotCache = null;
// Draws the dots that fall inside the screen rectangle x0,y0 – x1,y1 (screen pixels) onto context c.
function paintDots(c, x0, y0, x1, y1, t, withGlow){
  let g = 24 * cam.s; while (g < 12) g *= 4;
  const bx = ((cam.x % g) + g) % g + g / 2, by = ((cam.y % g) + g) % g + g / 2;   // a dot sits at bx + n·g, by + m·g
  const ox = bx + Math.floor((x0 - bx) / g) * g, oy = by + Math.floor((y0 - by) / g) * g;
  // Most dots are batched by brightness level (one fill per level); only the few under the pointer are drawn one by one.
  const paths = Array.from({ length: DOT_LV }, () => new Path2D()), hot = [];
  // The wave runs along the bottom-left → top-right diagonal. Every dot on one diagonal (same x - y) has the
  // same brightness, so it is worked out once per diagonal instead of once per dot.
  const cols = Math.ceil((x1 + g - ox) / g), rows = Math.ceil((y1 + g - oy) / g);
  if (waveW.length < cols + rows + 1) waveW = new Float64Array(cols + rows + 1);
  for (let d = -rows; d <= cols; d++) {
    const w = 0.5 + 0.5 * Math.sin(TAU * ((ox - oy + d * g - waveShift) * WAVE_K - t * WAVE_SPEED));
    waveW[d + rows] = w * w * w;
  }
  const glowing = withGlow && glow.on > 0.01, R2 = DOT_R * DOT_R;
  for (let j = 0; j < rows; j++) {
    const y = oy + j * g;
    for (let i = 0; i < cols; i++) {
      const x = ox + i * g, w3 = waveW[i - j + rows];
      if (glowing) {
        const dx = x - glow.x, dy = y - glow.y, d2 = dx * dx + dy * dy;
        if (d2 < R2) { const f = 1 - Math.sqrt(d2) / DOT_R, b = f * f * glow.on; if (b > 0.02) { hot.push(x, y, Math.min(DOT_A0 + DOT_A1, DOT_A0 + DOT_A1 * w3 + b * DOT_A1), b); continue; } }
      }
      // The crest is brighter and the dots swell a little as it passes.
      const l = Math.min(DOT_LV - 1, Math.round(w3 * (DOT_LV - 1))), rr = DOT_R0 + 0.15 * l / (DOT_LV - 1);
      paths[l].moveTo(x + rr, y); paths[l].arc(x, y, rr, 0, TAU);
    }
  }
  const [br, bg, bb] = dotPal.base;
  for (let l = 0; l < DOT_LV; l++) { c.fillStyle = `rgba(${br},${bg},${bb},${(DOT_A0 + DOT_A1 * l / (DOT_LV - 1)).toFixed(3)})`; c.fill(paths[l]); }
  for (let n = 0; n < hot.length; n += 4) {
    const x = hot[n], y = hot[n + 1], a = hot[n + 2], m = hot[n + 3] * 0.25;
    c.fillStyle = `rgba(${Math.round(br + (dotPal.hot[0] - br) * m)},${Math.round(bg + (dotPal.hot[1] - bg) * m)},${Math.round(bb + (dotPal.hot[2] - bb) * m)},${a.toFixed(3)})`;
    c.beginPath(); c.arc(x, y, DOT_R0 + m * 0.15, 0, TAU); c.fill();
  }
}
function drawDots(now){
  requestAnimationFrame(drawDots);
  if (!lbEl.hidden) return;   // hidden behind the photo viewer
  if (!dotW) sizeDots();
  const still = dotStillMq.matches, moving = now - camMovedAt < 180;
  const panning = moving && prevCam && prevCam.s === cam.s;
  if (panning) waveShift += (cam.x - prevCam.x) - (cam.y - prevCam.y);
  if (!moving && !still) waveClock += Math.min(100, now - (waveTick || now));
  waveTick = now; prevCam = { x: cam.x, y: cam.y, s: cam.s };
  glow.on += (glow.target - glow.on) * 0.12;
  // Save battery: redraw right away when the view or the pointer glow changes, otherwise the slow wave only needs ~20 fps.
  // With reduced motion the wave stands still and the grid redraws only when something changes.
  const key = `${cam.x},${cam.y},${cam.s},${dotW},${dotH},${Math.round(glow.x)},${Math.round(glow.y)},${glow.on.toFixed(3)}`;
  if (key === dotKey && (still || now - dotLast < 50)) return;
  dotKey = key; dotLast = now;
  const t = waveClock / 1000, c = dctx;
  c.setTransform(dotDpr, 0, 0, dotDpr, 0, 0); c.clearRect(0, 0, dotW, dotH);
  if (panning) {
    // While panning the dots only slide with the board: draw them once with a margin around the screen and
    // move that picture, redrawing only when it would run out.
    const M = 320, W = dotW + 2 * M, H = dotH + 2 * M;
    const stale = !dotCache || dotCache.s !== cam.s || dotCache.t !== t || dotCache.w !== dotW || dotCache.h !== dotH || dotCache.dpr !== dotDpr ||
      Math.abs(cam.x - dotCache.x) > M - 4 || Math.abs(cam.y - dotCache.y) > M - 4;
    if (stale) {
      const cv = (dotCache && dotCache.cv) || document.createElement("canvas");
      cv.width = Math.round(W * dotDpr); cv.height = Math.round(H * dotDpr);
      const cc = cv.getContext("2d"); cc.setTransform(dotDpr, 0, 0, dotDpr, M * dotDpr, M * dotDpr);
      paintDots(cc, -M, -M, dotW + M, dotH + M, t, false);
      dotCache = { cv, s: cam.s, t, w: dotW, h: dotH, dpr: dotDpr, x: cam.x, y: cam.y };
    }
    const snap = v => Math.round(v * dotDpr) / dotDpr;
    c.drawImage(dotCache.cv, snap(cam.x - dotCache.x) - M, snap(cam.y - dotCache.y) - M, W, H);
    return;
  }
  paintDots(c, 0, 0, dotW, dotH, t, !moving);
}
requestAnimationFrame(drawDots);

/* ---------------- camera ---------------- */
let camSaveT, camReady = false;
let camInv = "", camPct = "";
function applyCam(){
  world.style.transform = `translate(${cam.x}px,${cam.y}px) scale(${cam.s})`;
  camMovedAt = performance.now();
  // Panning keeps the scale: only a zoom has to update the scale variable (it restyles every handle and title).
  const inv = (1 / cam.s).toFixed(4), pct = Math.round(cam.s * 100) + "%";
  if (inv !== camInv) { camInv = inv; world.style.setProperty("--inv", inv); }
  if (pct !== camPct) { camPct = pct; zoomPctEl.textContent = pct; }
  positionCtx();
  scheduleHiRes();
  clearTimeout(camSaveT);
  if (camReady) camSaveT = setTimeout(() => lsSet("pw-cam", JSON.stringify(cam)), 300);
}
function zoomAt(sx, sy, s){
  s = clamp(s, 0.06, 4);
  camReady = true; needFit = false;
  const w = toWorld(sx, sy);
  cam.s = s; cam.x = sx - w.x * s; cam.y = sy - w.y * s;
  applyCam();
}
function zoomBy(f){ zoomAt(innerWidth/2, innerHeight/2, cam.s * f); }
function zoomToRect(r, maxS = 1.2){
  const narrow = innerWidth < 640, top = narrow ? 70 : 80, bottom = narrow ? 150 : 90, side = narrow ? 20 : 40;
  const aw = Math.max(100, innerWidth - side*2), ah = Math.max(100, innerHeight - top - bottom);
  const s = clamp(Math.min(aw / r.w, ah / r.h, maxS), 0.06, 4);
  cam.s = s;
  cam.x = side + (aw - r.w * s) / 2 - r.x * s;
  cam.y = top + (ah - r.h * s) / 2 - r.y * s;
  applyCam();
}
let needFit = false;
function fitAll(){
  if (innerWidth < 200 || innerHeight < 200) { needFit = true; return; }
  needFit = false; camReady = true;
  if (!items.size) { cam.s = 1; cam.x = innerWidth/2; cam.y = innerHeight/2; applyCam(); return; }
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const it of items.values()) {
    const b = bounds(it);
    x1 = Math.min(x1, b.x); y1 = Math.min(y1, b.y - (it.type === "section" ? 40 : 0));
    x2 = Math.max(x2, b.x + b.w); y2 = Math.max(y2, b.y + b.h);
  }
  zoomToRect({ x: x1, y: y1, w: x2 - x1, h: y2 - y1 }, 1);
}
function viewCenter(){ return toWorld(innerWidth/2, innerHeight/2); }

/* ---------------- rendering ---------------- */
function build(it){
  const el = document.createElement("div");
  el.dataset.id = it.id;
  if (it.type === "photo") {
    el.className = "item polaroid";
    el.innerHTML = `<div class="deco"></div><div class="ph"><img alt="" draggable="false" decoding="async"></div><div class="foot"><div class="cap" spellcheck="false"></div></div>`;
    const img = el.querySelector("img");
    img.crossOrigin = "anonymous";   // lets an older photo's small copy be made from it (and keeps the browser cache consistent for downloads)
    img.addEventListener("error", () => { if (img.getAttribute("src")) el.classList.add("broken"); });
    img.addEventListener("load", () => { el.classList.remove("broken"); maybeHeal(it.id, img); });
  } else if (it.type === "stroke") {
    el.className = "item stroke";
    el.innerHTML = `<svg><path class="hit"/><path class="ln"/></svg>`;
  } else if (it.type === "deco") {
    el.className = "item deco";
    el.innerHTML = `<div class="deco-body"></div>`;
  } else if (it.type === "note") {
    el.className = "item note";
    el.innerHTML = `<div class="txt" spellcheck="false"></div>`;
  } else {
    el.className = "section";
    el.innerHTML = `<svg class="sec-ol" aria-hidden="true"><rect x="0" y="0" width="100%" height="100%" rx="16" ry="16"/></svg><div class="sec-title"><span class="sec-name" spellcheck="false"></span></div>`;
  }
  return el;
}
function photoSrc(it){ return it._url || (it.storagePath ? supaPhotoUrl(it.storagePath) : it.assetId ? "/_blob/" + it.assetId : (it.src || it._tmp || "")); }
// The small copy for the board (falls back to the full photo for older photos that have none yet).
function thumbSrc(it){ return it._tmp || (it.thumbPath ? supaPhotoUrl(it.thumbPath) : it.thumbAssetId ? "/_blob/" + it.thumbAssetId : "") || photoSrc(it); }
const hasThumb = it => !!(it._tmp || it.thumbPath || it.thumbAssetId);
// Swap an image's source only once the new one has loaded, so it never flashes blank or "couldn't load" in between.
function swapSrc(img, src){
  if (!img.getAttribute("src") || /^(blob|data):/.test(src)) { img.src = src; return; }
  const pre = new Image(); pre.crossOrigin = "anonymous"; pre.decoding = "async";
  const go = () => { if (img.dataset.src === src) img.src = src; };
  pre.onload = go; pre.onerror = go; pre.src = src;
}
// When a photo is shown large on screen (zoomed in), load its full photo; go back to the small copy when zoomed out.
let hiT = 0;
let hiDue = 0;
function scheduleHiRes(){
  // Runs 200 ms after the last change; a burst of changes reuses one timer instead of resetting it each time.
  hiDue = performance.now() + 200;
  if (!hiT) hiT = setTimeout(function due(){ const wait = hiDue - performance.now(); if (wait > 1) hiT = setTimeout(due, wait); else { hiT = 0; hiResCheck(); } }, 200);
}
// Older photos were saved without a small copy. When one loads on the board for someone who can edit,
// make its small copy from the loaded image and save it, one at a time, so the next visit is fast.
const healQ = [], healed = new Set(); let healRunning = false;
function maybeHeal(id, img){
  const it = items.get(id);
  if (!it || it.type !== "photo" || it._uploading || hasThumb(it) || healed.has(id) || !img.naturalWidth) return;
  const supa = mode === "supa" && canEdit && it.storagePath && !/\.gif$/i.test(it.storagePath);
  const dbm = mode === "db" && assets && it.assetId;
  if (!supa && !dbm) return;
  healed.add(id); healQ.push(id);
  if (!healRunning) runHeal();
}
async function runHeal(){
  healRunning = true;
  while (healQ.length) {
    const id = healQ.shift();
    await new Promise(r => window.requestIdleCallback ? requestIdleCallback(r, { timeout: 2000 }) : setTimeout(r, 300));
    try {
      const it = items.get(id), img = els.get(id)?.querySelector("img");
      if (!it || hasThumb(it) || !img || !img.naturalWidth) continue;
      const blob = await thumbBlob(img, img.naturalWidth, img.naturalHeight);
      const now = items.get(id); if (!now || hasThumb(now)) continue;
      if (mode === "supa") {
        const tpath = now.storagePath.replace(/\.[a-z0-9]+$/i, "") + "-t.jpg";
        await supaUpload(tpath, blob, "image/jpeg");
        const cur = items.get(id); if (!cur || cur.storagePath !== now.storagePath) continue;
        cur.thumbPath = tpath; if (!busy.has(id)) persist(cur);
      } else {
        const r = await withRetry(() => assets.upload(blob));
        const cur = items.get(id); if (!cur || cur.assetId !== now.assetId) continue;
        cur.thumbAssetId = r.id; if (!busy.has(id)) persist(cur);
      }
    } catch (e) { console.warn("thumbnail", e); }
  }
  healRunning = false;
}
function hiResCheck(){
  const dpr = Math.min(2, devicePixelRatio || 1), W = innerWidth, H = innerHeight;
  for (const [id, el] of els) {
    const it = items.get(id);
    if (!it || it.type !== "photo" || it._uploading || !hasThumb(it)) continue;
    // How many pixels of the small copy cover the frame's width (it is THUMB_MAX on its long side).
    const ar = clamp(it.ratio || 1, .4, 2.5), avail = THUMB_MAX * (frameKey(it) === "original" ? Math.min(1, 1 / ar) : Math.min(ar, 1 / ar));
    const px = it.w * cam.s * dpr, b = bounds(it);
    const left = b.x * cam.s + cam.x, top = b.y * cam.s + cam.y, right = left + b.w * cam.s, bottom = top + b.h * cam.s;
    const vis = right > -100 && left < W + 100 && bottom > -100 && top < H + 100;
    const hi = el.dataset.hi === "1";
    if (vis && px > avail * 1.15 && !hi) { el.dataset.hi = "1"; render(it); }
    else if (hi && (!vis || px < avail * .8)) { el.dataset.hi = ""; render(it); }
  }
}
function render(it){
  let el = els.get(it.id);
  if (!el) {
    el = build(it); els.set(it.id, el);
    (it.type === "section" ? secLayer : itemLayer).appendChild(el);
  }
  el._size = null;
  el.style.left = it.x + "px";
  el.style.top = it.y + "px";
  el.style.zIndex = it.z || 0;
  if (it.type === "section") {
    el.style.width = it.w + "px"; el.style.height = it.h + "px";
    el.className = "section" + (it._draft ? " draft" : "") + (selected.has(it.id) ? " sel" : "");
    const nm = el.querySelector(".sec-name");
    if (!nm.isContentEditable && nm.textContent !== (it.title || "")) nm.textContent = it.title || "";
    return;
  }
  el.style.setProperty("--w", it.w + "px");
  el.style.transform = `rotate(${it.rot || 0}deg)`;
  if (it.type === "photo") {
    el.classList.toggle("uploading", !!it._uploading);
    const img = el.querySelector("img"), src = el.dataset.hi === "1" ? photoSrc(it) : thumbSrc(it);
    if (src && img.dataset.src !== src) { img.dataset.src = src; swapSrc(img, src); }
    const r = clamp(it.ratio || 1, .4, 2.5);
    el.querySelector(".ph").style.aspectRatio = frameAspect(it, r);
    const cap = el.querySelector(".cap");
    if (!cap.isContentEditable && cap.textContent !== (it.caption || "")) cap.textContent = it.caption || "";
    el.style.setProperty("--film", filmOf(it).css);
    el.dataset.deco = it.deco || "none";
    const h = hashId(it.id);
    el.style.setProperty("--tape", TAPES[h % TAPES.length]);
    el.style.setProperty("--tape-rot", ((h % 9) - 4) + "deg");
    scheduleHiRes();
  } else if (it.type === "stroke") {
    el.style.transform = "";
    el.style.width = it.w + "px"; el.style.height = it.h + "px";
    el.style.setProperty("--pen", colorOf(it.color));
    const svg = el.querySelector("svg");
    svg.setAttribute("width", it.w); svg.setAttribute("height", it.h);
    const key = (it.pts || []).length + ":" + it.size;
    if (el.dataset.k !== key) {
      el.dataset.k = key;
      const d = strokeD(it.pts || []);
      el.querySelector(".hit").setAttribute("d", d);
      const ln = el.querySelector(".ln"); ln.setAttribute("d", d); ln.setAttribute("stroke-width", it.size || 3);
    }
  } else if (it.type === "deco") {
    el.className = "item deco kind-" + (it.kind === "flower" ? "flower" : "tape");
    if (it.kind === "flower") {
      const key = (it.shape || "blossom") + "|" + (it.color || "pink");
      if (el.dataset.fk !== key) {
        el.dataset.fk = key;
        const body = el.querySelector(".deco-body");
        flowerURL(it.shape, it.color).then(u => {
          if (el.dataset.fk !== key) return;
          const im = document.createElement("img"); im.alt = ""; im.draggable = false; im.src = u;
          body.replaceChildren(im);
        });
      }
    } else el.style.setProperty("--c", tapeColor(it));
  } else {
    el.className = "item note"; el.style.setProperty("--pen", colorOf(it.color));
    const t = el.querySelector(".txt");
    if (!t.isContentEditable && t.textContent !== (it.text || "")) t.textContent = it.text || "";
  }
  el.classList.toggle("sel", selected.has(it.id));
}
// Moves an item's element to its position and stacking order (all a drag changes), keeping its measured size.
function place(it){
  const el = els.get(it.id); if (!el) return;
  el.style.left = it.x + "px"; el.style.top = it.y + "px"; el.style.zIndex = it.z || 0;
}
function removeEl(id){ const el = els.get(id); if (el) el.remove(); els.delete(id); }
function renderSelection(){
  for (const [id, el] of els) { const on = selected.has(id); el.classList.toggle("sel", on); if (on) addGrips(el); }
  world.classList.toggle("single", selected.size === 1);
  buildCtx();
}
function select(ids){ selected = new Set(ids); renderSelection(); }
function refreshMeta(){
  let s = 0;
  for (const it of items.values()) if (it.type === "section") s++;
  $("#secCount").textContent = s;
  maxZ = 0; for (const it of items.values()) maxZ = Math.max(maxZ, it.z || 0);
  const empty = $("#empty");
  if (mode === "loading") { empty.hidden = false; return; }
  empty.hidden = items.size > 0;
  if (items.size === 0) {
    $("#emptyTitle").textContent = loadFailed ? "Couldn’t load the board" : mode === "local" && inViewer ? "Not connected to your online board" : readOnly() ? "Nothing here yet" : "Your board is empty";
    $("#emptyText").textContent = loadFailed ? "Check your connection, then tap “Couldn’t load · tap to retry” at the top left." : mode === "local" && inViewer ? "Open this board at claude.ai in a browser where you’re signed in to see and save your photos." : readOnly() ? "Photos will show up here once they’re added." : "Add photos to get started.";
    $("#emptyActions").hidden = !canAddPhotos();
  }
}

/* ---------------- persistence ---------------- */
const queues = new Map();
let pending = 0, writeDenied = false;
let uploadTotal = 0, uploadDone = 0;
function uploadsLeft(){ return uploadTotal - uploadDone; }
function uploadText(){ return uploadTotal > 1 ? `Uploading ${Math.min(uploadDone + 1, uploadTotal)} of ${uploadTotal}…` : "Uploading photo…"; }
function setStatus(s, text){
  // While photos upload, that progress stays on show; saves in between don't hide it.
  if ((s === "saving" || s === "saved") && uploadsLeft() > 0) s = "uploading";
  if (s === "uploading") text = uploadText();
  $("#status").dataset.s = s;
  $("#statusText").textContent = text || ({ saved:"Saved", saving:"Saving…", local:"Not syncing · this device only", slow:"Connecting…", error:"Couldn’t save · retrying", loading:"Loading…", readonly:"View only" })[s];
}
let localReason = "", loadFailed = false;
$("#status").addEventListener("click", () => {
  const st = $("#status").dataset.s;
  if (loadFailed) { location.reload(); return; }
  if (st === "local") toast(localReason || "Online saving isn’t available here, so photos stay on this device. Open this board at claude.ai in a browser where you’re signed in to save and see them everywhere.", { duration: 9000 });
  else if (st === "error") toast("Some changes haven’t reached the online board yet. They’ll retry automatically while this page is open.", { duration: 7000 });
  else if (st === "readonly") toast("You can view this board but not change it.", { duration: 5000 });
  else if (st === "uploading") toast("Keep this page open until your photos finish uploading.", { duration: 5000 });
  else if (st === "slow") toast("Still connecting to the online board…", { duration: 4000 });
});
// Items with a save still on its way: a server copy fetched meanwhile is older than what's on screen, so it must not overwrite or remove them.
const pendingIds = new Map();
const holdId = id => pendingIds.set(id, (pendingIds.get(id) || 0) + 1);
const releaseId = id => { const n = (pendingIds.get(id) || 0) - 1; if (n > 0) pendingIds.set(id, n); else pendingIds.delete(id); };
function enqueue(id, fn, attempt = 0){
  pending++; holdId(id); setStatus("saving");
  const p = (queues.get(id) || Promise.resolve()).then(fn).catch(err => {
    console.warn("write failed", err);
    const code = err && err.code;
    if (code === "not_granted" || code === "permission_denied" || code === "forbidden") {
      if (!writeDenied) { writeDenied = true; toast("You have view-only access. Changes won’t be saved."); }
      setStatus("readonly");
    } else {
      setStatus("error");
      if (attempt < 6) { holdId(id); setTimeout(() => { releaseId(id); enqueue(id, fn, attempt + 1); }, Math.min(30000, 2000 * 2 ** attempt)); }
      else toast("Couldn’t save some changes. Check your connection and reload.");
    }
  }).finally(() => {
    pending--; releaseId(id);
    if (!pending && $("#status").dataset.s === "saving") setStatus("saved");
  });
  queues.set(id, p);
}
let localT;
function saveLocal(){
  clearTimeout(localT);
  localT = setTimeout(() => {
    const arr = [...items.values()].filter(it => !it._draft && !it._uploading).map(it => ({ id: it.id, ...clean(it) }));
    if (!lsSet("pw-items", JSON.stringify(arr))) toast("Browser storage is full. The latest photo may not be saved.");
  }, 250);
}
function persist(it){
  if (!it || it._draft || it._uploading) return;
  if (mode === "db") enqueue(it.id, () => db.collection("items").doc(it.id).set(clean(it)));
  else if (mode === "supa") { if (canEdit) { const id = it.id; enqueue(id, () => supaSave(id)); } }
  else if (mode === "local") saveLocal();
}
// The last copy of each item this device knows the server has. A save sends only the fields this device
// changed since then, merged onto the server's current copy. Before, every save wrote the whole item, so a
// device that was behind (a tab left open, a phone waking up) put old positions and titles back.
const bases = new Map();
// Recently deleted things on the online board: kept (with their photo files) for TRASH_DAYS so they can be
// restored from the Chapter menu, then removed for good the next time someone who can edit opens the board.
const TRASH_DAYS = 7;
const trash = new Map();
function toTrash(id, data){
  trash.set(id, { ...data, id });
  if (items.has(id)) { items.delete(id); removeEl(id); selected.delete(id); }
}
async function supaSoftDelete(id){
  if (items.has(id)) return;   // brought back (undo) before this ran
  const { data: rows, error } = await sb.from("items").select("data").eq("id", id).limit(1);
  if (error) throw Object.assign(new Error(error.message), { code: "unavailable" });
  if (!rows || !rows.length || items.has(id)) return;
  const data = { ...rows[0].data, deletedAt: Date.now(), rev: nextRev(rows[0].data) };
  await supaWrite(sb.from("items").upsert({ id, data, updated_at: new Date().toISOString() }));
  bases.set(id, data); toTrash(id, data);
}
function restoreFromTrash(id){
  const t = trash.get(id); if (!t || readOnly()) return;
  const it = { ...t }; delete it.deletedAt;
  trash.delete(id); tombstones.delete(id);
  items.set(id, it); render(it); persist(it); refreshMeta();
  select([id]);
  const b = bounds(it);
  zoomToRect({ x: b.x - 60, y: b.y - (it.type === "section" ? 110 : 60), w: b.w + 120, h: b.h + 170 }, 1);
}
async function purgeExpiredTrash(){
  const cutoff = Date.now() - TRASH_DAYS * 864e5;
  for (const [id, t] of [...trash]) {
    if (!(t.deletedAt < cutoff)) continue;
    try {
      await supaWrite(sb.from("items").delete().eq("id", id));
      trash.delete(id); bases.delete(id);
      const used = new Set([...items.values(), ...trash.values()].flatMap(i => [i.storagePath, i.thumbPath]).filter(Boolean));
      const gone = [t.storagePath, t.thumbPath].filter(p => p && !used.has(p));
      if (gone.length) await sb.storage.from(SUPA.bucket).remove(gone);
    } catch (e) { console.warn("trash", e); }
  }
}
// Every save stamps a revision that only goes up. A page still running an older version of the site writes
// back its whole (possibly old) copy without raising it; such a copy is recognised and the newer one restored.
const nextRev = server => Math.max(Date.now(), ((server && server.rev) || 0) + 1);
function changedFields(local, base){
  const d = {};
  for (const k of new Set([...Object.keys(local), ...Object.keys(base)])) if (k !== "rev" && canon(local[k]) !== canon(base[k])) d[k] = local[k];
  return d;
}
async function supaSave(id){
  const it = items.get(id);
  if (!it || it._draft || it._uploading) return;
  const local = clean(it), base = bases.get(id);
  let data = local, diff = null;
  if (base) {
    diff = changedFields(local, base);
    if (!Object.keys(diff).length) return;
    const { data: rows, error } = await sb.from("items").select("data").eq("id", id).limit(1);
    if (error) throw Object.assign(new Error(error.message), { code: "unavailable" });
    if (!rows || !rows.length) {
      // Deleted on another device meanwhile: don't bring it back.
      bases.delete(id);
      if (!busy.has(id)) { items.delete(id); removeEl(id); selected.delete(id); refreshMeta(); renderSelection(); }
      return;
    }
    data = { ...rows[0].data };
    for (const k in diff) { if (diff[k] === undefined) delete data[k]; else data[k] = diff[k]; }
    data.rev = nextRev(rows[0].data);
  } else data = { ...local, rev: nextRev(null) };
  await supaWrite(sb.from("items").upsert({ id, data, updated_at: new Date().toISOString() }));
  bases.set(id, data);
  if (items.get(id)) items.get(id).rev = data.rev;
  // Take in what others changed meanwhile, for fields this device hasn't changed since this save began.
  const cur = items.get(id);
  if (cur && diff) {
    let ch = false;
    for (const k in data) if (!(k in diff) && canon(cur[k]) === canon(local[k]) && canon(cur[k]) !== canon(data[k])) { cur[k] = data[k]; ch = true; }
    if (ch) render(cur);
  }
}
async function supaWrite(q){
  const { error } = await q;
  if (error) {
    const denied = error.code === "42501" || /row-level security|permission|JWT/i.test(error.message || "");
    throw Object.assign(new Error(error.message), { code: denied ? "not_granted" : "unavailable" });
  }
}
function persistDelete(id){
  if (mode === "db") enqueue(id, () => db.collection("items").doc(id).delete());
  else if (mode === "supa") { if (canEdit) enqueue(id, () => supaSoftDelete(id)); }
  else if (mode === "local") saveLocal();
}
function canAddPhotos(){ return mode === "local" || (mode === "db" && !!assets) || (mode === "supa" && canEdit); }

/* ---------------- init ---------------- */
// A remembered view can point at an empty spot once things have moved; then show everything instead.
function anyInView(){
  if (!items.size) return true;
  const a = toWorld(0, 0), z = toWorld(innerWidth, innerHeight);
  for (const it of items.values()) { const b = bounds(it); if (b.x < z.x && b.x + b.w > a.x && b.y < z.y && b.y + b.h > a.y) return true; }
  return false;
}
function restoreCam(){
  try {
    const c = JSON.parse(lsGet("pw-cam") || "null");
    if (c && isFinite(c.x) && isFinite(c.y) && c.s > 0) { Object.assign(cam, c); camReady = true; applyCam(); return true; }
  } catch {}
  return false;
}
let inViewer = false;
function startLocal(reason){
  if (mode !== "loading") return;
  mode = "local";
  localReason = reason || "";
  setStatus("local");
  let arr = null;
  try { arr = JSON.parse(lsGet("pw-items") || "null"); } catch {}
  // Inside claude.ai, never show made-up examples: an empty board is honest.
  if (!Array.isArray(arr)) arr = inViewer ? [] : SAMPLE.map(x => ({ ...x }));
  arr.forEach(it => { items.set(it.id, it); render(it); });
  refreshMeta();
  requestAnimationFrame(() => { if (!restoreCam() || !anyInView()) fitAll(); });
}
async function init(){
  applyCam();
  refreshMeta();
  const onWeb = !window.claude && /^https?:$/.test(location.protocol) && !/claude|anthropic/i.test(location.hostname);
  if (onWeb) {
    // If the connection library didn't arrive from the first CDN, try a second one. Never fall back to a
    // device-only board on the website: photos added there would silently never reach the shared board.
    if (!(window.supabase && typeof window.supabase.createClient === "function")) await loadScript("https://unpkg.com/@supabase/supabase-js@2.45.4/dist/umd/supabase.js").catch(() => {});
    if (window.supabase && typeof window.supabase.createClient === "function") { initSupabase(); return; }
    failOnline();
    return;
  }
  // The viewer can attach window.claude a moment after the page starts; give it time.
  let c = window.claude;
  for (let i = 0; i < 30 && !(c && typeof c.use === "function"); i++) { await new Promise(r => setTimeout(r, 100)); c = window.claude; }
  if (!c || typeof c.use !== "function") { startLocal("This copy of the board isn’t running inside claude.ai, so photos are saved in this browser only."); return; }
  inViewer = true;
  let slowT = setTimeout(() => setStatus("slow"), 6000);
  let dbNs = null;
  try { [dbNs, assets] = await Promise.all([c.use("db"), c.use("assets").catch(() => null)]); } catch { dbNs = null; }
  if (!dbNs) { clearTimeout(slowT); startLocal("Online saving isn’t available in this view (for example when you’re signed out, or in an app that doesn’t support it). Photos added here stay on this device. Open the board at claude.ai in a browser where you’re signed in to save them online."); return; }
  db = dbNs;
  db.collection("items").onSnapshot(snap => {
    clearTimeout(slowT);
    if (mode === "loading") { mode = "db"; setStatus(assets ? "saved" : "readonly"); updateAddAvailability(); setTimeout(offerMigration, 800); }
    for (const ch of snap.docChanges()) {
      const id = ch.doc.id;
      if (busy.has(id)) continue;
      if (ch.type === "removed") { items.delete(id); removeEl(id); selected.delete(id); continue; }
      const prev = items.get(id);
      const it = { ...ch.doc.data(), id };
      keepLocal(prev, it);
      items.set(id, it); render(it);
    }
    refreshMeta(); renderSelection();
    if (firstLoad) { firstLoad = false; requestAnimationFrame(() => { if (!restoreCam() || !anyInView()) fitAll(); }); }
  }, err => {
    clearTimeout(slowT);
    console.warn(err);
    if (mode === "loading") startLocal("The online board couldn’t be loaded, so changes are saved on this device only. Reload the page to try again.");
    else setStatus("error", "Disconnected");
  });
}
function dataUrlToBlob(u){
  const [head, b64] = u.split(","); const mime = (head.match(/data:([^;]+)/) || [])[1] || "image/jpeg";
  const bin = atob(b64); const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}
function deviceOnlyItems(){
  let arr = null; try { arr = JSON.parse(lsGet("pw-items") || "null"); } catch {}
  if (!Array.isArray(arr)) return [];
  return arr.filter(it => it && it.id && !String(it.id).startsWith("ex-") && !items.has(it.id));
}
function offerMigration(){
  if (mode !== "db" || !assets) return;
  const list = deviceOnlyItems(); if (!list.length) return;
  const n = list.filter(i => i.type === "photo").length;
  const what = n ? `${n} photo${n === 1 ? "" : "s"}` : `${list.length} item${list.length === 1 ? "" : "s"}`;
  toast(`${what} from this device aren’t on the online board yet.`, { action: "Upload", duration: 30000, onAction: () => migrateItems(list) });
}
async function migrateItems(list){
  const done = new Set();
  for (const raw of list) {
    const it = { ...raw };
    try {
      if (it.type === "photo") {
        if (it.src && it.src.startsWith("data:")) {
          const r = await assets.upload(dataUrlToBlob(it.src));
          it.assetId = r.id; it._url = r.url; delete it.src;
        } else if (!it.assetId) continue;
      }
      it.z = ++maxZ;
      await db.collection("items").doc(it.id).set(clean(it));
      items.set(it.id, it); render(it); done.add(it.id);
    } catch (e) { console.warn("migrate", e); }
  }
  let rest = []; try { rest = (JSON.parse(lsGet("pw-items") || "[]") || []).filter(x => !done.has(x.id)); } catch {}
  lsSet("pw-items", JSON.stringify(rest));
  refreshMeta();
  const failed = list.length - done.size;
  if (failed) toast(`${failed} item${failed === 1 ? "" : "s"} couldn’t be uploaded; they’re still on this device.`, { duration: 6000 });
}
async function supaFetchAll(){
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from("items").select("id,data").range(from, from + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) break;
  }
  return rows;
}
// Live drag updates can arrive a moment after an item was deleted; ignore them for a few seconds so it doesn't reappear.
const tombstones = new Map();
const markDeleted = id => tombstones.set(id, Date.now());
const recentlyDeleted = id => { const t = tombstones.get(id); if (t && Date.now() - t < 8000) return true; tombstones.delete(id); return false; };
// Same data regardless of key order (the database hands back keys in its own order, so a plain JSON compare
// treated every echo of our own save as a change and re-rendered it).
function canon(v){
  if (Array.isArray(v)) return "[" + v.map(canon).join(",") + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v).sort().map(k => JSON.stringify(k) + ":" + canon(v[k])).join(",") + "}";
  return JSON.stringify(v);
}
// Keep this device's ready-made image for a photo when its data is replaced by a copy from elsewhere, so it doesn't reload.
function keepLocal(prev, it){
  if (!prev || prev.type !== "photo") return it;
  if (prev._tmp && (prev.storagePath || null) === (it.storagePath || null) && (prev.assetId || null) === (it.assetId || null)) it._tmp = prev._tmp;
  if (prev._url && prev.assetId === it.assetId) it._url = prev._url;
  return it;
}
// An outdated page wrote back an older copy: keep the newer one and put it back on the server.
async function supaReassert(id){
  const base = bases.get(id); if (!base) return;
  const { data: rows, error } = await sb.from("items").select("data").eq("id", id).limit(1);
  if (error) throw Object.assign(new Error(error.message), { code: "unavailable" });
  const cur = rows && rows[0] && rows[0].data;
  if (!cur || (typeof cur.rev === "number" && cur.rev >= (base.rev || 0))) return;   // deleted, or already newer
  const data = { ...base, rev: nextRev(base) };
  await supaWrite(sb.from("items").upsert({ id, data, updated_at: new Date().toISOString() }));
  bases.set(id, data);
}
function applyRemoteRow(row){
  if (!row || !row.id) return;
  const data = row.data || {}, old = bases.get(row.id), prev = items.get(row.id);
  if (mode === "supa" && canEdit && old && typeof old.rev === "number" && !(data.rev >= old.rev)) {
    enqueue(row.id, () => supaReassert(row.id));
    return;
  }
  bases.set(row.id, data);
  if (busy.has(row.id) || pendingIds.has(row.id)) {
    // This device is changing the item right now: take others' changes only for fields it hasn't touched.
    if (prev && old) {
      let ch = false;
      for (const k of new Set([...Object.keys(data), ...Object.keys(old)])) {
        if (k === "deletedAt") continue;   // a delete from elsewhere waits until this device's own save has gone through
        if (canon(prev[k]) === canon(old[k]) && canon(prev[k]) !== canon(data[k])) { if (data[k] === undefined) delete prev[k]; else prev[k] = data[k]; ch = true; }
      }
      if (ch) render(prev);
    }
    return;
  }
  if (data.deletedAt) { toTrash(row.id, data); return; }
  trash.delete(row.id);
  const it = { ...data, id: row.id };
  if (prev && canon(clean(prev)) === canon(clean(it))) return;
  items.set(it.id, keepLocal(prev, it)); render(it);
}
async function supaResync(){
  try {
    const rows = await supaFetchAll();
    const seen = new Set(rows.map(r => r.id));
    for (const id of [...trash.keys()]) if (!seen.has(id)) trash.delete(id);
    rows.forEach(applyRemoteRow);
    for (const id of [...items.keys()]) if (!seen.has(id) && !busy.has(id) && !pendingIds.has(id) && !items.get(id)._uploading && !items.get(id)._draft && bases.has(id)) { bases.delete(id); items.delete(id); removeEl(id); selected.delete(id); }
    refreshMeta(); renderSelection();
    if ($("#status").dataset.s === "slow") setStatus("saved");
  } catch (e) { console.warn("resync", e); }
}
/* ---------------- live: cursors + in-progress edits ---------------- */
const CID = Math.random().toString(36).slice(2, 10);
const CURSOR_COLORS = ["#E5484D", "#3E63DD", "#30A46C", "#F76B15", "#8E4EC6", "#0090FF", "#D6409F"];
let live = null, liveReady = false;
const cursors = new Map();
function cursorColor(cid){ let h = 0; for (const ch of cid) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return CURSOR_COLORS[h % CURSOR_COLORS.length]; }
function showCursor(p){
  if (!p || !p.cid || p.cid === CID) return;
  let c = cursors.get(p.cid);
  if (!c) {
    const el = document.createElement("div"); el.className = "cursor off";
    el.innerHTML = `<svg viewBox="0 0 22 22"><path d="M4 2.5v15.2l4.3-4.1 2.9 6.6 2.7-1.2-2.9-6.5h6z" fill="${cursorColor(p.cid)}" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
    $("#cursors").appendChild(el);
    c = { el }; cursors.set(p.cid, c);
  }
  clearTimeout(c.t);
  if (p.h) { c.el.classList.add("off"); return; }
  c.el.style.transform = `translate(${p.x}px,${p.y}px) scale(var(--inv))`;
  c.el.classList.remove("off");
  c.t = setTimeout(() => c.el.classList.add("off"), 120000);
}
function dropCursor(cid){ const c = cursors.get(cid); if (c) { clearTimeout(c.t); c.el.remove(); cursors.delete(cid); } }
function liveSend(event, payload){ if (liveReady) live.send({ type: "broadcast", event, payload }).catch(() => {}); }
let curT = 0, curNext = null, curTimer = null;
function sendCursor(p){
  curNext = { cid: CID, ...p };
  const wait = 40 - (Date.now() - curT);
  if (wait <= 0) { curT = Date.now(); liveSend("cur", curNext); curNext = null; }
  else if (!curTimer) curTimer = setTimeout(() => { curTimer = null; if (curNext) { curT = Date.now(); liveSend("cur", curNext); curNext = null; } }, wait);
}
const liveQueue = new Map(); let liveTimer = null;
function liveItem(it){
  if (!liveReady || !it || it._draft || it._uploading) return;
  liveQueue.set(it.id, it);
  if (!liveTimer) liveTimer = setTimeout(() => {
    liveTimer = null;
    const its = [...liveQueue.values()].map(x => ({ id: x.id, ...clean(x) })); liveQueue.clear();
    liveSend("items", { its });
  }, 50);
}
function startLive(){
  live = sb.channel("board-live", { config: { broadcast: { self: false }, presence: { key: CID } } });
  live
    .on("broadcast", { event: "cur" }, ({ payload }) => showCursor(payload))
    .on("broadcast", { event: "items" }, ({ payload }) => {
      for (const raw of (payload && payload.its) || []) {
        if (!raw || !raw.id || busy.has(raw.id) || recentlyDeleted(raw.id)) continue;
        const prev = items.get(raw.id);
        if (prev && prev._uploading) continue;
        const it = keepLocal(prev, { ...raw }); items.set(it.id, it); render(it);
      }
      positionCtx();
    })
    .on("presence", { event: "leave" }, ({ key }) => dropCursor(key))
    .subscribe(async st => {
      liveReady = st === "SUBSCRIBED";
      if (liveReady) { try { await live.track({ at: Date.now() }); } catch {} }
    });
  vp.addEventListener("pointermove", e => { const w = toWorld(e.clientX, e.clientY); sendCursor({ x: Math.round(w.x), y: Math.round(w.y) }); });
  vp.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") sendCursor({ h: 1 }); });
  addEventListener("pointerup", e => { if (e.pointerType === "touch") setTimeout(() => sendCursor({ h: 1 }), 1500); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") sendCursor({ h: 1 }); });
}
function loadScript(src){
  return new Promise((res, rej) => { const sc = document.createElement("script"); sc.src = src; sc.onload = res; sc.onerror = rej; document.head.append(sc); setTimeout(rej, 15000); });
}
// The online board couldn't load: lock editing (changes made on a blank copy would never sync) and offer a retry.
function failOnline(){
  loadFailed = true; canEdit = false;
  mode = "supa"; applyRole(); refreshMeta();
  setStatus("error", "Couldn’t load · tap to retry");
  toast("Couldn’t load the board. Check your connection.", { action: "Retry", duration: 15000, onAction: () => location.reload() });
  addEventListener("online", () => location.reload(), { once: true });
}
async function initSupabase(){
  sb = window.supabase.createClient(SUPA.url, SUPA.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  canEdit = SUPA.open;
  const slowT = setTimeout(() => setStatus("slow"), 6000);
  try {
    if (!SUPA.open) await refreshAuth();
    const rows = await supaFetchAll();
    clearTimeout(slowT);
    mode = "supa";
    rows.forEach(applyRemoteRow);
    setStatus("saved"); applyRole();
    refreshMeta(); renderSelection();
    requestAnimationFrame(() => { if (!restoreCam() || !anyInView()) fitAll(); });
    if (canEdit) setTimeout(purgeExpiredTrash, 4000);
  } catch (e) {
    clearTimeout(slowT); console.warn(e);
    failOnline();
    return;
  }
  if (!SUPA.open) sb.auth.onAuthStateChange((_evt, session) => { refreshAuth(session); });
  let subscribedOnce = false;
  sb.channel("board-items")
    .on("postgres_changes", { event: "*", schema: "public", table: "items" }, p => {
      if (p.eventType === "DELETE") {
        const id = p.old && p.old.id;
        if (!id) return;
        markDeleted(id); bases.delete(id); trash.delete(id);
        if (busy.has(id) || !items.has(id)) return;
        items.delete(id); removeEl(id); selected.delete(id);
      } else applyRemoteRow(p.new);
      refreshMeta(); renderSelection();
    })
    .subscribe(status => {
      if (status === "SUBSCRIBED") { if (subscribedOnce) supaResync(); subscribedOnce = true; }
      else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") setStatus("slow");
    });
  startLive();
  // Catch up on anything missed while the phone was asleep, the tab was in the background or offline.
  // Until that's done, a drag pans instead of moving things, so nothing is changed from an out-of-date copy.
  let hiddenAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") { hiddenAt = Date.now(); reloadIfAway(); return; }
    catchUp(Date.now() - hiddenAt > 2000);
    checkVersion();
  });
  addEventListener("online", () => catchUp(true));
  // A dropped live connection doesn't always say so; check in regularly while the board is on screen.
  setInterval(() => { if (document.visibilityState === "visible" && !syncing) supaResync(); }, 45000);
  setInterval(() => { if (document.visibilityState === "hidden") reloadIfAway(); else checkVersion(); }, 300000);
  checkVersion();
}
let syncing = false;
async function catchUp(lock){
  // Only show "Syncing…" if catching up takes a while, so a quick check doesn't flash a badge.
  let badge = null;
  if (lock) { syncing = true; badge = setTimeout(() => setStatus("slow", "Syncing…"), 1200); }
  try { await supaResync(); } finally {
    if (lock) { clearTimeout(badge); syncing = false; if ($("#status").dataset.s === "slow") setStatus(pending ? "saving" : "saved"); }
  }
}
// A tab left open keeps running the page it loaded. When the site has been updated, the tab reloads into the
// new version while it's in the background (never in front of you, so nothing flickers), or offers a reload.
let pageTag = null, newVersion = false;
async function reloadIfAway(){
  await checkVersion();
  setTimeout(() => {
    if (newVersion && document.visibilityState === "hidden" && !uploadsLeft() && !pending && !gesture) location.reload();
  }, 1500);
}
async function checkVersion(){
  try {
    const r = await fetch(location.pathname, { method: "HEAD", cache: "no-store" });
    const tag = r.headers.get("etag") || r.headers.get("last-modified");
    if (!tag) return;
    if (pageTag === null) { pageTag = tag; return; }
    if (tag !== pageTag && !newVersion) {
      newVersion = true;
      if (document.visibilityState === "visible") toast("A new version of the board is ready.", { action: "Reload", duration: 8000, onAction: () => { if (!uploadsLeft()) location.reload(); } });
      else reloadIfAway();
    }
  } catch {}
}
async function refreshAuth(session){
  try {
    if (session === undefined) session = (await sb.auth.getSession()).data.session;
    authUser = session ? session.user : null;
    let editor = false;
    if (authUser) { const { data, error } = await sb.rpc("is_editor"); editor = !error && data === true; }
    const was = canEdit; canEdit = editor;
    if (mode === "supa") { applyRole(); if (authUser && !editor && was !== editor) toast("This email can view the board but not edit it.", { duration: 6000 }); }
  } catch (e) { console.warn("auth", e); }
}
function applyRole(){
  document.body.classList.toggle("viewer", readOnly());
  $("#auth").hidden = mode !== "supa" || SUPA.open;
  $("#authBtn").textContent = authUser ? (canEdit ? "Sign out" : "Sign out · view only") : "Sign in to edit";
  if (readOnly()) { setTool("select"); if (gesture && gesture.kind !== "pan") gesture = null; }
  updateAddAvailability(); refreshMeta(); buildCtx();
}
$("#authBtn").addEventListener("click", async e => {
  e.stopPropagation();
  if (!sb) return;
  if (authUser) { await sb.auth.signOut(); return; }
  const pop = $("#authPop"); pop.hidden = !pop.hidden;
  if (!pop.hidden) { $("#authMsg").textContent = ""; setTimeout(() => $("#authEmail").focus(), 0); }
});
$("#authPop").addEventListener("pointerdown", e => e.stopPropagation());
$("#authPop").addEventListener("keydown", e => { e.stopPropagation(); if (e.key === "Escape") $("#authPop").hidden = true; });
$("#authPop").addEventListener("submit", async e => {
  e.preventDefault();
  const email = $("#authEmail").value.trim(), sendBtn = $("#authSend");
  if (!email) return;
  sendBtn.disabled = true; $("#authMsg").textContent = "Sending…";
  const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname, shouldCreateUser: true } });
  sendBtn.disabled = false;
  $("#authMsg").textContent = error ? `Couldn’t send the link: ${error.message}` : "Check your inbox and open the sign-in link on this device.";
});
document.addEventListener("click", e => { if (!e.target.closest("#auth")) $("#authPop").hidden = true; });
function updateAddAvailability(){
  const ok = canAddPhotos();
  $("#addPhotoBtn").hidden = !ok;
}

/* ---------------- creation ---------------- */
function addItem(it){ it.z = ++maxZ; items.set(it.id, it); render(it); persist(it); refreshMeta(); return it; }
function createNote(x, y){
  const it = addItem({ id: uid(), type:"note", x, y, w:220, rot:randRot()/2, color:"ink", text:"" });
  select([it.id]);
  requestAnimationFrame(() => startEdit(els.get(it.id).querySelector(".txt"), it.id, "text"));
}
function createSection(x, y, w = 720, h = 460){
  const it = addItem({ id: uid(), type:"section", x, y, w, h, title:"New chapter", color:"gray" });
  select([it.id]);
  requestAnimationFrame(() => startEdit(els.get(it.id).querySelector(".sec-name"), it.id, "title"));
  return it;
}

// Photos on the board use a small copy (THUMB_MAX px on the long side); the full photo loads only in the viewer or when zoomed in close.
// Loading every full photo at once made the board slow to open and, on phones, ran out of memory.
const THUMB_MAX = 800;
async function thumbBlob(source, w, h){
  const k = Math.min(1, THUMB_MAX / Math.max(w, h));
  const cv = document.createElement("canvas");
  cv.width = Math.max(1, Math.round(w * k)); cv.height = Math.max(1, Math.round(h * k));
  const c = cv.getContext("2d");
  c.fillStyle = "#FFFFFF"; c.fillRect(0, 0, cv.width, cv.height);
  c.imageSmoothingQuality = "high";
  c.drawImage(source, 0, 0, cv.width, cv.height);
  const blob = await new Promise(r => cv.toBlob(r, "image/jpeg", .8));
  cv.width = cv.height = 0;
  if (!blob) throw new Error("encode");
  return blob;
}
async function prepareImage(file, maxDim, quality, keepOriginal){
  let bmp;
  try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch { try { bmp = await createImageBitmap(file); } catch { throw new Error("decode"); } }
  try {
    const ratio = bmp.height / bmp.width;
    const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
    const gif = file.type === "image/gif";
    // GIFs keep their animation, so they get no still thumbnail.
    const thumb = gif ? null : await thumbBlob(bmp, bmp.width, bmp.height);
    if (keepOriginal && ((scale === 1 && file.size < 1.5e6 && /jpe?g|png|webp/.test(file.type)) || (gif && file.size < 1.5e7))) return { blob: file, ratio, thumb };
    const cv = document.createElement("canvas");
    cv.width = Math.round(bmp.width * scale); cv.height = Math.round(bmp.height * scale);
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#FFFFFF"; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, cv.width, cv.height);
    const blob = await new Promise(r => cv.toBlob(r, "image/jpeg", quality));
    cv.width = cv.height = 0;
    if (!blob) throw new Error("encode");
    return { blob, ratio, thumb };
  } finally { bmp.close && bmp.close(); }
}
const toDataURL = blob => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob); });
const sleep = ms => new Promise(r => setTimeout(r, ms));
// Uploads retry on network trouble (phones drop connections when the screen locks or the app is switched).
async function withRetry(fn, tries = 3){
  let last;
  for (let a = 0; a < tries; a++) {
    if (a) await sleep(1500 * a * a);
    try { return await fn(); } catch (e) { last = e; if (e && e.code && e.code !== "unavailable") break; }
  }
  throw last;
}
function supaUpload(path, blob, type){
  return withRetry(async () => {
    const { error } = await sb.storage.from(SUPA.bucket).upload(path, blob, { contentType: type, cacheControl: "31536000", upsert: false });
    if (!error) return;
    const msg = error.message || "";
    // A retry after an upload that actually arrived reports "already exists": that's a success.
    if (error.statusCode == 409 || /already exists|duplicate/i.test(msg)) return;
    throw Object.assign(new Error(msg), { code: /row-level security|unauthorized|permission/i.test(msg) ? "not_granted" : (error.statusCode == 413 ? "too_large" : "unavailable") });
  });
}

// Photos upload two at a time, so picking many photos at once doesn't decode them all together and crash a phone.
const uploadQ = [];
let uploadActive = 0;
function updateUploadStatus(){
  if (uploadsLeft() > 0) setStatus("uploading");
  else if ($("#status").dataset.s === "uploading") setStatus(pending ? "saving" : "saved");
}
function pumpUploads(){
  while (uploadActive < 2 && uploadQ.length) {
    const job = uploadQ.shift(); uploadActive++;
    job().catch(() => {}).finally(() => {
      uploadActive--; uploadDone++;
      if (!uploadQ.length && !uploadActive) uploadTotal = uploadDone = 0;
      updateUploadStatus(); pumpUploads();
    });
  }
}
function addPhoto(file, x, y){
  const id = uid();
  const it = { id, type:"photo", x, y, w:260, rot:randRot(), ratio:1, frame:"1:1", caption:"", date:fmtDate(file.lastModified), z:++maxZ, _uploading:true };
  busy.add(id); items.set(id, it); render(it); refreshMeta();
  uploadTotal++; updateUploadStatus();
  uploadQ.push(() => uploadPhoto(id, file));
  pumpUploads();
}
async function uploadPhoto(id, file){
  const cur = () => items.get(id);
  const done = [];   // storage paths uploaded so far, removed again if the photo is deleted meanwhile
  try {
    if (!cur()) return;
    const local = mode === "local";
    const { blob, ratio, thumb } = await prepareImage(file, local ? 1200 : 2048, local ? .82 : .86, !local);
    let it = cur(); if (!it) return;
    it.ratio = +ratio.toFixed(4);
    // Show the small copy right away; it stays as the board's image for this session, so nothing reloads when the upload finishes.
    if (thumb) {
      it._tmp = URL.createObjectURL(thumb); render(it);
      const el = els.get(id); if (el) { el.classList.add("developing"); setTimeout(() => el.classList.remove("developing"), 5400); }
    }
    const up = {};
    if (mode === "db") {
      const [r, t] = await Promise.all([withRetry(() => assets.upload(blob)), thumb ? withRetry(() => assets.upload(thumb)) : null]);
      up.assetId = r.id; up._url = r.url; if (t) up.thumbAssetId = t.id;
    } else if (mode === "supa") {
      const type = blob.type || "image/jpeg";
      const ext = ({ "image/png":"png", "image/gif":"gif", "image/webp":"webp" })[type] || "jpg";
      const base = `${id}-${Date.now().toString(36)}`, path = `${base}.${ext}`, tpath = `${base}-t.jpg`;
      await Promise.all([supaUpload(path, blob, type).then(() => done.push(path)), thumb ? supaUpload(tpath, thumb, "image/jpeg").then(() => done.push(tpath)) : null]);
      up.storagePath = path; if (thumb) up.thumbPath = tpath;
    } else {
      up.src = await toDataURL(blob);
    }
    it = cur();
    if (!it) { if (done.length) sb.storage.from(SUPA.bucket).remove(done).catch(() => {}); return; }
    Object.assign(it, up);
    delete it._uploading;
    busy.delete(id);
    render(it); persist(it); refreshMeta();
  } catch (err) {
    console.warn(err);
    if (done.length && sb) sb.storage.from(SUPA.bucket).remove(done).catch(() => {});
    if (cur()) { busy.delete(id); items.delete(id); removeEl(id); selected.delete(id); refreshMeta(); renderSelection(); }
    const code = err && err.code;
    toast(err && err.message === "decode" ? `“${file.name}” couldn’t be read. Try JPG, PNG, or WebP.`
      : code === "too_large" ? `“${file.name}” is too large (max 20 MB).`
      : code === "quota_exceeded" ? "This board’s photo storage is full."
      : code === "not_granted" ? "Only the board’s editors can add photos. Sign in with an editor email."
      : `Couldn’t upload “${file.name}”. Check your connection and try again.`, { duration: 6000 });
    throw err;
  }
}
// Keep the page open while photos are still uploading or changes are still saving.
addEventListener("beforeunload", e => { if (uploadsLeft() > 0 || pending > 0) { e.preventDefault(); e.returnValue = ""; } });
function addFiles(fileList, at){
  if (!$("#lb").hidden || show.on) return;   // not while the photo viewer or a slideshow covers the board
  const files = [...fileList].filter(f => f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name));
  if (!files.length) { toast("Choose an image file: JPG, PNG, WebP, or GIF."); return; }
  if (!canAddPhotos()) { toast(mode === "loading" ? "The board is still loading. Try again in a moment." : mode === "supa" ? "Sign in with an editor email to add photos." : "Only editors of this board can add photos."); return; }
  const c = at || viewCenter();
  const W = 260, gap = 44, cols = Math.min(files.length, 4);
  const totalW = cols * W + (cols - 1) * gap;
  files.forEach((f, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    addPhoto(f, c.x - totalW/2 + col * (W + gap) + (Math.random()*16-8), c.y - 165 + row * (W * 1.3 + gap) + (Math.random()*16-8));
  });
}

/* ---------------- editing text ---------------- */
function startEdit(node, id, field){
  if (!node || node.isContentEditable) return;
  try { node.contentEditable = "plaintext-only"; } catch {}
  if (node.contentEditable !== "plaintext-only") node.contentEditable = "true";
  busy.add(id);
  node.focus();
  const r = document.createRange(); r.selectNodeContents(node);
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  positionCtx();
  const finish = () => {
    node.removeEventListener("blur", finish);
    node.removeEventListener("keydown", onKey);
    node.contentEditable = "false";
    busy.delete(id);
    const it = items.get(id);
    if (!it) return;
    const v = node.innerText.replace(/ /g, " ").replace(/\n{3,}/g, "\n\n").trim();
    if (it[field] !== v) { it[field] = v; persist(it); }
    render(it);
    positionCtx();
  };
  const onKey = e => {
    e.stopPropagation();
    if (e.key === "Escape" || (e.key === "Enter" && field !== "text" && !e.shiftKey) || (e.key === "Enter" && (e.metaKey || e.ctrlKey))) {
      e.preventDefault(); node.blur();
    }
  };
  node.addEventListener("blur", finish);
  node.addEventListener("keydown", onKey);
}
function editFromTarget(target){
  const el = target.closest(".item, .section"); if (!el) return false;
  const id = el.dataset.id, it = items.get(id); if (!it) return false;
  if (readOnly()) { if (it.type === "photo") { openLightbox(id); return true; } return false; }
  if (it.type === "section" && !target.closest(".sec-name")) return false;
  if (it.type === "stroke") return false;
  if (it.type === "photo" && target.closest(".ph")) { openLightbox(id); return true; }
  select([id]);
  if (it.type === "photo") startEdit(el.querySelector(".cap"), id, "caption");
  else if (it.type === "note") startEdit(el.querySelector(".txt"), id, "text");
  else startEdit(el.querySelector(".sec-name"), id, "title");
  return true;
}
let lastPointerType = "mouse";
// Touch has its own tap handling (tap to pick, tap again to open); ignore the browser's double-tap "dblclick".
vp.addEventListener("dblclick", e => { if (lastPointerType !== "touch") editFromTarget(e.target); });
function tapPicked(id, target){
  const it = items.get(id), el = els.get(id);
  if (!it || !el) return;
  if (it.type === "photo") { if (target && target.closest(".foot")) startEdit(el.querySelector(".cap"), id, "caption"); else openLightbox(id); }
  else if (it.type === "note") startEdit(el.querySelector(".txt"), id, "text");
  else if (it.type === "section") startEdit(el.querySelector(".sec-name"), id, "title");
  positionCtx();
}

/* ---------------- pointer ---------------- */
function setTool(t){
  tool = t;
  document.querySelectorAll("[data-tool]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.tool === t)));
  vp.className = "tool-" + t;
}
// Clicking the active tool again turns it off and returns to the default pointer.
document.querySelectorAll("[data-tool]").forEach(b => b.addEventListener("click", () => setTool(tool === b.dataset.tool ? "select" : b.dataset.tool)));

function startPinch(){
  const [a, b] = [...touches.values()];
  if (gesture && gesture.kind === "move") commitMove();
  if (gesture && gesture.kind === "draw" && gesture.item) { items.delete(gesture.item.id); removeEl(gesture.item.id); }
  if (gesture && gesture.kind === "pen" && gesture.live) gesture.live.remove();
  if (gesture && gesture.kind === "resize") busy.delete(gesture.id);
  vp.classList.remove("panning");
  gesture = { kind:"pinch", d0: Math.hypot(a.x-b.x, a.y-b.y) || 1, m0: { x:(a.x+b.x)/2, y:(a.y+b.y)/2 }, s0: cam.s, x0: cam.x, y0: cam.y };
  ctxEl.classList.add("hide");
}
function snapRot(r){
  r = ((r + 180) % 360 + 360) % 360 - 180;
  if (Math.abs(r) < 1.5) r = 0;
  return Math.round(r * 10) / 10;
}
function startTwist(){
  const [a, b] = [...touches.values()];
  const id = gesture.hitId;
  commitMove();
  const it = items.get(id); if (!it) { gesture = null; return; }
  busy.add(id);
  const bb = bounds(it);
  gesture = { kind:"twist", id, a0: Math.atan2(b.y - a.y, b.x - a.x), d0: Math.hypot(b.x - a.x, b.y - a.y) || 1, r0: it.rot || 0,
    w0: it.w, cx: bb.x + bb.w / 2, cy: bb.y + bb.h / 2, ar: bb.h / bb.w, spin: it.type === "photo" || it.type === "deco", moved:false };
  ctxEl.classList.add("hide");
}
function updateTwist(){
  const [a, b] = [...touches.values()], g = gesture, it = items.get(g.id); if (!it) return;
  if (g.spin) it.rot = snapRot(g.r0 + (Math.atan2(b.y - a.y, b.x - a.x) - g.a0) * 180 / Math.PI);
  const min = minSize(it);
  const nw = clamp(g.w0 * Math.hypot(b.x - a.x, b.y - a.y) / g.d0, min, 1600);
  it.w = Math.round(nw); it.x = Math.round(g.cx - nw / 2); it.y = Math.round(g.cy - nw * g.ar / 2);
  g.moved = true; render(it); liveItem(it);
}
function updatePinch(){
  const [a, b] = [...touches.values()];
  const g = gesture, d = Math.hypot(a.x-b.x, a.y-b.y), m = { x:(a.x+b.x)/2, y:(a.y+b.y)/2 };
  const s = clamp(g.s0 * d / g.d0, 0.06, 4);
  const wx = (g.m0.x - g.x0) / g.s0, wy = (g.m0.y - g.y0) / g.s0;
  cam.s = s; cam.x = m.x - wx * s; cam.y = m.y - wy * s;
  applyCam();
}

vp.addEventListener("pointerdown", e => {
  if (e.target.closest('[contenteditable="true"],[contenteditable="plaintext-only"]')) return;
  if (isEditable(document.activeElement)) document.activeElement.blur();
  closePops();
  if (e.pointerType === "touch") {
    // The first finger of a new touch always starts from a clean slate, so a lost
    // pointerup can never make a one-finger drag look like a pinch.
    if (e.isPrimary) touches.clear();
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) { if (gesture && gesture.kind === "move" && gesture.twistable) startTwist(); else startPinch(); return; }
    if (touches.size > 2) return;
  }
  if (e.button === 2) return;
  e.preventDefault();
  lastPointerType = e.pointerType;
  let itemEl = e.target.closest(".item, .section");
  const handle = e.target.closest(".handle");
  if (readOnly()) {
    // Viewers can look around: drag pans, a tap on a photo opens it, a tap on a chapter shows its options.
    gesture = { kind:"pan", sx:e.clientX, sy:e.clientY, cx:cam.x, cy:cam.y, touch: e.pointerType === "touch", moved:false, tap: itemEl ? itemEl.dataset.id : null };
    vp.classList.add("panning");
    return;
  }
  // Touch: one finger pans unless it lands on something that's already selected. A tap picks a thing; a tap
  // on what's already picked opens or edits it. Chapters are picked and moved by their title only, so a
  // swipe across a chapter (or across a photo) moves the view, never the board's contents.
  if (e.pointerType === "touch" && tool === "select" && !handle) {
    let hit = itemEl;
    if (hit && hit.classList.contains("section") && !e.target.closest(".sec-name")) hit = null;
    const hid = hit ? hit.dataset.id : null;
    if (!hid || !selected.has(hid) || syncing) {
      gesture = { kind:"pan", sx:e.clientX, sy:e.clientY, cx:cam.x, cy:cam.y, touch:true, moved:false, tap: hid, pick: true };
      vp.classList.add("panning"); ctxEl.classList.add("hide");
      return;
    }
    itemEl = hit;
  }
  const pan = tool === "hand" || spaceDown || e.button === 1 || syncing || (e.pointerType === "touch" && !itemEl && tool === "select");
  if (pan) {
    gesture = { kind:"pan", sx:e.clientX, sy:e.clientY, cx:cam.x, cy:cam.y, touch: e.pointerType === "touch", moved:false };
    vp.classList.add("panning"); ctxEl.classList.add("hide");
    return;
  }
  const w = toWorld(e.clientX, e.clientY);
  if (tool === "note") { createNote(w.x - 110, w.y - 110); setTool("select"); return; }
  if (tool === "pen") { startPen(w); return; }
  if (tool === "section") { gesture = { kind:"draw", start:w, item:null }; return; }

  const rotZone = e.target.closest(".rot");
  if (itemEl && rotZone) {
    const id = itemEl.dataset.id, it = items.get(id);
    if (!selected.has(id)) select([id]);
    const b = itemEl.getBoundingClientRect(), cx = b.left + b.width / 2, cy = b.top + b.height / 2;
    gesture = { kind:"rotate", id, cx, cy, a0: Math.atan2(e.clientY - cy, e.clientX - cx), r0: it.rot || 0, moved:false };
    busy.add(id); itemEl.classList.add("rotating"); document.body.classList.add("rotating");
    ctxEl.classList.add("hide");
    return;
  }
  if (itemEl && handle) {
    const id = itemEl.dataset.id, it = items.get(id);
    if (!selected.has(id) || selected.size !== 1) select([id]);
    busy.add(id);
    const b = bounds(it), c = handle.dataset.c || "br";
    gesture = { kind:"resize", id, start:w, x0:it.x, y0:it.y, w0:it.w, h0:it.h, bw:b.w, bh:b.h,
      sx: c[1] === "l" ? -1 : 1, sy: c[0] === "t" ? -1 : 1, moved:false };
    ctxEl.classList.add("hide");
    return;
  }
  if (itemEl) {
    const id = itemEl.dataset.id;
    const wasSelected = selected.has(id) && selected.size === 1;
    if (e.shiftKey) {
      const s = new Set(selected);
      if (s.has(id)) { s.delete(id); select(s); return; }
      s.add(id); select(s);
    } else if (!selected.has(id)) select([id]);
    const ids = new Set(selected);
    for (const sid of selected) if (items.get(sid)?.type === "section") childrenOf(sid).forEach(c => ids.add(c));
    const starts = new Map();
    ids.forEach(i => { const it = items.get(i); if (it) starts.set(i, { x: it.x, y: it.y }); });
    gesture = { kind:"move", start:w, sx:e.clientX, sy:e.clientY, starts, moved:false, hitId:id, shift:e.shiftKey,
      touchTap: e.pointerType === "touch" && wasSelected, tapTarget: e.target,
      twistable: e.pointerType === "touch" && wasSelected && ["photo","deco","note"].includes(items.get(id)?.type) };
    return;
  }
  gesture = { kind:"marquee", start:w, sx:e.clientX, sy:e.clientY, base: e.shiftKey ? new Set(selected) : new Set() };
  if (!e.shiftKey) select([]);
});

addEventListener("pointermove", e => {
  if (touches.has(e.pointerId)) {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (gesture && gesture.kind === "pinch") { if (touches.size >= 2) updatePinch(); return; }
    if (gesture && gesture.kind === "twist") { if (touches.size >= 2) updateTwist(); return; }
  }
  if (!gesture) return;
  const g = gesture;
  if (g.kind === "pan") {
    if (Math.hypot(e.clientX - g.sx, e.clientY - g.sy) > 4) g.moved = true;
    camReady = true; cam.x = g.cx + (e.clientX - g.sx); cam.y = g.cy + (e.clientY - g.sy); applyCam(); return;
  }
  const w = toWorld(e.clientX, e.clientY);
  if (g.kind === "pen") { extendPen(w); return; }
  if (g.kind === "rotate") {
    const it = items.get(g.id); if (!it) return;
    const d = (Math.atan2(e.clientY - g.cy, e.clientX - g.cx) - g.a0) * 180 / Math.PI;
    let rot = g.r0 + d;
    if (e.shiftKey) rot = Math.round(rot / 15) * 15;
    it.rot = snapRot(rot); g.moved = true; render(it); liveItem(it); return;
  }
  if (g.kind === "move") {
    if (!g.moved) {
      if (Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < 3) return;
      g.moved = true; ctxEl.classList.add("hide");
      // lift photos & notes to the top while dragging
      for (const id of selected) { const it = items.get(id); if (it && it.type !== "section" && it.z !== maxZ) it.z = ++maxZ; }
    }
    const dx = w.x - g.start.x, dy = w.y - g.start.y;
    for (const [id, s] of g.starts) { const it = items.get(id); if (!it) continue; busy.add(id); it.x = Math.round(s.x + dx); it.y = Math.round(s.y + dy); place(it); liveItem(it); }
    return;
  }
  if (g.kind === "resize") {
    const it = items.get(g.id); if (!it) return;
    g.moved = true;
    const dx = w.x - g.start.x, dy = w.y - g.start.y;
    if (it.type === "section") {
      // Drag any corner; the opposite corner stays put.
      const nw = Math.max(240, g.w0 + g.sx * dx), nh = Math.max(160, g.h0 + g.sy * dy);
      it.w = Math.round(nw); it.h = Math.round(nh);
      it.x = Math.round(g.sx < 0 ? g.x0 + g.w0 - nw : g.x0);
      it.y = Math.round(g.sy < 0 ? g.y0 + g.h0 - nh : g.y0);
    } else {
      // Scale evenly, keeping the opposite corner fixed even when the item is tilted.
      const min = minSize(it);
      const r = (it.rot || 0) * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r);
      const lx = dx * cos + dy * sin, ly = -dx * sin + dy * cos;
      const grow = (g.sx * lx + g.sy * ly * g.bw / g.bh) / 2;
      const nw = clamp(g.w0 + grow * g.w0 / g.bw, min, 1600), k = nw / g.w0;
      const ox = -g.sx * g.bw / 2, oy = -g.sy * g.bh / 2;
      const ax = g.x0 + g.bw / 2 + ox * cos - oy * sin, ay = g.y0 + g.bh / 2 + ox * sin + oy * cos;
      const cx = ax - k * (ox * cos - oy * sin), cy = ay - k * (ox * sin + oy * cos);
      it.w = Math.round(nw);
      it.x = Math.round(cx - g.bw * k / 2); it.y = Math.round(cy - g.bh * k / 2);
    }
    render(it); liveItem(it); return;
  }
  if (g.kind === "draw") {
    const x = Math.min(g.start.x, w.x), y = Math.min(g.start.y, w.y);
    const ww = Math.abs(w.x - g.start.x), hh = Math.abs(w.y - g.start.y);
    if (!g.item && Math.hypot(ww, hh) * cam.s < 6) return;
    if (!g.item) { g.item = { id: uid(), type:"section", title:"New chapter", color:"gray", _draft:true, z:++maxZ, x, y, w:ww, h:hh }; items.set(g.item.id, g.item); }
    Object.assign(g.item, { x: Math.round(x), y: Math.round(y), w: Math.round(ww), h: Math.round(hh) });
    render(g.item); return;
  }
  if (g.kind === "marquee") {
    if (Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < 3 && marqueeEl.hidden) return;
    const r = { x: Math.min(g.start.x, w.x), y: Math.min(g.start.y, w.y), w: Math.abs(w.x - g.start.x), h: Math.abs(w.y - g.start.y) };
    marqueeEl.hidden = false;
    Object.assign(marqueeEl.style, { left: r.x + "px", top: r.y + "px", width: r.w + "px", height: r.h + "px" });
    const hit = new Set(g.base);
    for (const it of items.values()) {
      const b = bounds(it);
      const inside = b.x >= r.x && b.y >= r.y && b.x + b.w <= r.x + r.w && b.y + b.h <= r.y + r.h;
      const overlap = b.x < r.x + r.w && b.x + b.w > r.x && b.y < r.y + r.h && b.y + b.h > r.y;
      if (it.type === "section" ? inside : overlap) hit.add(it.id);
    }
    // Only items whose picked state changed are touched.
    for (const id of selected) if (!hit.has(id)) els.get(id)?.classList.remove("sel");
    for (const id of hit) if (!selected.has(id)) els.get(id)?.classList.add("sel");
    selected = hit;
  }
});

// Save a finished drag. The gesture is passed in: endPointer clears the current gesture before it gets here,
// and reading the (already cleared) current gesture meant dragged photos and chapters were never saved.
function commitMove(g = gesture){
  if (g && g.moved) scheduleHiRes();   // moved photos may now be shown large enough for their full image
  if (g && g.moved) for (const id of g.starts.keys()) { busy.delete(id); persist(items.get(id)); }
  else if (g) for (const id of g.starts.keys()) busy.delete(id);
}
function endPointer(e){
  const wasTouch = touches.delete(e.pointerId);
  if (wasTouch && gesture && gesture.kind === "twist") {
    if (touches.size < 2) {
      const g = gesture; gesture = null;
      busy.delete(g.id); if (g.moved) persist(items.get(g.id));
      positionCtx();
    }
    return;
  }
  if (wasTouch && gesture && gesture.kind === "pinch") {
    if (touches.size === 1) {
      // One finger left after a pinch: keep panning with it instead of freezing.
      const [t] = [...touches.values()];
      gesture = { kind:"pan", sx:t.x, sy:t.y, cx:cam.x, cy:cam.y, touch:true, moved:true };
    } else if (touches.size === 0) { gesture = null; positionCtx(); }
    return;
  }
  if (e.type === "pointerup" && gesture && gesture.kind === "move" && !gesture.moved && gesture.touchTap) {
    // A tap on what's already picked: open the photo, or edit its caption / the note / the chapter title.
    const g = gesture; gesture = null;
    for (const id of g.starts.keys()) busy.delete(id);
    tapPicked(g.hitId, g.tapTarget);
    return;
  }
  if (!gesture) return;
  const g = gesture; gesture = null;
  if (g.kind === "pan") {
    vp.classList.remove("panning");
    if (!g.moved && g.pick) {
      const t = g.tap ? items.get(g.tap) : null;
      select(t ? [t.id] : []);
    } else if (!g.moved) {
      const t = g.tap ? items.get(g.tap) : null;
      if (t && t.type === "photo") openLightbox(t.id);
      else if (t && t.type === "section") select([t.id]);
      else if (g.touch || readOnly()) select([]);
    }
  }
  else if (g.kind === "pen") finishPen(g);
  else if (g.kind === "rotate") {
    busy.delete(g.id); document.body.classList.remove("rotating");
    const el = els.get(g.id); if (el) el.classList.remove("rotating");
    if (g.moved) persist(items.get(g.id));
  }
  else if (g.kind === "move") {
    commitMove(g);
    if (!g.moved && !g.shift && selected.size > 1 && !items.get(g.hitId)?.type?.includes("section")) select([g.hitId]);
    refreshMeta();
  } else if (g.kind === "resize") {
    busy.delete(g.id); if (g.moved) persist(items.get(g.id));
  } else if (g.kind === "draw") {
    setTool("select");
    if (g.item && g.item.w > 80 && g.item.h > 60) {
      const it = g.item; delete it._draft; it.w = Math.max(240, it.w); it.h = Math.max(160, it.h);
      render(it); persist(it); refreshMeta(); select([it.id]);
      requestAnimationFrame(() => startEdit(els.get(it.id).querySelector(".sec-name"), it.id, "title"));
    } else {
      if (g.item) { items.delete(g.item.id); removeEl(g.item.id); }
      createSection(Math.round(g.start.x - 360), Math.round(g.start.y - 230));
    }
  } else if (g.kind === "marquee") {
    marqueeEl.hidden = true; renderSelection();
  }
  positionCtx();
}
addEventListener("pointerup", endPointer);
addEventListener("pointercancel", endPointer);

// Wheel and trackpad pinch anywhere on the page move or zoom the board. Listening on the canvas only let a
// pinch over the top buttons or logo zoom the whole web page instead, cutting off its edges.
addEventListener("wheel", e => {
  const zoomGesture = e.ctrlKey || e.metaKey;
  if (!$("#lb").hidden || show.on) { if (zoomGesture) e.preventDefault(); return; }
  if (!zoomGesture && e.target.closest && e.target.closest(".popover, .ddmenu")) return;   // let menus scroll
  e.preventDefault();
  if (zoomGesture) {
    const d = clamp(e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY, -60, 60);
    zoomAt(e.clientX, e.clientY, cam.s * Math.exp(-d * 0.01));
  } else {
    const k = e.deltaMode === 1 ? 16 : 1;
    let dx = e.deltaX * k, dy = e.deltaY * k;
    if (e.shiftKey && !dx) { dx = dy; dy = 0; }
    camReady = true; cam.x -= dx; cam.y -= dy; applyCam();
  }
}, { passive: false });
// Safari reports trackpad pinch/rotate as gesture events (Chrome sends ctrl+wheel for pinch and no rotate).
let trackGesture = null;
document.addEventListener("gesturestart", e => {
  e.preventDefault();
  if (touches.size) return; // touchscreens are handled by pointer events
  const id = selected.size === 1 ? [...selected][0] : null, it = id && items.get(id);
  trackGesture = { s0: cam.s, x: e.clientX, y: e.clientY, id: it && it.type === "photo" && !readOnly() ? id : null, r0: it ? (it.rot || 0) : 0 };
  if (trackGesture.id) busy.add(trackGesture.id);
});
document.addEventListener("gesturechange", e => {
  e.preventDefault();
  const g = trackGesture; if (!g) return;
  if (g.id && Math.abs(e.rotation) > 2) {
    const it = items.get(g.id); if (it) { it.rot = snapRot(g.r0 + e.rotation); g.rotated = true; render(it); }
  } else if (!g.rotated) zoomAt(g.x, g.y, g.s0 * e.scale);
});
document.addEventListener("gestureend", e => {
  e.preventDefault();
  const g = trackGesture; trackGesture = null; if (!g) return;
  if (g.id) { busy.delete(g.id); if (g.rotated) persist(items.get(g.id)); positionCtx(); }
});

/* ---------------- context toolbar ---------------- */
const ICON = {
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>',
  tilt: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.34-5.66"/><path d="M20 4v5h-5"/></svg>',
  front: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2"/><path d="M15.5 4.5H6a1.5 1.5 0 0 0-1.5 1.5v9.5"/></svg>',
  dup: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 4H6a2 2 0 0 0-2 2v10"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  view: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M8 5.5v13l10.5-6.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M9 5.5v13M15 5.5v13"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  film: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 0 0 16"/><path d="M12 8h4M12 12h6M12 16h4"/></svg>',
  focus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V5.5A1.5 1.5 0 0 1 5.5 4H9M15 4h3.5A1.5 1.5 0 0 1 20 5.5V9M20 15v3.5a1.5 1.5 0 0 1-1.5 1.5H15M9 20H5.5A1.5 1.5 0 0 1 4 18.5V15"/></svg>'
};
function btn(html, tip, fn, cls = "cbtn", pressed){
  const b = document.createElement("button");
  b.className = cls; b.innerHTML = html; b.setAttribute("aria-label", tip);
  if (tip) b.dataset.tip = tip;
  if (pressed !== undefined) b.setAttribute("aria-pressed", String(pressed));
  b.addEventListener("pointerdown", e => e.stopPropagation());
  b.addEventListener("click", e => { e.stopPropagation(); fn(); });
  return b;
}
function sep(){ const s = document.createElement("span"); s.className = "sep"; return s; }
function inkPicker(current, onPick){
  const cur = NOTE_COLORS[current] ? current : (isHex(current) ? current : "ink");
  const list = Object.entries(NOTE_COLORS).map(([k, c]) => {
    const b = btn(`<span style="background:${c}"></span>`, NOTE_NAMES[k], () => onPick(k), "swatch", cur === k);
    b.setAttribute("aria-label", NOTE_NAMES[k]);
    return b;
  });
  // Custom color: a native color picker behind an outline "+" swatch.
  const wrap = document.createElement("label");
  wrap.className = "swatch custom-ink"; wrap.dataset.tip = "Custom color";
  if (isHex(cur)) wrap.setAttribute("aria-pressed", "true");
  wrap.innerHTML = isHex(cur) ? `<span style="background:${cur}"></span>` : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="8"/><path d="M12 8.5v7M8.5 12h7"/></svg>`;
  const input = document.createElement("input");
  input.type = "color"; input.value = isHex(cur) ? cur : colorOf(cur); input.setAttribute("aria-label", "Custom color");
  input.addEventListener("pointerdown", e => e.stopPropagation());
  input.addEventListener("click", e => e.stopPropagation());
  input.addEventListener("change", () => onPick(input.value.toUpperCase()));
  wrap.addEventListener("pointerdown", e => e.stopPropagation());
  wrap.append(input);
  list.push(wrap);
  return list;
}
// A "+" swatch that opens the system color picker; shows the chosen color once one is picked.
function customSwatch(cur, onPick){
  const wrap = document.createElement("label");
  wrap.className = "swatch custom-ink"; wrap.dataset.tip = "Custom color";
  if (cur && isHex(cur)) wrap.setAttribute("aria-pressed", "true");
  wrap.innerHTML = cur && isHex(cur) ? `<span style="background:${cur}"></span>` : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="8"/><path d="M12 8.5v7M8.5 12h7"/></svg>`;
  const input = document.createElement("input");
  input.type = "color"; input.value = cur && isHex(cur) ? cur : "#F9A8C9"; input.setAttribute("aria-label", "Custom color");
  input.addEventListener("pointerdown", e => e.stopPropagation());
  input.addEventListener("click", e => e.stopPropagation());
  input.addEventListener("change", () => onPick(input.value.toUpperCase()));
  wrap.addEventListener("pointerdown", e => e.stopPropagation());
  wrap.append(input);
  return wrap;
}
const FRAMES = [
  { key:"original", label:"Original" },
  { key:"1:1", label:"Square", w:1, h:1 },
  { key:"4:5", label:"Portrait", w:4, h:5 },
  { key:"3:4", label:"Tall", w:3, h:4 },
  { key:"5:4", label:"Landscape", w:5, h:4 },
  { key:"16:9", label:"Wide", w:16, h:9 }
];
function frameKey(it){ return FRAMES.some(f => f.key === it.frame) ? it.frame : "1:1"; }
function frameAspect(it, r){
  const f = FRAMES.find(x => x.key === frameKey(it));
  return f.key === "original" ? `1 / ${r}` : `${f.w} / ${f.h}`;
}
function frameIcon(f){
  if (!f.w) return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="M20.5 15.5l-4.5-4.5-8 8"/></svg>';
  const m = 16, k = m / Math.max(f.w, f.h), w = f.w * k, h = f.h * k;
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="${(24-w)/2}" y="${(24-h)/2}" width="${w}" height="${h}" rx="1.5"/></svg>`;
}
const CHEVRON = '<svg class="chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 10l5 5 5-5"/></svg>';
function frameDropdown(it, update){
  const cur = FRAMES.find(f => f.key === frameKey(it));
  const wrap = document.createElement("span"); wrap.className = "dd";
  const menu = document.createElement("div"); menu.className = "panel ddmenu"; menu.hidden = true; menu.setAttribute("role", "menu");
  const trig = btn(frameIcon(cur) + `<span>${cur.label}</span>` + CHEVRON, "", () => {
    menu.hidden = !menu.hidden; trig.setAttribute("aria-expanded", String(!menu.hidden));
  });
  delete trig.dataset.tip; trig.setAttribute("aria-label", "Frame size: " + cur.label); trig.setAttribute("aria-haspopup", "menu"); trig.setAttribute("aria-expanded", "false");
  FRAMES.forEach(f => {
    const b = btn(frameIcon(f) + `<span class="nm">${f.label}</span>` + (f.w ? `<span class="rt">${f.key}</span>` : ""), "", () => update(x => x.frame = f.key), "dditem", f.key === cur.key);
    delete b.dataset.tip; b.setAttribute("role", "menuitemradio"); b.setAttribute("aria-label", f.label + (f.w ? " " + f.key : ""));
    menu.append(b);
  });
  wrap.append(trig, menu);
  return wrap;
}
function menuDropdown({ trigHtml, label, options, current, onPick }){
  const wrap = document.createElement("span"); wrap.className = "dd";
  const menu = document.createElement("div"); menu.className = "panel ddmenu"; menu.hidden = true; menu.setAttribute("role", "menu");
  const trig = btn(trigHtml + CHEVRON, label, () => {
    const open = menu.hidden;
    document.querySelectorAll(".ctx .ddmenu").forEach(m => m.hidden = true);
    menu.hidden = !open; trig.setAttribute("aria-expanded", String(open));
  });
  trig.setAttribute("aria-haspopup", "menu"); trig.setAttribute("aria-expanded", "false");
  options.forEach(o => {
    const b = btn(o.icon + `<span class="nm">${o.label}</span>` + (o.meta ? `<span class="rt">${o.meta}</span>` : ""), "", () => onPick(o.key), "dditem", o.key === current);
    delete b.dataset.tip; b.setAttribute("role", "menuitemradio"); b.setAttribute("aria-label", o.label);
    menu.append(b);
  });
  wrap.append(trig, menu);
  return wrap;
}
function filmDropdown(it, update){
  const src = thumbSrc(it);
  return menuDropdown({
    trigHtml: ICON.film, label: "Film: " + filmOf(it).label, current: filmOf(it).key,
    options: FILMS.map(f => ({ key: f.key, label: f.label, icon: `<img class="thumb" alt="" src="${escAttr(src)}" style="filter:${escAttr(f.css)}">` })),
    onPick: k => update(x => x.filter = k)
  });
}
function buildCtx(){
  ctxEl.innerHTML = "";
  const ids = [...selected].filter(id => items.has(id));
  if (!ids.length) { ctxEl.classList.add("hide"); return; }
  const list = ids.map(id => items.get(id));
  if (readOnly()) {
    const it = list.length === 1 ? list[0] : null;
    if (it && it.type === "photo") ctxEl.append(btn(ICON.view, "View", () => openLightbox(it.id)));
    else if (it && it.type === "section") ctxEl.append(
      btn(ICON.play, "Slideshow", () => startShow(it.id)),
      btn(ICON.download, "Download PNG", () => downloadChapter(it.id)),
      btn(ICON.focus, "Zoom", () => zoomToRect({ x: it.x, y: it.y - 50, w: it.w, h: it.h + 50 })));
    if (!ctxEl.childElementCount) { ctxEl.classList.add("hide"); return; }
    ctxEl.classList.remove("hide"); positionCtx(); return;
  }
  const update = (fn) => { list.forEach(it => { fn(it); render(it); persist(it); }); buildCtx(); };
  if (list.length === 1) {
    const it = list[0];
    if (it.type === "photo") {
      ctxEl.append(
        frameDropdown(it, update), filmDropdown(it, update), sep(),
        btn(ICON.view, "View", () => openLightbox(it.id)),
        btn(ICON.front, "To front", () => update(x => x.z = ++maxZ)),
        btn(ICON.trash, "Delete", deleteSelected, "cbtn danger"));
    } else if (it.type === "stroke") {
      ctxEl.append(...inkPicker(it.color, k => { penColor = k; update(x => x.color = k); }), sep(),
        btn(ICON.trash, "Delete", deleteSelected, "cbtn danger"));
    } else if (it.type === "deco" && it.kind === "flower") {
      const curShape = FLOWER_SHAPES.find(f => f.key === it.shape) || FLOWER_SHAPES[0];
      // Crisp pictures of the actual clay flowers (filled in once ready) instead of tiny live drawings.
      const ic = shape => `<i class="flower-ic" data-shape="${shape}"></i>`;
      ctxEl.append(
        menuDropdown({ trigHtml: ic(curShape.key) + `<span>${curShape.label}</span>`, label: "Flower: " + curShape.label, current: curShape.key,
          options: FLOWER_SHAPES.map(f => ({ key: f.key, label: f.label, icon: ic(f.key) })), onPick: k => update(x => x.shape = k) }),
        sep(),
        ...Object.entries(FLOWER_COLORS).map(([k, c]) => {
          const b = btn(`<span style="background:${c.p}"></span>`, c.label, () => update(x => x.color = k), "swatch", it.color === k);
          b.setAttribute("aria-label", c.label); return b;
        }),
        customSwatch(FLOWER_COLORS[it.color] ? null : it.color, v => update(x => x.color = v)),
        sep(),
        btn(ICON.front, "To front", () => update(x => x.z = ++maxZ)),
        btn(ICON.trash, "Delete", deleteSelected, "cbtn danger"));
      ctxEl.querySelectorAll(".flower-ic[data-shape]").forEach(el => flowerURL(el.dataset.shape, it.color).then(u => {
        const im = document.createElement("img"); im.alt = ""; im.src = u; el.replaceChildren(im);
      }));
    } else if (it.type === "deco") {
      const cur = TAPE_COLORS[it.color] ? it.color : "cream";
      ctxEl.append(...Object.entries(TAPE_COLORS).map(([k, c]) => {
        const b = btn(`<span style="background:${c}"></span>`, "", () => update(x => x.color = k), "swatch", cur === k);
        b.setAttribute("aria-label", "Color " + k); delete b.dataset.tip; return b;
      }), sep(),
        btn(ICON.front, "To front", () => update(x => x.z = ++maxZ)),
        btn(ICON.trash, "Delete", deleteSelected, "cbtn danger"));
    } else if (it.type === "note") {
      ctxEl.append(...inkPicker(it.color, k => update(x => x.color = k)), sep(),
        btn(ICON.trash, "Delete", deleteSelected, "cbtn danger"));
    } else {
      ctxEl.append(
        btn(ICON.play, "Slideshow", () => startShow(it.id)),
        btn(ICON.download, "Download PNG", () => downloadChapter(it.id)),
        btn(ICON.focus, "Zoom", () => zoomToRect({ x: it.x, y: it.y - 50, w: it.w, h: it.h + 50 })),
        btn(ICON.trash, "Delete", deleteSelected, "cbtn danger"));
    }
  } else {
    const l = document.createElement("span"); l.className = "label"; l.textContent = `${list.length} selected`;
    ctxEl.append(l);
    ctxEl.append(sep(), btn(ICON.dup, "Duplicate", duplicateSelected), btn(ICON.trash, "Delete", deleteSelected, "cbtn danger"));
  }
  ctxEl.classList.remove("hide");
  positionCtx();
}
function positionCtx(){
  if (!selected.size || !ctxEl.childElementCount || gesture) return;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const id of selected) {
    const it = items.get(id); if (!it) continue;
    const b = bounds(it);
    const top = it.type === "section" ? b.y - 34 / cam.s : b.y;
    x1 = Math.min(x1, b.x); y1 = Math.min(y1, top); x2 = Math.max(x2, b.x + b.w); y2 = Math.max(y2, b.y + b.h);
  }
  if (!isFinite(x1)) return;
  const sx = (x1 + x2) / 2 * cam.s + cam.x;
  let sy = y1 * cam.s + cam.y - 14;
  const below = y2 * cam.s + cam.y + 14;
  const h = ctxEl.offsetHeight || 42, w = ctxEl.offsetWidth || 200;
  const minTop = 80 + h;
  let useBelow = sy < minTop;
  if (useBelow) sy = below + h;
  if (sy > innerHeight - 80 || (useBelow && below > innerHeight - 140)) sy = Math.max(minTop, Math.min(innerHeight - 90, sy));
  ctxEl.style.left = clamp(sx, w/2 + 12, innerWidth - w/2 - 12) + "px";
  ctxEl.style.top = sy + "px";
  ctxEl.classList.remove("hide");
}

/* ---------------- delete / duplicate ---------------- */
function deleteSelected(){
  const removed = [...selected].map(id => items.get(id)).filter(Boolean).map(it => ({ ...it }));
  if (!removed.length) return;
  removed.forEach(it => { markDeleted(it.id); items.delete(it.id); removeEl(it.id); persistDelete(it.id); });
  select([]); refreshMeta();
  // No notice on success. ⌘/Ctrl+Z restores the last delete; on the online board, deleted things can also be
  // restored for a few days from Recently deleted in the Chapter menu.
  if (lastDelete) { clearTimeout(lastDelete.timer); purgeRemoved(lastDelete.removed); }
  // A photo deleted mid-upload can't be brought back (its upload is cancelled).
  lastDelete = { removed: removed.filter(it => !it._uploading), timer: setTimeout(() => { purgeRemoved(removed); lastDelete = null; }, 30000) };
}
let lastDelete = null;
function undoDelete(){
  if (!lastDelete) return false;
  clearTimeout(lastDelete.timer);
  const { removed } = lastDelete; lastDelete = null;
  removed.forEach(it => { tombstones.delete(it.id); trash.delete(it.id); });
  removed.forEach(it => { items.set(it.id, it); render(it); persist(it); });
  select(removed.map(r => r.id)); refreshMeta();
  return true;
}
function purgeRemoved(removed){
  if (mode === "db" && assets) {
    const still = new Set([...items.values()].flatMap(i => [i.assetId, i.thumbAssetId]).filter(Boolean));
    removed.forEach(it => [it.assetId, it.thumbAssetId].forEach(a => { if (a && !still.has(a)) assets.delete(a).catch(() => {}); }));
  }
  // On the online board, deleted photos keep their files while they're in Recently deleted (see TRASH_DAYS).
}
function duplicateSelected(){
  const src = [...selected].map(id => items.get(id)).filter(it => it && !it._uploading);
  if (!src.length) return;
  const ids = src.sort((a,b) => (a.z||0)-(b.z||0)).map(it => {
    const c = { ...clean(it), id: uid(), x: it.x + 32, y: it.y + 32 };
    if (it.type === "photo" && mode === "local") c.src = it.src;
    addItem(c); return c.id;
  });
  select(ids);
}

/* ---------------- toast ---------------- */
let toastState = null;
function toast(msg, opt = {}){
  const t = $("#toast");
  if (toastState) { clearTimeout(toastState.timer); const prev = toastState; toastState = null; prev.onExpire && prev.onExpire(); }
  t.innerHTML = ""; const s = document.createElement("span"); s.textContent = msg; t.append(s);
  const st = { onExpire: opt.onExpire };
  if (opt.action) {
    const b = document.createElement("button"); b.textContent = opt.action;
    b.addEventListener("click", () => { clearTimeout(st.timer); toastState = null; t.hidden = true; opt.onAction && opt.onAction(); });
    t.append(b);
  }
  t.hidden = false;
  st.timer = setTimeout(() => { if (toastState === st) toastState = null; t.hidden = true; st.onExpire && st.onExpire(); }, opt.duration || 3800);
  toastState = st;
}

/* ---------------- sections popover ---------------- */
function closePops(){
  $("#secPop").hidden = true; $("#secBtn").setAttribute("aria-expanded", "false");
  closeAddMenu(); closeDecoMenu();
}
function closeDecoMenu(){ $("#decoMenu").hidden = true; $("#decoBtn").setAttribute("aria-expanded", "false"); }
$("#decoBtn").addEventListener("click", e => {
  e.stopPropagation();
  const open = $("#decoMenu").hidden; closePops();
  if (open) { $("#decoMenu").hidden = false; $("#decoBtn").setAttribute("aria-expanded", "true"); }
});
function addDeco(kind){
  closeDecoMenu();
  const c = viewCenter();
  if (kind === "flower") {
    const pick = a => a[Math.floor(Math.random() * a.length)];
    const w = 64;
    const it = addItem({ id: uid(), type:"deco", kind, x: Math.round(c.x - w / 2), y: Math.round(c.y - w / 2), w,
      rot: +((Math.random() * 24 - 12).toFixed(1)), shape: pick(FLOWER_SHAPES).key, color: pick(Object.keys(FLOWER_COLORS)) });
    setTool("select"); select([it.id]);
    return;
  }
  const w = 150, h = w * .28;
  const it = addItem({ id: uid(), type:"deco", kind, x: Math.round(c.x - w / 2), y: Math.round(c.y - h / 2), w,
    rot: +((Math.random() * 16 - 8).toFixed(1)), color: Object.keys(TAPE_COLORS)[Math.floor(Math.random() * 4)] });
  setTool("select"); select([it.id]);
}
$("#addTape").addEventListener("click", e => { e.stopPropagation(); addDeco("tape"); });
$("#addFlower").addEventListener("click", e => { e.stopPropagation(); addDeco("flower"); });
function closeAddMenu(){ $("#addMenu").hidden = true; $("#addPhotoBtn").setAttribute("aria-expanded", "false"); }
function toggleAddMenu(){
  const m = $("#addMenu"), open = m.hidden;
  closePops();
  if (open) { m.hidden = false; $("#addPhotoBtn").setAttribute("aria-expanded", "true"); }
}
$("#secBtn").addEventListener("click", e => {
  e.stopPropagation();
  const pop = $("#secPop"), open = pop.hidden;
  closePops(); if (!open) return;
  pop.innerHTML = "";
  const secs = [...items.values()].filter(i => i.type === "section").sort((a,b) => (a.y - b.y) || (a.x - b.x));
  if (!secs.length) {
    const d = document.createElement("div"); d.className = "empty";
    d.textContent = "No chapters yet. Pick the Chapter tool (S), then drag on the canvas to create one.";
    pop.append(d);
  }
  secs.forEach(s => {
    const n = childrenOf(s.id).filter(id => items.get(id)?.type === "photo").length;
    const b = document.createElement("button"); b.className = "sec-row";
    b.innerHTML = `<span class="nm"></span><span class="n"></span>`;
    b.querySelector(".nm").textContent = s.title || "Untitled";
    b.querySelector(".n").textContent = n + (n === 1 ? " photo" : " photos");
    b.addEventListener("click", () => { closePops(); select([s.id]); zoomToRect({ x: s.x, y: s.y - 50, w: s.w, h: s.h + 50 }); });
    pop.append(b);
  });
  if (trash.size && !readOnly()) {
    const h = document.createElement("h4"); h.textContent = "Recently deleted"; pop.append(h);
    const NAMES = { photo:"Photo", note:"Note", section:"Chapter", stroke:"Pen stroke" };
    [...trash.values()].sort((a, b) => b.deletedAt - a.deletedAt).forEach(t => {
      const left = Math.max(0, Math.ceil((t.deletedAt + TRASH_DAYS * 864e5 - Date.now()) / 864e5));
      const b = document.createElement("button"); b.className = "sec-row trash-row";
      if (t.type === "photo") { const im = document.createElement("img"); im.className = "thumb"; im.alt = ""; im.crossOrigin = "anonymous"; im.src = thumbSrc(t); b.append(im); }
      const nm = document.createElement("span"); nm.className = "nm";
      nm.textContent = t.type === "photo" ? (t.caption || "Photo") : t.type === "note" ? "Note: " + (t.text || "") : t.type === "section" ? "Chapter: " + (t.title || "Untitled") : t.type === "deco" ? (t.kind === "flower" ? "Flower pin" : "Washi tape") : (NAMES[t.type] || "Item");
      const n = document.createElement("span"); n.className = "n"; n.textContent = `Restore · ${left} day${left === 1 ? "" : "s"} left`;
      b.append(nm, n); b.setAttribute("aria-label", "Restore " + nm.textContent);
      b.addEventListener("click", () => { closePops(); restoreFromTrash(t.id); });
      pop.append(b);
    });
  }
  pop.hidden = false; $("#secBtn").setAttribute("aria-expanded", "true");
});
document.addEventListener("click", e => { if (!e.target.closest(".dd")) document.querySelectorAll(".ddmenu").forEach(m => m.hidden = true); });
document.addEventListener("click", e => { if (!e.target.closest(".popover, .help-pop, #secBtn, #helpBtn")) closePops(); });

/* ---------------- top bar, zoom, uploads ---------------- */

$("#zoomIn").addEventListener("click", () => zoomBy(1.25));
$("#zoomOut").addEventListener("click", () => zoomBy(0.8));
$("#zoomPct").addEventListener("click", () => zoomAt(innerWidth/2, innerHeight/2, 1));
$("#zoomFit").addEventListener("click", fitAll);

const fileInput = $("#file");
let pendingAt = null;
function openPicker(at){ pendingAt = at || null; fileInput.click(); }
$("#addPhotoBtn").addEventListener("click", e => { e.stopPropagation(); toggleAddMenu(); });
$("#addGallery").addEventListener("click", e => { e.stopPropagation(); closeAddMenu(); openPicker(); });
const camInput = $("#camFile");
$("#addCamera").addEventListener("click", e => { e.stopPropagation(); closeAddMenu(); camInput.click(); });
camInput.addEventListener("change", () => { if (camInput.files.length) addFiles(camInput.files); camInput.value = ""; });
$("#emptyAdd").addEventListener("click", () => openPicker());
$("#emptySection").addEventListener("click", () => { const c = viewCenter(); createSection(Math.round(c.x - 360), Math.round(c.y - 230)); });
fileInput.addEventListener("change", () => { if (fileInput.files.length) addFiles(fileInput.files, pendingAt); fileInput.value = ""; });

let dragDepth = 0;
const hasFiles = e => e.dataTransfer && [...e.dataTransfer.types].includes("Files");
addEventListener("dragenter", e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; $("#drop").hidden = false; });
let dropHideT;
addEventListener("dragover", e => {
  if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy";
  $("#drop").hidden = false;
  clearTimeout(dropHideT); dropHideT = setTimeout(() => { dragDepth = 0; $("#drop").hidden = true; }, 400);
});
addEventListener("dragleave", e => { if (!hasFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $("#drop").hidden = true; });
addEventListener("drop", e => {
  if (!hasFiles(e)) return;
  e.preventDefault(); dragDepth = 0; $("#drop").hidden = true;
  addFiles(e.dataTransfer.files, toWorld(e.clientX, e.clientY));
});
document.addEventListener("paste", e => {
  if (isEditable(e.target)) return;
  const files = [...(e.clipboardData?.files || [])].filter(f => f.type.startsWith("image/"));
  if (files.length) { e.preventDefault(); addFiles(files); }
});

/* ---------------- keyboard ---------------- */
addEventListener("keydown", e => {
  if (isEditable(e.target)) return;
  // While the photo viewer or a slideshow is open, board shortcuts (Delete, N, S, ⌘A, ⌘D…) must not act on the board behind it.
  if (!$("#lb").hidden || show.on) return;
  const mod = e.metaKey || e.ctrlKey;
  if (e.code === "Space") { if (!spaceDown) { spaceDown = true; vp.classList.add("tool-hand"); } e.preventDefault(); return; }
  if (mod && (e.key === "=" || e.key === "+")) { e.preventDefault(); zoomBy(1.25); return; }
  if (mod && e.key === "-") { e.preventDefault(); zoomBy(0.8); return; }
  if (mod && e.key === "0") { e.preventDefault(); zoomAt(innerWidth/2, innerHeight/2, 1); return; }
  if (readOnly()) {
    if (e.shiftKey && (e.key === "!" || e.code === "Digit1")) { e.preventDefault(); fitAll(); }
    else if (e.key === "Escape") select([]);
    return;
  }
  if (mod && e.key.toLowerCase() === "a") { e.preventDefault(); select([...items.keys()]); return; }
  if (mod && e.key.toLowerCase() === "d") { e.preventDefault(); duplicateSelected(); return; }
  if (mod && e.key.toLowerCase() === "z" && !e.shiftKey) { if (undoDelete()) e.preventDefault(); return; }
  if (mod) return;
  if (e.shiftKey && (e.key === "!" || e.code === "Digit1")) { e.preventDefault(); fitAll(); return; }
  switch (e.key.toLowerCase()) {
    case "v": setTool("select"); break;
    case "h": setTool("hand"); break;
    case "n": setTool("note"); break;
    case "d": setTool("pen"); break;
    case "s": setTool("section"); break;
    case "p": if (canAddPhotos()) toggleAddMenu(); break;
    case "escape": select([]); setTool("select"); closePops(); break;
    case "delete": case "backspace": e.preventDefault(); deleteSelected(); break;
    case "enter": {
      if (selected.size !== 1) break;
      const id = [...selected][0], it = items.get(id), el = els.get(id);
      e.preventDefault();
      startEdit(el.querySelector(it.type === "photo" ? ".cap" : it.type === "note" ? ".txt" : ".sec-name"), id, it.type === "photo" ? "caption" : it.type === "note" ? "text" : "title");
      break;
    }
  }
});
addEventListener("keyup", e => { if (e.code === "Space") { spaceDown = false; vp.classList.remove("tool-hand"); vp.classList.add("tool-" + tool); } });
addEventListener("blur", () => { spaceDown = false; vp.classList.remove("tool-hand"); vp.classList.add("tool-" + tool); });
addEventListener("resize", () => { if (needFit) fitAll(); positionCtx(); });

/* ---------------- pen ---------------- */
function strokeD(pts){
  const n = pts.length / 2;
  if (n < 1) return "";
  const P = i => [pts[i*2], pts[i*2+1]];
  if (n === 1) { const [x, y] = P(0); return `M${x} ${y}l0.01 0`; }
  if (n === 2) { const [a, b] = P(0), [c, d] = P(1); return `M${a} ${b}L${c} ${d}`; }
  let d = `M${pts[0]} ${pts[1]}`;
  for (let i = 1; i < n - 1; i++) {
    const [x, y] = P(i), [nx, ny] = P(i + 1);
    d += `Q${x} ${y} ${((x + nx) / 2).toFixed(1)} ${((y + ny) / 2).toFixed(1)}`;
  }
  const [lx, ly] = P(n - 1);
  return d + `L${lx} ${ly}`;
}
function startPen(w){
  const size = +clamp(3 / cam.s, 1.5, 40).toFixed(1);
  const live = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  live.setAttribute("class", "pen-live");
  live.setAttribute("width", "1"); live.setAttribute("height", "1");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("fill", "none"); path.setAttribute("stroke", colorOf(penColor)); path.style.setProperty("--pen", colorOf(penColor));
  path.setAttribute("stroke-width", size); path.setAttribute("stroke-linecap", "round"); path.setAttribute("stroke-linejoin", "round");
  live.append(path); itemLayer.append(live);
  gesture = { kind:"pen", pts:[w.x, w.y], live, path, size };
  path.setAttribute("d", strokeD(gesture.pts));
  select([]);
}
function extendPen(w){
  const g = gesture, n = g.pts.length;
  if (Math.hypot(w.x - g.pts[n-2], w.y - g.pts[n-1]) < 1.5 / cam.s) return;
  g.pts.push(w.x, w.y);
  g.path.setAttribute("d", strokeD(g.pts));
}
function finishPen(g){
  g.live.remove();
  let pts = g.pts;
  while (pts.length > 3000) pts = pts.filter((_, i) => (i >> 1) % 2 === 0 || i >= pts.length - 2);
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (let i = 0; i < pts.length; i += 2) { x1 = Math.min(x1, pts[i]); x2 = Math.max(x2, pts[i]); y1 = Math.min(y1, pts[i+1]); y2 = Math.max(y2, pts[i+1]); }
  const rel = [];
  for (let i = 0; i < pts.length; i += 2) rel.push(+(pts[i] - x1).toFixed(1), +(pts[i+1] - y1).toFixed(1));
  addItem({ id: uid(), type:"stroke", x: Math.round(x1 * 10) / 10, y: Math.round(y1 * 10) / 10,
    w: Math.max(1, Math.ceil(x2 - x1)), h: Math.max(1, Math.ceil(y2 - y1)), pts: rel, color: penColor, size: g.size });
}

/* ---------------- lightbox ---------------- */
const lb = { list: [], i: 0, sx: null };
const sortReading = arr => arr.slice().sort((a, b) => (Math.round(a.y / 220) - Math.round(b.y / 220)) || (a.x - b.x));
function chapterOf(id){
  for (const s of items.values()) if (s.type === "section" && childrenOf(s.id).includes(id)) return s;
  return null;
}
function photoOrder(id){
  let pool = [...items.values()].filter(x => x.type === "photo" && !x._uploading);
  const sec = chapterOf(id);
  if (sec) { const kids = new Set(childrenOf(sec.id)); pool = pool.filter(p => kids.has(p.id)); }
  return sortReading(pool).map(p => p.id);
}
function openLightbox(id){
  lb.list = photoOrder(id);
  lb.i = Math.max(0, lb.list.indexOf(id));
  closePops(); ctxEl.classList.add("hide");
  $("#lb").hidden = false;
  showLb();
  $("#lbClose").focus({ preventScroll: true });
}
function showLb(){
  const it = items.get(lb.list[lb.i]);
  if (!it) { closeLightbox(); return; }
  // Show the small copy at once, then the full photo as soon as it has loaded.
  const img = $("#lbImg"), full = photoSrc(it), small = thumbSrc(it);
  img.dataset.want = full;
  if (small && small !== full) {
    img.src = small;
    const pre = new Image(); pre.crossOrigin = "anonymous";
    pre.onload = () => { if (img.dataset.want === full) img.src = full; };
    pre.src = full;
  } else img.src = full;
  img.style.setProperty("--film", filmOf(it).css);
  img.alt = it.caption || "Photo";
  $("#lbCap").textContent = it.caption || "";
  $("#lbCount").textContent = lb.list.length > 1 ? `${lb.i + 1} / ${lb.list.length}` : "";
  $("#lbPrev").disabled = lb.i === 0;
  $("#lbNext").disabled = lb.i >= lb.list.length - 1;
}
function stepLb(d){ const n = lb.i + d; if (n < 0 || n >= lb.list.length) return; lb.i = n; showLb(); }
function closeLightbox(){ $("#lb").hidden = true; positionCtx(); }
$("#lbClose").addEventListener("click", closeLightbox);
$("#lbPrev").addEventListener("click", () => stepLb(-1));
$("#lbNext").addEventListener("click", () => stepLb(1));
// Close only on a plain click on the backdrop: not after a swipe, and not when a press started on the photo.
$("#lb").addEventListener("click", e => { if (e.target.id === "lb" && lb.downOnBg && !lb.swiped) closeLightbox(); lb.swiped = false; });
$("#lb").addEventListener("pointerdown", e => { lb.sx = e.clientX; lb.sy = e.clientY; lb.downOnBg = e.target.id === "lb"; lb.swiped = false; });
$("#lb").addEventListener("pointerup", e => {
  if (lb.sx == null) return;
  const dx = e.clientX - lb.sx, dy = e.clientY - lb.sy; lb.sx = null;
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) { lb.swiped = true; stepLb(dx < 0 ? 1 : -1); }
  else if (Math.hypot(dx, dy) > 10) lb.swiped = true;
});

/* ---------------- slideshow ---------------- */
const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const show = { on: false, slides: [], i: 0, paused: false, timer: 0, raf: 0, sec: null };
function camForRect(r, maxS, m){
  const aw = Math.max(100, innerWidth - m.side * 2), ah = Math.max(100, innerHeight - m.top - m.bottom);
  const s = clamp(Math.min(aw / r.w, ah / r.h, maxS), 0.06, 4);
  return { s, x: m.side + (aw - r.w * s) / 2 - r.x * s, y: m.top + (ah - r.h * s) / 2 - r.y * s };
}
function animateCam(t, ms = 1600){
  cancelAnimationFrame(show.raf);
  if (reduceMotion()) { Object.assign(cam, t); applyCam(); return; }
  const W = innerWidth / 2, H = innerHeight / 2;
  const c0 = { x: (W - cam.x) / cam.s, y: (H - cam.y) / cam.s, ls: Math.log(cam.s) };
  const c1 = { x: (W - t.x) / t.s, y: (H - t.y) / t.s, ls: Math.log(t.s) };
  const t0 = performance.now();
  const ease = k => k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
  const step = now => {
    const k = ease(Math.min(1, (now - t0) / ms));
    const s = Math.exp(c0.ls + (c1.ls - c0.ls) * k);
    const cx = c0.x + (c1.x - c0.x) * k, cy = c0.y + (c1.y - c0.y) * k;
    cam.s = s; cam.x = W - cx * s; cam.y = H - cy * s; applyCam();
    if (k < 1) show.raf = requestAnimationFrame(step);
  };
  show.raf = requestAnimationFrame(step);
}
function startShow(sid){
  const sec = items.get(sid); if (!sec) return;
  const kids = new Set(childrenOf(sid));
  const photos = sortReading([...items.values()].filter(x => x.type === "photo" && kids.has(x.id)));
  if (!photos.length) { toast("Add photos to this chapter first."); return; }
  const M = { top: 40, bottom: 110, side: 40 };
  const overview = camForRect({ x: sec.x, y: sec.y - 40, w: sec.w, h: sec.h + 40 }, 1.2, M);
  show.slides = [overview, ...photos.map(p => {
    const b = bounds(p), pad = b.w * .22;
    return camForRect({ x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 }, 2.5, M);
  })];
  show.on = true; show.i = 0; show.paused = false; show.sec = sec;
  select([]); closePops();
  document.body.classList.add("presenting");
  $("#showTitle").textContent = sec.title || "Untitled";
  $("#showBar").hidden = false;
  goSlide(0);
}
function goSlide(i){
  clearTimeout(show.timer);
  show.i = clamp(i, 0, show.slides.length - 1);
  animateCam(show.slides[show.i]);
  $("#showCount").textContent = show.i === 0 ? `0 / ${show.slides.length - 1}` : `${show.i} / ${show.slides.length - 1}`;
  $("#showPrev").disabled = show.i === 0;
  $("#showNext").disabled = show.i >= show.slides.length - 1;
  syncPlayBtn();
  if (!show.paused) {
    if (show.i < show.slides.length - 1) show.timer = setTimeout(() => goSlide(show.i + 1), 4600);
    else show.timer = setTimeout(() => { show.paused = true; animateCam(show.slides[0]); syncPlayBtn(); }, 4600);
  }
}
function syncPlayBtn(){
  const b = $("#showPlay");
  b.innerHTML = show.paused ? ICON.play : ICON.pause;
  b.setAttribute("aria-label", show.paused ? "Play" : "Pause");
  prepIcons(b);
}
function togglePlay(){
  show.paused = !show.paused;
  if (!show.paused && show.i >= show.slides.length - 1) { goSlide(1); return; }
  if (show.paused) { clearTimeout(show.timer); syncPlayBtn(); } else goSlide(show.i + 1);
}
function stopShow(){
  if (!show.on) return;
  show.on = false; clearTimeout(show.timer); cancelAnimationFrame(show.raf);
  document.body.classList.remove("presenting");
  $("#showBar").hidden = true;
  if (show.sec) select([show.sec.id]);
}
$("#showPrev").addEventListener("click", () => { show.paused = true; goSlide(show.i - 1); });
$("#showNext").addEventListener("click", () => { show.paused = true; goSlide(show.i + 1); });
$("#showPlay").addEventListener("click", togglePlay);
$("#showClose").addEventListener("click", stopShow);

// Keys for the overlays run before the board's own shortcuts.
addEventListener("keydown", e => {
  if (!$("#lb").hidden) {
    if (e.key === "Escape") closeLightbox();
    else if (e.key === "ArrowLeft") stepLb(-1);
    else if (e.key === "ArrowRight") stepLb(1);
    else return;
    e.preventDefault(); e.stopImmediatePropagation(); return;
  }
  if (show.on) {
    if (e.key === "Escape") stopShow();
    else if (e.key === "ArrowLeft") { show.paused = true; goSlide(show.i - 1); }
    else if (e.key === "ArrowRight") { show.paused = true; goSlide(show.i + 1); }
    else if (e.key === " ") togglePlay();
    else return;
    e.preventDefault(); e.stopImmediatePropagation();
  }
}, true);

/* ---------------- download chapter as PNG ---------------- */
function loadImg(src){
  return new Promise((res, rej) => { const im = new Image(); if (/^https?:/.test(src)) im.crossOrigin = "anonymous"; im.onload = () => res(im); im.onerror = rej; im.src = src; });
}
function wrapLines(ctx, text, maxW){
  const out = [];
  for (const para of String(text || "").split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/)) {
      const t = line ? line + " " + word : word;
      if (ctx.measureText(t).width > maxW && line) { out.push(line); line = word; } else line = t;
    }
    out.push(line);
  }
  return out;
}
async function downloadChapter(sid){
  const sec = items.get(sid); if (!sec) return;
  // If the download helper isn't available, fall back to a normal browser download instead of failing silently.
  let dl = null;
  if (window.claude && typeof window.claude.use === "function") dl = await window.claude.use("downloads").catch(err => { console.warn("downloads", err); return null; });
  const saveBlob = async (filename, data) => {
    if (dl) return dl.save({ filename, data });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(data); a.download = filename; document.body.append(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  };
  try {
    await Promise.all([document.fonts.load('600 40px "Caveat"'), document.fonts.load('500 40px "Caveat"'), document.fonts.load('500 18px "Geist"')]).catch(() => {});
    const kids = childrenOf(sid).map(id => items.get(id)).filter(Boolean).sort((a, b) => (a.z || 0) - (b.z || 0));
    let x1 = sec.x, y1 = sec.y - 44, x2 = sec.x + sec.w, y2 = sec.y + sec.h;
    for (const it of kids) { const b = bounds(it); x1 = Math.min(x1, b.x - 20); y1 = Math.min(y1, b.y - 20); x2 = Math.max(x2, b.x + b.w + 20); y2 = Math.max(y2, b.y + b.h + 20); }
    const pad = 48; x1 -= pad; y1 -= pad; x2 += pad; y2 += pad;
    const W = x2 - x1, H = y2 - y1, k = Math.min(2, 4096 / Math.max(W, H));
    const cv = document.createElement("canvas");
    cv.width = Math.round(W * k); cv.height = Math.round(H * k);
    const c = cv.getContext("2d");
    c.scale(k, k); c.translate(-x1, -y1);
    c.fillStyle = "#F5F5F4"; c.fillRect(x1, y1, W, H);
    c.fillStyle = "#D6D3D1";
    for (let gx = Math.ceil(x1 / 24) * 24; gx < x2; gx += 24) for (let gy = Math.ceil(y1 / 24) * 24; gy < y2; gy += 24) { c.beginPath(); c.arc(gx, gy, 1, 0, Math.PI * 2); c.fill(); }
    c.fillStyle = "#1C1917"; c.font = '600 26px "Caveat", cursive'; c.textBaseline = "alphabetic";
    c.fillText(sec.title || "Untitled", sec.x + 2, sec.y - 12);
    for (const it of kids) {
      const el = els.get(it.id), b = bounds(it);
      c.save();
      if (it.type === "stroke") {
        c.translate(it.x, it.y);
        c.strokeStyle = colorOf(it.color); c.lineWidth = it.size || 3; c.lineCap = "round"; c.lineJoin = "round";
        c.stroke(new Path2D(strokeD(it.pts || [])));
        c.restore(); continue;
      }
      c.translate(b.x + b.w / 2, b.y + b.h / 2); c.rotate((it.rot || 0) * Math.PI / 180); c.translate(-b.w / 2, -b.h / 2);
      if (it.type === "deco" && it.kind === "flower") {
        try {
          const im = await loadImg(await flowerURL(it.shape, it.color));
          c.drawImage(im, 0, 0, b.w, b.w);
        } catch {}
        c.restore(); continue;
      }
      if (it.type === "deco") {
        c.shadowColor = "rgba(28,25,23,.3)"; c.shadowBlur = 3; c.shadowOffsetY = 1.5;
        c.fillStyle = tapeColor(it);
        c.fillRect(0, 0, b.w, b.w * .28);
        c.restore(); continue;
      }
      if (it.type === "note") {
        c.fillStyle = colorOf(it.color);
        const fs = it.w * .13; c.font = `600 ${fs}px "Caveat", cursive`; c.textBaseline = "top";
        wrapLines(c, it.text, it.w - 12).forEach((ln, i) => c.fillText(ln, 6, 4 + i * fs * 1.1));
        c.restore(); continue;
      }
      // photo
      const w = b.w, h = b.h, pd = w * .035;
      const ph = el ? el.querySelector(".ph") : null;
      const phH = ph ? ph.offsetHeight : w - pd * 2;
      c.shadowColor = "rgba(28,25,23,.22)"; c.shadowBlur = 22; c.shadowOffsetY = 8;
      c.fillStyle = "#FFFFFF"; c.fillRect(0, 0, w, h);
      c.shadowColor = "transparent";
      try {
        const im = await loadImg(photoSrc(it));
        const bw = w - pd * 2, bh = phH;
        const sc = Math.max(bw / im.naturalWidth, bh / im.naturalHeight);
        const sw = bw / sc, sh = bh / sc;
        c.save(); c.filter = filmOf(it).css;
        c.drawImage(im, (im.naturalWidth - sw) / 2, (im.naturalHeight - sh) / 2, sw, sh, pd, pd, bw, bh);
        c.restore();
      } catch { c.fillStyle = "#E7E5E4"; c.fillRect(pd, pd, w - pd * 2, phH); }
      if (it.caption) {
        const fs = w * .09; c.fillStyle = "#292524"; c.font = `500 ${fs}px "Caveat", cursive`; c.textAlign = "center"; c.textBaseline = "top";
        wrapLines(c, it.caption, w - pd * 2).forEach((ln, i) => c.fillText(ln, w / 2, pd + phH + w * .035 + i * fs * 1.15));
        c.textAlign = "left";
      }
      if (it.deco === "tape") {
        const hsh = hashId(it.id);
        c.save(); c.translate(w / 2, -w * .05 + w * .055); c.rotate(((hsh % 9) - 4) * Math.PI / 180);
        c.fillStyle = TAPES[hsh % TAPES.length]; c.fillRect(-w * .19, -w * .055, w * .38, w * .11); c.restore();
      }
      c.restore();
    }
    const blob = await new Promise(res => cv.toBlob(res, "image/png"));
    if (!blob) throw new Error("encode");
    const name = (sec.title || "chapter").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "chapter";
    await saveBlob(`${name}.png`, blob);
  } catch (err) {
    const code = err && err.code;
    if (code === "declined") return;
    toast(code === "rate_limited" ? "A download is already waiting for your answer." : "Couldn’t create the image. Try again.");
    console.warn(err);
  }
}

// Button hover: the hover color grows as a circle from where the pointer came in (see styles.css).
const HOVER_SEL = ".tbtn,.zbtn,#zoomPct,.cbtn,.swatch,.dditem,.sec-row,.pill-btn,.btn,.round-btn,.auth-btn,.toast button";
document.addEventListener("pointerover", e => {
  if (e.pointerType !== "mouse" || !e.target.closest) return;
  const el = e.target.closest(HOVER_SEL);
  if (!el || (e.relatedTarget && el.contains(e.relatedTarget))) return;   // still inside the same button
  const r = el.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  el.style.setProperty("--hx", x.toFixed(1) + "px"); el.style.setProperty("--hy", y.toFixed(1) + "px");
  el.style.setProperty("--hmax", Math.ceil(Math.hypot(Math.max(x, r.width - x), Math.max(y, r.height - y)) + 2) + "px");
});
function prepIcons(root){
  root.querySelectorAll("button svg").forEach(svg => {
    if (svg.dataset.drawn) return;
    svg.dataset.drawn = "1";
    // One continuous pen: strokes draw one after another at a steady pace,
    // each taking time in proportion to its length.
    const TOTAL = 1.28;
    const parts = [...svg.querySelectorAll("path, rect, circle, line, polyline")];
    const lens = parts.map(el => { try { return el.getTotalLength() || 0; } catch { return 0; } });
    const sum = lens.reduce((a, b) => a + b, 0);
    let t = 0;
    parts.forEach((el, i) => {
      const share = sum > 0 ? lens[i] / sum : 1 / parts.length;
      const d = Math.max(0.144, TOTAL * share);
      el.setAttribute("pathLength", "1");
      el.classList.add("draw");
      el.style.setProperty("--d", d.toFixed(3) + "s");
      el.style.setProperty("--delay", t.toFixed(3) + "s");
      const first = i === 0, last = i === parts.length - 1;
      el.style.setProperty("--ease", first && last ? "cubic-bezier(.45,0,.55,1)" : first ? "cubic-bezier(.45,0,1,1)" : last ? "cubic-bezier(0,0,.55,1)" : "linear");
      t += d;
    });
  });
}
prepIcons(document);
new MutationObserver(muts => { for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) prepIcons(n.matches && n.matches("button") ? n.parentNode || n : n); })
  .observe(document.body, { childList: true, subtree: true });

init();
})();
