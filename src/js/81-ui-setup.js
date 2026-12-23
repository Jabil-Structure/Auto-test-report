/* 81-ui-setup.js — 基本資料、測項與報告文字、報告共用表格、加速規清單、拍照清單 */
'use strict';

AR.views.setup = async (p) => {
  const M = AR.model, D = AR.DEFAULTS;
  const save = () => AR.save();
  const rerender = () => { save(); AR.render(); };
  const area = (label, value, onInput, rows = 3, hint = '') => h('label', null, label,
    h('textarea', { rows, value: value || '', spellcheck: 'false', oninput: (e) => { onInput(e.target.value); save(); } }),
    hint ? h('span', { class: 'muted small' }, hint) : null);
  const TABLE_HINT = '每行一列，欄位用「|」分隔；也可以直接從 Excel 選取儲存格複製貼上。';

  const info = h('section', { class: 'panel' },
    h('h2', null, '基本資料'),
    h('p', { class: 'muted small' }, '這些欄位會填進報告封面、Summary 與各測項頁的 Project Name／Phase／Engineer 區塊。正式報告是英文，請用英文填寫。'),
    h('label', null, '測試案名稱（只在系統內顯示）', h('input', { value: p.name, oninput: (e) => { p.name = e.target.value; save(); } })),
    h('div', { class: 'grid2' }, D.infoFields.map((f) => h('label', null, f.label,
      h('input', { type: f.type || 'text', value: p.info[f.key] || '', oninput: (e) => { p.info[f.key] = e.target.value; save(); } })))));

  const testCard = (t) => h('div', { class: 'card' },
    h('div', { class: 'row wrap' },
      h('label', { class: 'grow' }, '測項名稱（報告標題，英文）', h('input', { value: t.name, oninput: (e) => { t.name = e.target.value; save(); } })),
      h('label', null, '工作表名稱', h('input', { value: t.sheet || '', maxlength: 31, style: 'width:11em', oninput: (e) => { t.sheet = e.target.value; save(); } })),
      h('button', { class: 'btn ghost small danger', onclick: async () => {
        if (!await AR.confirm(`刪除測項「${t.name}」？已拍的照片會保留。`)) return;
        M.removeTest(p, t.id); rerender();
      } }, '刪除測項')),
    h('div', { class: 'chips' }, t.subitems.map((s) => h('span', { class: 'chip', title: s.en }, `${s.name}｜${s.en}`))),
    h('details', null, h('summary', null, '報告文字與表格（英文，預設全部帶入，可刪改）'),
      area('1. Purposes（每行一條，報告會自動編號 1.1、1.2…）', t.purpose, (v) => (t.purpose = v), 3),
      h('label', null, '2.1 Specification（規範文件）', h('input', { value: t.spec || '', oninput: (e) => { t.spec = e.target.value; save(); } })),
      area('2.2 Profile 表格（第一行是標題列）', t.profile, (v) => (t.profile = v), 3, TABLE_HINT),
      h('label', null, '5.1 Summary Table 的 G Level 欄', h('input', { value: t.level || '', oninput: (e) => { t.level = e.target.value; save(); } })),
      area('3. Equipment 表格（第一行是標題列）', t.equipment, (v) => (t.equipment = v), 2, TABLE_HINT),
      area('6.2 Functional Testing Tools 表格（第一行是標題列）', t.tools, (v) => (t.tools = v), 4, TABLE_HINT),
      h('div', { class: 'row end' }, h('button', { class: 'btn small ghost', onclick: async () => {
        const lib = D.testLibrary.find((x) => x.key === t.libKey);
        if (!lib) return AR.alert('這個測項不在測項庫裡，沒有預設文字。');
        if (!await AR.confirm('把這個測項的報告文字與表格恢復成測項庫的預設內容？')) return;
        Object.assign(t, { purpose: lib.purpose, spec: lib.spec, profile: lib.profile, level: lib.level, equipment: lib.equipment, tools: lib.tools });
        rerender();
      } }, '恢復預設文字'))));

  let addKey = D.testLibrary[0].key;
  const tests = h('section', { class: 'panel' },
    h('h2', null, '測項'),
    h('p', { class: 'muted small' }, '每個測項在報告中是一個工作表。數值（G 值、PSD、時間）預設是 [ ]，請依本次規範填寫。'),
    p.tests.map(testCard),
    h('div', { class: 'row wrap' },
      AR.select(D.testLibrary.map((t) => ({ value: t.key, label: `${t.name}（${t.kind === 'vib' ? '三軸' : '六面'}）` })), addKey, (v) => (addKey = v)),
      h('button', { class: 'btn', onclick: async () => { M.addTest(p, addKey); rerender(); } }, '＋ 加入測項'),
      h('button', { class: 'btn ghost', onclick: async () => { if (await AR.confirm('依軸向重新排列時間軸？（交錯一起做的測項，同一軸的震動與衝擊放在一起）')) { M.regroupByAxis(p); rerender(); } } }, '依軸向重排時間軸')));

  const shared = h('section', { class: 'panel' },
    h('h2', null, '報告共用內容（每個測項頁都會用到）'),
    area('4.1 Detail Configuration Table（不含標題列也可以）', p.config.table, (v) => (p.config.table = v), 5,
      `欄位：${D.configHead}。${TABLE_HINT}留空時報告會留空白表格。`),
    area('4.2 Torque of screws while setup（Positions | Torque (kgf.cm)）', p.config.torque, (v) => (p.config.torque = v), 3, TABLE_HINT),
    area('8.1 Checklist 檢查項目（每行一項，「## 」開頭為分組標題）', p.checkItems, (v) => (p.checkItems = v), 8,
      '報告會依每個分項的判定填 pass；問題紀錄若指定了檢查項目，該格會標成 Defect／Fail 並附問題編號。'),
    h('div', { class: 'row end' }, h('button', { class: 'btn small ghost', onclick: async () => {
      if (!await AR.confirm('把 8.1 檢查項目恢復成預設清單？')) return;
      p.checkItems = D.checkItems; rerender();
    } }, '恢復預設檢查項目')));

  const partRow = (c) => h('div', { class: 'row' },
    h('input', { type: 'checkbox', checked: c.enabled, onchange: (e) => { c.enabled = e.target.checked; save(); } }),
    c.kind === 'angle' ? h('span', { class: 'grow' }, c.name, h('span', { class: 'muted small' }, `　${c.en || ''}`))
      : h('input', { class: 'grow', value: c.name, oninput: (e) => { c.name = e.target.value; save(); } }),
    c.kind === 'part' && h('button', { class: 'btn ghost small danger', onclick: async () => {
      const n = p.photos.filter((x) => x.itemId === c.id).length;
      if (n && !await AR.confirm(`「${c.name}」已有 ${n} 張照片，刪除項目後照片會移到「未分類」。確定？`)) return;
      p.photos.forEach((x) => { if (x.itemId === c.id) x.itemId = 'unsorted'; });
      p.checklist = p.checklist.filter((x) => x !== c); rerender();
    } }, '刪除'));

  // ---- 加速規清單（報告 7.1 每顆一列） ----
  const accs = M.accelList(p);
  const nCtl = accs.filter((a) => a.control).length;
  const accRow = (a) => {
    const n = p.photos.filter((x) => x.itemId === 'accel' && x.accelId === a.id).length;
    const rg = p.regions.find((x) => x.accelId === a.id);
    return h('div', { class: 'row wrap' },
      h('input', { class: 'grow', value: a.name, placeholder: '位置名稱（英文，例如 MB-CPU）', oninput: (e) => { a.name = e.target.value; save(); } }),
      h('input', { value: a.note || '', placeholder: '備註（例如 at DFM slot #12）', oninput: (e) => { a.note = e.target.value; save(); } }),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!a.control, onchange: (e) => { a.control = e.target.checked; rerender(); } }), '控制'),
      h('span', { class: 'muted small nowrap' }, `${n} 張照片｜${rg ? '已在 ③ 標位置' : '未標位置'}`),
      h('button', { class: 'btn ghost small danger', onclick: async () => {
        if (!await AR.confirm(`刪除加速規「${a.name}」？` + (n ? `它的 ${n} 張照片會移到「測試前」的未分類。` : ''))) return;
        const first = M.sortedNodes(p)[0];
        p.photos.forEach((x) => { if (x.itemId === 'accel' && x.accelId === a.id) { x.itemId = 'unsorted'; x.nodeId = first.id; delete x.accelId; delete x.testId; } });
        p.regions.forEach((x) => { if (x.accelId === a.id) x.accelId = ''; });
        p.responses.forEach((x) => { if (x.accelId === a.id) x.accelId = ''; });
        p.accels = p.accels.filter((x) => x !== a); rerender();
      } }, '刪除'));
  };
  const addAccel = async (control) => {
    const name = await AR.prompt(control ? '控制加速規名稱（例如 Control - Dual）' : '加速規位置名稱（英文，例如 MB-CPU）', control ? 'Control - Dual' : '');
    if (name) { p.accels.push(M.newAccel(name, { control })); rerender(); }
  };
  const accelSec = h('section', { class: 'panel' },
    h('h2', null, `加速規（${accs.length} 顆` + (nCtl ? `，其中控制 ${nCtl} 顆` : '') + '）'),
    h('p', { class: 'muted' }, '一顆一列，所有測項共用這份清單。名稱是報告 7.1 的列標題（英文位置，例如 MB-CPU、Riser cage、Chassis Front）；震動台／治具上的控制加速規勾「控制」，報告排在最後。照片在「② 時間軸與拍照」按「📍 加速規照」拍；在 ③ 把框指定給加速規，報告會在大圖上用紅色橢圓標出位置。'),
    accs.length ? accs.map(accRow) : h('p', { class: 'muted small' }, '還沒有加速規。'),
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn small', onclick: async () => addAccel(false) }, '＋ 新增加速規'),
      h('button', { class: 'btn small', onclick: async () => addAccel(true) }, '＋ 新增控制加速規')));

  const checklist = h('section', { class: 'panel' },
    h('h2', null, '拍照清單'),
    h('p', { class: 'muted' }, '取消勾選的項目不會出現在拍照畫面。每個項目都可以放多張照片。零件名稱會直接當成報告 4.3／8.3 的小標題，建議用英文；裁切框若與零件同名，會放在同一個小標題下。'),
    h('h3', null, '固定母圖角度（10 個）'),
    M.items(p, ['angle']).map(partRow),
    h('h3', null, '單獨拍攝的零件'),
    M.items(p, ['part']).map(partRow),
    h('div', { class: 'row wrap' },
      h('button', { class: 'btn small', onclick: async () => { const n = await AR.prompt('新增項目名稱（建議英文）'); if (n) { p.checklist.splice(p.checklist.findIndex((c) => c.kind === 'unsorted'), 0, { id: AR.uid('c_'), name: n, kind: 'part', enabled: true }); rerender(); } } }, '＋ 新增項目'),
      h('button', { class: 'btn small ghost', onclick: async () => {
        const name = await AR.prompt('存成機種清單，名稱：', p.info.codeName || p.info.projectName || p.name); if (!name) return;
        const lists = (await AR.store.getSetting('checklists')) || {};
        lists[name] = {
          parts: M.items(p, ['part']).map((c) => ({ name: c.name, enabled: c.enabled })),
          regions: p.regions.map((r) => ({ angleId: r.angleId, name: r.name, rect: r.rect, accelName: ((p.accels || []).find((a) => a.id === r.accelId) || {}).name || '' })),
          accels: M.accelList(p).map((a) => ({ name: a.name, note: a.note || '', control: !!a.control })),
          checkItems: p.checkItems, config: { ...p.config },
        };
        await AR.store.putSetting('checklists', lists); AR.toast('已存成機種清單（含裁切框、加速規、檢查項目、配置表）');
      } }, '存成機種清單'),
      h('button', { class: 'btn small ghost', onclick: async () => {
        const lists = (await AR.store.getSetting('checklists')) || {};
        const names = Object.keys(lists);
        if (!names.length) return AR.alert('還沒有存過機種清單。');
        const name = await AR.choose('要套用哪一份機種清單？', names); if (!name || !lists[name]) return;
        const L = lists[name];
        const have = new Set(M.items(p, ['part']).map((c) => c.name));
        L.parts.forEach((x) => { if (!have.has(x.name)) p.checklist.splice(p.checklist.findIndex((c) => c.kind === 'unsorted'), 0, { id: AR.uid('c_'), name: x.name, kind: 'part', enabled: x.enabled }); });
        const base = M.sortedNodes(p)[0].id;
        // 加速規：名稱相同的沿用，沒有的新增（舊版機種清單沒有加速規清單，用勾了加速規的框名稱）
        const accByName = (nm) => p.accels.find((a) => a.name.trim().toLowerCase() === String(nm).trim().toLowerCase());
        const wantAcc = L.accels || (L.regions || []).filter((r) => r.accel).map((r) => ({ name: r.name, note: '', control: false }));
        wantAcc.forEach((a) => { if (!accByName(a.name)) p.accels.push(M.newAccel(a.name, { note: a.note || '', control: !!a.control })); });
        (L.regions || []).forEach((r) => {
          if (p.regions.some((x) => x.angleId === r.angleId && x.name === r.name)) return;
          const accName = r.accelName || (r.accel ? r.name : '');
          const acc = accName && accByName(accName);
          p.regions.push({ angleId: r.angleId, name: r.name, rect: r.rect, id: AR.uid('r_'), baseNodeId: base, accelId: acc ? acc.id : '' });
        });
        if (L.checkItems) p.checkItems = L.checkItems;
        if (L.config) { if (!p.config.table) p.config.table = L.config.table || ''; if (!p.config.torque) p.config.torque = L.config.torque || ''; }
        rerender(); AR.toast('已套用機種清單');
      } }, '套用機種清單')));

  return h('div', { class: 'page' }, info, tests, shared, accelSec, checklist);
};
