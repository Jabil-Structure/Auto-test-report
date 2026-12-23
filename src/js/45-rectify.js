/* 45-rectify.js — 照片對正（透視校正）：拖動四個角對準機箱外框，拉正成長方形，
 * 讓報告照片整齊，③ 的裁切框在同角度的每張照片上位置也比較一致。
 * 幾何運算取自同作者的 doc-scanner（https://charlieshirley.github.io/doc-scanner/），只保留手動調整：
 * 拖動四個角（有放大鏡）、透視拉正、旋轉 90°；沒有自動偵測、濾鏡與證件比例。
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

  /* ---------- 資料 ---------- */

  /** 同一個清單項目已對正過的另一張照片（基準照片優先）：新照片預設沿用它的四個角、長寬比、旋轉 */
  function sibling(p, ph) {
    if (ph.itemId === 'setup' || ph.itemId === 'unsorted') return null;
    const same = p.photos.filter((x) => x !== ph && x.itemId === ph.itemId && x.rectify);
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
    const title = ph.itemId === 'setup' ? `架設照｜${M.subLabel(p, ph.subitemId)}` : `${M.itemName(p, ph.itemId)}｜${M.nodeLabel(p, ph.nodeId)}`;
    const body = h('div', null,
      h('p', { class: 'muted small', style: 'margin-top:0' }, '拖動四個圓點，對準機箱外框的四個角。原始照片會保留，之後可以重新調整或取消對正。'),
      stage,
      h('div', { class: 'row wrap' },
        sib ? h('label', null, '長寬比', AR.select([
          { value: 'keep', label: `沿用同項目已對正的照片（${sib.rectify.ratio.toFixed(2)}）` },
          { value: 'auto', label: '依四個角自動推算' }], S.mode, (v) => { S.mode = v; preview(); })) : null,
        h('button', { class: 'btn small', onclick: () => { S.rot = (S.rot + 1) % 4; preview(); } }, '↻ 旋轉 90°')),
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

  return { open, apply, remove, order, estRatio, homog, warp, outSize };
})();
