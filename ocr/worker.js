/* On-device plate reader. Runs in a worker; photos never leave the phone.
   Text boxes: PP-OCRv4 mobile det. Characters: korean_PP-OCRv5_mobile_rec. */
importScripts('ort.wasm.min.js');

let det, rec, keys;
const DIGITS = [...'0123456789'];
// Korean letters that are used on plates.
const LETTERS = [...'가나다라마거너더러머버서어저고노도로모보소오조구누두루무부수우주바사아자배하허호'];
const REGIONS = ['서울', '부산', '대구', '인천', '광주', '대전', '울산', '세종', '경기', '강원', '충북', '충남', '전북', '전남', '경북', '경남', '제주'];
let digitIds, letterIds;

const start = async files => {
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmPaths = new URL('./', self.location.href).href;
  ort.env.wasm.wasmBinary = files.wasm;
  ort.env.logLevel = 'error';
  const opt = { logSeverityLevel: 3, executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
  det = await ort.InferenceSession.create(new Uint8Array(files.det), opt);
  rec = await ort.InferenceSession.create(new Uint8Array(files.rec), opt);
  // Class 0 is the CTC blank, then the dictionary in order, then a space.
  keys = ['', ...new TextDecoder().decode(files.keys).replace(/\r/g, '').replace(/\n$/, '').split('\n'), ' '];
  const id = new Map(keys.map((k, i) => [k, i]));
  digitIds = DIGITS.map(c => id.get(c));
  letterIds = LETTERS.map(c => id.get(c)).filter(Boolean);
};

const canvas = (w, h) => {
  const c = new OffscreenCanvas(w, h);
  return [c, c.getContext('2d', { willReadFrequently: true })];
};
// Canvas pixels to a BGR float tensor, as PaddleOCR trains on.
const tensor = (ctx, w, h, mean, std) => {
  const px = ctx.getImageData(0, 0, w, h).data, n = w * h, out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++)
    out[c * n + i] = (px[i * 4 + 2 - c] / 255 - mean[c]) / std[c];
  return new ort.Tensor('float32', out, [1, 3, h, w]);
};

// ---- Text boxes ----
const hull = pts => {
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = list => {
    const h = [];
    for (const p of list) {
      while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop();
      h.push(p);
    }
    return h.slice(0, -1);
  };
  return [...half(pts), ...half([...pts].reverse())];
};
// Smallest rotated rectangle: centre, size and angle, with the long side as the width.
const minRect = pts => {
  const h = hull(pts);
  let best = null;
  for (let i = 0; i < h.length; i++) {
    const p = h[i], q = h[(i + 1) % h.length], t = Math.atan2(q[1] - p[1], q[0] - p[0]);
    const c = Math.cos(t), s = Math.sin(t);
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const [x, y] of h) {
      const u = x * c + y * s, v = y * c - x * s;
      x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, v); y1 = Math.max(y1, v);
    }
    const w = x1 - x0 + 1, k = y1 - y0 + 1;
    if (!best || w * k < best.w * best.h) {
      const u = (x0 + x1) / 2, v = (y0 + y1) / 2;
      best = { x: u * c - v * s, y: u * s + v * c, w, h: k, t };
    }
  }
  if (!best) return null;
  if (best.w < best.h) best = { ...best, w: best.h, h: best.w, t: best.t + Math.PI / 2 };
  best.t = Math.atan2(Math.sin(best.t), Math.cos(best.t));
  if (best.t > Math.PI / 2) best.t -= Math.PI;
  if (best.t <= -Math.PI / 2) best.t += Math.PI;
  return best;
};
const findBoxes = async (img, side) => {
  const k = Math.min(1.5, side / Math.max(img.width, img.height));
  const w = Math.max(32, Math.round(img.width * k / 32) * 32), h = Math.max(32, Math.round(img.height * k / 32) * 32);
  const [, ctx] = canvas(w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const res = await det.run({ [det.inputNames[0]]: tensor(ctx, w, h, [.485, .456, .406], [.229, .224, .225]) });
  const map = res[det.outputNames[0]].data;
  const seen = new Uint8Array(w * h), boxes = [];
  for (let i = 0; i < w * h; i++) {
    if (seen[i] || map[i] < .3) continue;
    const stack = [i], edge = [];
    let n = 0, sum = 0;
    seen[i] = 1;
    while (stack.length) {
      const p = stack.pop(), x = p % w, y = p / w | 0;
      n++; sum += map[p];
      let inside = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const a = x + dx, b = y + dy, q = b * w + a;
        if (a < 0 || b < 0 || a >= w || b >= h || map[q] < .3) continue;
        inside++;
        if (!seen[q]) { seen[q] = 1; stack.push(q); }
      }
      if (inside < 4) edge.push([x, y]);
    }
    if (n < 12 || sum / n < .5) continue;
    const r = minRect(edge);
    if (!r || r.h < 3) continue;
    const grow = r.w * r.h * 1.6 / (2 * (r.w + r.h)); // the detector marks a shrunken text core
    boxes.push({ x: r.x * img.width / w, y: r.y * img.height / h, w: (r.w + 2 * grow) * img.width / w, h: (r.h + 2 * grow) * img.height / h, t: r.t });
  }
  return boxes.sort((a, b) => b.w * b.h - a.w * a.h).slice(0, 24);
};

// ---- Characters ----
const readBox = async (img, b, pad = 0) => {
  const bw = b.w * (1 + pad * .5), bh = b.h * (1 + pad);
  const w = Math.max(48, Math.min(960, Math.round(48 * bw / bh))), W = Math.max(320, w);
  const [, ctx] = canvas(W, 48);
  ctx.fillStyle = '#808080'; // becomes 0 after scaling, the padding value used in training
  ctx.fillRect(0, 0, W, 48);
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, w, 48); ctx.clip();
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(w / 2, 24);
  ctx.scale(w / bw, 48 / bh);
  ctx.rotate(-b.t);
  ctx.drawImage(img, -b.x, -b.y);
  ctx.restore();
  const res = await rec.run({ [rec.inputNames[0]]: tensor(ctx, W, 48, [.5, .5, .5], [.5, .5, .5]) });
  const o = res[rec.outputNames[0]];
  return { p: o.data, T: o.dims[1], C: o.dims[2] };
};
const greedy = ({ p, T, C }) => {
  let text = '', last = 0;
  for (let t = 0; t < T; t++) {
    let k = 0;
    for (let c = 1; c < C; c++) if (p[t * C + c] > p[t * C + k]) k = c;
    if (k && k !== last) text += keys[k];
    last = k;
  }
  return text;
};
// Best CTC path that spells a given pattern: a list of allowed classes for each position.
const fit = ({ p, T, C }, slots) => {
  const L = (t, c) => Math.log(p[t * C + c] + 1e-9);
  const N = slots.length;
  // blank[i]: i characters done, now on a blank. on[i][j]: on the j-th option of character i.
  let blank = Array(N + 1).fill(null), on = slots.map(s => Array(s.length).fill(null));
  blank[0] = { s: 0, path: [], pr: [] };
  const better = (a, b) => !a ? b : !b ? a : a.s >= b.s ? a : b;
  for (let t = 0; t < T; t++) {
    const nb = Array(N + 1).fill(null), no = slots.map(s => Array(s.length).fill(null));
    for (let i = 0; i <= N; i++) {
      let from = blank[i];
      if (i) for (const o of on[i - 1]) from = better(from, o);
      if (from) nb[i] = { ...from, s: from.s + L(t, 0) };
    }
    for (let i = 0; i < N; i++) for (let j = 0; j < slots[i].length; j++) {
      const c = slots[i][j], q = p[t * C + c], stay = on[i][j];
      let from = blank[i];
      if (i) for (let m = 0; m < on[i - 1].length; m++) if (slots[i - 1][m] !== c) from = better(from, on[i - 1][m]);
      const enter = from && { s: from.s + L(t, c), path: [...from.path, c], pr: [...from.pr, q] };
      const keep = stay && { s: stay.s + L(t, c), path: stay.path, pr: q > stay.pr[i] ? [...stay.pr.slice(0, i), q] : stay.pr };
      no[i][j] = better(enter, keep);
    }
    blank = nb; on = no;
  }
  let end = blank[N];
  for (const o of on[N - 1]) end = better(end, o);
  let free = 0;
  for (let t = 0; t < T; t++) {
    let m = 0;
    for (let c = 0; c < C; c++) m = Math.max(m, p[t * C + c]);
    free += Math.log(m + 1e-9);
  }
  return end && { text: end.path.map(c => keys[c]).join(''), pr: end.pr, cost: free - end.s };
};
const D = n => Array(n).fill(digitIds);
const asPlate = out => {
  const raw = greedy(out).replace(/[\s·.\-:|]/g, '');
  const digits = (raw.match(/\d/g) || []).length;
  if (digits < 4) return { raw };
  const best = [3, 2].map(n => fit(out, [...D(n), letterIds, ...D(4)])).filter(Boolean).sort((a, b) => a.cost - b.cost)[0];
  return { raw, best };
};

// The space before the last 4 digits can split one plate into two boxes: also try them as one.
const joinBoxes = boxes => {
  const out = [];
  for (const a of boxes) for (const b of boxes) {
    if (a === b || a.w < 16 || b.w < 16) continue;
    // Direction from the centre of the left box to the centre of the right one.
    const dx = b.x - a.x, dy = b.y - a.y, t = Math.atan2(dy, dx), h = Math.max(a.h, b.h);
    if (dx <= 0 || Math.abs(t) > .8 || Math.min(a.h, b.h) < h * .55) continue;
    const gap = Math.hypot(dx, dy) - (a.w + b.w) / 2, w = Math.hypot(dx, dy) + (a.w + b.w) / 2;
    if (gap > h * 1.3 || gap < -h * .8 || w / h < 2.2 || w / h > 9) continue;
    if ([a, b].some(o => o.w / o.h > 1.4 && Math.abs(o.t - t) > .2)) continue;
    const ux = Math.cos(t), uy = Math.sin(t), l = -a.w / 2, r = Math.hypot(dx, dy) + b.w / 2;
    out.push({ x: a.x + ux * (l + r) / 2, y: a.y + uy * (l + r) / 2, w, h, t });
  }
  return out.sort((a, b) => b.w * b.h - a.w * a.h).slice(0, 8);
};

const readPlates = async bmp => {
  let found = [];
  for (const side of [960, 1600]) {
    if (side > 960 && Math.max(bmp.width, bmp.height) < 1100) break;
    const single = await findBoxes(bmp, side), boxes = [...single, ...joinBoxes(single)], lines = [];
    for (const b of boxes) {
      if (b.w < 24 || b.w / b.h < 1.1) continue;
      const out = await readBox(bmp, b), a = asPlate(out);
      lines.push({ b, ...a });
      if (!a.best) continue;
      const region = REGIONS.find(r => a.raw.startsWith(r)) || '';
      const tail = a.raw.slice(region.length);
      const strict = tail === a.best.text;
      // The free reading must roughly agree, or this is some other text with digits.
      if (!strict && (a.best.cost > 9 || tail.length < 6 || tail.length > 10)) continue;
      const again = [asPlate(await readBox(bmp, b, .18)), asPlate(await readBox(bmp, b, -.1))].filter(x => x.best);
      const n = a.best.text.length - 5;
      const agree = (from, to) => again.length === 2 && again.every(x => x.best.text.length === a.best.text.length && x.best.text.slice(from, to) === a.best.text.slice(from, to));
      const low = list => Math.min(...list);
      const frontSure = strict && agree(0, n + 1) && low(a.best.pr.slice(0, n)) > .8 && a.best.pr[n] > .7;
      const last4Sure = agree(n + 1) && low(a.best.pr.slice(n + 1)) > .8 && a.best.cost < 6;
      // Characters that are weak or read differently in another try, compared from the end of the plate.
      const text = a.best.text, others = [tail, ...again.map(x => x.best.text)];
      const doubt = [...text].map((ch, i) => a.best.pr[i] <= (i === n ? .7 : .8) || others.some(o => o[o.length - text.length + i] !== ch));
      if (others.some(o => o.length > text.length)) doubt[0] = true;
      // An unsure part without a single weak character is marked as a whole.
      if (!frontSure && !doubt.slice(0, n + 1).some(Boolean)) doubt.fill(true, 0, n + 1);
      if (!last4Sure && !doubt.slice(n + 1).some(Boolean)) doubt.fill(true, n + 1);
      found.push({
        region, num: a.best.text.slice(0, n), letter: a.best.text[n], last4: a.best.text.slice(n + 1),
        frontSure, last4Sure, doubt,
        area: b.w * b.h, raw: a.raw
      });
    }
    // Two-line plates: "서울 12" (or "12") above "가 3456". Always handed over for a check.
    if (!found.length) for (const low of lines) {
      const m = low.raw.match(/^([가-힣]?)(\d{4})$/);
      if (!m) continue;
      const top = lines.find(o => o !== low && /\d{1,3}[가-힣]?$/.test(o.raw) && Math.abs(o.b.x - low.b.x) < low.b.w * .5 && low.b.y - o.b.y > 0 && low.b.y - o.b.y < low.b.h * 2.2);
      const t = top?.raw.match(/^([가-힣]{2})?(\d{1,3})([가-힣]?)$/);
      found.push({ region: t?.[1] && REGIONS.includes(t[1]) ? t[1] : '', num: t?.[2] || '', letter: m[1] || t?.[3] || '', last4: m[2], frontSure: false, last4Sure: false, doubt: Array((t?.[2] || '').length + 5).fill(true), area: low.b.w * low.b.h, raw: low.raw });
    }
    if (found.some(f => f.last4Sure)) break;
  }
  const seen = new Map();
  for (const f of found.sort((a, b) => (b.last4Sure - a.last4Sure) || (b.frontSure - a.frontSure) || (b.area - a.area))) if (!seen.has(f.last4)) seen.set(f.last4, f);
  return [...seen.values()].slice(0, 4);
};

let queue = Promise.resolve();
self.onmessage = e => {
  const { id, type, files, bitmap } = e.data;
  queue = queue.then(async () => {
    try {
      const data = type === 'start' ? await start(files) : await readPlates(bitmap);
      bitmap?.close();
      self.postMessage({ id, data });
    } catch (err) { self.postMessage({ id, error: String(err?.message || err) }); }
  });
};
