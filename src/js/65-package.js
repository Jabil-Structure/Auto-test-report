/* 65-package.js — 專案檔匯出／匯入（.zip）。
 * 用途：備份、從手機帶到電腦、多人各自拍照後合併。
 * zip 內照片依「節點／清單項目」自動命名，解壓縮後就是整理好的資料夾，可直接放公司 OneDrive。 */
'use strict';

AR.pkg = (() => {
  const M = AR.model;
  const extOf = (blob) => ({ 'image/png': 'png', 'image/gif': 'gif', 'image/bmp': 'bmp' }[blob.type] || 'jpg');

  /** 瀏覽器錯誤 → 一行文字（有些錯誤只有 name 沒有 message） */
  const errText = (e) => (e && (e.name && e.message ? `${e.name}: ${e.message}` : e.message || e.name)) || String(e);

  /** 匯出失敗時，錯誤訊息帶上做到哪一步與照片量，方便判斷原因（例如手機記憶體不夠） */
  async function exportZip(p) {
    const st = { step: '開始打包', photos: 0, bytes: 0 };
    try { return await buildZip(p, st); }
    catch (e) {
      console.error(e);
      const mb = (st.bytes / 1048576).toFixed(0);
      throw new Error(`${st.step}時失敗（已讀取 ${st.photos}/${p.photos.length} 張照片，共 ${mb} MB）\n${errText(e)}`);
    }
  }

  async function buildZip(p, st) {
    const zip = new JSZip();
    const files = {};
    const nodes = M.sortedNodes(p);
    for (const [i, ph] of p.photos.entries()) {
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
    for (const r of p.responses) {
      st.step = '讀取響應圖';
      const blob = await AR.store.getBlob(r.blobId);
      if (!blob) continue;
      st.bytes += blob.size;
      const path = `響應圖/${AR.safeName(r.name || r.id)}_${r.id.slice(-4)}.${extOf(blob)}`;
      zip.file(path, blob);
      files[r.blobId] = path;
    }
    st.step = '寫入專案資料';
    zip.file('project.json', JSON.stringify({ format: 'autoreport-project', version: 1, project: p, files }, null, 1));
    st.step = '壓縮成 zip';
    return await zip.generateAsync({ type: 'blob' });
  }

  /** 按鈕用：打包後下載（how='download'）或叫出分享選單（how='share'）；失敗時跳出錯誤原因 */
  async function exportAndSave(p, how) {
    const busy = AR.busy('打包中…');
    let blob;
    try { blob = await exportZip(p); }
    catch (e) { AR.alert('匯出專案檔失敗：' + e.message); return; }
    finally { busy.close(); }
    const name = `${AR.safeName(p.name)}_專案檔.zip`;
    try { if (how === 'share') await AR.shareOrDownload(blob, name); else AR.download(blob, name); }
    catch (e) { console.error(e); AR.alert('專案檔已打包好，但存檔失敗：' + errText(e)); }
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

  return { exportZip, exportAndSave, importZip };
})();
