/* 30-model.js — 資料結構與業務規則（不碰畫面）。
 *
 * Project 資料結構（存成一份 JSON；照片本體另存為 blob，以 blobId 參照）：
 * {
 *   id, name, schema, createdAt, updatedAt,
 *   info: { projectName, codeName, phase, sku, engineer, technician, approval,
 *           testDate, reportDate, revision, lab, labAddress },      // 基本資料（報告英文）
 *   groups: [{ id, name }],                                 // 測項群組：只用於時間軸依軸向交錯排列（regroupByAxis），與照片對應無關
 *   tests: [{ id, libKey, kind:'vib'|'shock', name, sheet, groupId,
 *             purpose, spec, profile, level, equipment, tools,  // 報告文字與表格（英文，可刪改）
 *             subitems: [{ id, axis, dir, name, en, short, setup }] }],
 *   timeline: [subitemId, ...],                             // 分項實際執行順序
 *   nodes: [{ id, after: subitemId|null, createdAt }],      // 拍照節點；after=null 為「測試前」
 *   checklist: [{ id, name, en?, kind:'angle'|'part'|'record'|'unsorted', enabled }],   // record＝測試過程紀錄：每個節點都可以拍，不放進報告
 *   photos: [{ id, nodeId, itemId, blobId, w, h, takenAt, by, note }],
 *            // 架設照（報告 6.1）：nodeId=null, itemId='setup', subitemId
 *            // 對正過的照片多一個 rectify：{ origBlobId, origW, origH, q, ratio, rot }，blobId/w/h 是對正後的圖（見 45-rectify.js）
 *            // 加速規照（報告 7.1）：nodeId=null, itemId='accel', accelId, testId（''＝全部測項共用；有值＝只給那個測項）
 *   accels: [{ id, name, note, control }],                  // 加速規清單：name＝報告 7.1 列標題（英文位置），control＝控制加速規（排在最後）
 *   regions: [{ id, angleId, name, rect:{x,y,w,h}, accelId, baseNodeId }],  // 母圖裁切框（比例座標 0~1）；accelId＝這個框標的是哪顆加速規（報告 7.1 紅色橢圓）
 *   regionOverrides: { [photoId]: { [regionId]: rect } },  // 個別照片微調後的框（基準照片座標）
 *   alignRefs: { [angleId]: photoId },                      // 每個角度的對齊基準照片（第一次對齊時固定下來）
 *   alignments: { [photoId]: { tx, ty, s, rot } },          // 照片對齊到基準照片的位置（見 alignedRect）
 *            // 座標系：以基準照片寬度為 1、左上角為原點（高度 = 基準照片 h/w）。
 *            // 照片寬度縮放成 s，中心放在 (0.5+tx, 高/2+ty)，再以中心順時針轉 rot 度。
 *            // 框（regions[].rect 與 regionOverrides）一律記在基準照片的比例座標上；
 *            // 沒有對齊資料的照片，比例座標直接套用（與舊版相同）。
 *   assignments: { [testId]: { before, after, include: { [key]: bool } } },  // 每個測項（報告一個工作表）各自的測試前／後照片
 *   verdicts: { [subitemId]: ''|'pass'|'defect'|'fail'|'skip' },
 *   subNotes: { [subitemId]: { func, note } },             // 報告 5.1 的功能檢查與備註
 *   issues: [{ id, no, subitemId, part, title, desc, severity, status, defectNo, checkItem,
 *              rootCause, suggestion, solution, verifyResult, foundNodeId, refs:[{photoId, regionId}] }],
 *   responses: [{ id, blobId, w, h, name, source, testId, subitemId, accelIds:[accels[].id], caption, include }],
 *            // 放報告哪裡見 responsePlace：有分項且只勾控制加速規（或沒勾）→ 6.1 Input Waveforms；有分項且勾了量測加速規 → 7.2 G-sensor measurement results
 *   checkItems: '每行一項，## 開頭為分組',                    // 報告 8.1 檢查清單（全案共用）
 *   config: { table, torque },                              // 報告 4.1、4.2（從 Excel 貼上的表格文字）
 * }
 */
'use strict';

AR.model = (() => {
  const D = AR.DEFAULTS;
  const SCHEMA = 2;

  /** 測試過程紀錄：拍照方式跟其他項目一樣，但不算進清單完成數、不放進報告（只當測試過程的紀錄） */
  const RECORD_ITEM = () => ({ id: 'record', name: '測試過程紀錄（不放進報告）', kind: 'record', enabled: true });

  function newProject(name = '新測試案') {
    const groupId = AR.uid('g_');
    return {
      id: AR.uid('p_'), name, schema: SCHEMA, createdAt: AR.now(), updatedAt: AR.now(),
      info: { revision: 'A01' }, groups: [{ id: groupId, name: '報告大項 1' }], tests: [], timeline: [],
      nodes: [{ id: AR.uid('n_'), after: null, createdAt: AR.now() }],
      checklist: [
        ...D.angles.map((a) => ({ id: a.id, name: a.name, en: a.en, kind: 'angle', enabled: true })),
        ...D.parts.map((n) => ({ id: AR.uid('c_'), name: n, kind: 'part', enabled: true })),
        RECORD_ITEM(),
        { id: 'unsorted', name: '未分類（整批上傳）', kind: 'unsorted', enabled: true },
      ],
      photos: [], accels: [], regions: [], regionOverrides: {}, alignRefs: {}, alignments: {}, assignments: {}, verdicts: {}, subNotes: {}, issues: [], responses: [],
      checkItems: D.checkItems, config: { table: '', torque: '' },
    };
  }
  const newAccel = (name, { note = '', control = false } = {}) => ({ id: AR.uid('a_'), name, note, control });

  const libOf = (key) => D.testLibrary.find((t) => t.key === key);

  function makeSubitems(kind) {
    const out = [];
    for (const [ax, def] of Object.entries(D.axes)) {
      if (kind === 'vib') out.push({ id: AR.uid('s_'), axis: ax, dir: ax, name: def.label, en: def.en, short: def.short, setup: def.setup });
      else def.faces.forEach((f) => out.push({ id: AR.uid('s_'), axis: ax, dir: f.dir, name: f.name, en: f.en, short: f.short, setup: f.short }));
    }
    return out;
  }

  function makeTest(libKey, groupId) {
    const lib = libOf(libKey) || { ...D.testLibrary[0], key: 'custom', name: 'Custom Test', sheet: 'Custom' };
    return {
      id: AR.uid('t_'), libKey: lib.key, kind: lib.kind, name: lib.name, sheet: lib.sheet, groupId,
      purpose: lib.purpose, spec: lib.spec, profile: lib.profile, level: lib.level, equipment: lib.equipment, tools: lib.tools,
      subitems: makeSubitems(lib.kind),
    };
  }

  /** 新增測項：分項接在時間軸最後（同軸放一起） */
  function addTest(p, libKey, groupId) {
    const t = makeTest(libKey, groupId || p.groups[0].id);
    p.tests.push(t);
    for (const ax of Object.keys(D.axes)) t.subitems.filter((s) => s.axis === ax).forEach((s) => p.timeline.push(s.id));
    return t;
  }

  function removeTest(p, testId) {
    const t = p.tests.find((x) => x.id === testId);
    if (!t) return;
    const ids = new Set(t.subitems.map((s) => s.id));
    p.tests = p.tests.filter((x) => x.id !== testId);
    p.timeline = p.timeline.filter((s) => !ids.has(s));
    // 掛在被刪分項後的拍照節點：保留照片，改掛到前一個分項
    p.nodes.forEach((n) => {
      if (n.after && ids.has(n.after)) n.after = p.timeline[p.timeline.length - 1] || null;
    });
    // 被刪分項的架設照：保留，移到「測試前」節點的未分類
    const first = sortedNodes(p)[0];
    p.photos.forEach((ph) => { if (ph.itemId === 'setup' && ids.has(ph.subitemId)) { ph.itemId = 'unsorted'; ph.nodeId = first.id; delete ph.subitemId; } });
    // 只給這個測項的加速規照：保留，移到「測試前」節點的未分類
    p.photos.forEach((ph) => { if (ph.itemId === 'accel' && ph.testId === testId) { ph.itemId = 'unsorted'; ph.nodeId = first.id; delete ph.accelId; delete ph.testId; } });
    p.responses.forEach((r) => { if (r.testId === testId) { r.testId = ''; r.subitemId = ''; } });
    ids.forEach((id) => { delete p.verdicts[id]; delete p.subNotes[id]; });
  }

  /** 依軸向重排：同一軸的震動與衝擊排在一起（實驗室實際作法） */
  function regroupByAxis(p) {
    const order = [];
    for (const ax of Object.keys(D.axes)) {
      for (const g of p.groups) {
        p.tests.filter((t) => t.groupId === g.id).forEach((t) =>
          t.subitems.filter((s) => s.axis === ax).forEach((s) => order.push({ s: s.id, g: p.groups.indexOf(g), ax })));
      }
    }
    order.sort((a, b) => a.g - b.g || Object.keys(D.axes).indexOf(a.ax) - Object.keys(D.axes).indexOf(b.ax));
    p.timeline = order.map((o) => o.s);
  }

  /* ---------- 第一版專案升級（schema 1 → 2） ---------- */

  /** 依中文方向字判斷實際方向（第一版的 X 是左右、Y 是前後，與公司慣例相反） */
  function dirFromName(name, kind) {
    const s = String(name || '');
    if (kind === 'vib') return /左右/.test(s) ? 'Y' : /前後/.test(s) ? 'X' : /上下/.test(s) ? 'Z' : null;
    return /（右）/.test(s) ? '+Y' : /（左）/.test(s) ? '-Y' : /（前）/.test(s) ? '+X' : /（後）/.test(s) ? '-X'
      : /（上）/.test(s) ? '+Z' : /（下）/.test(s) ? '-Z' : null;
  }
  function relabel(s, kind) {
    const ax = D.axes[s.axis];
    if (!ax) return;
    if (kind === 'vib') Object.assign(s, { dir: s.axis, name: ax.label, en: ax.en, short: ax.short, setup: ax.setup });
    else {
      const f = ax.faces.find((x) => x.dir === s.dir) || ax.faces[0];
      Object.assign(s, { dir: f.dir, name: f.name, en: f.en, short: f.short, setup: f.short });
    }
  }

  /** 把舊資料補齊成目前的結構（開啟、匯入、合併前都要呼叫；重複呼叫無害） */
  function migrate(p) {
    if (!p) return p;
    const old = (p.schema || 1) < 2;
    p.info = p.info || {};
    if (old) {
      const i = p.info;
      const mv = (from, to) => { if (i[from] && !i[to]) i[to] = i[from]; };
      mv('product', 'projectName'); mv('model', 'codeName'); mv('stage', 'phase'); mv('sampleNo', 'sku');
      if (!i.testDate && (i.startDate || i.endDate)) i.testDate = [i.startDate, i.endDate].filter(Boolean).join(' ~ ');
    }
    if (!p.info.revision) p.info.revision = 'A01';
    for (const t of p.tests || []) {
      if (old) {
        const key = D.legacyTestKeys[t.libKey] || t.libKey;
        const lib = libOf(key);
        if (lib) {
          t.libKey = key;
          // 報告改為英文：中文測項名稱換成測項庫的英文名稱（原名稱保留在 legacyName）
          if (t.name === undefined || /[\u4e00-\u9fff]/.test(t.name)) { t.legacyName = t.name; t.name = lib.name; }
        }
        if (t.text) { t.legacyText = t.text; delete t.text; }
        for (const s of t.subitems) {
          const d = dirFromName(s.name, t.kind);
          if (d) { s.axis = d.replace(/[+-]/, ''); s.dir = d; }
        }
      }
      const lib = libOf(t.libKey) || D.testLibrary.find((x) => x.kind === t.kind) || D.testLibrary[0];
      for (const k of ['sheet', 'purpose', 'spec', 'profile', 'level', 'equipment', 'tools']) if (t[k] === undefined) t[k] = lib[k];
      for (const s of t.subitems) if (old || !s.en) relabel(s, t.kind);
    }
    if (p.checklist && !p.checklist.some((c) => c.id === 'record')) {
      const ui = p.checklist.findIndex((c) => c.kind === 'unsorted');
      p.checklist.splice(ui >= 0 ? ui : p.checklist.length, 0, RECORD_ITEM());
    }
    for (const c of p.checklist || []) if (c.kind === 'angle' && !c.en) c.en = (D.angles.find((a) => a.id === c.id) || {}).en || c.name;
    for (const iss of p.issues || []) {
      for (const k of ['status', 'defectNo', 'checkItem', 'rootCause', 'suggestion', 'solution', 'verifyResult']) if (iss[k] === undefined) iss[k] = '';
      iss.refs = iss.refs || [];
    }
    // 加速規清單：舊資料只有勾了「加速規」的裁切框，每個框轉成一顆加速規（id 由框的 id 推得，兩台裝置各自升級後合併不會重複）
    p.accels = p.accels || [];
    for (const r of p.regions || []) {
      if (r.accel && !r.accelId) {
        const id = 'a_' + r.id;
        if (!p.accels.some((a) => a.id === id)) p.accels.push({ id, name: r.name, note: '', control: false });
        r.accelId = id;
      }
      delete r.accel;
      if (r.accelId === undefined) r.accelId = '';
    }
    for (const r of p.responses || []) {
      if (r.accelId === undefined) r.accelId = '';
      if (r.accelId && !p.accels.some((a) => a.id === r.accelId)) {   // 舊資料的 accelId 是裁切框 id
        const rg = (p.regions || []).find((x) => x.id === r.accelId);
        r.accelId = rg ? rg.accelId : '';
      }
      // 一張響應圖可以有好幾顆加速規（同一張圖畫了好幾條線）：accelId → accelIds
      if (!Array.isArray(r.accelIds)) r.accelIds = r.accelId ? [r.accelId] : [];
      delete r.accelId;
      r.accelIds = r.accelIds.filter((id, k, all) => p.accels.some((a) => a.id === id) && all.indexOf(id) === k);
    }
    p.subNotes = p.subNotes || {};
    p.alignRefs = p.alignRefs || {};
    p.alignments = p.alignments || {};
    if (p.checkItems === undefined) p.checkItems = D.checkItems;
    p.config = p.config || { table: '', torque: '' };
    // 測試前／後照片改成每個測項各自一組：舊資料存在報告大項（group id）底下，複製給大項裡的每個測項
    p.assignments = p.assignments || {};
    for (const g of p.groups || []) {
      const ga = p.assignments[g.id];
      if (!ga) continue;
      for (const t of (p.tests || []).filter((x) => x.groupId === g.id)) if (!p.assignments[t.id]) p.assignments[t.id] = AR.clone(ga);
      delete p.assignments[g.id];
    }
    p.schema = SCHEMA;
    return p;
  }

  /* ---------- 查詢 ---------- */

  const allSubitems = (p) => p.tests.flatMap((t) => t.subitems.map((s) => ({ ...s, test: t })));
  const subitem = (p, id) => allSubitems(p).find((s) => s.id === id);
  const testOf = (p, subId) => p.tests.find((t) => t.subitems.some((s) => s.id === subId));
  const subLabel = (p, id) => { const s = subitem(p, id); return s ? `${s.test.name}｜${s.name}` : '（已刪除的分項）'; };
  /** 測項的分項，依時間軸順序 */
  const orderedSubitems = (p, t) => [...t.subitems].sort((a, b) => p.timeline.indexOf(a.id) - p.timeline.indexOf(b.id));

  /** 拍照節點在時間軸的位置：-1 = 測試前 */
  const nodePos = (p, n) => (n.after ? p.timeline.indexOf(n.after) : -1);
  const sortedNodes = (p) => [...p.nodes].sort((a, b) => nodePos(p, a) - nodePos(p, b) || a.createdAt.localeCompare(b.createdAt));
  const nodeIndex = (p, nodeId) => sortedNodes(p).findIndex((n) => n.id === nodeId);
  const nodeLabel = (p, n) => {
    if (typeof n === 'string') n = p.nodes.find((x) => x.id === n);
    if (!n) return '（無）';
    const i = nodeIndex(p, n.id) + 1;
    return n.after ? `#${i} ${subLabel(p, n.after)} 之後` : `#${i} 測試前（初始）`;
  };
  /** 報告用（英文）節點名稱 */
  const nodeLabelEn = (p, n) => {
    if (typeof n === 'string') n = p.nodes.find((x) => x.id === n);
    if (!n) return '';
    if (!n.after) return 'Pre-test';
    const s = subitem(p, n.after);
    return s ? `After ${s.test.name} - ${s.short}` : 'After (deleted sub-item)';
  };

  const items = (p, kinds = ['angle', 'part']) => p.checklist.filter((c) => kinds.includes(c.kind));
  const enabledItems = (p, kinds) => items(p, kinds).filter((c) => c.enabled);
  const itemName = (p, id) => (p.checklist.find((c) => c.id === id) || {}).name || (id === 'setup' ? '架設照' : id === 'accel' ? '加速規照' : '（已刪除）');
  /** 報告用名稱：角度用英文名稱，其他用清單名稱 */
  const itemNameEn = (p, id) => { const c = p.checklist.find((x) => x.id === id); return c ? (c.en || c.name) : ''; };

  const photosOf = (p, nodeId, itemId) => p.photos.filter((ph) => ph.nodeId === nodeId && ph.itemId === itemId);
  const primaryPhoto = (p, nodeId, angleId) => photosOf(p, nodeId, angleId)[0] || null;
  const setupPhotos = (p, subId) => p.photos.filter((ph) => ph.itemId === 'setup' && ph.subitemId === subId);

  /* ---------- 加速規 ---------- */

  /** 加速規清單（報告 7.1 順序）：量測用的在前、控制加速規在後，其餘維持新增順序 */
  const accelList = (p) => [...(p.accels || []).filter((a) => !a.control), ...(p.accels || []).filter((a) => a.control)];
  /** 某顆加速規的照片。testId=''：全部測項共用的；有值：只給那個測項的 */
  const accelPhotos = (p, accelId, testId = '') => p.photos.filter((ph) => ph.itemId === 'accel' && ph.accelId === accelId && (ph.testId || '') === (testId || ''));
  /** 報告某個測項要用的加速規照片：這個測項另外拍了就用它的，沒拍用共用的 */
  const accelPhotosFor = (p, accelId, testId) => { const own = accelPhotos(p, accelId, testId); return own.length ? own : accelPhotos(p, accelId, ''); };
  /* ---------- 響應圖 ---------- */
  /** 響應圖勾了哪些加速規（舊資料只有 accelId 也能用） */
  const responseAccels = (r) => (Array.isArray(r.accelIds) ? r.accelIds : r.accelId ? [r.accelId] : []);
  /** 響應圖放報告哪裡：
   *  input  ＝ 6.1 Input Waveforms（有分項，只勾控制加速規或沒勾）
   *  gsensor＝ 7.2 G-sensor measurement results 該分項的小節（有分項，勾了量測加速規）
   *  other  ＝ 7.2 最後的 Other responses（有測項、沒分項）
   *  none   ＝ 未指定測項，不放進報告 */
  const responsePlace = (p, r) => {
    if (!r.testId) return 'none';
    const measure = responseAccels(r).filter((id) => { const a = (p.accels || []).find((x) => x.id === id); return a && !a.control; });
    if (!r.subitemId) return 'other';
    return measure.length ? 'gsensor' : 'input';
  };
  /** 依檔名猜：測項（shock／vib 字樣）、分項（FR、RL、TB、Top、Bottom…）、加速規（檔名有 control＝控制加速規，否則＝全部量測加速規） */
  function guessResponse(p, fileName) {
    const nm = String(fileName || '').toLowerCase().replace(/\.[a-z0-9]+$/, '');
    const tok = nm.split(/[^a-z0-9]+/).filter(Boolean);
    const has = (...w) => w.some((x) => tok.includes(x));
    const isShock = /shock|衝擊|half/.test(nm), isVib = /vib|震動|振動|sweep|random|psd|sine/.test(nm) && !isShock;
    const t = p.tests.find((x) => (isShock && x.kind === 'shock') || (isVib && x.kind === 'vib'));
    const out = { testId: t ? t.id : '', subitemId: '', accelIds: [] };
    if (t) {
      let dir = '';
      if (t.kind === 'vib') dir = has('fr', 'rf', 'front', 'rear', 'x') ? 'X' : has('lr', 'rl', 'left', 'right', 'y') ? 'Y' : has('tb', 'bt', 'top', 'bottom', 'z') ? 'Z' : '';
      else dir = has('top') ? '+Z' : has('bottom', 'bot') ? '-Z' : has('front') ? '+X' : has('rear', 'back') ? '-X' : has('right') ? '+Y' : has('left') ? '-Y' : '';
      const s = dir && t.subitems.find((x) => x.dir === dir);
      if (s) out.subitemId = s.id;
    }
    const ctrl = /control|ctrl/.test(nm);
    out.accelIds = (p.accels || []).filter((a) => !!a.control === ctrl).map((a) => a.id);
    return out;
  }

  /** 照片的中文說明（照片檢視、對正畫面的標題） */
  const photoLabel = (p, ph) => {
    if (ph.itemId === 'setup') return `架設照｜${subLabel(p, ph.subitemId)}`;
    if (ph.itemId === 'accel') {
      const a = (p.accels || []).find((x) => x.id === ph.accelId), t = p.tests.find((x) => x.id === ph.testId);
      return `加速規照｜${a ? a.name : '（已刪除的加速規）'}｜${t ? '只給 ' + t.name : '全部測項共用'}`;
    }
    return `${itemName(p, ph.itemId)}｜${nodeLabel(p, ph.nodeId)}`;
  };

  /* ---------- 對齊（同角度照片對齊到基準照片） ---------- */

  /** 這個角度的基準照片：已固定的優先，否則用最早節點的第一張。沒有尺寸（例如 HEIC）的照片不能當基準。 */
  function alignRef(p, angleId) {
    const pinned = p.alignRefs && p.photos.find((ph) => ph.id === p.alignRefs[angleId]);
    if (pinned) return pinned;
    for (const n of sortedNodes(p)) { const ph = primaryPhoto(p, n.id, angleId); if (ph) return ph.w && ph.h ? ph : null; }
    return null;
  }
  /** 照片的對齊資料；基準照片本身、或沒有基準時回傳 null */
  function alignmentOf(p, ph) {
    const al = ph && p.alignments && p.alignments[ph.id];
    if (!al || !ph.w || !ph.h) return null;
    const ref = alignRef(p, ph.itemId);
    return ref && ref.id !== ph.id ? al : null;
  }
  /** 基準照片比例座標上的框 → 這張照片上的框 { x, y, w, h, rot }。
   *  x/y/w/h 是框還沒旋轉時、以框中心為準的比例座標；rot 是框在照片像素座標裡的旋轉角度（度，順時針）。 */
  function alignedRect(p, ph, rect) {
    const al = alignmentOf(p, ph);
    if (!al) return rect;
    const ref = alignRef(p, ph.itemId);
    const ar = ref.h / ref.w, ap = ph.h / ph.w, t = (al.rot || 0) * Math.PI / 180;
    const du = rect.x + rect.w / 2 - (0.5 + al.tx), dv = (rect.y + rect.h / 2) * ar - (ar / 2 + al.ty);
    const lx = (du * Math.cos(t) + dv * Math.sin(t)) / al.s;
    const ly = (-du * Math.sin(t) + dv * Math.cos(t)) / al.s;
    const w = rect.w / al.s, hgt = (rect.h * ar) / (al.s * ap);
    const cx = lx + 0.5, cy = ly / ap + 0.5;
    return { x: cx - w / 2, y: cy - hgt / 2, w, h: hgt, rot: -(al.rot || 0) };
  }
  /** 照片被刪除、或改歸到別的角度／節點時呼叫：清掉它的對齊；它若是基準照片，該角度所有對齊一起清掉 */
  function forgetAlignment(p, ph, angleId = ph.itemId) {
    if (!p.alignments) return;
    delete p.alignments[ph.id];
    if (p.alignRefs && p.alignRefs[angleId] === ph.id) {
      delete p.alignRefs[angleId];
      p.photos.filter((x) => x.itemId === angleId).forEach((x) => delete p.alignments[x.id]);
    }
  }

  /** 某個框在基準照片座標上的位置：這張照片有微調用微調，沒有就用母框（③ 框選裁切畫面用這個） */
  const regionRefRect = (p, region, photoId) =>
    (p.regionOverrides[photoId] && p.regionOverrides[photoId][region.id]) || region.rect;
  /** 某張照片上某個框的實際位置（已套用對齊；裁切、縮圖、報告都用這個） */
  const regionRect = (p, region, photoId) => {
    const r = regionRefRect(p, region, photoId);
    const ph = p.alignments && p.alignments[photoId] && p.photos.find((x) => x.id === photoId);
    return ph ? alignedRect(p, ph, r) : r;
  };
  const isOverridden = (p, region, photoId) => !!(p.regionOverrides[photoId] && p.regionOverrides[photoId][region.id]);

  /** 測項建議的測試前／後節點：
   *  測試前＝最一開始的測試前節點；
   *  測試後＝這個測項有問題紀錄時，最早發生問題的分項做完後的第一個節點（issueId 記下依據的問題）；
   *          沒有問題時，時間軸上全部分項做完後的第一個節點 */
  function suggestAssignment(p, testId) {
    if (!p.timeline.length) return { before: null, after: null, issueId: null };
    const ns = sortedNodes(p);
    const before = [...ns].reverse().find((n) => nodePos(p, n) < 0);
    const t = p.tests.find((x) => x.id === testId);
    const subIds = new Set(t ? t.subitems.map((s) => s.id) : []);
    const at = (i) => p.timeline.indexOf(i.subitemId);
    const issue = p.issues.filter((i) => subIds.has(i.subitemId) && at(i) >= 0)
      .sort((x, y) => at(x) - at(y) || (x.no || 0) - (y.no || 0))[0] || null;
    const from = issue ? at(issue) : p.timeline.length - 1;
    const after = ns.find((n) => nodePos(p, n) >= from);
    return { before: before ? before.id : null, after: after ? after.id : null, issueId: issue ? issue.id : null };
  }

  function assignment(p, testId) {
    const sug = suggestAssignment(p, testId);
    const a = p.assignments[testId] || {};
    return {
      before: a.before !== undefined ? a.before : sug.before,
      after: a.after !== undefined ? a.after : sug.after,
      include: a.include || {},
      suggested: sug,
    };
  }

  /** 對應不合理時的提醒（只提醒，不阻止） */
  function assignmentWarnings(p, testId) {
    const w = [];
    const a = assignment(p, testId);
    const tests = p.tests.filter((t) => t.id === testId);
    if (!tests.length) return ['找不到這個測項。'];
    if (!a.before) w.push('尚未指定測試前照片。');
    if (!a.after) w.push(a.suggested.issueId ? '尚未指定測試後照片（發生問題後還沒有拍一組照片）。' : '尚未指定測試後照片（全部測項做完後還沒有拍一組照片）。');
    if (a.before && a.after) {
      const pb = nodePos(p, p.nodes.find((n) => n.id === a.before) || {});
      const pa = nodePos(p, p.nodes.find((n) => n.id === a.after) || {});
      if (pa <= pb) w.push('測試後節點不晚於測試前節點，請確認。');
      const subIdx = tests.flatMap((t) => t.subitems).map((s) => p.timeline.indexOf(s.id));
      // 依問題建議的測試後照片本來就在測項做完前，不提醒
      const byIssue = a.suggested.issueId && a.after === a.suggested.after;
      if (!byIssue && pa < Math.max(...subIdx)) w.push('測試後照片之後還有這個測項的分項，照片可能不是這個測項全部做完後拍的。');
      if (pb >= Math.min(...subIdx)) w.push('測試前照片是在這個測項的第一個分項之後拍的。');
    }
    if (a.before && a.after) {
      const missing = enabledItems(p, ['angle']).filter((c) => !photosOf(p, a.before, c.id).length || !photosOf(p, a.after, c.id).length);
      if (missing.length) w.push(`有 ${missing.length} 個母圖角度缺少測試前或測試後照片：${missing.map((m) => m.name).join('、')}`);
    }
    const noSetup = tests.flatMap((t) => t.subitems).filter((s) => !setupPhotos(p, s.id).length);
    if (noSetup.length) w.push(`有 ${noSetup.length} 個分項沒有架設照（報告 6.1 Testing Setup 會空白）。`);
    return w;
  }

  /* ---------- 判定 ---------- */

  const issuesOf = (p, subId) => p.issues.filter((i) => i.subitemId === subId);
  const verdictWarning = (p, subId) => {
    const v = p.verdicts[subId];
    if ((v === 'fail' || v === 'defect') && !issuesOf(p, subId).length) return '判定有問題，但還沒有連結問題紀錄。';
    if (v === 'pass' && issuesOf(p, subId).length) return '判定無問題，但有問題紀錄掛在這個分項。';
    return '';
  };
  const verdictEn = (v) => (D.verdicts.find((x) => x.value === v) || {}).en || '';

  /** 測項整體結果：fail > defect > pass；有分項未判定時回傳 ''（進行中） */
  function testStatus(p, t) {
    const vs = t.subitems.map((s) => p.verdicts[s.id] || '');
    if (vs.includes('fail')) return 'fail';
    if (vs.includes('defect')) return 'defect';
    if (vs.length && vs.every((v) => v)) return 'pass';
    return '';
  }
  const testProgress = (p, t) => (t.subitems.length ? t.subitems.filter((s) => p.verdicts[s.id]).length / t.subitems.length : 0);

  const renumberIssues = (p) => p.issues.forEach((i, k) => (i.no = k + 1));
  const issueTag = (i) => '#' + String(i.no).padStart(2, '0');

  /* ---------- 表格文字 ---------- */

  /** 「每行一列，欄位用 | 或 Tab 分隔」→ 二維陣列（略過空行） */
  const parseTable = (text) => String(text || '').split(/\r?\n/).filter((l) => l.trim())
    .map((l) => (l.includes('\t') ? l.split('\t') : l.split('|')).map((c) => c.trim()));
  /** 檢查清單文字 → [{ name, group }]（## 開頭為分組標題） */
  const parseCheckItems = (text) => String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    .map((l) => (l.startsWith('##') ? { name: l.replace(/^#+\s*/, ''), group: true } : { name: l, group: false }));

  /** 某個項目在各時間點的照片（回顧用）。target: {itemId} 或 {regionId} */
  function history(p, target) {
    return sortedNodes(p).map((n) => {
      if (target.regionId) {
        const r = p.regions.find((x) => x.id === target.regionId);
        const ph = r && primaryPhoto(p, n.id, r.angleId);
        return { node: n, shots: ph ? [{ photo: ph, rect: regionRect(p, r, ph.id) }] : [] };
      }
      return { node: n, shots: photosOf(p, n.id, target.itemId).map((ph) => ({ photo: ph, rect: null })) };
    });
  }

  /** 合併另一份專案（多人各自拍照後合併）：以 id 聯集，不覆蓋本機已有的資料 */
  function merge(local, incoming) {
    migrate(local); migrate(incoming);
    const unionBy = (a, b, key = 'id') => { const ids = new Set(a.map((x) => x[key])); b.forEach((x) => { if (!ids.has(x[key])) a.push(x); }); };
    const before = local.photos.length;
    unionBy(local.nodes, incoming.nodes);
    unionBy(local.checklist, incoming.checklist);
    unionBy(local.photos, incoming.photos);
    unionBy(local.regions, incoming.regions);
    unionBy(local.issues, incoming.issues);
    unionBy(local.responses, incoming.responses);
    unionBy(local.accels, incoming.accels);
    for (const [ph, ov] of Object.entries(incoming.regionOverrides || {})) local.regionOverrides[ph] = { ...ov, ...(local.regionOverrides[ph] || {}) };
    // 對齊：同一個角度的基準照片相同（或本機還沒有基準）才收對方的對齊資料，本機已有的不覆蓋
    for (const [angleId, refId] of Object.entries(incoming.alignRefs || {})) {
      if (local.alignRefs[angleId] && local.alignRefs[angleId] !== refId) continue;
      local.alignRefs[angleId] = refId;
      for (const ph of local.photos.filter((x) => x.itemId === angleId)) {
        const al = incoming.alignments[ph.id];
        if (al && !local.alignments[ph.id]) local.alignments[ph.id] = al;
      }
    }
    for (const [s, v] of Object.entries(incoming.verdicts || {})) if (!local.verdicts[s]) local.verdicts[s] = v;
    for (const [s, v] of Object.entries(incoming.subNotes || {})) if (!local.subNotes[s]) local.subNotes[s] = v;
    for (const [k, v] of Object.entries(incoming.info || {})) if (!local.info[k]) local.info[k] = v;
    renumberIssues(local);
    return local.photos.length - before;
  }

  return {
    SCHEMA, newProject, makeTest, addTest, removeTest, regroupByAxis, migrate, allSubitems, subitem, testOf, subLabel,
    orderedSubitems, nodePos, sortedNodes, nodeIndex, nodeLabel, nodeLabelEn, items, enabledItems, itemName, itemNameEn,
    photosOf, primaryPhoto, setupPhotos, regionRect, regionRefRect, isOverridden, alignRef, alignmentOf, alignedRect, forgetAlignment,
    suggestAssignment, assignment, assignmentWarnings,
    issuesOf, verdictWarning, verdictEn, testStatus, testProgress, renumberIssues, issueTag, parseTable, parseCheckItems,
    history, merge, newAccel, accelList, accelPhotos, accelPhotosFor, photoLabel, responseAccels, responsePlace, guessResponse,
  };
})();
