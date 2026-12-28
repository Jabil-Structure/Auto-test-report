/* 45-rectify.js — 照片對正（透視校正）：拖動四個角對準機箱外框，拉正成長方形，
 * 讓報告照片整齊，③ 的裁切框在同角度的每張照片上位置也比較一致。
 * 幾何運算與自動抓邊框取自同作者的 doc-scanner（https://charlieshirley.github.io/doc-scanner/）：
 * 打開時自動抓外框四個角，再拖動四個角（有放大鏡）微調、透視拉正、旋轉 90°；沒有濾鏡與證件比例。
 *
 * 原始照片不修改：對正結果另存一張，照片的 blobId／w／h 改指向對正後的圖，原圖與設定記在 ph.rectify：
 *   { origBlobId, origW, origH,
 *     q: [{x,y}×4]   原圖上的四個角（比例座標 0~1；左上、右上、右下、左下）,
 *     ratio          拉正後的寬/高（旋轉前）,
 *     rot }          拉正後再順時針旋轉 rot×90°
 * 對正、重新調整、取消對正都會換掉照片影像，所以會清掉這張照片在 ③ 的對齊與框微調
 * （它若是基準照片，該角度其他照片的對齊也一起清掉，見 AR.model.forgetAlignment）。 */
'use strict';

AR.rectify = (() => {
  const MAX = 3000;   // 拉正運算與輸出的最長邊（像素）
  const DISP = 1400;  // 編輯畫面顯示用的最長邊
  const PREV = 520;   // 預覽圖的最長邊
  const PAD = 18;     // 編輯畫面四周留白（CSS 像素），貼邊的角也拖得到
  const HIT = 36;     // 離角多近算點到（CSS 像素）
  const LOUPE = 132;  // 放大鏡大小（CSS 像素）
  const COLOR = '#f59e0b';

  const mk = (w, hh) => { const c = document.createElement('canvas'); c.width = w; c.height = hh; return c; };
  const free = (c) => { if (c) { c.width = 0; c.height = 0; } };
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const toPx = (q, W, H) => q.map((c) => ({ x: c.x * W, y: c.y * H }));
  const toRel = (q, W, H) => q.map((c) => ({ x: c.x / W, y: c.y / H }));
  const inset = (f) => [{ x: f, y: f }, { x: 1 - f, y: f }, { x: 1 - f, y: 1 - f }, { x: f, y: 1 - f }];

  /* ---------- 幾何（取自 doc-scanner） ---------- */

  function solve(A, b) {
    const n = b.length;
    for (let i = 0; i < n; i++) A[i] = A[i].concat(b[i]);
    for (let c = 0; c < n; c++) {
      let p = c;
      for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]];
      const d = A[c][c];
      if (Math.abs(d) < 1e-12) return null;
      for (let r = 0; r < n; r++) if (r !== c) { const f = A[r][c] / d; for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k]; }
    }
    return A.map((r, i) => r[n] / r[i]);
  }
  /** 4 個點 src → dst 的單應矩陣 [h0..h7, 1] */
  function homog(src, dst) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const { x, y } = src[i], X = dst[i].x, Y = dst[i].y;
      A.push([x, y, 1, 0, 0, 0, -x * X, -y * X]); b.push(X);
      A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]); b.push(Y);
    }
    const hm = solve(A, b);
    return hm && hm.concat(1);
  }
  /** 四個角排成：左上、右上、右下、左下 */
  function order(q) {
    const cx = q.reduce((s, c) => s + c.x, 0) / 4, cy = q.reduce((s, c) => s + c.y, 0) / 4;
    const s = q.map((c) => ({ x: c.x, y: c.y, a: Math.atan2(c.y - cy, c.x - cx) })).sort((a, b) => a.a - b.a);
    let i0 = 0;
    s.forEach((c, i) => { if (c.x + c.y < s[i0].x + s[i0].y) i0 = i; });
    return [0, 1, 2, 3].map((k) => ({ x: s[(i0 + k) % 4].x, y: s[(i0 + k) % 4].y }));
  }
  /** 拍到的長方形實際的寬/高（Zhang & He，主點在影像中心）；q 已排序，W×H 是影像像素 */
  function estRatio(q, W, H) {
    const simple = (dist(q[0], q[1]) + dist(q[3], q[2])) / (dist(q[0], q[3]) + dist(q[1], q[2]));
    const m = [q[0], q[1], q[3], q[2]].map((c) => [c.x - W / 2, c.y - H / 2, 1]);
    const cr = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const dt = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const [m1, m2, m3, m4] = m;
    const k2 = dt(cr(m1, m4), m3) / dt(cr(m2, m4), m3), k3 = dt(cr(m1, m4), m2) / dt(cr(m3, m4), m2);
    if (!isFinite(k2) || !isFinite(k3)) return simple;
    const n2 = m2.map((v, i) => k2 * v - m1[i]), n3 = m3.map((v, i) => k3 * v - m1[i]);
    const big = Math.max(W, H), den = n2[2] * n3[2];
    let f2 = den ? -(n2[0] * n3[0] + n2[1] * n3[1]) / den : -1;
    if (!(f2 > (0.3 * big) ** 2 && f2 < (3 * big) ** 2)) f2 = (0.75 * big) ** 2;   // 算不穩：當成一般手機鏡頭
    const a = (n2[0] ** 2 + n2[1] ** 2) / f2 + n2[2] ** 2, b = (n3[0] ** 2 + n3[1] ** 2) / f2 + n3[2] ** 2;
    const r = Math.sqrt(a / b);
    return isFinite(r) && r > 0 && r / simple < 2 && simple / r < 2 ? r : simple;
  }
  /** 把 src（ImageData）上的四邊形 q（像素座標，已排序）拉正成 ow×oh（雙線性內插） */
  function warp(src, q, ow, oh) {
    const Hm = homog([{ x: 0, y: 0 }, { x: ow, y: 0 }, { x: ow, y: oh }, { x: 0, y: oh }], q);
    if (!Hm) throw new Error('四個角太靠近，無法拉正，請把四個角拉開一點');
    const sw = src.width, sh = src.height, s = src.data, out = new ImageData(ow, oh), o = out.data;
    let j = 0;
    for (let v = 0; v < oh; v++) {
      const vv = v + 0.5;
      for (let u = 0; u < ow; u++) {
        const uu = u + 0.5, z = Hm[6] * uu + Hm[7] * vv + 1;
        let x = (Hm[0] * uu + Hm[1] * vv + Hm[2]) / z - 0.5, y = (Hm[3] * uu + Hm[4] * vv + Hm[5]) / z - 0.5;
        x = x < 0 ? 0 : x > sw - 1 ? sw - 1 : x; y = y < 0 ? 0 : y > sh - 1 ? sh - 1 : y;
        const x0 = x | 0, y0 = y | 0, x1 = x0 + 1 < sw ? x0 + 1 : x0, y1 = y0 + 1 < sh ? y0 + 1 : y0, fx = x - x0, fy = y - y0;
        const a = (y0 * sw + x0) * 4, b = (y0 * sw + x1) * 4, c = (y1 * sw + x0) * 4, d = (y1 * sw + x1) * 4;
        for (let k = 0; k < 3; k++) {
          const t = s[a + k] + (s[b + k] - s[a + k]) * fx, btm = s[c + k] + (s[d + k] - s[c + k]) * fx;
          o[j + k] = t + (btm - t) * fy;
        }
        o[j + 3] = 255; j += 4;
      }
    }
    return out;
  }

  /** 輸出尺寸：取四邊形較長的邊，再調成寬/高＝ratio，最長邊不超過 cap */
  function outSize(q, ratio, cap) {
    let ow = Math.max(dist(q[0], q[1]), dist(q[3], q[2])), oh = Math.max(dist(q[0], q[3]), dist(q[1], q[2]));
    if (ow / oh > ratio) oh = ow / ratio; else ow = oh * ratio;
    const k = Math.min(1, cap / Math.max(ow, oh));
    return { ow: Math.max(16, Math.round(ow * k)), oh: Math.max(16, Math.round(oh * k)) };
  }
  /** 拉正＋旋轉，回傳新畫布（用完要 free） */
  function rectifyTo(src, q, ratio, rot, cap) {
    const { ow, oh } = outSize(q, ratio, cap);
    let c = mk(ow, oh);
    c.getContext('2d').putImageData(warp(src, q, ow, oh), 0, 0);
    if (rot % 4) {
      const rc = rot % 2 ? mk(oh, ow) : mk(ow, oh), g = rc.getContext('2d');
      g.translate(rc.width / 2, rc.height / 2); g.rotate((rot % 4) * Math.PI / 2); g.drawImage(c, -ow / 2, -oh / 2);
      free(c); c = rc;
    }
    return c;
  }
  /** 原圖 → 工作畫布（最長邊 ≤ MAX） */
  async function workOf(blob) {
    if (!blob) throw new Error('找不到照片資料（可能已被刪除）');
    const im = await AR.img.decode(blob);
    try {
      const k = Math.min(1, MAX / Math.max(im.naturalWidth, im.naturalHeight));
      const c = mk(Math.max(1, Math.round(im.naturalWidth * k)), Math.max(1, Math.round(im.naturalHeight * k)));
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high'; g.drawImage(im.src, 0, 0, c.width, c.height);
      return c;
    } finally { im.release(); }
  }
  function scaled(src, k) {
    const c = mk(Math.max(1, Math.round(src.width * k)), Math.max(1, Math.round(src.height * k))), g = c.getContext('2d');
    g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, c.width, c.height);
    return c;
  }
  const safeRatio = (r) => (isFinite(r) && r > 0 ? r : 1);

  /* ---------- 自動抓邊框（取自 doc-scanner：邊緣偵測 + Hough 直線 + 找最像外框的四邊形） ---------- */
  const c2d = (c) => c.getContext('2d', { willReadFrequently: true });
  const cl = clamp;
  function shrink(src, sw, sh, tw, th) {
    let c = src, w = sw, h = sh;
    while (w > tw * 2 && h > th * 2) {
      const n = mk(Math.round(w / 2), Math.round(h / 2)), x = n.getContext('2d');
      x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, n.width, n.height);
      if (c !== src) c.width = c.height = 0;
      c = n; w = n.width; h = n.height;
    }
    const o = mk(tw, th), x = o.getContext('2d');
    x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, w, h, 0, 0, tw, th);
    if (c !== src) c.width = c.height = 0;
    return o;
  }


  /* ---------- edge detection + Hough quad search ---------- */
  function blur(a, w, h) {
    const t = new Float32Array(a.length), o = new Float32Array(a.length);
    for (let y = 0; y < h; y++) {
      const r = y * w;
      for (let x = 0; x < w; x++) {
        const x1 = x > 0 ? x - 1 : 0, x2 = x > 1 ? x - 2 : 0, x3 = x < w - 1 ? x + 1 : w - 1, x4 = x < w - 2 ? x + 2 : w - 1;
        t[r + x] = (a[r + x2] + 4 * a[r + x1] + 6 * a[r + x] + 4 * a[r + x3] + a[r + x4]) / 16;
      }
    }
    for (let y = 0; y < h; y++) {
      const r = y * w, y1 = (y > 0 ? y - 1 : 0) * w, y2 = (y > 1 ? y - 2 : 0) * w, y3 = (y < h - 1 ? y + 1 : h - 1) * w, y4 = (y < h - 2 ? y + 2 : h - 1) * w;
      for (let x = 0; x < w; x++) o[r + x] = (t[y2 + x] + 4 * t[y1 + x] + 6 * t[r + x] + 4 * t[y3 + x] + t[y4 + x]) / 16;
    }
    return o;
  }
  const angD = (a, b) => { const d = Math.abs(a - b) % Math.PI; return Math.min(d, Math.PI - d); };

  function edges(src) {
    const W = src.width, H = src.height, k = Math.min(1, 440 / Math.max(W, H));
    const w = Math.max(16, Math.round(W * k)), h = Math.max(16, Math.round(H * k)), n = w * h;
    const sm = shrink(src, W, H, w, h), d = c2d(sm).getImageData(0, 0, w, h).data;
    const ch = [0, 1, 2].map(o => { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = d[i * 4 + o]; return blur(blur(a, w, h), w, h); });
    const gx = new Float32Array(n), gy = new Float32Array(n), mag = new Float32Array(n);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x; let best = -1, bx = 0, by = 0;
      for (const a of ch) {
        const sx = a[i - w + 1] + 2 * a[i + 1] + a[i + w + 1] - a[i - w - 1] - 2 * a[i - 1] - a[i + w - 1];
        const sy = a[i + w - 1] + 2 * a[i + w] + a[i + w + 1] - a[i - w - 1] - 2 * a[i - w] - a[i - w + 1];
        const m = sx * sx + sy * sy; if (m > best) { best = m; bx = sx; by = sy; }
      }
      gx[i] = bx; gy[i] = by; mag[i] = Math.sqrt(best);
    }
    const nms = new Float32Array(n), hist = new Uint32Array(2048); let cnt = 0;
    for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
      const i = y * w + x, m = mag[i]; if (m < 4) continue;
      const ax = Math.abs(gx[i]), ay = Math.abs(gy[i]); let n1, n2;
      if (ay <= ax * 0.4142) { n1 = mag[i - 1]; n2 = mag[i + 1]; }
      else if (ay >= ax * 2.4142) { n1 = mag[i - w]; n2 = mag[i + w]; }
      else if ((gx[i] > 0) === (gy[i] > 0)) { n1 = mag[i - w - 1]; n2 = mag[i + w + 1]; }
      else { n1 = mag[i - w + 1]; n2 = mag[i + w - 1]; }
      if (m >= n1 && m > n2) { nms[i] = m; hist[Math.min(2047, m | 0)]++; cnt++; }
    }
    let hi = 2047, acc = 0;
    for (let v = 2047; v >= 0; v--) { acc += hist[v]; if (acc >= cnt * 0.12) { hi = v; break; } }
    hi = cl(hi, 30, 64); const lo = hi * 0.45; /* capped so a faint page border still counts next to dark text */
    const E = new Uint8Array(n), ori = new Float32Array(n), st = [];
    for (let i = 0; i < n; i++) {
      if (E[i] || nms[i] < hi) continue;
      E[i] = 1; st.push(i);
      while (st.length) {
        const j = st.pop();
        for (const o of [-w - 1, -w, -w + 1, -1, 1, w - 1, w, w + 1]) { const q = j + o; if (!E[q] && nms[q] >= lo) { E[q] = 1; st.push(q); } }
      }
    }
    for (let i = 0; i < n; i++) if (E[i]) { let a = Math.atan2(gy[i], gx[i]); if (a < 0) a += Math.PI; if (a >= Math.PI) a -= Math.PI; ori[i] = a; }
    return { w, h, E, ori, kx: W / w, ky: H / h, W, H };
  }

  function hough(G) {
    const { w, h, E, ori } = G, NT = 180, diag = Math.ceil(Math.hypot(w, h)), NR = 2 * diag + 2;
    const cs = new Float32Array(NT), sn = new Float32Array(NT);
    for (let t = 0; t < NT; t++) { cs[t] = Math.cos(t * Math.PI / NT); sn[t] = Math.sin(t * Math.PI / NT); }
    const acc = new Float32Array(NT * NR);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; if (!E[i]) continue;
      const t0 = Math.round(ori[i] * NT / Math.PI);
      for (let dt = -5; dt <= 5; dt++) {
        const t = (t0 + dt + 2 * NT) % NT, r = x * cs[t] + y * sn[t] + diag, r0 = Math.floor(r), f = r - r0;
        acc[t * NR + r0] += 1 - f; acc[t * NR + r0 + 1] += f;
      }
    }
    const minV = Math.max(12, 0.09 * Math.min(w, h)), pk = [];
    for (let t = 0; t < NT; t++) for (let r = 1; r < NR - 1; r++) {
      const i = t * NR + r, v = acc[i]; if (v < minV) continue;
      let ok = true;
      for (let dt = -1; dt <= 1 && ok; dt++) for (let dr = -1; dr <= 1; dr++) {
        if (!dt && !dr) continue; const tt = t + dt; if (tt < 0 || tt >= NT) continue;
        const u = acc[tt * NR + r + dr]; if (u > v || (u === v && tt * NR + r + dr < i)) { ok = false; break; }
      }
      if (ok) pk.push({ th: t * Math.PI / NT, r: r - diag, v });
    }
    pk.sort((a, b) => b.v - a.v);
    const L = [];
    for (const p of pk) {
      if (L.length >= 30) break;
      if (L.some(q => { const d = Math.abs(p.th - q.th); return d < 0.06 ? Math.abs(p.r - q.r) < 4 : d > Math.PI - 0.06 ? Math.abs(p.r + q.r) < 4 : false; })) continue;
      L.push(p);
    }
    return L.map(p => ({ ...p, c: Math.cos(p.th), s: Math.sin(p.th), b: 0 }));
  }

  function detect(src) {
    const G = edges(src), { w, h, E, ori } = G, mn = Math.min(w, h);
    const lines = hough(G).concat([
      { th: 0, r: 0 }, { th: 0, r: w - 1 }, { th: Math.PI / 2, r: 0 }, { th: Math.PI / 2, r: h - 1 }
    ].map(l => ({ ...l, c: Math.cos(l.th), s: Math.sin(l.th), b: 1, v: 0 })));
    const X = (a, b) => { const det = a.c * b.s - a.s * b.c; if (Math.abs(det) < 1e-6) return null; return { x: (a.r * b.s - a.s * b.r) / det, y: (a.c * b.r - a.r * b.c) / det }; };
    const cx = w / 2, cy = h / 2, P = [];
    for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i], b = lines[j];
      if (angD(a.th, b.th) > 0.55) continue;
      const da = cx * a.c + cy * a.s - a.r; let db = cx * b.c + cy * b.s - b.r;
      if (a.c * b.c + a.s * b.s < 0) db = -db;
      if (Math.abs(da - db) < 0.12 * mn) continue;
      P.push([i, j]);
    }
    const sup = (p, q, l) => {
      if (l.b) return 0.45;
      const dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy), st = Math.max(6, Math.floor(len / 2));
      let hit = 0, tot = 0;
      for (let k = 0; k <= st; k++) {
        const t = 0.04 + 0.92 * k / st, x = p.x + dx * t, y = p.y + dy * t;
        if (x < 1 || y < 1 || x > w - 2 || y > h - 2) continue;
        tot++;
        for (const o of [0, -1, 1, -2, 2]) {
          const xi = Math.round(x + l.c * o), yi = Math.round(y + l.s * o);
          if (xi < 0 || yi < 0 || xi >= w || yi >= h) continue;
          const i = yi * w + xi;
          if (E[i] && angD(ori[i], l.th) < 0.35) { hit++; break; }
        }
      }
      return tot > st * 0.5 ? hit / tot : 0;
    };
    /* does the side's line run on past its corners? then it is part of something larger */
    const ext = (p, q, l) => {
      if (l.b) return 0;
      const dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy), ux = dx / len, uy = dy / len, e = Math.min(0.15 * len, 0.1 * mn);
      let r = 0;
      for (const [o, sgn] of [[q, 1], [p, -1]]) {
        let hit = 0, tot = 0;
        for (let t = 3; t <= e; t += 1.5) {
          const x = o.x + ux * t * sgn, y = o.y + uy * t * sgn;
          if (x < 1 || y < 1 || x > w - 2 || y > h - 2) continue;
          tot++;
          for (const off of [0, -1, 1, -2, 2]) {
            const i = Math.round(y + l.s * off) * w + Math.round(x + l.c * off);
            if (E[i] && angD(ori[i], l.th) < 0.35) { hit++; break; }
          }
        }
        if (tot >= 3) r += hit / tot;
      }
      return r / 2;
    };
    const cand = [];
    const mx = 0.04 * Math.max(w, h);
    for (let a = 0; a < P.length; a++) for (let b = a + 1; b < P.length; b++) {
      const [i1, i2] = P[a], [j1, j2] = P[b];
      if (i1 === j1 || i1 === j2 || i2 === j1 || i2 === j2) continue;
      const A = lines[i1], B = lines[i2], C = lines[j1], D = lines[j2];
      if (A.b + B.b + C.b + D.b > 2) continue;
      if (angD(A.th, C.th) < 0.6) continue;
      const pts = [X(A, C), X(C, B), X(B, D), X(D, A)];
      if (pts.some(p => !p || p.x < -mx || p.y < -mx || p.x > w - 1 + mx || p.y > h - 1 + mx)) continue;
      let area = 0, sg = 0, ok = true;
      for (let k = 0; k < 4 && ok; k++) {
        const p = pts[k], q = pts[(k + 1) % 4], r = pts[(k + 2) % 4];
        area += p.x * q.y - q.x * p.y;
        const ux = q.x - p.x, uy = q.y - p.y, vx = r.x - q.x, vy = r.y - q.y, lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
        if (lu < 0.1 * mn) { ok = false; break; }
        const cr = (ux * vy - uy * vx) / (lu * lv);
        if (Math.abs(cr) < 0.34) ok = false; /* corner angle outside ~20..160 degrees */
        if (!sg) sg = Math.sign(cr); else if (Math.sign(cr) !== sg) ok = false;
      }
      if (!ok) continue;
      const af = Math.abs(area) / 2 / (w * h);
      if (af < 0.04) continue;
      const sides = [[pts[0], pts[1], C], [pts[1], pts[2], B], [pts[2], pts[3], D], [pts[3], pts[0], A]];
      let sl = 0, ss = 0, mf = 1;
      for (const [p, q, l] of sides) { const f = sup(p, q, l), len = Math.hypot(q.x - p.x, q.y - p.y); sl += len; ss += f * len; if (f < mf) mf = f; }
      if (mf < 0.25) continue;
      const s = ss / sl, ex = sides.reduce((a, [p, q, l]) => a + ext(p, q, l), 0) / 4;
      // autoreport：拍的是整台機箱（照片主體），比文件更偏好「大、靠近畫面中央」的框，避免抓到夾具木條、散熱片、台面邊緣
      const qcx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4, qcy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) / 4;
      const cd = Math.hypot((qcx - w / 2) / w, (qcy - h / 2) / h) / 0.7071;
      const score = s ** 3 * (0.4 + 0.6 * mf) * af * (1 - 0.6 * ex) * (1 - 0.7 * Math.min(1, cd));
      cand.push({ score, s, mf, af, ex, pts, nb: A.b + B.b + C.b + D.b });
    }
    if (!cand.length) return null;
    /* a document's own boxes (photo, header band) form inner rectangles: step out to a
       clearly larger, well-supported quad that contains the best one */
    const inQ = (P, q) => {
      let a = 0; for (let k = 0; k < 4; k++) a += P[k].x * P[(k + 1) % 4].y - P[(k + 1) % 4].x * P[k].y;
      const sg = Math.sign(a);
      for (let k = 0; k < 4; k++) {
        const u = P[k], v = P[(k + 1) % 4], l = Math.hypot(v.x - u.x, v.y - u.y);
        if (sg * ((v.x - u.x) * (q.y - u.y) - (v.y - u.y) * (q.x - u.x)) / l < -2) return false;
      }
      return true;
    };
    let cur = cand.reduce((a, b) => b.score > a.score ? b : a);
    for (let it = 0; it < 4; it++) {
      let nx = null;
      for (const c of cand) if (c.af > cur.af * 1.03 && c.af < cur.af * 2.5 && c.s >= 0.8 && c.mf >= 0.6 && c.score >= cur.score * 0.6 && (!nx || c.score > nx.score) && cur.pts.every(p => inQ(c.pts, p))) nx = c;
      if (!nx) break;
      cur = nx;
    }
    const res = order(cur.pts.map(p => ({ x: cl((p.x + 0.5) * G.kx - 0.5, 0, G.W), y: cl((p.y + 0.5) * G.ky - 0.5, 0, G.H) })));
    res.borders = cur.nb;   // 有幾條邊其實是照片邊緣（不是真的外框）
    return res;
  }
  /** 在工作畫布上找外框四個角（像素座標，左上、右上、右下、左下）；找不到回傳 null */
  function autoQuad(src) {
    let q = null;
    try { q = detect(src); } catch (e) { console.warn(e); return null; }
    // 兩條以上的邊落在照片邊緣＝其實沒抓到外框（例如拍到整個震動台），當成找不到，讓使用者自己拖
    if (!q || q.borders >= 2) return null;
    return q.map((c) => ({ x: c.x, y: c.y }));
  }

  /* ---------- 資料 ---------- */

  /** 同一個清單項目已對正過的另一張照片（基準照片優先）：新照片預設沿用它的四個角、長寬比、旋轉 */
  function sibling(p, ph) {
    if (ph.itemId === 'setup' || ph.itemId === 'unsorted') return null;
    const same = p.photos.filter((x) => x !== ph && x.itemId === ph.itemId && x.rectify && (ph.itemId !== 'accel' || x.accelId === ph.accelId));
    const ref = AR.model.alignRef(p, ph.itemId);
    return same.find((x) => ref && x.id === ref.id) || same[0] || null;
  }
  /** 換掉照片影像前確認：會清掉哪些 ③ 設定。lead＝放在最前面的問句（可省略） */
  async function confirmImpact(p, ph, lead = '') {
    const M = AR.model, lost = [];
    if (p.alignments && p.alignments[ph.id]) lost.push('這張照片在 ③ 的對齊');
    if (p.regionOverrides[ph.id]) lost.push('這張照片的裁切框微調');
    if (p.alignRefs && p.alignRefs[ph.itemId] === ph.id && p.photos.some((x) => x !== ph && x.itemId === ph.itemId && p.alignments[x.id]))
      lost.push(`「${M.itemName(p, ph.itemId)}」其他照片的對齊（這張是基準照片）`);
    const ref = M.alignRef(p, ph.itemId);
    const base = ref && ref.id === ph.id && p.regions.some((r) => r.angleId === ph.itemId);
    const lines = [lead,
      lost.length ? `會清掉：${lost.join('、')}，之後要到 ③ 重新對齊／微調。` : '',
      base ? `這張是「${M.itemName(p, ph.itemId)}」的基準照片，裁切框是畫在它上面的，之後請到 ③ 確認框的位置。` : ''].filter(Boolean);
    if (!lines.length) return true;
    return AR.confirm(lines.join('\n') + (lead && lines.length === 1 ? '' : '\n確定？'));
  }
  const resetCrop = (p, ph) => { AR.model.forgetAlignment(p, ph); delete p.regionOverrides[ph.id]; };

  /** 套用對正。s = { q（原圖比例座標，四個角）, ratio（寬/高；省略＝自動推算）, rot }；work：已讀好的原圖工作畫布（可省略） */
  async function apply(p, ph, s, work = null) {
    const prev = ph.rectify;
    const origBlobId = prev ? prev.origBlobId : ph.blobId;
    const src = work || await workOf(await AR.store.getBlob(origBlobId));
    let out, q, ratio;
    try {
      const W = src.width, H = src.height;
      const qPx = order(toPx(s.q, W, H));
      q = toRel(qPx, W, H);
      ratio = safeRatio(s.ratio || estRatio(qPx, W, H));
      const c = rectifyTo(src.getContext('2d').getImageData(0, 0, W, H), qPx, ratio, s.rot || 0, MAX);
      out = { blob: await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.92)), w: c.width, h: c.height };
      free(c);
    } finally { if (!work) free(src); }
    if (!out.blob) throw new Error('無法產生對正後的照片');
    const blobId = await AR.store.putBlob(out.blob);
    if (prev) await AR.store.deleteBlob(ph.blobId);   // 上一次的對正結果
    ph.rectify = { origBlobId, origW: prev ? prev.origW : ph.w, origH: prev ? prev.origH : ph.h, q, ratio, rot: (s.rot || 0) % 4 };
    ph.blobId = blobId; ph.w = out.w; ph.h = out.h;
    resetCrop(p, ph);
    AR.save(p);
    return ph;
  }
  /** 取消對正：照片回到原始照片 */
  async function remove(p, ph) {
    const r = ph.rectify;
    if (!r) return ph;
    await AR.store.deleteBlob(ph.blobId);
    ph.blobId = r.origBlobId; ph.w = r.origW; ph.h = r.origH;
    delete ph.rectify;
    resetCrop(p, ph);
    AR.save(p);
    return ph;
  }

  /* ---------- 畫面 ---------- */

  /** 對正畫面。套用或取消對正後回傳 true；沒有改就關掉回傳 false */
  async function open(p, ph) {
    const M = AR.model;
    if (!ph.w || !ph.h) { await AR.alert('這張照片格式無法在瀏覽器處理（可能是 HEIC），不能對正。'); return false; }
    let work;
    const busy = AR.busy('讀取照片…');
    try { work = await workOf(await AR.store.getBlob(ph.rectify ? ph.rectify.origBlobId : ph.blobId)); }
    catch (err) { busy.close(); await AR.alert('讀取照片失敗：' + err.message); return false; }
    busy.close();

    const W = work.width, H = work.height;
    const disp = Math.max(W, H) > DISP ? scaled(work, DISP / Math.max(W, H)) : work;
    const small = scaled(work, Math.min(1, (PREV * 1.5) / Math.max(W, H)));   // 預覽用的小圖
    const smallData = small.getContext('2d').getImageData(0, 0, small.width, small.height);
    const sib = sibling(p, ph);
    const init = ph.rectify || (sib && sib.rectify) || null;
    const S = { q: toPx(init ? init.q : inset(0.08), W, H), rot: init ? init.rot || 0 : 0, mode: sib ? 'keep' : 'auto', act: -1, drag: null };
    // 還沒對正過的照片：先自動抓外框；抓不到才沿用同項目已對正照片的四個角，再不行用預設方框
    const msg = h('div', { class: 'small' });
    const say = (text, ok) => { msg.textContent = text; msg.className = 'small ' + (ok ? 'ok-text' : 'warn-text'); };
    const runDetect = (fallback) => {
      const q = autoQuad(work);
      if (q) { S.q = q; say('✓ 已自動抓到邊框，請確認四個角；不準的話直接拖動圓點調整。', true); return true; }
      if (fallback) S.q = fallback;
      say(fallback === sibQ && sibQ ? '找不到明顯的邊框，先沿用同項目上一張對正照片的位置，請拖動四個角調整。' : '找不到明顯的邊框，請手動拖動四個角。', false);
      return false;
    };
    const sibQ = sib && sib.rectify ? toPx(sib.rectify.q, W, H) : null;
    if (!ph.rectify) runDetect(sibQ || toPx(inset(0.08), W, H));
    const ratioOf = () => (S.mode === 'keep' && sib ? sib.rectify.ratio : safeRatio(estRatio(order(S.q), W, H)));

    const view = h('canvas', { class: 'rect-view' });
    const lp = h('canvas', { class: 'rect-loupe' });
    const stage = h('div', { class: 'rect-stage' }, view, lp);
    const prev = h('canvas', { class: 'rect-preview' });
    const info = h('div', { class: 'muted small' });
    let G = { s: 1, ox: PAD, oy: PAD, dpr: 1 };

    function layout() {
      const cw = stage.clientWidth;
      if (!cw) return;
      const maxH = Math.max(260, window.innerHeight * 0.6);
      const s = Math.min((cw - 2 * PAD) / W, (maxH - 2 * PAD) / H);
      const ch = Math.round(H * s + 2 * PAD), dpr = Math.min(3, window.devicePixelRatio || 1);
      view.style.height = ch + 'px';
      view.width = Math.round(cw * dpr); view.height = Math.round(ch * dpr);
      lp.width = lp.height = Math.round(LOUPE * dpr);
      G = { s, ox: (cw - W * s) / 2, oy: PAD, dpr };
      paint();
    }
    function paint() {
      const g = view.getContext('2d');
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, view.width, view.height);
      g.setTransform(G.dpr, 0, 0, G.dpr, 0, 0);
      g.imageSmoothingQuality = 'high'; g.drawImage(disp, G.ox, G.oy, W * G.s, H * G.s);
      const P = S.q.map((c) => ({ x: G.ox + c.x * G.s, y: G.oy + c.y * G.s }));
      const path = () => { g.moveTo(P[0].x, P[0].y); for (let i = 1; i < 4; i++) g.lineTo(P[i].x, P[i].y); g.closePath(); };
      g.beginPath(); g.rect(G.ox, G.oy, W * G.s, H * G.s); path(); g.fillStyle = 'rgba(0,0,0,.45)'; g.fill('evenodd');
      g.beginPath(); path(); g.lineJoin = 'round'; g.lineWidth = 4; g.strokeStyle = 'rgba(0,0,0,.55)'; g.stroke(); g.lineWidth = 2; g.strokeStyle = COLOR; g.stroke();
      P.forEach((c, i) => {
        g.beginPath(); g.arc(c.x, c.y, i === S.act ? 14 : 11, 0, 7);
        g.fillStyle = i === S.act ? COLOR : 'rgba(255,255,255,.85)'; g.fill(); g.lineWidth = 2.5; g.strokeStyle = COLOR; g.stroke();
      });
    }
    /** 放大鏡：拖動中的角附近放大 3.2 倍；角在左上時改放右上，避免被手指擋住 */
    function loupe(i) {
      if (i < 0) { lp.style.display = 'none'; return; }
      const c = S.q[i], dpr = lp.width / LOUPE, k = G.s * 3.2, half = LOUPE / 2 / k, sx = c.x - half, sy = c.y - half;
      const g = lp.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = '#111'; g.fillRect(0, 0, LOUPE, LOUPE);
      const ax = Math.max(0, sx), ay = Math.max(0, sy), bx = Math.min(W, c.x + half), by = Math.min(H, c.y + half);
      if (bx > ax && by > ay) g.drawImage(work, ax, ay, bx - ax, by - ay, (ax - sx) * k, (ay - sy) * k, (bx - ax) * k, (by - ay) * k);
      g.beginPath(); S.q.forEach((d, j) => { const X = (d.x - sx) * k, Y = (d.y - sy) * k; if (j) g.lineTo(X, Y); else g.moveTo(X, Y); }); g.closePath();
      g.lineWidth = 1.5; g.strokeStyle = COLOR; g.stroke();
      const m = LOUPE / 2;
      g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 1; g.beginPath();
      g.moveTo(m - 9, m); g.lineTo(m + 9, m); g.moveTo(m, m - 9); g.lineTo(m, m + 9); g.stroke();
      const px = G.ox + c.x * G.s, py = G.oy + c.y * G.s, right = px < LOUPE + 40 && py < LOUPE + 40;
      lp.style.left = right ? 'auto' : '12px'; lp.style.right = right ? '12px' : 'auto';
      lp.style.display = 'block';
    }
    let timer = 0;
    function preview() {
      clearTimeout(timer);
      timer = setTimeout(() => {
        try {
          const r = ratioOf(), q = order(S.q), k = small.width / W;
          const c = rectifyTo(smallData, q.map((d) => ({ x: d.x * k, y: d.y * k })), r, S.rot, PREV);
          prev.width = c.width; prev.height = c.height; prev.getContext('2d').drawImage(c, 0, 0); free(c);
          const o = outSize(q, r, MAX), ow = S.rot % 2 ? o.oh : o.ow, oh = S.rot % 2 ? o.ow : o.oh;
          info.textContent = `套用後約 ${ow} × ${oh} 像素（寬:高 ＝ ${(ow / oh).toFixed(2)} : 1）`;
        } catch (err) { info.textContent = err.message; }
      }, 60);
    }

    const toImg = (e) => { const b = view.getBoundingClientRect(); return { x: (e.clientX - b.left - G.ox) / G.s, y: (e.clientY - b.top - G.oy) / G.s }; };
    view.addEventListener('pointerdown', (e) => {
      const pt = toImg(e);
      let bi = -1, bd = Infinity;
      S.q.forEach((c, i) => { const d = dist(c, pt) * G.s; if (d < bd) { bd = d; bi = i; } });
      if (bd > HIT) return;
      S.drag = { i: bi, dx: S.q[bi].x - pt.x, dy: S.q[bi].y - pt.y };
      S.act = bi;
      try { view.setPointerCapture(e.pointerId); } catch (err) { /* 指標已放開 */ }
      e.preventDefault();
      paint(); loupe(bi);
    });
    view.addEventListener('pointermove', (e) => {
      const D = S.drag;
      if (!D) return;
      const pt = toImg(e);
      S.q[D.i] = { x: clamp(pt.x + D.dx, 0, W), y: clamp(pt.y + D.dy, 0, H) };
      paint(); loupe(D.i);
    });
    const endDrag = () => { if (!S.drag) return; S.drag = null; S.act = -1; loupe(-1); paint(); preview(); };
    view.addEventListener('pointerup', endDrag);
    view.addEventListener('pointercancel', endDrag);

    let resolve, closed = false;
    const result = new Promise((r) => (resolve = r));
    async function applyNow() {
      if (!(await confirmImpact(p, ph))) return;
      const b = AR.busy('對正中…');
      try { await apply(p, ph, { q: toRel(order(S.q), W, H), ratio: ratioOf(), rot: S.rot }, work); }
      catch (err) { b.close(); await AR.alert('對正失敗：' + err.message); return; }
      b.close(); finish(true);
    }
    async function undoNow() {
      if (!(await confirmImpact(p, ph, '取消對正，回到原始照片？'))) return;
      await remove(p, ph); finish(true);
    }
    const title = M.photoLabel(p, ph);
    const body = h('div', null,
      h('p', { class: 'muted small', style: 'margin-top:0' }, '系統會先自動抓機箱外框，不準的地方拖動四個圓點，對準機箱外框的四個角。原始照片會保留，之後可以重新調整或取消對正。'),
      stage,
      h('div', { class: 'row wrap' },
        sib ? h('label', null, '長寬比', AR.select([
          { value: 'keep', label: `沿用同項目已對正的照片（${sib.rectify.ratio.toFixed(2)}）` },
          { value: 'auto', label: '依四個角自動推算' }], S.mode, (v) => { S.mode = v; preview(); })) : null,
        h('button', { class: 'btn small', onclick: () => { const b = AR.busy('抓邊框中…'); setTimeout(() => { try { runDetect(null); } finally { b.close(); } paint(); preview(); }, 30); } }, '🔍 自動抓邊框'),
        sibQ ? h('button', { class: 'btn small ghost', onclick: () => { S.q = sibQ.map((c) => ({ ...c })); say('已改用同項目上一張對正照片的四個角。', true); paint(); preview(); } }, '沿用上一張的位置') : null,
        h('button', { class: 'btn small', onclick: () => { S.rot = (S.rot + 1) % 4; preview(); } }, '↻ 旋轉 90°')),
      msg,
      h('div', { class: 'muted small' }, '預覽'), prev, info,
      h('div', { class: 'row end wrap' },
        ph.rectify ? h('button', { class: 'btn danger', onclick: undoNow }, '取消對正（回到原始照片）') : null,
        h('button', { class: 'btn', onclick: () => finish(false) }, '取消'),
        h('button', { class: 'btn primary', onclick: applyNow }, '套用對正')));
    const m = AR.modal('📐 對正｜' + title, body, { wide: true });
    const wrap = body.closest('.modal-bg');
    const ro = new ResizeObserver(() => layout());
    const mo = new MutationObserver(() => { if (!wrap.isConnected) finish(false); });   // 按 ✕ 或點背景關掉
    function finish(changed) {
      if (closed) return;
      closed = true;
      ro.disconnect(); mo.disconnect(); clearTimeout(timer);
      if (wrap.isConnected) m.close();
      if (disp !== work) free(disp);
      [work, small, prev, view, lp].forEach(free);
      resolve(changed);
    }
    ro.observe(stage);
    mo.observe(document.body, { childList: true });
    layout(); preview();
    return result;
  }

  return { open, apply, remove, order, estRatio, homog, warp, outSize, autoQuad };
})();
