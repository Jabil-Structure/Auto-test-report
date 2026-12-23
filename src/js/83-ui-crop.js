/* 83-ui-crop.js — 母圖框選裁切：一張母圖畫多個框，其他節點同角度照片自動套用同一組框，可個別微調。
 * 對齊：每個角度有一張基準照片（預設最早節點的照片），畫面與框都以基準照片為座標。
 * 其他照片可以平移、縮放、旋轉，對齊到半透明疊在上面的基準照片；對齊後框自動換算到那張照片（見 30-model 的 alignedRect）。 */
'use strict';

AR.views.crop = async (p) => {
  const M = AR.model;
  const S = AR.state.sub;
  const angles = M.enabledItems(p, ['angle']);
  const nodesWith = (aid) => M.sortedNodes(p).filter((n) => M.primaryPhoto(p, n.id, aid));
  if (!S.angleId || !angles.some((a) => a.id === S.angleId)) {
    const withPhotos = angles.filter((a) => nodesWith(a.id).length);
    const byRegions = [...withPhotos].sort((a, b) => p.regions.filter((r) => r.angleId === b.id).length - p.regions.filter((r) => r.angleId === a.id).length);
    S.angleId = (byRegions[0] || angles[0] || {}).id;
  }
  const nodeList = S.angleId ? nodesWith(S.angleId) : [];
  if (!nodeList.some((n) => n.id === S.nodeId)) S.nodeId = nodeList[0] && nodeList[0].id;
  const rerender = () => { AR.save(); AR.render(); };

  const ref = S.angleId ? M.alignRef(p, S.angleId) : null;
  const alignedCount = () => p.photos.filter((x) => x.itemId === S.angleId && p.alignments[x.id]).length;
  const refPick = ref && h('label', null, '對齊基準照片（框畫在這張上）',
    AR.select(nodeList.filter((n) => { const x = M.primaryPhoto(p, n.id, S.angleId); return x.w && x.h; }).map((n) => ({ value: n.id, label: M.nodeLabel(p, n) })), ref.nodeId, async (v) => {
      const n = alignedCount();
      if (n && !await AR.confirm(`換基準照片會清除這個角度 ${n} 張照片的對齊，要重新對齊。確定？`)) return AR.render();
      p.photos.filter((x) => x.itemId === S.angleId).forEach((x) => delete p.alignments[x.id]);
      p.alignRefs[S.angleId] = M.primaryPhoto(p, v, S.angleId).id;
      S.align = false; rerender();
    }));

  const head = h('section', { class: 'panel' },
    h('h2', null, '母圖框選裁切'),
    h('p', { class: 'muted' }, '在基準照片上畫框，每個框就是一個零件的特寫；框若指定為某顆加速規，報告 7.1 會在這張大圖上用紅色橢圓標出位置，箭頭指向那顆加速規的特寫照片。其他節點同角度的照片先按「對齊到基準照片」，把照片拖到和半透明的基準照片重疊，框就會自動對上；個別零件位置不同時，再直接拖曳那個框微調（只改那一張）。原始照片不會被修改。'),
    h('div', { class: 'grid2' },
      h('label', null, '角度（母圖）', AR.select(angles.map((a) => ({ value: a.id, label: `${a.name}（${p.regions.filter((r) => r.angleId === a.id).length} 框）` })), S.angleId, (v) => { S.angleId = v; S.sel = null; S.align = false; rerender(); })),
      h('label', null, '拍照節點', AR.select(nodeList.map((n) => ({ value: n.id, label: M.nodeLabel(p, n) + (ref && ref.nodeId === n.id ? '（基準）' : '') })), S.nodeId, (v) => { S.nodeId = v; S.align = false; rerender(); })),
      refPick));

  if (!S.nodeId) return h('div', { class: 'page' }, head, h('p', { class: 'muted' }, '這個角度還沒有照片。'));

  const ph = M.primaryPhoto(p, S.nodeId, S.angleId);
  const url = await AR.blobUrl(ph.blobId);
  const regions = p.regions.filter((r) => r.angleId === S.angleId);
  const editsBase = (r) => r.baseNodeId === S.nodeId;
  const getRect = (r) => M.regionRefRect(p, r, ph.id);     // 畫面上的框：基準照片座標
  const setRect = (r, rect) => {
    if (editsBase(r)) r.rect = rect;
    else (p.regionOverrides[ph.id] = p.regionOverrides[ph.id] || {})[r.id] = rect;
  };
  const isRef = !!ref && ref.id === ph.id;
  const canAlign = !!ref && !isRef && !!(ph.w && ph.h);
  if (!canAlign) S.align = false;
  const frame = ref || ph;
  const ar = frame.w && frame.h ? frame.h / frame.w : 0.75;   // 畫面高寬比＝基準照片

  /** 照片在畫面（基準照片座標）上的位置與旋轉 */
  const layerStyle = (photo) => {
    const al = M.alignmentOf(p, photo);
    if (!al) return { left: '0', top: '0', width: '100%', height: '100%', transform: 'none' };
    const ap = photo.h / photo.w;
    return {
      left: (0.5 + al.tx - al.s / 2) * 100 + '%', top: ((ar / 2 + al.ty - (al.s * ap) / 2) / ar) * 100 + '%',
      width: al.s * 100 + '%', height: ((al.s * ap) / ar) * 100 + '%', transform: `rotate(${al.rot || 0}deg)`,
    };
  };

  // ---- 編輯區 ----
  const stage = h('div', { class: 'stage' + (S.draw ? ' drawing' : '') + (S.align ? ' aligning' : '') });
  stage.appendChild(h('div', { style: { paddingTop: ar * 100 + '%' } }));   // 依基準照片比例撐出高度
  const clip = h('div', { class: 'stage-clip' });
  const img = h('img', { class: 'layer', src: url, draggable: 'false', alt: '', style: layerStyle(ph) });
  clip.appendChild(img);
  const ghostNode = S.ghost || (S.align && ref ? ref.nodeId : '');
  const gph = ghostNode && ghostNode !== S.nodeId ? M.primaryPhoto(p, ghostNode, S.angleId) : null;
  if (gph) clip.appendChild(h('img', { class: 'layer ghost', src: await AR.blobUrl(gph.blobId), alt: '', style: { ...layerStyle(gph), opacity: S.ghostOpacity ?? 0.5 } }));
  stage.appendChild(clip);

  const boxEls = new Map();
  const place = (el, r) => Object.assign(el.style, { left: r.x * 100 + '%', top: r.y * 100 + '%', width: r.w * 100 + '%', height: r.h * 100 + '%' });
  regions.forEach((r) => {
    const el = h('div', { class: 'rbox' + (r.accelId ? ' accel' : '') + (S.sel === r.id ? ' sel' : '') + (M.isOverridden(p, r, ph.id) ? ' over' : ''), 'data-id': r.id },
      // 框在照片右半邊時，名稱改成靠框的右緣往左長，避免超出照片、把手機版面撐寬
      h('span', { class: 'rlabel' + (getRect(r).x + getRect(r).w / 2 > 0.5 ? ' right' : '') }, r.name), S.sel === r.id ? h('span', { class: 'handle' }) : null);
    place(el, getRect(r));
    boxEls.set(r.id, el);
    stage.appendChild(el);
  });

  // ---- 特寫預覽（對齊時即時更新） ----
  const previews = h('div', { class: 'thumbs' });
  const drawPreviews = () => previews.replaceChildren(...regions.map((r) => h('div', { class: 'pv' + (S.sel === r.id ? ' sel' : ''), onclick: async () => { if (!S.align) { S.sel = r.id; AR.render(); } } },
    AR.img.cropThumb(url, M.regionRect(p, r, ph.id), ph, { width: 130 }), h('div', { class: 'small' }, (r.accelId ? '🔴 ' : '') + r.name))));
  drawPreviews();

  // ---- 對齊 ----
  const al = canAlign ? p.alignments[ph.id] : null;
  const MIN_S = 0.2, MAX_S = 5, MAX_ROT = 15;
  const toRef = (x, y) => { const b = stage.getBoundingClientRect(); return { u: (x - b.left) / b.width, v: (y - b.top) / b.width }; };
  const center = () => ({ u: 0.5, v: ar / 2 });
  const zoomAt = (k, q) => {
    const s = Math.min(MAX_S, Math.max(MIN_S, al.s * k));
    k = s / al.s;
    const cu = 0.5 + al.tx, cv = ar / 2 + al.ty;
    al.s = s; al.tx = q.u + (cu - q.u) * k - 0.5; al.ty = q.v + (cv - q.v) * k - ar / 2;
  };
  const readout = h('span', { class: 'muted small' });
  let scaleInput = null, rotInput = null, saveTimer = null;
  const showAlign = () => {
    Object.assign(img.style, layerStyle(ph));
    const pxW = frame.w || 1;
    readout.textContent = `位移 ${Math.round(al.tx * pxW)}, ${Math.round(al.ty * pxW)} px　縮放 ${(al.s * 100).toFixed(1)}%　旋轉 ${(al.rot || 0).toFixed(1)}°`;
    if (scaleInput) scaleInput.value = al.s * 100;
    if (rotInput) rotInput.value = al.rot || 0;
  };
  /** 改了對齊：畫面立刻更新；存檔與特寫預覽稍後一次做 */
  const commit = () => {
    showAlign();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { AR.save(); drawPreviews(); }, 250);
  };
  const onePx = () => 1 / stage.getBoundingClientRect().width;   // 畫面上的 1 個像素（基準照片寬度＝1）
  const setRot = (v) => { al.rot = Math.round(Math.min(MAX_ROT, Math.max(-MAX_ROT, v)) * 10) / 10; commit(); };

  // ---- 拖曳：畫框／移動框／縮放框；對齊模式下改成移動、縮放照片 ----
  const clamp = (v) => Math.min(1, Math.max(0, v));
  let drag = null;
  const pointers = new Map();
  const pt = (e) => { const b = stage.getBoundingClientRect(); return { x: clamp((e.clientX - b.left) / b.width), y: clamp((e.clientY - b.top) / b.height) }; };
  stage.addEventListener('pointerdown', (e) => {
    if (S.align) {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      stage.setPointerCapture(e.pointerId);
      e.preventDefault();
      return;
    }
    const p0 = pt(e);
    const boxEl = e.target.closest('.rbox');
    if (S.draw) {
      const el = h('div', { class: 'rbox sel' }); stage.appendChild(el);
      drag = { mode: 'draw', p0, el, rect: { x: p0.x, y: p0.y, w: 0, h: 0 } };
    } else if (e.target.classList.contains('handle')) {
      const r = regions.find((x) => x.id === S.sel);
      drag = { mode: 'resize', r, p0, start: { ...getRect(r) }, el: boxEls.get(r.id) };
    } else if (boxEl) {
      const r = regions.find((x) => x.id === boxEl.dataset.id);
      if (S.sel !== r.id) { S.sel = r.id; AR.render(); return; }
      drag = { mode: 'move', r, p0, start: { ...getRect(r) }, el: boxEl };
    } else return;
    stage.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  stage.addEventListener('pointermove', (e) => {
    if (S.align) {
      if (!pointers.has(e.pointerId)) return;
      const before = [...pointers.values()].map((q) => toRef(q.x, q.y));
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const after = [...pointers.values()].map((q) => toRef(q.x, q.y));
      if (after.length === 1) { al.tx += after[0].u - before[0].u; al.ty += after[0].v - before[0].v; }
      else {   // 雙指：兩指中點的移動＝平移，兩指距離的變化＝縮放
        const mid = (a) => ({ u: (a[0].u + a[1].u) / 2, v: (a[0].v + a[1].v) / 2 });
        const dist = (a) => Math.hypot(a[0].u - a[1].u, a[0].v - a[1].v) || 1e-6;
        const m0 = mid(before), m1 = mid(after);
        al.tx += m1.u - m0.u; al.ty += m1.v - m0.v;
        zoomAt(dist(after) / dist(before), m1);
      }
      commit();
      return;
    }
    if (!drag) return;
    const q = pt(e), dx = q.x - drag.p0.x, dy = q.y - drag.p0.y, s = drag.start;
    if (drag.mode === 'draw') drag.rect = { x: Math.min(q.x, drag.p0.x), y: Math.min(q.y, drag.p0.y), w: Math.abs(dx), h: Math.abs(dy) };
    if (drag.mode === 'move') drag.rect = { ...s, x: clamp(Math.min(s.x + dx, 1 - s.w)), y: clamp(Math.min(s.y + dy, 1 - s.h)) };
    if (drag.mode === 'resize') drag.rect = { ...s, w: Math.max(0.01, Math.min(s.w + dx, 1 - s.x)), h: Math.max(0.01, Math.min(s.h + dy, 1 - s.y)) };
    place(drag.el, drag.rect);
  });
  const endPointer = (e) => { pointers.delete(e.pointerId); };
  stage.addEventListener('pointercancel', endPointer);
  stage.addEventListener('pointerup', async (e) => {
    if (S.align) return endPointer(e);
    if (!drag) return;
    const d = drag; drag = null;
    if (!d.rect) return;
    if (d.mode === 'draw') {
      if (d.rect.w < 0.01 || d.rect.h < 0.01) { d.el.remove(); return; }
      const name = await AR.prompt('這個框是哪個零件？', '');
      if (!name) { d.el.remove(); return; }
      // 名稱和清單裡某顆還沒標位置的加速規相同 → 直接指定給它
      const acc = M.accelList(p).find((a) => a.name.trim().toLowerCase() === name.trim().toLowerCase() && !p.regions.some((x) => x.accelId === a.id));
      const r = { id: AR.uid('r_'), angleId: S.angleId, name, rect: d.rect, accelId: acc ? acc.id : '', baseNodeId: S.nodeId };
      p.regions.push(r); S.sel = r.id; S.draw = false;
    } else setRect(d.r, d.rect);
    rerender();
  });
  stage.addEventListener('wheel', (e) => {   // 滑鼠滾輪：以游標位置為中心縮放
    if (!S.align) return;
    e.preventDefault();
    zoomAt(Math.exp(-e.deltaY * 0.0015), toRef(e.clientX, e.clientY));
    commit();
  }, { passive: false });

  // ---- 選取中的框 ----
  const sel = !S.align && regions.find((r) => r.id === S.sel);
  const selPanel = sel ? h('div', { class: 'card' },
    h('div', { class: 'row wrap' },
      h('input', { class: 'grow', value: sel.name, oninput: (e) => { sel.name = e.target.value; AR.save(); } }),
      h('label', null, '加速規位置', AR.select([
        { value: '', label: '（不是加速規）' },
        ...M.accelList(p).map((a) => ({ value: a.id, label: `加速規：${a.name}` + (p.regions.some((x) => x !== sel && x.accelId === a.id) ? '（已在別的框）' : '') })),
        { value: '__new', label: '＋ 新增一顆加速規（用框的名稱）' }], sel.accelId || '', async (v) => {
        if (v === '__new') { const a = M.newAccel(sel.name); p.accels.push(a); v = a.id; }
        // 一顆加速規只標在一個框：其他框改成不是
        if (v) p.regions.forEach((x) => { if (x !== sel && x.accelId === v) x.accelId = ''; });
        sel.accelId = v; rerender();
      }))),
    h('div', { class: 'muted small' }, editsBase(sel) ? '這是母框所在的照片：拖曳會改母框，所有未微調的照片跟著變。'
      : M.isOverridden(p, sel, ph.id) ? '這張照片已個別微調。' : '目前套用母框位置；拖曳只會改這一張。'),
    h('div', { class: 'row wrap' },
      !editsBase(sel) && M.isOverridden(p, sel, ph.id) && h('button', { class: 'btn small', onclick: async () => { delete p.regionOverrides[ph.id][sel.id]; rerender(); } }, '重設為母框位置'),
      !editsBase(sel) && h('button', { class: 'btn small ghost', onclick: async () => { sel.rect = { ...getRect(sel) }; sel.baseNodeId = S.nodeId; if (p.regionOverrides[ph.id]) delete p.regionOverrides[ph.id][sel.id]; rerender(); } }, '把這張設為母框'),
      h('button', { class: 'btn small ghost danger', onclick: async () => {
        if (!await AR.confirm(`刪除框「${sel.name}」？`)) return;
        p.regions = p.regions.filter((r) => r !== sel);
        Object.values(p.regionOverrides).forEach((o) => delete o[sel.id]);
        p.issues.forEach((i) => (i.refs = (i.refs || []).filter((x) => x.regionId !== sel.id)));
        S.sel = null; rerender();
      } }, '刪除框'))) : null;

  // ---- 對齊狀態與控制 ----
  const alignStatus = isRef ? '這是基準照片：框請畫在這張上，其他照片對齊到這張。'
    : !ref ? '這個角度沒有可當基準的照片（照片格式無法讀取尺寸）。'
      : !canAlign ? '這張照片格式無法讀取尺寸，不能對齊。'
        : M.alignmentOf(p, ph) ? `已對齊基準照片（縮放 ${(p.alignments[ph.id].s * 100).toFixed(1)}%、旋轉 ${(p.alignments[ph.id].rot || 0).toFixed(1)}°）。`
          : '尚未對齊：框直接套用基準照片上的比例位置。';
  const startAlign = async () => {
    const n = Object.keys(p.regionOverrides[ph.id] || {}).length;
    if (!p.alignments[ph.id]) {
      if (n && !await AR.confirm(`這張照片有 ${n} 個框個別微調過。對齊後改用自動換算的位置，會清除這些微調。繼續？`)) return;
      p.alignments[ph.id] = { tx: 0, ty: 0, s: 1, rot: 0 };
      p.alignRefs[S.angleId] = ref.id;
      delete p.regionOverrides[ph.id];
    }
    S.align = true; S.draw = false; S.sel = null; rerender();
  };
  const btn = (label, fn, title) => h('button', { class: 'btn small', title, onclick: (e) => { e.preventDefault(); fn(); } }, label);
  let alignPanel = null;
  if (S.align && al) {
    scaleInput = h('input', { type: 'range', min: 50, max: 200, step: 0.1, value: al.s * 100, oninput: (e) => { zoomAt(+e.target.value / 100 / al.s, center()); commit(); } });
    rotInput = h('input', { type: 'range', min: -MAX_ROT, max: MAX_ROT, step: 0.1, value: al.rot || 0, oninput: (e) => setRot(+e.target.value) });
    alignPanel = h('div', { class: 'card align-panel' },
      h('div', { class: 'row wrap' }, h('b', null, '📐 對齊到基準照片'), readout),
      h('p', { class: 'muted small' }, '拖曳照片移動；滑鼠滾輪或雙指開合縮放。讓照片和半透明的基準照片重疊。'),
      h('div', { class: 'align-grid' },
        h('span', { class: 'muted small' }, '位移（1 px）'),
        h('div', { class: 'row wrap' },
          btn('←', () => { al.tx -= onePx(); commit(); }, '往左 1 px'), btn('→', () => { al.tx += onePx(); commit(); }, '往右 1 px'),
          btn('↑', () => { al.ty -= onePx(); commit(); }, '往上 1 px'), btn('↓', () => { al.ty += onePx(); commit(); }, '往下 1 px')),
        h('span', { class: 'muted small' }, '縮放'),
        h('div', { class: 'row wrap' },
          btn('−', () => { zoomAt(1 / 1.002, center()); commit(); }, '縮小 0.2%'), scaleInput, btn('＋', () => { zoomAt(1.002, center()); commit(); }, '放大 0.2%')),
        h('span', { class: 'muted small' }, `旋轉（±${MAX_ROT}°）`),
        h('div', { class: 'row wrap' },
          btn('−1°', () => setRot((al.rot || 0) - 1)), btn('−0.1°', () => setRot((al.rot || 0) - 0.1)), rotInput,
          btn('+0.1°', () => setRot((al.rot || 0) + 0.1)), btn('+1°', () => setRot((al.rot || 0) + 1))),
        h('span', { class: 'muted small' }, '基準照片透明度'),
        h('div', { class: 'row' }, h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: S.ghostOpacity ?? 0.5, oninput: (e) => { S.ghostOpacity = +e.target.value; const g = stage.querySelector('.ghost'); if (g) g.style.opacity = e.target.value; } }))),
      h('div', { class: 'row wrap end' },
        h('button', { class: 'btn ghost danger', onclick: async () => {
          if (!await AR.confirm('清除這張照片的對齊？框會回到直接套用比例位置。')) return;
          delete p.alignments[ph.id]; S.align = false; rerender();
        } }, '清除對齊'),
        h('button', { class: 'btn', onclick: () => { Object.assign(al, { tx: 0, ty: 0, s: 1, rot: 0 }); commit(); } }, '重設'),
        h('button', { class: 'btn primary', onclick: () => { clearTimeout(saveTimer); S.align = false; rerender(); } }, '完成')));
    showAlign();
  }

  const tools = h('div', { class: 'row wrap' },
    !S.align && h('button', { class: 'btn ' + (S.draw ? 'primary' : ''), onclick: async () => { S.draw = !S.draw; S.sel = null; AR.render(); } }, S.draw ? '✏️ 畫框中（在照片上拖曳）' : '＋ 新增框'),
    canAlign && !S.align && h('button', { class: 'btn', onclick: startAlign }, M.alignmentOf(p, ph) ? '📐 調整對齊' : '📐 對齊到基準照片'),
    h('label', { class: 'inline' }, S.align ? '參考照片 ' : '疊圖比對 ',
      AR.select([{ value: '', label: S.align ? '基準照片' : '不疊圖' }, ...nodeList.filter((n) => n.id !== S.nodeId).map((n) => ({ value: n.id, label: M.nodeLabel(p, n) }))], S.ghost || '', (v) => { S.ghost = v; AR.render(); })),
    !S.align && gph ? h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: S.ghostOpacity ?? 0.5, oninput: (e) => { S.ghostOpacity = +e.target.value; const g = stage.querySelector('.ghost'); if (g) g.style.opacity = e.target.value; } }) : null);

  return h('div', { class: 'page' }, head,
    h('section', { class: 'panel' }, tools, h('div', { class: 'muted small' }, alignStatus), stage, alignPanel, selPanel,
      h('h3', null, '這張照片裁出來的特寫'), regions.length ? previews : h('p', { class: 'muted' }, '還沒有框。按「新增框」後在照片上拖曳。')));
};
