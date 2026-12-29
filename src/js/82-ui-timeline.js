/* 82-ui-timeline.js — 分項時間軸、拍照節點、現場拍照歸位、各分項架設照、加速規照 */
'use strict';

AR.TEST_COLORS = ['#2563eb', '#d97706', '#059669', '#7c3aed', '#db2777', '#0891b2'];

/** 存入照片。extra：額外欄位（例如架設照的 subitemId） */
AR.addPhotos = async (p, nodeId, itemId, files, extra = {}) => {
  const busy = files.length > 2 ? AR.busy(`存入 ${files.length} 張照片…`) : null;
  try {
    for (const f of files) {
      const blobId = await AR.store.putBlob(f);
      let w = 0, hh = 0;
      try { ({ w, h: hh } = await AR.img.sizeOfBlob(f)); } catch (e) { /* 無法解碼的格式（例如部分 HEIC） */ }
      p.photos.push({ id: AR.uid('ph_'), nodeId, itemId, blobId, w, h: hh, takenAt: AR.now(), by: AR.state.user || '', note: '', ...extra });
    }
  } finally { busy && busy.close(); }
  AR.save();
};

/** 複製一張照片（照片檔另存一份，刪除其中一張不影響另一張）。changes：複本要改的欄位，例如 { subitemId } 或 { itemId, nodeId }。
 *  對正過的照片連同原始照片與對正設定一起複製；③ 的對齊與框微調不複製（換了項目，要重新對齊）。 */
AR.copyPhoto = async (p, ph, changes) => {
  const dup = async (id) => { const b = await AR.store.getBlob(id); if (!b) throw new Error('找不到照片資料（可能已被刪除）'); return AR.store.putBlob(b); };
  const cp = { ...AR.clone(ph), ...changes, id: AR.uid('ph_'), blobId: await dup(ph.blobId), copiedFrom: ph.id };
  if (ph.rectify) cp.rectify = { ...AR.clone(ph.rectify), origBlobId: await dup(ph.rectify.origBlobId) };
  p.photos.push(cp);
  return cp;
};

/* ---------- 存到手機相簿（測試階段的備份） ----------
 * 網頁不能直接寫入 iPhone 相簿，只能叫出分享選單，由使用者點「儲存 N 張影像」。
 * 每次最多 ALBUM_BATCH 張（張數太多分享選單會很慢、佔記憶體）；存過的照片記 ph.savedToAlbum，下次只帶沒存過的。
 * 存的是拍下來的原始照片（對正過的照片存原圖）。 */
AR.ALBUM_BATCH = 20;
AR.unsavedPhotos = (photos) => photos.filter((ph) => !ph.savedToAlbum);

/** 存到相簿的按鈕。getPhotos：回傳這個範圍的照片（每次按都重新取，才會包含剛拍的） */
AR.albumButton = (p, getPhotos, cls = 'btn small', onDone = null) => {
  const all = getPhotos(), left = AR.unsavedPhotos(all).length;
  if (!all.length) return null;
  return h('button', { class: cls, title: '把照片存到這支手機的相簿當備份', onclick: () => AR.saveToAlbum(p, getPhotos, onDone) },
    left ? `💾 存到相簿（${left} 張未存）` : '💾 已存到相簿 ✓');
};

AR.saveToAlbum = async (p, getPhotos, onDone = null) => {
  const M = AR.model;
  let list = AR.unsavedPhotos(getPhotos());
  if (!list.length) {
    if (!await AR.confirm('這些照片都已經存到相簿了。要全部再存一次嗎？')) return;
    list = getPhotos();
  }
  if (!navigator.canShare || !navigator.canShare({ files: [new File([new Blob([''], { type: 'image/jpeg' })], 'x.jpg', { type: 'image/jpeg' })] })) {
    return AR.alert('這個瀏覽器不能把照片交給相簿（分享選單不支援照片）。請在 iPhone 上使用。');
  }
  const total = list.length, nBatch = Math.ceil(total / AR.ALBUM_BATCH);
  let k = 0, ready = null, closed = false, saved = 0;
  const main = h('div', { class: 'row wrap' }), info = h('p', { class: 'muted small' });
  const draw = () => {
    info.textContent = `共 ${total} 張，分 ${nBatch} 批；已存 ${saved} 張。`;
    main.replaceChildren(
      ready ? h('button', { class: 'btn primary big', onclick: share }, `💾 存第 ${k + 1}/${nBatch} 批（${ready.files.length} 張）`)
        : k >= nBatch ? h('b', { class: 'ok-text' }, `✓ ${total} 張都存好了`) : h('span', { class: 'muted' }, `準備第 ${k + 1}/${nBatch} 批…`));
  };
  const prepare = async () => {
    ready = null; draw();
    if (closed || k >= nBatch) return;
    const part = list.slice(k * AR.ALBUM_BATCH, (k + 1) * AR.ALBUM_BATCH), files = [];
    try {
      for (const [i, ph] of part.entries()) {
        const b = await AR.store.getBlob(ph.rectify ? ph.rectify.origBlobId : ph.blobId);
        if (!b) continue;
        const ext = b.type === 'image/png' ? 'png' : 'jpg';
        files.push(new File([b], `${AR.safeName(M.photoLabel(p, ph))}_${k * AR.ALBUM_BATCH + i + 1}.${ext}`, { type: b.type || 'image/jpeg' }));
      }
    } catch (e) { console.error(e); AR.alert('讀取照片失敗：' + (e.message || e.name)); return; }
    ready = { part, files };
    draw();
  };
  async function share() {
    const { part, files } = ready;
    try {
      // navigator.share 必須在按下的當下呼叫（前面不能有 await）
      await navigator.share({ files });
    } catch (e) {
      if (e.name !== 'AbortError') { console.error(e); AR.alert(`第 ${k + 1}/${nBatch} 批失敗：` + (e.message || e.name)); }
      draw(); return;
    }
    // 分享選單關閉＝使用者選了某個動作；iPhone 不會告訴網頁選的是不是「儲存影像」
    const now = AR.now();
    part.forEach((ph) => { ph.savedToAlbum = now; });
    saved += part.length; k++;
    AR.save();
    await prepare();
  }
  draw();
  const m = AR.modal('💾 存到手機相簿', h('div', null,
    h('p', { class: 'muted small', style: 'margin-top:0' }, '按下面的按鈕會叫出分享選單，請點「儲存 N 張影像」。一批最多 20 張，存完會自動準備下一批。存的是原始照片（對正前）。'),
    h('p', { class: 'warn-text small' }, '⚠ 手機若開了「iCloud 照片」，存進相簿的照片會自動上傳到個人 iCloud。'),
    info, main), { wide: true });
  const wrap = document.body.lastElementChild;
  new MutationObserver((_, obs) => { if (!wrap.isConnected) { closed = true; obs.disconnect(); (onDone || AR.render)(); } }).observe(document.body, { childList: true });
  void m;
  await prepare();
};

/** 選幾個分項（勾選框），回傳勾選的分項 id 陣列；取消回傳 null */
AR.pickSubitems = (p, title, exclude = []) => new Promise((resolve) => {
  const M = AR.model;
  const picked = new Set();
  let done = false;
  const finish = (v) => { if (done) return; done = true; m.close(); resolve(v); };
  const rows = p.timeline.filter((sid) => !exclude.includes(sid)).map((sid) => {
    const n = M.setupPhotos(p, sid).length;
    return h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: (e) => (e.target.checked ? picked.add(sid) : picked.delete(sid)) }),
      M.subLabel(p, sid), n ? h('span', { class: 'tag' }, `已有 ${n} 張`) : null);
  });
  const m = AR.modal(title, h('div', null, rows,
    h('div', { class: 'row end' },
      h('button', { class: 'btn', onclick: () => finish(null) }, '取消'),
      h('button', { class: 'btn primary', onclick: () => finish([...picked]) }, '複製'))));
  const wrap = document.body.lastElementChild;
  new MutationObserver((_, obs) => { if (!wrap.isConnected) { obs.disconnect(); finish(null); } }).observe(document.body, { childList: true });
});

/** 大圖檢視：移動、複製、備註、刪除 */
AR.photoViewer = async (p, ph, onChange) => {
  const M = AR.model;
  const url = await AR.blobUrl(ph.blobId);
  const isSetup = ph.itemId === 'setup';
  const done = () => { AR.save(); m.close(); onChange && onChange(); };
  const where = ph.itemId === 'accel'
    ? h('div', { class: 'grid2' },
      h('label', null, '哪一顆加速規', AR.select(M.accelList(p).map((a) => ({ value: a.id, label: a.name })), ph.accelId, (v) => { ph.accelId = v; done(); })),
      h('label', null, '給哪個測項', AR.select([{ value: '', label: '全部測項共用' }, ...p.tests.map((t) => ({ value: t.id, label: `只給 ${t.name}` }))], ph.testId || '', (v) => { ph.testId = v; done(); })))
    : isSetup
    ? h('label', null, '所屬分項（報告 6.1 Testing Setup）', AR.select(p.timeline.map((sid) => ({ value: sid, label: M.subLabel(p, sid) })), ph.subitemId, (v) => { ph.subitemId = v; done(); }))
    : h('div', { class: 'grid2' },
      h('label', null, '歸到清單項目', AR.select(M.items(p, ['angle', 'part', 'record', 'unsorted']).map((c) => ({ value: c.id, label: c.name })), ph.itemId, (v) => { M.forgetAlignment(p, ph); ph.itemId = v; done(); })),
      h('label', null, '歸到拍照節點', AR.select(M.sortedNodes(p).map((n) => ({ value: n.id, label: M.nodeLabel(p, n) })), ph.nodeId, (v) => { M.forgetAlignment(p, ph); ph.nodeId = v; done(); })));
  // 複製／移動到任何地方：清單項目（含同一項目的其他拍照節點、測試過程紀錄）、架設照（可勾多個分項）、加速規照
  const copyBox = () => {
    const kindOf = (x) => (x.itemId === 'setup' ? 'setup' : x.itemId === 'accel' ? 'accel' : 'item');
    const D = { kind: kindOf(ph), itemId: kindOf(ph) === 'item' ? ph.itemId : (M.items(p, ['angle'])[0] || {}).id,
      nodeId: ph.nodeId || (M.sortedNodes(p)[0] || {}).id, subs: new Set(), accelId: ph.accelId || (M.accelList(p)[0] || {}).id || '', testId: ph.testId || '' };
    const fields = h('div');
    const listItems = M.items(p, ['angle', 'part', 'record', 'unsorted']);
    const drawFields = () => fields.replaceChildren(
      D.kind === 'item' ? h('div', { class: 'grid2' },
        h('label', null, '清單項目', AR.select(listItems.map((c) => ({ value: c.id, label: c.name })), D.itemId, (v) => (D.itemId = v))),
        h('label', null, '拍照節點（時間點）', AR.select(M.sortedNodes(p).map((n) => ({ value: n.id, label: M.nodeLabel(p, n) })), D.nodeId, (v) => (D.nodeId = v))))
      : D.kind === 'setup' ? h('div', null, h('div', { class: 'muted small' }, '分項（複製可勾多個；移動只能勾一個）'),
        p.timeline.map((sid) => h('label', { class: 'check' },
          h('input', { type: 'checkbox', checked: D.subs.has(sid), onchange: (e) => (e.target.checked ? D.subs.add(sid) : D.subs.delete(sid)) }),
          M.subLabel(p, sid), ph.itemId === 'setup' && ph.subitemId === sid ? h('span', { class: 'tag' }, '目前') : null)))
      : M.accelList(p).length ? h('div', { class: 'grid2' },
        h('label', null, '哪一顆加速規', AR.select(M.accelList(p).map((a) => ({ value: a.id, label: a.name })), D.accelId, (v) => (D.accelId = v))),
        h('label', null, '給哪個測項', AR.select([{ value: '', label: '全部測項共用' }, ...p.tests.map((x) => ({ value: x.id, label: `只給 ${x.name}` }))], D.testId, (v) => (D.testId = v))))
      : h('p', { class: 'warn-text small' }, '還沒有加速規，請先到 ① 新增。'));
    /** 目的地 → 要寫進照片的欄位（每個目的地一組） */
    const targets = () => {
      const clear = { nodeId: null, subitemId: undefined, accelId: undefined, testId: undefined };
      if (D.kind === 'item') return D.itemId && D.nodeId ? [{ ...clear, itemId: D.itemId, nodeId: D.nodeId }] : [];
      if (D.kind === 'setup') return [...D.subs].map((sid) => ({ ...clear, itemId: 'setup', subitemId: sid }));
      return D.accelId ? [{ ...clear, itemId: 'accel', accelId: D.accelId, testId: D.testId }] : [];
    };
    const same = (c) => c.itemId === ph.itemId && (c.nodeId || null) === (ph.nodeId || null) && (c.subitemId || '') === (ph.subitemId || '')
      && (c.accelId || '') === (ph.accelId || '') && (c.testId || '') === (ph.testId || '');
    const copy = async () => {
      const list = targets().filter((c) => !same(c));
      if (!list.length) return AR.alert('請選一個跟目前位置不同的地方。');
      const b = AR.busy('複製中…');
      try { for (const c of list) await AR.copyPhoto(p, ph, c); }
      catch (err) { b.close(); await AR.alert('複製失敗：' + err.message); return; }
      b.close(); AR.save(); AR.toast(`已複製 ${list.length} 份`); onChange && onChange();
    };
    const move = async () => {
      const list = targets();
      if (list.length !== 1) return AR.alert(D.kind === 'setup' ? '移動只能選一個分項；要放到多個分項請用「複製」。' : '請選要移到哪裡。');
      if (same(list[0])) return AR.alert('這張照片已經在這裡了。');
      M.forgetAlignment(p, ph); delete p.regionOverrides[ph.id];
      for (const [k, v] of Object.entries(list[0])) { if (v === undefined) delete ph[k]; else ph[k] = v; }
      done(); AR.toast('已移動');
    };
    drawFields();
    return h('details', null, h('summary', null, '📋 複製／移動到其他地方（其他項目、其他時間點、架設照、加速規照）'),
      h('label', null, '放到', AR.select([
        { value: 'item', label: '清單項目（母圖、零件、測試過程紀錄、未分類）' },
        { value: 'setup', label: '架設照（報告 6.1）' },
        { value: 'accel', label: '加速規照（報告 7.1）' }], D.kind, (v) => { D.kind = v; drawFields(); })),
      fields,
      h('p', { class: 'muted small' }, '複製會另存一份照片檔，刪除其中一張不影響另一張；③ 的對齊與框微調不會跟著過去。'),
      h('div', { class: 'row end' },
        h('button', { class: 'btn small', onclick: move }, '移動'),
        h('button', { class: 'btn small primary', onclick: copy }, '複製')));
  };
  const m = AR.modal(M.photoLabel(p, ph), h('div', null,
    h('img', { class: 'big', src: url }),
    ph.w ? null : h('p', { class: 'warn-text' }, '這張照片格式無法在瀏覽器顯示（可能是 HEIC），建議手機相機改用「最相容」格式。'),
    ph.w ? h('div', { class: 'row wrap' },
      h('button', { class: 'btn', onclick: async () => { if (await AR.rectify.open(p, ph)) { done(); AR.photoViewer(p, ph, onChange); } } }, ph.rectify ? '📐 調整對正' : '📐 對正'),
      ph.rectify ? h('span', { class: 'tag ok' }, '已對正（原始照片保留）') : h('span', { class: 'muted small' }, '把機箱外框拉正成長方形；報告與 ③ 裁切會改用對正後的照片')) : null,
    where,
    copyBox(),
    h('label', null, '備註（報告中會當成照片說明，例如 L／M／R）', h('input', { value: ph.note || '', oninput: (e) => { ph.note = e.target.value; AR.save(); } })),
    h('div', { class: 'muted small' }, `拍攝/加入時間：${AR.fmtTime(ph.takenAt)}　${ph.w}×${ph.h}`),
    h('div', { class: 'row end' }, h('button', { class: 'btn danger', onclick: async () => {
      if (!await AR.confirm('刪除這張照片？')) return;
      M.forgetAlignment(p, ph);
      p.photos = p.photos.filter((x) => x !== ph);
      delete p.regionOverrides[ph.id];
      p.issues.forEach((i) => (i.refs = (i.refs || []).filter((r) => r.photoId !== ph.id)));
      await AR.store.deleteBlob(ph.blobId);
      if (ph.rectify) await AR.store.deleteBlob(ph.rectify.origBlobId);
      done();
    } }, '刪除照片'))), { wide: true });
};

AR.thumb = async (p, ph, onChange) => {
  const url = await AR.blobUrl(ph.blobId);
  return h('img', { class: 'thumb' + (ph.rectify ? ' rectified' : ''), src: url, loading: 'lazy', title: [ph.rectify ? '已對正' : '', ph.note || ''].filter(Boolean).join('｜'), onclick: async () => AR.photoViewer(p, ph, onChange) });
};

/** 某個分項的架設照（UUT 固定在震動台／衝擊台上的照片，報告 6.1） */
AR.setupPhotoModal = (p, subId) => {
  const M = AR.model;
  const box = h('div');
  const m = AR.modal(`架設照｜${M.subLabel(p, subId)}`, box, { wide: true });
  const draw = async () => {
    const list = M.setupPhotos(p, subId);
    const sources = p.timeline.filter((sid) => sid !== subId && M.setupPhotos(p, sid).length);
    box.replaceChildren(
      h('p', { class: 'muted small' }, '每個分項（每一面／每一軸）拍一張 UUT 與控制加速規的架設照，報告 6.1 Testing Setup 會自動帶入。可以多張。'),
      h('div', { class: 'thumbs' }, list.length ? await Promise.all(list.map((ph) => AR.thumb(p, ph, () => { draw(); AR.render(); })))
        : h('span', { class: 'muted small' }, '還沒有架設照。')),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn primary', onclick: async () => { const fs = await AR.pickFiles({ capture: 'environment' }); if (fs.length) { await AR.addPhotos(p, null, 'setup', fs, { subitemId: subId }); draw(); AR.render(); } } }, '📷 拍照'),
        h('button', { class: 'btn', onclick: async () => { const fs = await AR.pickFiles({ multiple: true }); if (fs.length) { await AR.addPhotos(p, null, 'setup', fs, { subitemId: subId }); draw(); AR.render(); } } }, '🖼 選照片'),
        // 架設相同的分項（例如 +X、-X）：把另一個分項的架設照整組複製過來
        sources.length ? h('button', { class: 'btn', onclick: async () => {
          const labels = sources.map((sid) => `${M.subLabel(p, sid)}（${M.setupPhotos(p, sid).length} 張）`);
          const pick = await AR.choose('從哪個分項複製架設照？（整組複製，之後可以個別刪除）', labels);
          const sid = sources[labels.indexOf(pick)];
          if (!sid) return;
          const b = AR.busy('複製中…');
          try { for (const x of M.setupPhotos(p, sid)) await AR.copyPhoto(p, x, { subitemId: subId }); }
          catch (err) { b.close(); await AR.alert('複製失敗：' + err.message); return; }
          b.close(); AR.save(); draw(); AR.render();
        } }, '📋 從其他分項複製') : null,
        AR.albumButton(p, () => M.setupPhotos(p, subId), 'btn', () => { draw(); AR.render(); }),
        h('span', { class: 'grow' }),
        h('button', { class: 'btn ghost', onclick: () => m.close() }, '完成')));
  };
  draw();
};

/** 加速規照（報告 7.1）：逐顆拍。預設拍給全部測項共用（測試開始前拍一次）；
 *  某個測項重新黏貼或位置不同時，切換成「只給」那個測項另外拍，那個測項的報告改用它，沒拍的加速規仍用共用照片。 */
AR.accelPhotoModal = (p, testId = '') => {
  const M = AR.model;
  const box = h('div');
  const m = AR.modal('📍 加速規照（報告 7.1）', box, { wide: true });
  let tid = testId;
  const redraw = () => { draw(); AR.render(); };
  const draw = async () => {
    const accs = M.accelList(p);
    const row = async (a) => {
      const own = M.accelPhotos(p, a.id, tid), shared = M.accelPhotos(p, a.id, '');
      const status = own.length ? `${own.length} 張`
        : tid ? (shared.length ? `沒拍，報告用共用照片（${shared.length} 張）` : '沒拍，共用照片也還沒拍') : '未拍';
      const add = async (opt) => { const fs = await AR.pickFiles(opt); if (fs.length) { await AR.addPhotos(p, null, 'accel', fs, { accelId: a.id, testId: tid }); redraw(); } };
      return h('div', { class: 'item' + (own.length ? ' done' : '') },
        h('div', { class: 'item-head' },
          h('b', null, (own.length ? '✅ ' : '⬜ ') + a.name, a.control ? h('span', { class: 'tag' }, '控制') : null),
          h('span', { class: 'muted small' }, status)),
        a.note ? h('div', { class: 'muted small' }, a.note) : null,
        own.length ? h('div', { class: 'thumbs' }, await Promise.all(own.map((ph) => AR.thumb(p, ph, redraw)))) : null,
        h('div', { class: 'row' },
          h('button', { class: 'btn primary', onclick: async () => add({ capture: 'environment' }) }, '📷 拍照'),
          h('button', { class: 'btn', onclick: async () => add({ multiple: true }) }, '🖼 選照片')));
    };
    box.replaceChildren(
      h('label', null, '這組照片給', AR.select([{ value: '', label: '全部測項共用（測試開始前拍）' }, ...p.tests.map((t) => ({ value: t.id, label: `只給「${t.name}」` }))], tid, (v) => { tid = v; draw(); })),
      h('p', { class: 'muted small' }, tid
        ? '這裡拍的照片只放進這個測項的報告 7.1；這裡沒拍的加速規，報告用共用照片。'
        : '共用照片會放進每個測項的報告 7.1。某個測項重新黏貼或位置不同時，上面改選「只給」那個測項再另外拍。'),
      accs.length ? h('div', null, await Promise.all(accs.map(row))) : h('p', { class: 'warn-text' }, '還沒有加速規，可以在下面直接新增，或到「① 基本資料與測項」整理清單。'),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn small', onclick: async () => { const n = await AR.prompt('加速規位置名稱（英文，例如 MB-CPU）'); if (n) { p.accels.push(M.newAccel(n)); AR.save(); redraw(); } } }, '＋ 新增加速規'),
        AR.albumButton(p, () => p.photos.filter((x) => x.itemId === 'accel'), 'btn small', redraw),
        h('span', { class: 'grow' }),
        h('button', { class: 'btn ghost', onclick: () => m.close() }, '完成')));
  };
  draw();
};

/** 「📍 加速規照」按鈕：顯示共用照片已拍幾顆 */
AR.accelButton = (p) => {
  const accs = AR.model.accelList(p);
  const done = accs.filter((a) => AR.model.accelPhotos(p, a.id, '').length).length;
  return h('button', { class: 'btn' + (accs.length && done === accs.length ? '' : ' primary'), onclick: async () => AR.accelPhotoModal(p) },
    accs.length ? `📍 加速規照 ${done}/${accs.length}` : '📍 加速規照');
};

AR.views.timeline = async (p) => {
  if (AR.state.sub.nodeId) return AR.views.node(p, AR.state.sub.nodeId);
  const M = AR.model;
  const rerender = () => { AR.save(); AR.render(); };
  const color = (t) => AR.TEST_COLORS[p.tests.indexOf(t) % AR.TEST_COLORS.length];
  const listIds = new Set(M.enabledItems(p, ['angle', 'part']).map((c) => c.id)), totalItems = listIds.size;

  const nodeCard = (n) => {
    const photos = p.photos.filter((x) => x.nodeId === n.id);
    const done = new Set(photos.map((x) => x.itemId).filter((id) => listIds.has(id))).size;   // 未分類、測試過程紀錄不算
    return h('div', { class: 'node click', onclick: async () => { AR.state.sub = { nodeId: n.id }; AR.render(); } },
      h('div', null, h('b', null, '📷 ' + M.nodeLabel(p, n))),
      h('div', { class: 'muted small' }, `${photos.length} 張照片｜清單 ${done}/${totalItems} 項已拍`),
      n.after && h('button', { class: 'btn ghost small danger', onclick: async (e) => {
        e.stopPropagation();
        if (photos.length && !await AR.confirm(`這個節點有 ${photos.length} 張照片，刪除節點會一併刪除照片。確定？`)) return;
        p.photos.filter((x) => x.nodeId === n.id).forEach((x) => M.forgetAlignment(p, x));
        p.photos = p.photos.filter((x) => x.nodeId !== n.id);
        p.nodes = p.nodes.filter((x) => x !== n);
        Object.values(p.assignments).forEach((a) => { if (a.before === n.id) delete a.before; if (a.after === n.id) delete a.after; });
        rerender();
      } }, '刪除節點'));
  };
  const move = (i, d) => { const j = i + d; if (j < 0 || j >= p.timeline.length) return; [p.timeline[i], p.timeline[j]] = [p.timeline[j], p.timeline[i]]; rerender(); };

  const rows = [];
  p.nodes.filter((n) => !n.after).forEach((n) => rows.push(nodeCard(n)));
  p.timeline.forEach((sid, i) => {
    const s = M.subitem(p, sid);
    if (!s) return;
    const v = p.verdicts[sid];
    const nSetup = M.setupPhotos(p, sid).length;
    rows.push(h('div', { class: 'step' },
      h('span', { class: 'dot', style: { background: color(s.test) } }),
      h('span', { class: 'grow' }, h('span', { class: 'muted small' }, `${i + 1}. ${s.test.name}　`), h('b', null, s.name),
        v === 'fail' ? h('span', { class: 'tag bad' }, 'Fail') : v === 'defect' ? h('span', { class: 'tag warn' }, 'Defect') : v === 'pass' ? h('span', { class: 'tag ok' }, 'Pass') : null,
        M.issuesOf(p, sid).length ? h('span', { class: 'tag bad' }, `問題 ${M.issuesOf(p, sid).length}`) : null),
      h('button', { class: 'btn small' + (nSetup ? '' : ' ghost'), title: '這個分項的架設照（報告 6.1）', onclick: async () => AR.setupPhotoModal(p, sid) }, nSetup ? `🔧 架設照 ${nSetup}` : '🔧 架設照'),
      h('button', { class: 'btn ghost small', title: '往前', onclick: async () => move(i, -1) }, '↑'),
      h('button', { class: 'btn ghost small', title: '往後', onclick: async () => move(i, 1) }, '↓')));
    const ns = M.sortedNodes(p).filter((n) => n.after === sid);
    ns.forEach((n) => rows.push(nodeCard(n)));
    if (!ns.length) rows.push(h('button', { class: 'btn addnode', onclick: async () => {
      const n = { id: AR.uid('n_'), after: sid, createdAt: AR.now() };
      p.nodes.push(n); AR.save(); AR.state.sub = { nodeId: n.id }; AR.render();
    } }, '＋ 在這裡拍一組照片'));
  });

  return h('div', { class: 'page' },
    h('section', { class: 'panel' },
      h('h2', null, '分項時間軸'),
      h('p', { class: 'muted' }, '依實際執行順序排列（可用 ↑↓ 調整）。在任何分項後面都可以拍一組照片；前一組的測試後照片就是下一個分項的測試前照片。每一組都會完整留存，供之後回頭找問題是哪個階段產生的。每個分項另有「架設照」，放進報告 6.1。'),
      p.timeline.length ? null : h('p', { class: 'warn-text' }, '還沒有測項，請到「基本資料與測項」加入。'),
      h('div', { class: 'row wrap' }, AR.accelButton(p),
        h('span', { class: 'muted small' }, M.accelList(p).length
          ? `加速規 ${M.accelList(p).length} 顆：測試開始前每顆拍一次（全部測項共用）；個別測項重新黏貼時可另外拍。`
          : '還沒有加速規清單：按左邊按鈕直接新增，或到「① 基本資料與測項」整理。')),
      h('div', { class: 'legend' }, p.tests.map((t) => h('span', null, h('span', { class: 'dot', style: { background: color(t) } }), t.name))),
      h('div', { class: 'timeline' }, rows)));
};

/** 單一拍照節點：照清單逐格拍照 */
AR.views.node = async (p, nodeId) => {
  const M = AR.model;
  const n = p.nodes.find((x) => x.id === nodeId);
  if (!n) { AR.state.sub = {}; return AR.views.timeline(p); }
  const rerender = () => AR.render();
  const ns = M.sortedNodes(p);
  const prev = ns[ns.findIndex((x) => x.id === nodeId) - 1];
  const items = M.enabledItems(p, ['angle', 'part']);
  const unsorted = M.photosOf(p, nodeId, 'unsorted');
  const done = items.filter((c) => M.photosOf(p, nodeId, c.id).length).length;
  const onlyMissing = AR.state.sub.onlyMissing;

  const itemRow = async (c) => {
    const photos = M.photosOf(p, nodeId, c.id);
    if (onlyMissing && photos.length) return null;
    const ref = c.kind !== 'record' && prev && M.photosOf(p, prev.id, c.id)[0];
    return h('div', { class: 'item' + (photos.length ? ' done' : '') },
      h('div', { class: 'item-head' },
        h('b', null, (c.kind === 'record' ? '📝 ' : photos.length ? '✅ ' : '⬜ ') + c.name),
        h('span', { class: 'muted small' }, photos.length ? `${photos.length} 張` : '未拍')),
      h('div', { class: 'thumbs' },
        ref && h('div', { class: 'refwrap', title: '上一組的照片（參考角度）' }, h('img', { class: 'thumb ref', src: await AR.blobUrl(ref.blobId) }), h('span', null, '上一組')),
        await Promise.all(photos.map((ph) => AR.thumb(p, ph, rerender)))),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', onclick: async () => { const fs = await AR.pickFiles({ capture: 'environment' }); if (fs.length) { await AR.addPhotos(p, nodeId, c.id, fs); rerender(); } } }, '📷 拍照'),
        h('button', { class: 'btn', onclick: async () => { const fs = await AR.pickFiles({ multiple: true }); if (fs.length) { await AR.addPhotos(p, nodeId, c.id, fs); rerender(); } } }, '🖼 選照片')));
  };

  return h('div', { class: 'page' },
    h('div', { class: 'row wrap sticky' },
      h('button', { class: 'btn ghost', onclick: async () => { AR.state.sub = {}; AR.render(); } }, '← 時間軸'),
      h('b', { class: 'grow' }, M.nodeLabel(p, n)),
      h('span', { class: 'tag' }, `清單 ${done}/${items.length}`)),
    h('div', { class: 'row wrap' },
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!onlyMissing, onchange: (e) => { AR.state.sub.onlyMissing = e.target.checked; rerender(); } }), '只顯示未拍'),
      h('button', { class: 'btn small', onclick: async () => { const fs = await AR.pickFiles({ multiple: true }); if (fs.length) { await AR.addPhotos(p, nodeId, 'unsorted', fs); rerender(); } } }, '整批上傳（先放未分類）'),
      h('button', { class: 'btn small', onclick: () => AR.pkg.shareInBatches(p) }, '📤 存到 OneDrive（分批分享專案檔）'),
      AR.albumButton(p, () => p.photos.filter((x) => x.nodeId === nodeId)),
      h('button', { class: 'btn small', onclick: async () => { AR.state.issueDraft = { foundNodeId: nodeId, subitemId: n.after || '' }; AR.go('project', 'issues'); } }, '⚠ 在現場記錄問題'),
      n.after ? null : AR.accelButton(p)),
    unsorted.length ? h('section', { class: 'panel' }, h('h3', null, `未分類（${unsorted.length}）`), h('p', { class: 'muted small' }, '點照片選擇要歸到哪個項目。'),
      h('div', { class: 'thumbs' }, await Promise.all(unsorted.map((ph) => AR.thumb(p, ph, rerender))))) : null,
    h('h3', null, '固定母圖角度'),
    (await Promise.all(M.enabledItems(p, ['angle']).map(itemRow))).filter(Boolean),
    h('h3', null, '零件'),
    (await Promise.all(M.enabledItems(p, ['part']).map(itemRow))).filter(Boolean),
    h('h3', null, '測試過程紀錄'),
    h('p', { class: 'muted small' }, '測試過程中想留的照片（例如現場狀況、量測畫面），拍法跟其他項目一樣，但不會放進報告。之後要放進報告，點開照片用「複製／移動」改到正式項目。'),
    (await Promise.all(M.enabledItems(p, ['record']).map((c) => (onlyMissing ? null : itemRow(c))))).filter(Boolean));
};
