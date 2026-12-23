/* 65-package.js — 專案檔匯出／匯入（.zip）。
 * 用途：備份、從手機帶到電腦、多人各自拍照後合併。
 * zip 內照片依「節點／清單項目」自動命名，解壓縮後就是整理好的資料夾，可直接放公司 OneDrive。 */
'use strict';

AR.pkg = (() => {
  const M = AR.model;
  const extOf = (blob) => ({ 'image/png': 'png', 'image/gif': 'gif', 'image/bmp': 'bmp' }[blob.type] || 'jpg');

  /** 瀏覽器錯誤 → 一行文字（有些錯誤只有 name 沒有 message） */
  const errText = (e) => (e && (e.name && e.message ? `${e.name}: ${e.message}` : e.message || e.name)) || String(e);

  /** 匯出失敗時，錯誤訊息帶上做到哪一步與照片量，方便判斷原因（例如手機記憶體不夠）。
   *  sel = { photos, responses }：只打包這些照片／響應圖（分批分享用）；省略＝全部。
   *  其餘資料（測項、節點、框、問題紀錄…）每包都完整帶上，所以任一包都能單獨匯入，多包匯入後合併成完整專案。 */
  async function exportZip(p, sel = null) {
    const photos = sel ? sel.photos : p.photos, responses = sel ? sel.responses : p.responses;
    const st = { step: '開始打包', photos: 0, bytes: 0 };
    try { return await buildZip(p, photos, responses, st); }
    catch (e) {
      console.error(e);
      const mb = (st.bytes / 1048576).toFixed(0);
      throw new Error(`${st.step}時失敗（已讀取 ${st.photos}/${photos.length} 張照片，共 ${mb} MB）\n${errText(e)}`);
    }
  }

  async function buildZip(p, photos, responses, st) {
    const zip = new JSZip();
    const files = {};
    const nodes = M.sortedNodes(p);
    for (const [i, ph] of photos.entries()) {
      st.step = `讀取第 ${i + 1} 張照片`;
      const blob = await AR.store.getBlob(ph.blobId);
      if (!blob) continue;
      st.photos++; st.bytes += blob.size;
      let path;
      if (ph.itemId === 'setup') {
        // 架設照：照片/架設照/{測項}_{分項}_{流水號}
        const k = M.setupPhotos(p, ph.subitemId).indexOf(ph) + 1;
        path = `照片/架設照/${AR.safeName(M.subLabel(p, ph.subitemId))}_${k}.${extOf(blob)}`;
      } else if (ph.itemId === 'accel') {
        // 加速規照：照片/加速規/{共用｜測項}/{加速規}_{流水號}
        const a = (p.accels || []).find((x) => x.id === ph.accelId), t = p.tests.find((x) => x.id === ph.testId);
        const k = M.accelPhotos(p, ph.accelId, ph.testId || '').indexOf(ph) + 1;
        path = `照片/加速規/${t ? AR.safeName(t.name) : '全部測項共用'}/${AR.safeName(a ? a.name : 'unknown')}_${k}.${extOf(blob)}`;
      } else {
        const ni = nodes.findIndex((n) => n.id === ph.nodeId) + 1;
        const n = nodes[ni - 1];
        const dir = `照片/${String(ni).padStart(2, '0')}_${AR.safeName(n ? (n.after ? M.subLabel(p, n.after) + '之後' : '測試前') : '未知節點')}`;
        const same = M.photosOf(p, ph.nodeId, ph.itemId);
        const k = same.indexOf(ph) + 1;
        path = `${dir}/${AR.safeName(M.itemName(p, ph.itemId))}_${k}.${extOf(blob)}`;
      }
      zip.file(path, blob);
      files[ph.blobId] = path;
      // 對正過的照片：原始照片放在「原始照片/」，資料夾結構與「照片/」相同
      if (ph.rectify) {
        st.step = `讀取第 ${i + 1} 張照片的原始照片`;
        const orig = await AR.store.getBlob(ph.rectify.origBlobId);
        if (orig) {
          st.bytes += orig.size;
          const op = path.replace(/^照片\//, '原始照片/').replace(/\.\w+$/, '.' + extOf(orig));
          zip.file(op, orig);
          files[ph.rectify.origBlobId] = op;
        }
      }
    }
    for (const r of responses) {
      st.step = '讀取響應圖';
      const blob = await AR.store.getBlob(r.blobId);
      if (!blob) continue;
      st.bytes += blob.size;
      const path = `響應圖/${AR.safeName(r.name || r.id)}_${r.id.slice(-4)}.${extOf(blob)}`;
      zip.file(path, blob);
      files[r.blobId] = path;
    }
    st.step = '寫入專案資料';
    const project = photos === p.photos && responses === p.responses ? p : { ...p, photos, responses };
    zip.file('project.json', JSON.stringify({ format: 'autoreport-project', version: 1, project, files }, null, 1));
    st.step = '壓縮成 zip';
    return await zip.generateAsync({ type: 'blob' });
  }

  /** 按鈕用：打包全部後下載（電腦用；手機照片多時請用分批分享）。失敗時跳出錯誤原因 */
  async function exportAndSave(p) {
    const busy = AR.busy('打包中…');
    let blob;
    try { blob = await exportZip(p); }
    catch (e) { AR.alert('匯出專案檔失敗：' + e.message); return; }
    finally { busy.close(); }
    try { AR.download(blob, `${AR.safeName(p.name)}_專案檔.zip`); }
    catch (e) { console.error(e); AR.alert('專案檔已打包好，但存檔失敗：' + errText(e)); }
  }

  /* ---------- 分批分享（手機用） ----------
   * 手機一次把全部原圖讀進記憶體打包，照片一多就會超過 iOS 給網頁的記憶體，網頁被系統直接重新載入（沒有錯誤訊息）。
   * 所以分成好幾包：每個拍照節點一包，架設照、加速規照、響應圖各一包；單包超過 BATCH_BYTES 再切開。 */
  const BATCH_BYTES = 100 * 1048576;
  const mbText = (bytes) => `${Math.max(1, Math.round(bytes / 1048576))} MB`;

  async function batches(p) {
    const sizeOf = async (id) => { const b = id ? await AR.store.getBlob(id) : null; return b ? b.size : 0; };
    const groups = new Map();
    const group = (key, label) => { if (!groups.has(key)) groups.set(key, { label, photos: [], responses: [] }); return groups.get(key); };
    M.sortedNodes(p).forEach((n) => group(n.id, M.nodeLabel(p, n)));
    group('setup', '架設照'); group('accel', '加速規照');
    for (const ph of p.photos) {
      const g = ph.itemId === 'setup' ? group('setup') : ph.itemId === 'accel' ? group('accel') : groups.get(ph.nodeId) || group('other', '其他照片');
      g.photos.push(ph);
    }
    group('resp', '響應圖').responses.push(...p.responses);
    const out = [];
    for (const g of groups.values()) {
      const items = [...g.photos.map((ph) => ({ ph })), ...g.responses.map((r) => ({ r }))];
      if (!items.length) continue;
      const parts = [];
      let cur = null;
      for (const it of items) {
        const bytes = it.ph ? (await sizeOf(it.ph.blobId)) + (it.ph.rectify ? await sizeOf(it.ph.rectify.origBlobId) : 0) : await sizeOf(it.r.blobId);
        if (!cur || (cur.count && cur.bytes + bytes > BATCH_BYTES)) parts.push(cur = { photos: [], responses: [], bytes: 0, count: 0 });
        if (it.ph) cur.photos.push(it.ph); else cur.responses.push(it.r);
        cur.bytes += bytes; cur.count++;
      }
      parts.forEach((x, k) => out.push({ ...x, label: parts.length > 1 ? `${g.label}（${k + 1}/${parts.length}）` : g.label }));
    }
    if (!out.length) out.push({ label: '專案資料（沒有照片）', photos: [], responses: [], bytes: 0, count: 0 });
    return out;
  }

  /** 每包兩個步驟：按「打包」→ 同一列變成「📤 分享」，再按一次才叫出分享選單
   *  （iOS 只允許「剛按下按鈕」時叫出分享選單，打包要時間，所以不能接在打包後面直接叫）。 */
  async function shareInBatches(p) {
    const busy = AR.busy('計算照片大小…');
    let list;
    try { list = await batches(p); }
    catch (e) { console.error(e); AR.alert('讀取照片失敗：' + errText(e)); return; }
    finally { busy.close(); }
    const total = list.length, pad = (n) => String(n).padStart(2, '0');
    let ready = null;   // 打包好、等著分享的那一包 { k, file }；一次只留一包，免得佔記憶體
    const rows = h('div');
    const draw = () => rows.replaceChildren(...list.map((b, k) => h('div', { class: 'row wrap' },
      h('span', { class: 'grow' }, `${k + 1}. ${b.label}`,
        h('span', { class: 'tag' }, `${b.count} 張・${mbText(b.bytes)}`),
        b.done ? h('span', { class: 'tag ok' }, '已分享') : null),
      ready && ready.k === k
        ? h('button', { class: 'btn primary small', onclick: () => share(k) }, '📤 分享')
        : h('button', { class: 'btn small', onclick: () => pack(k) }, b.done ? '再打包一次' : '打包'))));
    const pack = async (k) => {
      ready = null; draw();
      const b = list[k];
      const bz = AR.busy(`打包第 ${k + 1}／${total} 包…`);
      try {
        const blob = await exportZip(p, b);
        const name = `${AR.safeName(p.name)}_專案檔_${pad(k + 1)}of${pad(total)}_${AR.safeName(b.label)}.zip`;
        ready = { k, file: new File([blob], name, { type: 'application/zip' }) };
      } catch (e) { AR.alert(`第 ${k + 1} 包打包失敗：` + e.message); }
      finally { bz.close(); }
      draw();
    };
    const share = async (k) => {
      const { file } = ready;
      try {
        // navigator.share 必須在按下的當下呼叫（前面不能有 await）
        if (navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file], title: file.name });
        else AR.download(file, file.name);
        list[k].done = true; ready = null;
      } catch (e) {
        if (e.name !== 'AbortError') { console.error(e); AR.alert('分享失敗：' + errText(e)); }
      }
      draw();
    };
    draw();
    AR.modal(`分批分享專案檔（共 ${total} 包）`, h('div', null,
      h('p', { class: 'muted small' }, '手機一次打包全部照片會記憶體不夠，所以分成好幾包，一包一包處理：按「打包」，再按「📤 分享」存到 OneDrive。'
        + '電腦端用「匯入／合併專案檔」把每一包都匯入，就會合併回完整專案；每包都帶完整的測項與問題紀錄，匯入順序不拘。'),
      rows), { wide: true });
  }

  /** 匯入：同一個測試案（id 相同）會合併；否則新增 */
  async function importZip(file) {
    const zip = await JSZip.loadAsync(file);
    const meta = JSON.parse(await zip.file('project.json').async('string'));
    if (meta.format !== 'autoreport-project') throw new Error('不是 Autoreport 專案檔');
    for (const [blobId, path] of Object.entries(meta.files || {})) {
      const f = zip.file(path);
      if (!f) continue;
      const ext = path.split('.').pop();
      const type = ext === 'png' ? 'image/png' : ext === 'gif' ? 'image/gif' : 'image/jpeg';
      if (!(await AR.store.getBlob(blobId))) await AR.store.putBlob(new Blob([await f.async('arraybuffer')], { type }), blobId);
    }
    const incoming = M.migrate(meta.project);
    const local = M.migrate(await AR.store.getProject(incoming.id));
    if (local) {
      const added = M.merge(local, incoming);
      local.updatedAt = AR.now();
      await AR.store.putProject(local);
      return { project: local, merged: true, added };
    }
    await AR.store.putProject(incoming);
    return { project: incoming, merged: false, added: incoming.photos.length };
  }

  return { exportZip, exportAndSave, batches, shareInBatches, importZip };
})();
