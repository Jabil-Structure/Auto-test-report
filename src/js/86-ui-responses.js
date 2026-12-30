/* 86-ui-responses.js — 響應圖：從實驗室 Word 檔抽圖，對應到測項／分項／加速規 */
'use strict';

AR.views.responses = async (p) => {
  const rerender = () => { AR.save(); AR.render(); };
  const testOpts = [{ value: '', label: '（未指定測項）' }, ...p.tests.map((t) => ({ value: t.id, label: t.name }))];
  const M = AR.model;
  const accels = M.accelList(p);

  const importDocx = async () => {
    const files = await AR.pickFiles({ accept: '.docx', multiple: true });
    if (!files.length) return;
    const busy = AR.busy('讀取 Word 檔…');
    let n = 0; const skipped = [];
    try {
      for (const f of files) {
        const { images, skipped: sk } = await AR.docx.extractImages(f);
        skipped.push(...sk);
        // 依檔名預選測項、分項、加速規（例如 RL_sine_sweep_control.docx → 震動 Y 軸、控制加速規），選錯可以改
        const g = M.guessResponse(p, f.name);
        for (const im of images) {
          const blobId = await AR.store.putBlob(im.blob);
          let w = 0, hh = 0;
          try { ({ w, h: hh } = await AR.img.sizeOfBlob(im.blob)); } catch (e) { /* skip */ }
          p.responses.push({ id: AR.uid('rs_'), blobId, w, h: hh, name: im.name, source: f.name, testId: g.testId, subitemId: g.subitemId, accelIds: [...g.accelIds], caption: '', include: true });
          n++;
        }
      }
    } finally { busy.close(); }
    AR.toast(`抽出 ${n} 張圖片` + (skipped.length ? `，${skipped.length} 張是 EMF/WMF 格式無法顯示，請在 Word 裡另存為圖片` : ''), 5000);
    rerender();
  };

  const cards = await Promise.all(p.responses.map(async (r) => {
    const t = p.tests.find((x) => x.id === r.testId);
    const subOpts = [{ value: '', label: '（整個測項）' }, ...(t ? M.orderedSubitems(p, t).map((s) => ({ value: s.id, label: `${s.name}｜${s.en}` })) : [])];
    const ids = M.responseAccels(r);
    const sub = t && t.subitems.find((x) => x.id === r.subitemId);
    const where = {
      input: `→ 報告 6.1 Input Waveforms（${sub ? sub.en : ''}）`,
      gsensor: `→ 報告 7.2 G-sensor measurement results（${sub ? sub.en : ''}）`,
      other: '→ 報告 7.2 Other responses（沒指定分項）',
      none: '未指定測項，不會放進報告',
    }[M.responsePlace(p, r)];
    const toggle = (id, on) => {
      const set = new Set(M.responseAccels(r));
      if (on) set.add(id); else set.delete(id);
      r.accelIds = accels.map((a) => a.id).filter((x) => set.has(x));
      delete r.accelId;
      rerender();
    };
    return h('div', { class: 'card resp' + (r.include === false ? ' off' : '') },
      h('img', { src: await AR.blobUrl(r.blobId), class: 'click', onclick: async () => AR.modal(r.name, h('img', { class: 'big', src: await AR.blobUrl(r.blobId) }), { wide: true }) }),
      h('div', { class: 'muted small' }, `${r.source}｜${r.name}`),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: r.include !== false, onchange: (e) => { r.include = e.target.checked; rerender(); } }), '放進報告'),
      AR.select(testOpts, r.testId, (v) => { r.testId = v; r.subitemId = ''; rerender(); }),
      AR.select(subOpts, r.subitemId, (v) => { r.subitemId = v; rerender(); }),
      accels.length ? h('div', null, h('div', { class: 'muted small' }, '這張圖有哪些加速規（可複選）'),
        accels.map((a) => h('label', { class: 'check' },
          h('input', { type: 'checkbox', checked: ids.includes(a.id), onchange: (e) => toggle(a.id, e.target.checked) }),
          a.name, a.control ? h('span', { class: 'tag' }, '控制') : null))) : null,
      h('div', { class: 'muted small' }, where),
      h('button', { class: 'btn ghost small danger', onclick: async () => { p.responses = p.responses.filter((x) => x !== r); await AR.store.deleteBlob(r.blobId); rerender(); } }, '刪除'));
  }));

  return h('div', { class: 'page' },
    h('section', { class: 'panel' },
      h('h2', null, '響應圖'),
      h('p', { class: 'muted' }, '上傳第三方實驗室的響應 Word 檔，系統會依文件順序抽出所有圖片，並依檔名預選測項、面／軸與加速規（例如 RL_sine_sweep_control.docx → Y 軸、控制加速規），選錯可以改。只勾控制加速規（震動台／治具的 input）或沒勾加速規的圖，放進該面／軸的 6.1 Input Waveforms；勾了其他加速規的圖（一張圖可以有好幾顆），放進 7.2 G-sensor measurement results 該面／軸的小節。控制加速規要在 ① 加速規清單勾「控制」。檔案只在這台裝置處理。'),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn primary', onclick: importDocx }, '上傳響應 Word 檔（.docx）'),
        h('button', { class: 'btn', onclick: async () => {
          const fs = await AR.pickFiles({ multiple: true });
          for (const f of fs) {
            const blobId = await AR.store.putBlob(f);
            let w = 0, hh = 0;
            try { ({ w, h: hh } = await AR.img.sizeOfBlob(f)); } catch (e) { /* skip */ }
            const g = M.guessResponse(p, f.name);
            p.responses.push({ id: AR.uid('rs_'), blobId, w, h: hh, name: f.name, source: '直接上傳', testId: g.testId, subitemId: g.subitemId, accelIds: [...g.accelIds], caption: '', include: true });
          }
          if (fs.length) rerender();
        } }, '直接上傳圖片'))),
    p.responses.length ? h('div', { class: 'cards' }, cards) : h('p', { class: 'muted' }, '還沒有響應圖。'));
};
