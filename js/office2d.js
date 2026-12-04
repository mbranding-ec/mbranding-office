/* AI 办公室 · 2D 动态版 —— 纯静态 canvas，无外部依赖
 * 角色：Ninja Adventure (CC0)  家具：Kenney Roguelike Indoors (CC0) + 2dPig Pixel Office (CC0)
 * 状态来自 status.json（仅在 CEO 说「更新办公室」时手动更新；公开页面只含通用描述） */
(() => {
'use strict';
const T = 16;                       // 1 tile = 16 texels
const CHAR = 20;                    // draw sprites slightly larger than furniture
const SPEED = 42;                   // texels / second
const CHAR_POOL = ['Princess','Boy','Woman','Cavegirl','Villager','EggGirl','Cavegirl2','Hunter',
  'Village6','Inspector','Villager4','Villager3','Villager2','OldMan','Child','Monk','ManGreen',
  'FighterRed','Samurai','OldWoman','Villager5','Master','EggBoy'];
const BOSS_SPRITE = 'Noble';
const STATUS = {
  '在做':     { color: '#3fbf6f', glyph: '⌨', label: '工作中' },
  '工作中':   { color: '#3fbf6f', glyph: '⌨', label: '工作中' },
  '空闲':     { color: '#3fbf6f', glyph: '○', label: '空闲' },
  '等待批准': { color: '#f2a93b', glyph: '!', label: '等待批准' },
  '开会中':   { color: '#8b6cc9', glyph: '会', label: '开会中' },
  '休息中':   { color: '#6b8aa0', glyph: 'Ⅱ', label: '超过 3 天未活动' },
  '暂停':     { color: '#6b8aa0', glyph: 'Ⅱ', label: '超过 3 天未活动' }, // 旧值兼容
};
const statusOf = s => STATUS[s] || { color: '#7aa7ff', glyph: '·', label: s || '未知' };
const isResting = s => s === '休息中' || s === '暂停';
const isWorking = s => s === '在做' || s === '工作中';
const isFree = s => s === '空闲';
const isMeeting = s => s === '开会中';
const isAway = s => isResting(s) || isMeeting(s);
const isRoaming = s => isResting(s) || isFree(s);
const REST_ZONES = ['fun', 'dining', 'tea', 'lounge'];
const ROAM_ZONES = ['shared', 'fun', 'dining', 'tea', 'lounge']; // 空闲的人可去共享区 / 娱乐区 / 餐厅 / 茶水间 / 休息室
const ZONE_CN = { meet: '会议室', fun: '娱乐区', dining: '餐厅', tea: '茶水间', lounge: '休息室', shared: '共享协作区' };
// 会议横幅以 status.json 的 meeting_title 为准（窄屏短横幅也用它）；下面两个只是兜底
let MEET_TITLE = '会议：怎样让每个部门更独立、更出色地完成工作、成长成独当一面';
let MEET_TITLE_SHORT = '会议：部门成长';
function applyMeetingTitle(data) {
  const s = data && typeof data.meeting_title === 'string' ? data.meeting_title.trim() : '';
  if (!s) return;
  MEET_TITLE = s;
  MEET_TITLE_SHORT = s;
}
const MEET_NOTE = '部门成长会议';
const MEET_MIN = 5;   // 历史下限；现在除阿印外所有闲置人员都进会议室
const STAY_AREAS = ['film', 'mkt', 'rd', 'design', 'client', 'miya', 'cfin'];   // 每个办公区至少 1 人留守
const AREA_NAME = { boss: '老板办公室', miya: 'Miya 办公室', film: '影视内容部', mkt: '营销 · 社媒 · 销售', rd: '研发部 R&D', design: '设计 · 印刷 · 音乐', client: '客户 · 客服', cfin: '财务办公室' };
const ROSTER_GROUPS = [
  { name: '管理区 · 老板办公室 + Miya 办公室', areas: ['boss', 'miya'] },
  { name: '影视内容部', areas: ['film'] }, { name: '营销 · 社媒 · 销售', areas: ['mkt'] }, { name: '研发部 R&D', areas: ['rd'] },
  { name: '设计 · 印刷 · 音乐', areas: ['design'] }, { name: '客户 · 客服', areas: ['client'] }, { name: '财务办公室', areas: ['cfin'] },
];

// ---------- deterministic noise ----------
const hash = (x, y, s = 0) => { let h = (x * 374761393 + y * 668265263 + s * 2147483647) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967295; };
const rand = (a, b) => a + Math.random() * (b - a);
const pick = arr => arr[Math.floor(Math.random() * arr.length)];

// ---------- images ----------
const IMG = {};
function loadImg(key, src) {
  return new Promise(res => { const im = new Image(); im.onload = () => { IMG[key] = im; res(im); }; im.onerror = () => { console.warn('missing', src); res(null); }; im.src = src; });
}

// ---------- data ----------
async function loadData() {
  try {
    if (location.protocol === 'file:') throw new Error('file');
    const r = await fetch('status.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    const j = await r.json(); j._source = 'status.json'; return j;
  } catch (e) {
    const j = JSON.parse(document.getElementById('status-fallback').textContent); j._source = '离线占位（无法读取 status.json）'; return j;
  }
}

// ======================================================================
//  MAP GENERATION — 由部门数量生成工位，整层连通
// ======================================================================
// 部门分组：按 status.json 里的 dept 归到工位分区（也可在条目里加可选字段 "zone": "film|mkt|client|rd|design" 覆盖）
const GROUPS = [
  { key: 'film',   name: '影视内容部',     color: '#e0645c', depts: ['短剧', '客户视频', '剪辑', '剧本', '课程'],
    slot: { x0: 21, y0: 11, x1: 34, y1: 18, cols: 3, rows: 2 } },
  { key: 'mkt',    name: '营销 · 社媒 · 销售', color: '#f0a23b', depts: ['社媒', '营销', '销售'],
    slot: { x0: 35, y0: 2,  x1: 49, y1: 6,  cols: 3, rows: 1 } },
  { key: 'rd',     name: '研发部 R&D',     color: '#7c6be0', depts: ['R&D', '研发'],
    slot: { x0: 51, y0: 2,  x1: 62, y1: 6,  cols: 3, rows: 1 } },
  { key: 'design', name: '设计 · 印刷 · 音乐', color: '#3fbf8f', depts: ['品牌设计', '印刷', '音乐'],
    slot: { x0: 36, y0: 11, x1: 49, y1: 14, cols: 3, rows: 1 } },
  { key: 'client', name: '客户 · 客服',    color: '#4aa3df', depts: ['客户对接', '客服'],
    slot: { x0: 51, y0: 11, x1: 62, y1: 14, cols: 3, rows: 1 } },
];
// 独立办公室（按 dept 或可选字段 "office": "miya|cfin" 识别）
const OFFICES = [
  { key: 'miya', dept: '超级助理', name: 'Miya · 超级助理办公室', short: 'Miya 办公室', floor: 'lilac',
    x0: 21, y0: 2, x1: 26, y1: 6, door: [23, 24], desk: [23, 3] },
  { key: 'cfin', dept: '财务',     name: 'C · 财务办公室',       short: '财务办公室',  floor: 'mintCarpet',
    x0: 28, y0: 2, x1: 33, y1: 6, door: [30, 31], desk: [30, 3] },
];
const SHARED = { x0: 36, y0: 16, x1: 62, y1: 21 };

function buildMap(entries) {
  const n = entries.length;
  // 16:9 整层（64×36 格 × 16px = 1024×576）。茶水间/休息室在下排；上排：老板办公室 + 会议室 + 按部门分区的工位区。
  const W = 64, H = 36;
  const PX = 4;
  const WX = 18, WY = 2;
  const workH = 20;
  const CY = WY + workH;            // 22：上排与走廊之间的墙
  const BY = CY + 4;                // 26：下排房间（门在 BY-1，紧贴走廊）
  const BH = 9;
  const bh = Math.ceil((workH - 1) / 2);
  const grid = [];
  for (let y = 0; y < H; y++) { grid.push(new Array(W).fill('#')); }
  const fill = (x0, y0, x1, y1, z) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) grid[y][x] = z; };
  const rooms = {
    boss:    { x0: 1, y0: WY, x1: WX - 2, y1: WY + bh - 1, name: '老板办公室 · Elvin（CEO）', short: '老板办公室', floor: 'walnut' },
    meet:    { x0: 1, y0: WY + bh + 1, x1: WX - 2, y1: CY - 1, name: '会议室', floor: 'carpetBlue' },
    work:    { x0: WX, y0: WY, x1: W - 2, y1: CY - 1, name: '工位区', floor: 'wood', noTag: true },
    hall:    { x0: 1, y0: CY + 1, x1: W - 2, y1: CY + 2, name: '走廊', floor: 'stone' },
    fun:     { x0: 1, y0: BY, x1: 15, y1: BY + BH - 1, name: '娱乐区', floor: 'teal' },
    dining:  { x0: 17, y0: BY, x1: 39, y1: BY + BH - 1, name: '餐厅', floor: 'tileDining' },
    tea:     { x0: 41, y0: BY, x1: 51, y1: BY + BH - 1, name: '茶水间', floor: 'tileCream' },
    lounge:  { x0: 53, y0: BY, x1: W - 2, y1: BY + BH - 1, name: '休息室', floor: 'carpetWarm' },
  };
  for (const k in rooms) { const r = rooms[k]; fill(r.x0, r.y0, r.x1, r.y1, k); }
  // 独立办公室（有对应部门才建）：1 格厚墙 + 门，门开向工位区东西向通道（y=8..9）
  const offices = [];
  const officeOf = e => OFFICES.find(o => (e.office && e.office === o.key) || (!e.office && e.dept === o.dept));
  for (const o of OFFICES) {
    if (!entries.some(e => officeOf(e) === o)) continue;
    offices.push(o);
    rooms[o.key] = { x0: o.x0, y0: o.y0, x1: o.x1, y1: o.y1, name: o.name, short: o.short, floor: o.floor, noTag: true };
    fill(o.x0 - 1, o.y0 - 1, o.x1 + 1, o.y1 + 1, '#');
    fill(o.x0, o.y0, o.x1, o.y1, o.key);
  }
  const doors = [];
  const door = (x, y, z, vertical) => { grid[y][x] = z; doors.push({ x, y, vertical }); };
  for (const o of offices) o.door.forEach(x => door(x, o.y1 + 1, o.key, false));
  const wallL = WX - 1;
  const bossDoorY = WY + 3;
  door(wallL, bossDoorY, 'boss', true); door(wallL, bossDoorY + 1, 'boss', true);    // 老板办公室 ↔ 工位区
  door(wallL, CY - 3, 'meet', true); door(wallL, CY - 2, 'meet', true);              // 会议室 ↔ 工位区
  door(6, CY, 'meet', false); door(7, CY, 'meet', false);                            // 会议室 ↔ 走廊
  for (let x = WX + 2; x <= W - 4; x++) door(x, CY, 'work', false);                  // 工位区 ↔ 走廊（大开口）
  door(7, BY - 1, 'fun', false); door(8, BY - 1, 'fun', false);                       // 娱乐区 ↔ 走廊
  door(24, BY - 1, 'dining', false); door(25, BY - 1, 'dining', false);
  door(34, BY - 1, 'dining', false); door(35, BY - 1, 'dining', false);
  door(45, BY - 1, 'tea', false); door(46, BY - 1, 'tea', false);                     // 茶水间 ↔ 走廊
  door(56, BY - 1, 'lounge', false); door(57, BY - 1, 'lounge', false);               // 休息室 ↔ 走廊
  door(16, BY + 3, 'fun', true); door(16, BY + 4, 'fun', true);                       // 娱乐区 ↔ 餐厅
  door(40, BY + 3, 'dining', true); door(40, BY + 4, 'dining', true);                 // 餐厅 ↔ 茶水间
  door(52, BY + 3, 'tea', true); door(52, BY + 4, 'tea', true);                       // 茶水间 ↔ 休息室

  const blocked = grid.map(r => r.map(c => c === '#'));
  const props = [];
  const flats = [];
  const lights = [];
  const pois = [];
  const block = (x, y, w = 1, h = 1) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (blocked[y + j]) blocked[y + j][x + i] = true; };

  // ---- 工位分区的低隔断（玻璃矮墙），带开口 ----
  const parts = new Set();
  const hline = (x0, x1, y, gaps = []) => { for (let x = x0; x <= x1; x++) if (!gaps.includes(x)) parts.add(x + ',' + y); };
  const vline = (x, y0, y1, gaps = []) => { for (let y = y0; y <= y1; y++) if (!gaps.includes(y)) parts.add(x + ',' + y); };
  // 上排（营销 | 研发）
  hline(35, 62, 7, [42, 43, 55, 56]); vline(50, 2, 6, [4, 5]);
  // 下排（影视内容 | 设计印刷音乐 | 客户客服）及其下方的共享区
  hline(20, 62, 10, [27, 28, 42, 43, 55, 56]);
  vline(20, 10, 19, [14, 15]); vline(35, 10, 19, [12, 13, 17, 18]); vline(50, 11, 15, [12, 13]);
  hline(20, 35, 19, [27, 28]); hline(36, 62, 15, [42, 43, 55, 56]);
  parts.forEach(k => { const [x, y] = k.split(',').map(Number); if (grid[y][x] === 'work') blocked[y][x] = true; });

  // ---- 分配工位：按部门分组；私人办公室成员单独进办公室 ----
  const desks = new Array(n);
  const used = [];
  const groupOf = e => GROUPS.find(g => (e.zone && e.zone === g.key) || (!e.zone && g.depts.includes(e.dept)));
  const counts = {}; const overflow = [];
  entries.forEach((e, i) => {
    // 颖欣｜老板娘：老板办公室内右侧空位，不占 Elvin 座位 (6,3)
    if (e && (e.id === 'yingxin' || e.office === 'boss' || e.dept === '老板娘')) {
      const x = 12, y = 4;
      desks[i] = { i, x, y, chair: { x, y: y - 1 }, zone: 'boss' };
      return;
    }
    const o = officeOf(e);
    if (o && offices.includes(o)) { const [x, y] = o.desk; desks[i] = { i, x, y, chair: { x, y: y + 1 }, zone: o.key }; return; }
    let g = groupOf(e);
    const cap = g => g.slot.cols * g.slot.rows;
    if (!g || (counts[g.key] || 0) >= cap(g)) g = GROUPS.filter(q => (counts[q.key] || 0) < cap(q)).sort((a, b) => (counts[a.key] || 0) - (counts[b.key] || 0))[0];
    if (!g) { overflow.push(i); return; }
    const k = counts[g.key] || 0; counts[g.key] = k + 1;
    const sl = g.slot, c = k % sl.cols, r = Math.floor(k / sl.cols);
    const x = sl.x0 + 1 + c * PX, y = sl.y0 + 1 + r * PX;
    desks[i] = { i, x, y, chair: { x, y: y + 1 }, zone: g.key };
  });
  overflow.forEach((i, k) => { const x = SHARED.x0 + 1 + (k % 6) * PX, y = SHARED.y0 + 1; desks[i] = { i, x, y, chair: { x, y: y + 1 }, zone: 'shared' }; });
  desks.forEach(d => { block(d.x, d.y, 2, 1); block(d.x + 1, d.y + 1); });
  const zones = GROUPS.filter(g => counts[g.key]).map(g => ({ key: g.key, name: g.name, color: g.color, ...g.slot, n: counts[g.key] }));

  const M = { W, H, grid, rooms, doors, blocked, props, flats, lights, pois, WX, WY, CY, BY, RX: 41, bossDoorY, desks, waitSpots: [], parts, zones, offices, overflow: overflow.length, signs: [] };
  const ws = [[WX, bossDoorY], [WX, bossDoorY + 2], [WX, bossDoorY - 2], [WX, bossDoorY + 4], [WX + 1, bossDoorY + 1], [WX + 1, bossDoorY + 3], [WX + 1, bossDoorY - 1], [WX + 1, bossDoorY + 5]];
  for (const [x, y] of ws) if (blocked[y] && !blocked[y][x]) M.waitSpots.push({ x, y, face: 'left' });
  return M;
}

// ======================================================================
//  DRAW HELPERS
// ======================================================================
const PIG = {
  chair_orange: [32, 40, 11, 24], plant: [169, 64, 16, 21], sofa_grey: [118, 65, 36, 18], sofa_blue: [118, 83, 36, 18],
  sofa_green: [118, 101, 36, 18], sofa_orange: [118, 120, 36, 18], window1: [58, 95, 28, 23], window2: [87, 95, 28, 23],
  printer: [200, 107, 9, 9], paper1: [183, 107, 6, 9], mug: [169, 95, 8, 7], coffee: [159, 91, 8, 11], clock: [159, 108, 19, 6],
  vend_grey: [159, 123, 24, 34], vend_red: [184, 126, 24, 31], whiteboard: [170, 44, 81, 18], cooler: [232, 104, 17, 22],
  cat: [64, 128, 17, 15], dog: [58, 145, 25, 15], bin_g: [116, 142, 9, 14], bin_r: [128, 142, 9, 14], bin_b: [140, 142, 9, 14],
  board: [234, 80, 18, 12], glassdoor: [97, 120, 16, 32],
};
function kenRect(c, r) { return [c * 17, r * 17, 16, 16]; }
function blit(ctx, key, rect, x, y, w, h) { const im = IMG[key]; if (!im) return; ctx.drawImage(im, rect[0], rect[1], rect[2], rect[3], Math.round(x), Math.round(y), w || rect[2], h || rect[3]); }

const FLOORS = {
  wood:       (c, x, y) => planks(c, x, y, ['#d2a673', '#c99b67', '#d8ae7c'], '#a57647'),
  walnut:     (c, x, y) => planks(c, x, y, ['#8e5c3d', '#83543a', '#976443'], '#5f3a25'),
  carpetBlue: (c, x, y) => carpet(c, x, y, '#5e7193', '#566a8b', '#6a7da0'),
  carpetWarm: (c, x, y) => carpet(c, x, y, '#c0876a', '#b67e62', '#c99378'),
  lilac:      (c, x, y) => carpet(c, x, y, '#8d7ba8', '#836fa0', '#9c8bb7'),
  mintCarpet: (c, x, y) => carpet(c, x, y, '#5f9380', '#578a77', '#6ea48f'),
  teal:       (c, x, y) => checker(c, x, y, '#4f8f88', '#478680', 8),
  tileCream:  (c, x, y) => checker(c, x, y, '#efe1c4', '#dcc59f', 8),
  tileDining: (c, x, y) => checker(c, x, y, '#e7c49a', '#d6ab7c', 16),
  stone:      (c, x, y) => stone(c, x, y),
};
function planks(c, x, y, cols, seam) {
  const px = x * T, py = y * T;
  for (let r = 0; r < 4; r++) {
    const off = ((y * 4 + r) * 7) % 16;
    c.fillStyle = cols[Math.floor(hash(x, y * 4 + r) * cols.length)]; c.fillRect(px, py + r * 4, T, 4);
    c.fillStyle = seam; c.fillRect(px, py + r * 4 + 3, T, 1);
    const sx = (off + (x % 2) * 16) % 16; c.fillRect(px + sx, py + r * 4, 1, 3);
    if (hash(x, y * 4 + r, 3) > 0.7) { c.fillStyle = 'rgba(255,255,255,0.08)'; c.fillRect(px + ((sx + 5) % 14), py + r * 4 + 1, 4, 1); }
  }
}
function carpet(c, x, y, a, b, hl) {
  const px = x * T, py = y * T; c.fillStyle = a; c.fillRect(px, py, T, T);
  for (let j = 0; j < T; j += 2) for (let i = (j / 2) % 2; i < T; i += 2) { const h = hash(x * 16 + i, y * 16 + j); if (h > 0.55) { c.fillStyle = h > 0.92 ? hl : b; c.fillRect(px + i, py + j, 1, 1); } }
}
function checker(c, x, y, a, b, s) {
  const px = x * T, py = y * T;
  for (let j = 0; j < T; j += s) for (let i = 0; i < T; i += s) { c.fillStyle = ((px + i) / s + (py + j) / s) % 2 ? b : a; c.fillRect(px + i, py + j, s, s); }
  c.fillStyle = 'rgba(0,0,0,0.05)'; c.fillRect(px, py + T - 1, T, 1); c.fillRect(px + T - 1, py, 1, T);
}
function stone(c, x, y) {
  const px = x * T, py = y * T; c.fillStyle = '#d3c6ad'; c.fillRect(px, py, T, T);
  c.fillStyle = '#e0d5be'; c.fillRect(px + 1, py + 1, T - 3, 2);
  c.fillStyle = '#b5a68a'; c.fillRect(px, py + T - 1, T, 1); c.fillRect(px + T - 1, py, 1, T);
  if (hash(x, y, 9) > 0.6) { c.fillStyle = '#c9bb9f'; c.fillRect(px + 4 + Math.floor(hash(x, y) * 6), py + 6 + Math.floor(hash(y, x) * 5), 2, 1); }
}
function rug(c, x0, y0, w, h, base, border, inner) {
  const X = x0 * T + 3, Y = y0 * T + 3, Wd = w * T - 6, Ht = h * T - 6;
  c.fillStyle = 'rgba(0,0,0,0.18)'; c.fillRect(X + 1, Y + 2, Wd, Ht);
  c.fillStyle = border; c.fillRect(X, Y, Wd, Ht);
  c.fillStyle = base; c.fillRect(X + 3, Y + 3, Wd - 6, Ht - 6);
  c.fillStyle = inner; c.fillRect(X + 6, Y + 6, Wd - 12, 1); c.fillRect(X + 6, Y + Ht - 7, Wd - 12, 1); c.fillRect(X + 6, Y + 6, 1, Ht - 12); c.fillRect(X + Wd - 7, Y + 6, 1, Ht - 12);
  for (let i = X + 2; i < X + Wd - 2; i += 3) { c.fillStyle = inner; c.fillRect(i, Y - 1, 1, 1); c.fillRect(i, Y + Ht, 1, 1); }
}

// ---------- walls (3/4 view) ----------
function drawWalls(c, M) {
  const { W, H, grid } = M;
  const isWall = (x, y) => x < 0 || y < 0 || x >= W || y >= H || grid[y][x] === '#';
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!isWall(x, y)) continue;
    const px = x * T, py = y * T;
    const floorBelow = !isWall(x, y + 1);
    const tallTop = y === 0 && !isWall(x, 2) && isWall(x, 1);
    if (y === 1 && floorBelow && isWall(x, 0)) { face(c, px, py, 16, true); continue; }
    if (tallTop) { cap(c, px, py, 4, x, y, isWall); face(c, px, py + 4, 12, false, true); continue; }
    if (floorBelow) { cap(c, px, py, 6, x, y, isWall); face(c, px, py + 6, 10, true); }
    else { cap(c, px, py, 16, x, y, isWall); }
  }
}
function cap(c, px, py, h, x, y, isWall) {
  c.fillStyle = '#6b4a33'; c.fillRect(px, py, T, h);
  c.fillStyle = '#e9d6b2'; c.fillRect(px, py, T, h);
  c.fillStyle = '#f6e8cb'; c.fillRect(px, py, T, Math.min(2, h));
  c.fillStyle = '#7a573c';
  if (!isWall(x - 1, y)) c.fillRect(px, py, 2, h);
  if (!isWall(x + 1, y)) c.fillRect(px + T - 2, py, 2, h);
  if (!isWall(x, y - 1)) c.fillRect(px, py, T, 2);
  if (h === 16 && !isWall(x, y + 1)) c.fillRect(px, py + T - 2, T, 2);
}
function face(c, px, py, h, withWainscot, upperOnly) {
  // wallpaper
  c.fillStyle = '#e6c99a'; c.fillRect(px, py, T, h);
  c.fillStyle = '#dcbb88'; for (let i = 2; i < T; i += 4) c.fillRect(px + i, py, 1, h);
  if (upperOnly) { c.fillStyle = '#c9a774'; c.fillRect(px, py + h - 1, T, 1); return; }
  if (withWainscot) {
    const wh = Math.min(7, h - 2);
    c.fillStyle = '#a06f45'; c.fillRect(px, py + h - wh, T, wh);
    c.fillStyle = '#b8835a'; c.fillRect(px, py + h - wh, T, 1);
    c.fillStyle = '#8a5c38'; c.fillRect(px + 7, py + h - wh + 2, 1, wh - 3);
    c.fillStyle = '#5c3b25'; c.fillRect(px, py + h - 1, T, 1);
  }
}

// ======================================================================
//  FURNISH
// ======================================================================
function furnish(M, entries) {
  const { props, flats, lights, pois, rooms, blocked } = M;
  const block = (x, y, w = 1, h = 1) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (blocked[y + j]) blocked[y + j][x + i] = true; };
  const P = (base, draw) => props.push({ base, draw });
  const ken = (c, r, x, y, base) => P(base ?? (y + 1) * T, ctx => blit(ctx, 'ken', kenRect(c, r), x * T, y * T));
  const kenF = (c, r, x, y) => flats.push(ctx => blit(ctx, 'ken', kenRect(c, r), x * T, y * T));
  const pig = (k, px, py, base) => { const r = PIG[k]; P(base ?? py + r[3], ctx => blit(ctx, 'pig', r, px, py)); };
  const poi = (x, y, face, zone, label) => pois.push({ x, y, face, zone, label, busy: null });
  const plant = (x, y, b = true) => { pig('plant', x * T, y * T - 6); if (b) block(x, y); };
  const light = (x, y, r = 70, a = 0.22) => lights.push({ x: x * T + 8, y: y * T + 8, r, a });
  const table = (x, y, w, h) => {      // Kenney modular table, w>=2
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const col = i === 0 ? 0 : i === w - 1 ? 2 : 1, row = j === h - 1 ? 1 : 0; ken(col, row, x + i, y + j);
    }
    block(x, y, w, h);
  };

  // ----- 工位区（按部门分区）-----
  const R = rooms.work;
  M.desks.forEach((d, i) => {
    const e = entries[i]; const paused = e && isAway(e.status);
    const x = d.x, y = d.y;
    // chair (back view) — drawn before seated character
    P((y + 2) * T - 3, ctx => { blit(ctx, 'ken', kenRect(1, 2), x * T + 8, (y + 1) * T - 1); if (paused) greyOut(ctx, x * T + 8, (y + 1) * T - 1, 16, 16); });
    // desk
    P((y + 1) * T + 2, ctx => {
      blit(ctx, 'ken', kenRect(0, 1), x * T, y * T); blit(ctx, 'ken', kenRect(2, 1), (x + 1) * T, y * T);
      // monitor
      const mx = x * T + 9, my = y * T - 5;
      ctx.fillStyle = '#2b2b33'; ctx.fillRect(mx, my, 14, 10); ctx.fillRect(mx + 6, my + 10, 2, 2); ctx.fillRect(mx + 4, my + 11, 6, 1);
      if (paused) { ctx.fillStyle = '#3a3d44'; ctx.fillRect(mx + 1, my + 1, 12, 8); }
      else {
        const t = performance.now() / 1000, hue = ['#5fd3ff', '#7cf0a8', '#ffd36b', '#b9a3ff'][i % 4];
        ctx.fillStyle = '#123247'; ctx.fillRect(mx + 1, my + 1, 12, 8);
        ctx.fillStyle = hue;
        const busy = M.agentAtDesk && M.agentAtDesk(i);
        for (let l = 0; l < 3; l++) { const w = busy ? 3 + Math.floor((Math.sin(t * 6 + l * 2 + i) * 0.5 + 0.5) * 8) : 4 + l * 2; ctx.fillRect(mx + 2, my + 2 + l * 2, w, 1); }
      }
      // keyboard + mug / papers
      ctx.fillStyle = paused ? '#9c9c9c' : '#e8e4da'; ctx.fillRect(x * T + 10, y * T + 7, 10, 3);
      ctx.fillStyle = '#b8b2a5'; ctx.fillRect(x * T + 10, y * T + 9, 10, 1);
      if (i % 3 === 0) blit(ctx, 'pig', PIG.mug, x * T + 23, y * T + 3);
      else if (i % 3 === 1) blit(ctx, 'pig', PIG.paper1, x * T + 2, y * T + 2);
      if (paused) greyOut(ctx, x * T, y * T - 6, 32, 22);
    });
    if (!paused) lights.push({ x: x * T + 16, y: y * T, r: 18, a: 0.16, cool: true });
  });
  // windows along top wall above work area
  for (let x = R.x0 + 1; x + 1 <= R.x1; x += 4) pig(x % 8 ? 'window1' : 'window2', x * T + 2, 4, 0);
  pig('clock', R.x1 * T - 22, 1 * T + 2, 0);
  plant(R.x1, R.y0); plant(R.x1, R.y1 - 1);

  // 部门分区：地面色块 + 门牌（HTML）
  M.zones.forEach(z => {
    flats.push(c => { c.fillStyle = z.color; c.globalAlpha = 0.18; c.fillRect(z.x0 * T, z.y0 * T, (z.x1 - z.x0 + 1) * T, (z.y1 - z.y0 + 1) * T); c.globalAlpha = 1;
      c.fillStyle = z.color; c.globalAlpha = 0.5; c.fillRect(z.x0 * T, (z.y0 + 0) * T, (z.x1 - z.x0 + 1) * T, 1); c.globalAlpha = 1; });
    M.signs.push({ name: z.name, x: z.x0 * T + 4, y: z.y0 * T + 3, color: z.color, n: z.n });
  });
  // 低隔断（玻璃矮墙）
  const isP = (x, y) => M.parts.has(x + ',' + y);
  flats.push(c => {
    M.parts.forEach(k => {
      const [x, y] = k.split(',').map(Number); const px = x * T, py = y * T;
      const hl = isP(x - 1, y), hr = isP(x + 1, y), vu = isP(x, y - 1), vd = isP(x, y + 1);
      const horiz = hl || hr, vert = vu || vd;
      c.fillStyle = 'rgba(0,0,0,.20)'; // shadow
      if (horiz || !vert) c.fillRect(px, py + 11, T, 3);
      if (vert) c.fillRect(px + 8, py, 4, T);
      if (horiz || !vert) {
        c.fillStyle = 'rgba(176,226,244,.60)'; c.fillRect(px, py + 3, T, 8);
        c.fillStyle = '#f4fcff'; c.fillRect(px, py + 3, T, 1);
        c.fillStyle = '#6a8797'; c.fillRect(px, py + 10, T, 2);
        c.fillStyle = 'rgba(255,255,255,.55)'; c.fillRect(px + 3, py + 5, 1, 4); c.fillRect(px + 9, py + 5, 1, 4);
        if (!hl) { c.fillStyle = '#7d8f9a'; c.fillRect(px, py + 2, 2, 10); }
        if (!hr) { c.fillStyle = '#7d8f9a'; c.fillRect(px + T - 2, py + 2, 2, 10); }
      }
      if (vert) {
        c.fillStyle = 'rgba(176,226,244,.60)'; c.fillRect(px + 6, py, 4, T);
        c.fillStyle = '#f4fcff'; c.fillRect(px + 6, py, 1, T);
        c.fillStyle = '#6a8797'; c.fillRect(px + 9, py, 1, T);
        if (!vu) { c.fillStyle = '#7d8f9a'; c.fillRect(px + 5, py, 6, 2); }
        if (!vd) { c.fillStyle = '#7d8f9a'; c.fillRect(px + 5, py + T - 2, 6, 2); }
      }
    });
  });
  // 空工位处放盆栽，避免空洞
  const usedSlots = new Set(M.desks.map(d => d.x + ',' + d.y));
  [...M.zones.map(z => ({ ...z })), ...[]].forEach(z => {
    for (let r = 0; r < (z.y1 - z.y0 + 1 >= 8 ? 2 : 1); r++) for (let c2 = 0; c2 < 3; c2++) {
      const x = z.x0 + 1 + c2 * 4, y = z.y0 + 1 + r * 4;
      if (!usedSlots.has(x + ',' + y)) { plant(x + 1, y + 1); }
    }
  });
  // 研发区白板、设计区画板、客户区沙发 等小装饰
  const zr = k => M.zones.find(z => z.key === k);
  if (zr('rd')) { const z = zr('rd'); pig('whiteboard', (z.x0 + 4) * T, 1 * T - 2, 0); }
  if (zr('film')) { const z = zr('film'); pig('board', (z.x1 - 2) * T, (z.y1 - 1) * T - 2, (z.y1 + 1) * T); block(z.x1 - 2, z.y1 - 1, 1, 1); }
  if (zr('client')) { const z = zr('client'); pig('sofa_blue', (z.x1 - 3) * T, (z.y1 - 2) * T + 2, (z.y1) * T); block(z.x1 - 3, z.y1 - 1, 2, 1); }

  // 共享协作区（下方空地）：地毯 + 沙发 + 茶几
  if (!M.overflow) {
    const S = SHARED;
    [[38, '#c98f5c'], [51, '#9a8fc0']].forEach(([rx, col], k) => {
      flats.push(c => rug(c, rx, S.y0 + 1, 10, 4, col, k ? '#6f6396' : '#a4673b', k ? '#c8c0e6' : '#e0b07a'));
      pig(k ? 'sofa_green' : 'sofa_grey', (rx + 1) * T, (S.y0 + 1) * T, (S.y0 + 3) * T); block(rx + 1, S.y0 + 1, 2, 1);
      pig(k ? 'sofa_orange' : 'sofa_blue', (rx + 6) * T, (S.y0 + 1) * T, (S.y0 + 3) * T); block(rx + 6, S.y0 + 1, 2, 1);
      table(rx + 3, S.y0 + 3, 3, 1);
      P((S.y0 + 4) * T, ctx => blit(ctx, 'pig', PIG.mug, (rx + 4) * T + 4, (S.y0 + 3) * T + 2));
      light(rx + 5, S.y0 + 2, 70, 0.18);
    });
    plant(S.x0, S.y0); plant(S.x1, S.y0);
    M.signs.push({ name: '共享协作区', x: S.x0 * T + 4, y: S.y1 * T - 8, color: '#a39a8a' });
    poi(40, 18, 'up', 'shared', '在共享协作区坐坐');
    poi(41, 18, 'up', 'shared', '在共享协作区聊天');
    poi(53, 18, 'up', 'shared', '在共享协作区坐坐');
    poi(54, 18, 'up', 'shared', '在共享协作区休息');
    poi(45, 20, 'left', 'shared', '在共享协作区走走');
    poi(58, 20, 'left', 'shared', '在共享协作区走走');
  }

  // 独立办公室：Miya / C
  const oi = k => M.offices.find(o => o.key === k);
  if (oi('miya')) {
    const o = oi('miya');
    flats.push(c => rug(c, o.x0 + 1, o.y0 + 1, 4, 4, '#a58fc5', '#6d5a92', '#d6c6ef'));
    [[o.x0, 19], [o.x0 + 1, 20]].forEach(([x, cc]) => { ken(cc, 17, x, o.y0, (o.y0 + 1) * T); block(x, o.y0); });   // 书架
    pig('window2', (o.x0 + 3) * T + 2, 4, 0);
    plant(o.x1, o.y0); plant(o.x0, o.y1); plant(o.x1, o.y1);
    pig('cat', (o.x1 - 1) * T + 2, (o.y1 - 1) * T + 4, (o.y1) * T);                   // 小猫
    pig('coffee', (o.x1 - 1) * T + 4, (o.y0 + 1) * T + 6, (o.y0 + 2) * T);
    light(o.x0 + 3, o.y0 + 2, 70, 0.26);
  }
  if (oi('cfin')) {
    const o = oi('cfin');
    flats.push(c => rug(c, o.x0 + 1, o.y0 + 1, 4, 4, '#9bc2a3', '#4d7a5d', '#d3ecd8'));
    [[o.x0, 19], [o.x0 + 1, 20]].forEach(([x, cc]) => { ken(cc, 17, x, o.y0, (o.y0 + 1) * T); block(x, o.y0); });   // 文件柜
    pig('whiteboard', (o.x0 + 2) * T, 1 * T - 2, 0);
    plant(o.x1, o.y0); plant(o.x0, o.y1); plant(o.x1, o.y1);
    pig('printer', (o.x1 - 1) * T + 3, (o.y1 - 1) * T + 6, (o.y1) * T);
    pig('coffee', (o.x1 - 1) * T + 4, (o.y0 + 1) * T + 6, (o.y0 + 2) * T);
    light(o.x0 + 3, o.y0 + 2, 70, 0.24);
  }
  M.offices.forEach(o => M.signs.push({ name: o.short, x: o.x0 * T + 4, y: o.y0 * T + 1, color: o.key === 'miya' ? '#a58fc5' : '#6fb08a', office: true }));

  P((R.y1 - 2) * T + 6, ctx => blit(ctx, 'pig', PIG.cooler, R.x1 * T - 1, (R.y1 - 3) * T + 6)); block(R.x1, R.y1 - 3);
  P((R.y1) * T, ctx => { blit(ctx, 'ken', kenRect(1, 13), (R.x0 + 1) * T, (R.y1 - 1) * T); blit(ctx, 'pig', PIG.printer, (R.x0 + 1) * T + 3, (R.y1 - 1) * T - 3); });
  block(R.x0 + 1, R.y1 - 1);
  for (let j = 0; j < 3; j++) light(R.x0 + 4 + j * 6, R.y0 + 4, 80, 0.14);

  // ----- 老板办公室 -----
  const B = rooms.boss;
  flats.push(c => rug(c, B.x0 + 1, B.y0 + 1, Math.max(8, B.x1 - B.x0 - 1), 5, '#7d2f2f', '#c49a4a', '#e8c473'));
  const bdx = B.x0 + 4, bdy = B.y0 + 2;              // big desk 3x2
  table(bdx, bdy, 3, 2);
  M.bossSeat = { x: bdx + 1, y: bdy - 1 };
  P((bdy) * T + 1, ctx => blit(ctx, 'ken', kenRect(0, 3), (bdx + 1) * T, (bdy - 1) * T - 2)); // chair behind
  P((bdy + 2) * T + 1, ctx => {
    ctx.fillStyle = '#2b2b33'; ctx.fillRect((bdx) * T + 6, bdy * T + 2, 12, 8);   // laptop (back)
    ctx.fillStyle = '#9aa3ad'; ctx.fillRect((bdx) * T + 7, bdy * T + 3, 10, 1);
    blit(ctx, 'pig', PIG.paper1, (bdx + 2) * T + 2, bdy * T + 3); blit(ctx, 'pig', PIG.coffee, (bdx + 2) * T + 9, bdy * T + 1);
  });
  // bookshelves against top wall
  [[B.x0, 19], [B.x0 + 1, 20], [B.x0 + 2, 21]].forEach(([x, c]) => { ken(c, 17, x, B.y0, (B.y0 + 1) * T); block(x, B.y0); });
  ken(18, 0, B.x0 + 6, 1, 0);                                                     // painting
  pig('window2', (B.x0 + 8) * T, 4, 0);
  pig('board', (B.x0 + 4) * T + 6, 1 * T + 1, 0);
  plant(B.x1, B.y0); plant(B.x0, B.y1);
  pig('sofa_grey', (B.x0 + 8) * T, (B.y1) * T - 4, (B.y1 + 1) * T); block(B.x0 + 8, B.y1, 3, 1);
  light(bdx + 1, bdy, 90, 0.26);
  // 颖欣工位：老板办公室右侧小桌，椅在桌后，不占 Elvin 的 (6,3)
  if (entries.some(e => e && (e.id === 'yingxin' || e.dept === '老板娘' || e.office === 'boss'))) {
    const ydx = 12, ydy = 4;
    table(ydx, ydy, 2, 1);
    P((ydy) * T + 1, ctx => blit(ctx, 'ken', kenRect(0, 3), ydx * T, (ydy - 1) * T - 2));
    P((ydy + 1) * T + 1, ctx => {
      ctx.fillStyle = '#2b2b33'; ctx.fillRect(ydx * T + 4, ydy * T + 1, 10, 7);
      ctx.fillStyle = '#9aa3ad'; ctx.fillRect(ydx * T + 5, ydy * T + 2, 8, 1);
    });
  }

  // ----- 会议室 -----
  const Mt = rooms.meet;
  pig('whiteboard', (Mt.x0 + 3) * T, (Mt.y0 - 1) * T - 2, 0);
  // 圆形座位：乐器道具在会议室正中，椅子围成一圈、均匀分布、都朝向中心
  const mcx = (Mt.x0 + Mt.x1 + 1) / 2 * T, mcy = (Mt.y0 + Mt.y1 + 1) / 2 * T;   // 会议室几何中心（像素）
  const nMeet = entries.filter(e => isMeeting(e.status)).length;
  const nSeat = Math.max(3, nMeet || 6), ringR = nSeat <= 6 ? 40 : 46;   // ringR=人的半径；椅子在其外侧 8px
  flats.push(c => {   // 圆形地毯
    const rr = 60;
    for (let yy = -rr; yy <= rr; yy++) {
      const w = Math.floor(Math.sqrt(rr * rr - yy * yy));
      const edge = (rr - Math.hypot(w, yy)) < 3.2;
      c.fillStyle = (yy > rr - 4 || yy < -rr + 3 || edge) ? '#5c4380' : ((Math.abs(yy) % 6 < 1) ? '#8f73b8' : '#7e62a8');
      c.fillRect(mcx - w, mcy + yy, 2 * w, 1);
    }
    c.fillStyle = '#9a80c2'; for (let a2 = 0; a2 < 360; a2 += 15) c.fillRect(Math.round(mcx + 52 * Math.cos(a2 * Math.PI / 180)), Math.round(mcy + 52 * Math.sin(a2 * Math.PI / 180)), 1, 1);
  });
  const meetSeats = [];
  for (let i = 0; i < nSeat; i++) {
    const th = -Math.PI / 2 + 2 * Math.PI * i / nSeat;
    const sx = Math.round(mcx + ringR * Math.cos(th)), sy = Math.round(mcy + ringR * Math.sin(th));
    const chx = Math.round(mcx + (ringR + 8) * Math.cos(th)), chy = Math.round(mcy + (ringR + 8) * Math.sin(th));
    const dx = -Math.cos(th), dy = -Math.sin(th);
    const face = Math.abs(dy) >= Math.abs(dx) ? (dy > 0 ? 'down' : 'up') : (dx > 0 ? 'right' : 'left');
    const sprite = { down: [0, 2], up: [1, 2], left: [3, 2], right: [2, 2] }[face];
    P(chy - 4, ctx => blit(ctx, 'ken', kenRect(sprite[0], sprite[1]), chx - 8, chy - 8));
    const seat = { x: Math.floor(sx / T), y: Math.floor(sy / T), px: sx, py: sy, chx, chy, face, below: true, tagDx: Math.round(24 * Math.cos(th)) };
    block(seat.x, seat.y);
    for (let bx = Math.floor((chx - 9) / T); bx <= Math.floor((chx + 8) / T); bx++) for (let by = Math.floor((chy - 9) / T); by <= Math.floor((chy + 8) / T); by++) block(bx, by);   // 椅子占到的格子都封住，路过的人不会踩过椅子
    meetSeats.push(seat);
  }
  M.meetSeats = meetSeats;
  M.meetCenter = { x: mcx, y: mcy };
  // 乐器道具（像素画）：架子鼓 + 电子琴 + 吉他，几何中心 = 会议室中心
  const PW = 40, PH = 26, ix0 = Math.round(mcx - PW / 2), iy0 = Math.round(mcy - PH / 2);
  P(Math.round(mcy + PH / 2), ctx => {
    const R_ = (x, y, w, h, col) => { ctx.fillStyle = col; ctx.fillRect(ix0 + x, iy0 + y, w, h); };
    const disc = (cx, cy, r, col) => { for (let yy = -r; yy <= r; yy++) { const w = Math.floor(Math.sqrt(r * r - yy * yy + 0.5)); ctx.fillStyle = col; ctx.fillRect(ix0 + cx - w, iy0 + cy + yy, 2 * w + 1, 1); } };
    R_(1, 22, 38, 3, 'rgba(0,0,0,0.22)');                       // 地面阴影
    // 架子鼓（左）
    R_(3, 5, 1, 9, '#8a8a92'); R_(15, 4, 1, 10, '#8a8a92');     // 镲片支架
    R_(0, 4, 8, 2, '#f0c63c'); R_(0, 4, 8, 1, '#ffe27a');       // 镲
    R_(12, 3, 8, 2, '#f0c63c'); R_(12, 3, 8, 1, '#ffe27a');
    disc(5, 12, 3, '#3f6fb5'); disc(5, 12, 2, '#cfe0f5');        // 嗵鼓
    disc(14, 12, 3, '#3f6fb5'); disc(14, 12, 2, '#cfe0f5');
    disc(9, 18, 6, '#5a1f1c'); disc(9, 18, 5, '#c24a43'); disc(9, 18, 3, '#f3e9d2');   // 底鼓
    R_(7, 8, 5, 2, '#e8e2d0'); R_(7, 8, 5, 1, '#fff');          // 军鼓
    // 电子琴（右下）
    R_(22, 16, 17, 6, '#23232e'); R_(23, 17, 15, 4, '#f5f2ea');
    for (let k = 0; k < 7; k++) { R_(24 + k * 2, 17, 1, 4, '#cfc8b6'); if (k % 3 !== 2) R_(25 + k * 2, 17, 1, 2, '#23232e'); }
    R_(24, 22, 1, 3, '#555'); R_(36, 22, 1, 3, '#555');
    // 吉他（右上，斜靠）
    disc(27, 9, 3, '#c9792f'); disc(27, 9, 1, '#4a2a12'); disc(29, 6, 2, '#c9792f');
    for (let k = 0; k < 9; k++) R_(30 + k, 5 - Math.floor(k * 0.55), 1, 2, '#7a4a22');
    R_(38, 0, 2, 2, '#4a2a12');
    // 跳动的音符
    const tt = Math.floor(performance.now() / 380) % 3;
    [[20, 6], [33, 12]].forEach(([nx, ny], k) => { const yy = ny - ((tt + k) % 3); R_(nx, yy, 2, 2, '#fff7c2'); R_(nx + 2, yy - 4, 1, 5, '#fff7c2'); });
  });
  block(Math.floor((mcx - 20) / T), Math.floor((mcy - 1) / T), 4, 1);
  plant(Mt.x0, Mt.y0); plant(Mt.x1, Mt.y0); plant(Mt.x1, Mt.y1);
  light((mcx - 8) / T, (mcy - 8) / T, 90, 0.22);

  // ----- 茶水间 -----
  const Te = rooms.tea;
  const counter = [[0, 12], [5, 12], [8, 12], [6, 12], [7, 12], [1, 12], [3, 12]];
  counter.forEach(([c, r], i) => { if (Te.x0 + i < Te.x1 - 1) { ken(c, r, Te.x0 + i, Te.y0, (Te.y0 + 1) * T); block(Te.x0 + i, Te.y0); } });
  ken(25, 8, Te.x1, Te.y0 - 1, (Te.y0) * T + 15); ken(25, 9, Te.x1, Te.y0, (Te.y0 + 1) * T); block(Te.x1, Te.y0);   // fridge
  pig('coffee', (Te.x0 + 1) * T + 4, Te.y0 * T - 4, (Te.y0 + 1) * T + 1);
  ken(6, 0, Te.x0 + 4, Te.y0 + 2); ken(6, 1, Te.x0 + 4, Te.y0 + 3); block(Te.x0 + 4, Te.y0 + 2, 1, 2);
  pig('mug', (Te.x0 + 4) * T + 4, (Te.y0 + 2) * T + 3, (Te.y0 + 4) * T);
  plant(Te.x1, Te.y1);
  for (let i = 0; i < 4; i++) poi(Te.x0 + 1 + i * 1, Te.y0 + 1, 'up', 'tea', '在茶水间冲咖啡');
  poi(Te.x0 + 3, Te.y0 + 2, 'right', 'tea', '在茶水间聊天'); poi(Te.x0 + 5, Te.y0 + 3, 'left', 'tea', '在茶水间聊天');
  light(Te.x0 + 3, Te.y0 + 1, 70, 0.24);

  // ----- 休息室 -----
  const L = rooms.lounge;
  flats.push(c => rug(c, L.x0 + 1, L.y0 + 1, 5, 3, '#d9a441', '#9b5b2c', '#f0c86a'));
  pig('sofa_green', (L.x0 + 1) * T, L.y0 * T - 2, (L.y0 + 1) * T); block(L.x0 + 1, L.y0, 2, 1);
  pig('sofa_orange', (L.x0 + 4) * T, L.y0 * T - 2, (L.y0 + 1) * T); block(L.x0 + 4, L.y0, 2, 1);
  ken(8, 6, L.x1, L.y0); ken(8, 7, L.x1, L.y0 + 1); block(L.x1, L.y0, 1, 2);                            // nap bed
  pig('cat', (L.x0 + 3) * T, (L.y0 + 2) * T + 2); pig('dog', (L.x0 + 5) * T - 4, (L.y1 - 1) * T + 4);
  plant(L.x0, L.y1);
  poi(L.x0 + 1, L.y0 + 1, 'down', 'lounge', '在休息室放松'); poi(L.x0 + 2, L.y0 + 1, 'down', 'lounge', '在休息室放松');
  poi(L.x0 + 4, L.y0 + 1, 'down', 'lounge', '在休息室撸猫'); poi(L.x0 + 5, L.y0 + 1, 'down', 'lounge', '在休息室放松');
  poi(L.x1 - 1, L.y0 + 1, 'right', 'lounge', '在休息室小憩');
  light(L.x0 + 3, L.y0 + 2, 70, 0.22);

  // ----- 娱乐区 -----
  const F = rooms.fun;
  flats.push(c => rug(c, F.x0 + 1, F.y0 + 3, 7, 4, '#3b5f8a', '#e0a84a', '#f4d47c'));
  // ping-pong table (procedural)
  const px0 = F.x0 + 3, py0 = F.y0 + 1;
  P((py0 + 2) * T, ctx => {
    const X = px0 * T, Y = py0 * T + 2; ctx.fillStyle = 'rgba(0,0,0,.25)'; ctx.fillRect(X + 2, Y + 4, 48, 26);
    ctx.fillStyle = '#1f6b4a'; ctx.fillRect(X, Y, 48, 24); ctx.fillStyle = '#2f8a60'; ctx.fillRect(X + 1, Y + 1, 46, 22);
    ctx.fillStyle = '#f2f2f2'; ctx.fillRect(X + 1, Y + 11, 46, 1); ctx.fillRect(X + 23, Y + 1, 2, 22);
    ctx.fillStyle = '#3b3b3b'; ctx.fillRect(X + 2, Y + 24, 2, 5); ctx.fillRect(X + 44, Y + 24, 2, 5);
    const t = performance.now() / 1000, bx = X + 24 + Math.sin(t * 3) * 20, by = Y + 8 + Math.abs(Math.sin(t * 6)) * -5 + 4;
    ctx.fillStyle = '#ffffff'; ctx.fillRect(Math.round(bx), Math.round(by), 2, 2);
  });
  block(px0, py0, 3, 2);
  poi(px0 - 1, py0 + 1, 'right', 'fun', '在娱乐区打乒乓'); poi(px0 + 3, py0, 'left', 'fun', '在娱乐区打乒乓');
  // arcade cabinets (procedural)
  [[F.x0 + 9, '#c0392b'], [F.x0 + 10, '#2c6fbb'], [F.x0 + 11, '#8e44ad']].forEach(([x, col], k) => {
    P((F.y0 + 1) * T, ctx => {
      const X = x * T + 1, Y = F.y0 * T - 10; ctx.fillStyle = '#1b1b22'; ctx.fillRect(X, Y, 14, 26);
      ctx.fillStyle = col; ctx.fillRect(X + 1, Y + 1, 12, 24);
      const t = performance.now() / 1000; ctx.fillStyle = ['#7cf0a8', '#ffd36b', '#5fd3ff'][(k + Math.floor(t * 2)) % 3]; ctx.fillRect(X + 3, Y + 4, 8, 6);
      ctx.fillStyle = '#111'; ctx.fillRect(X + 2, Y + 13, 10, 3); ctx.fillStyle = '#ff4757'; ctx.fillRect(X + 4, Y + 13, 2, 2); ctx.fillStyle = '#ffd36b'; ctx.fillRect(X + 8, Y + 14, 2, 1);
    });
    block(x, F.y0); poi(x, F.y0 + 1, 'up', 'fun', '在娱乐区打街机');
    lights.push({ x: x * T + 8, y: F.y0 * T, r: 20, a: 0.2, cool: true });
  });
  ken(24, 8, F.x1, F.y0 - 1, F.y0 * T + 15); ken(24, 9, F.x1, F.y0, (F.y0 + 1) * T); block(F.x1, F.y0);   // piano
  poi(F.x1, F.y0 + 1, 'up', 'fun', '在娱乐区弹琴');
  pig('sofa_blue', (F.x0 + 2) * T, (F.y1 - 1) * T - 2, F.y1 * T); block(F.x0 + 2, F.y1 - 1, 2, 1);
  pig('sofa_orange', (F.x0 + 5) * T, (F.y1 - 1) * T - 2, F.y1 * T); block(F.x0 + 5, F.y1 - 1, 2, 1);
  // TV on stand facing sofas
  P((F.y0 + 4) * T, ctx => { const X = (F.x0 + 3) * T + 4, Y = (F.y0 + 3) * T; ctx.fillStyle = '#222'; ctx.fillRect(X, Y, 40, 14); const t = performance.now() / 1000; ctx.fillStyle = `hsl(${(t * 40) % 360},55%,55%)`; ctx.fillRect(X + 2, Y + 2, 36, 10); ctx.fillStyle = '#6b4a33'; ctx.fillRect(X + 4, Y + 14, 32, 3); });
  block(F.x0 + 3, F.y0 + 3, 3, 1);
  poi(F.x0 + 2, F.y1 - 2, 'up', 'fun', '在娱乐区看电视'); poi(F.x0 + 6, F.y1 - 2, 'up', 'fun', '在娱乐区看电视');
  plant(F.x0, F.y0); plant(F.x0, F.y1); plant(F.x1, F.y1);
  light(F.x0 + 5, F.y0 + 3, 90, 0.2); light(F.x0 + 11, F.y0 + 5, 70, 0.16);

  // ----- 餐厅 -----
  const D = rooms.dining;
  // buffet counter along top
  [[0, 12], [5, 12], [6, 12], [7, 12], [2, 12]].forEach(([c, r], i) => { ken(c, r, D.x0 + 1 + i, D.y0, (D.y0 + 1) * T); block(D.x0 + 1 + i, D.y0); });
  pig('vend_red', (D.x1 - 1) * T - 6, D.y0 * T - 14, (D.y0 + 1) * T); pig('vend_grey', (D.x1) * T - 6, D.y0 * T - 16, (D.y0 + 1) * T + 1);
  block(D.x1 - 1, D.y0, 2, 1);
  const nT = Math.max(2, Math.floor((D.x1 - D.x0 - 2) / 5));
  for (let k = 0; k < nT; k++) {
    const x = D.x0 + 2 + k * 5, y = D.y0 + 2;
    flats.push(c => rug(c, x - 1, y - 1, 5, 4, '#c46a4a', '#8e3f2b', '#e6966f'));
    table(x, y, 3, 2);
    for (let i = 0; i < 3; i++) { ken(0, 2, x + i, y - 1, y * T - 4); ken(1, 2, x + i, y + 2, (y + 3) * T - 2); }
    poi(x, y - 1, 'down', 'dining', '在餐厅吃饭'); poi(x + 2, y - 1, 'down', 'dining', '在餐厅吃饭');
    poi(x + 1, y + 2, 'up', 'dining', '在餐厅吃饭');
    P((y + 1) * T, ctx => { blit(ctx, 'pig', PIG.mug, (x + 1) * T + 4, y * T + 4); ctx.fillStyle = '#f5efe2'; ctx.fillRect(x * T + 4, y * T + 6, 6, 4); ctx.fillRect((x + 2) * T + 5, y * T + 6, 6, 4); ctx.fillStyle = '#e07a3f'; ctx.fillRect(x * T + 6, y * T + 7, 2, 2); ctx.fillStyle = '#6fbf4a'; ctx.fillRect((x + 2) * T + 7, y * T + 7, 2, 2); });
    lights.push({ x: (x + 1) * T + 8, y: (y + 1) * T, r: 60, a: 0.22 });
  }
  poi(D.x1 - 1, D.y0 + 1, 'up', 'dining', '在餐厅买饮料');
  plant(D.x0, D.y1); plant(D.x1, D.y1); plant(D.x0 + 7, D.y0);

  // ----- 走廊 -----
  const Hh = rooms.hall;
  for (let x = Hh.x0 + 1; x < Hh.x1; x += 9) lights.push({ x: x * T, y: Hh.y0 * T + 16, r: 45, a: 0.14 });
  // door mats
  M.doors.forEach(d => flats.push(c => { c.fillStyle = 'rgba(90,60,40,0.35)'; c.fillRect(d.x * T + 1, d.y * T + 1, T - 2, T - 2); }));
}
function greyOut(ctx, x, y, w, h) { ctx.save(); ctx.globalCompositeOperation = 'saturation'; ctx.fillStyle = '#888'; ctx.fillRect(x, y, w, h); ctx.restore(); ctx.fillStyle = 'rgba(70,70,80,0.25)'; ctx.fillRect(x, y, w, h); }

// ======================================================================
//  A* PATHFINDING (4-neighbour, walls & furniture blocked)
// ======================================================================
function astar(M, sx, sy, tx, ty) {
  const { W, H, blocked } = M; const key = (x, y) => y * W + x;
  const open = [[sx, sy]]; const g = new Map([[key(sx, sy), 0]]); const from = new Map(); const f = new Map([[key(sx, sy), Math.abs(tx - sx) + Math.abs(ty - sy)]]);
  const closed = new Set();
  while (open.length) {
    let bi = 0; for (let i = 1; i < open.length; i++) if (f.get(key(...open[i])) < f.get(key(...open[bi]))) bi = i;
    const [x, y] = open.splice(bi, 1)[0]; const k = key(x, y);
    if (x === tx && y === ty) { const path = [[x, y]]; let c = k; while (from.has(c)) { c = from.get(c); path.push([c % W, Math.floor(c / W)]); } return path.reverse(); }
    closed.add(k);
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const nk = key(nx, ny); if (closed.has(nk)) continue;
      if (blocked[ny][nx] && !(nx === tx && ny === ty)) continue;
      const cost = (M.softCost && M.softCost[nk]) || 1;
      const ng = g.get(k) + cost;
      if (!g.has(nk) || ng < g.get(nk)) { g.set(nk, ng); from.set(nk, k); f.set(nk, ng + Math.abs(tx - nx) + Math.abs(ty - ny)); if (!open.some(p => p[0] === nx && p[1] === ny)) open.push([nx, ny]); }
    }
  }
  return null;
}

// ======================================================================
//  AGENTS
// ======================================================================
const DIRS = { down: 0, up: 1, left: 2, right: 3 };
class Agent {
  constructor(M, entry, idx, desk) {
    this.M = M; this.e = entry; this.idx = idx; this.desk = desk;
    this.sprite = entry.sprite || CHAR_POOL[idx % CHAR_POOL.length];
    this.tx = desk.chair.x; this.ty = desk.chair.y;
    this.x = this.tx * T; this.y = this.ty * T; this.dir = 'up'; this.dist = 0;
    this.state = 'sit'; this.timer = 1e9; this.path = null; this.activity = '在工位工作';
    this.poi = null; this.waitSpot = null; this.preferZone = null;
    const st = entry.status;
    if (st === '等待批准') { this.timer = rand(0.3, 2.5); this.activity = '在工位'; }
    else if (isMeeting(st)) { this.timer = 1e9; this.activity = MEET_NOTE; this.state = 'meet'; }
    else if (isRoaming(st)) { this.timer = 0.12 + (idx % 10) * 0.1; this.activity = isFree(st) ? '准备去转转' : '准备去休息'; }
  }
  sitInMeeting(i) {
    const seats = this.M.meetSeats || [];
    const seat = seats[i] || seats[seats.length - 1];
    if (!seat) return;
    this.seat = seat;
    this.tx = seat.x; this.ty = seat.y;
    this.x = seat.px - CHAR / 2; this.y = seat.py - 13;   // 人的中心落在椅子中心，略微上提像坐着
    this.dir = seat.face || 'up';
    this.state = 'meet'; this.path = null; this.timer = 1e9;
    this.activity = MEET_NOTE;
  }
  seated() { return this.state === 'sit' && !this.path; }
  goTo(tx, ty, then) {
    const p = astar(this.M, this.tx, this.ty, tx, ty);
    if (!p) { then && then(false); return; }
    p.shift(); this.path = p; this.onArrive = then; this.state = 'walk';
  }
  update(dt) {
    const st = this.e.status;
    if (this.path) {
      let move = SPEED * dt;
      while (move > 0 && this.path.length) {
        const [nx, ny] = this.path[0]; const gx = nx * T, gy = ny * T;
        const dx = gx - this.x, dy = gy - this.y; const d = Math.abs(dx) + Math.abs(dy);
        if (Math.abs(dx) > 0.01) this.dir = dx > 0 ? 'right' : 'left'; else if (Math.abs(dy) > 0.01) this.dir = dy > 0 ? 'down' : 'up';
        if (d <= move) { this.x = gx; this.y = gy; this.tx = nx; this.ty = ny; this.path.shift(); move -= d; this.dist += d; }
        else { this.x += Math.sign(dx) * Math.min(Math.abs(dx), move); this.y += Math.sign(dy) * Math.min(Math.abs(dy), move); this.dist += move; move = 0; }
      }
      if (!this.path.length) { this.path = null; const cb = this.onArrive; this.onArrive = null; cb && cb(true); }
      return;
    }
    this.timer -= dt;
    if (st === '等待批准') {
      if (this.state === 'sit' && this.timer <= 0) {
        const spot = this.M.waitSpots.find(s => !s.busy) || this.M.waitSpots[this.M.waitSpots.length - 1];
        spot.busy = this; this.waitSpot = spot; this.activity = '在老板办公室门口等待批准';
        this.goTo(spot.x, spot.y, () => { this.state = 'wait'; this.dir = 'left'; this.timer = rand(3, 7); });
        this.state = 'walk';
      } else if (this.state === 'wait' && this.timer <= 0) { this.dir = Math.random() < 0.75 ? 'left' : pick(['down', 'up']); this.timer = rand(1.5, 4); }
      return;
    }
    if (isMeeting(st)) {
      if (this.state !== 'meet') this.state = 'meet';
      this.timer = 1e9;
      return;
    }
    if (isRoaming(st)) {
      if ((this.state === 'sit' || this.state === 'idle') && this.timer <= 0) this.goRoam();
    }
    // 真正在做：留在自己的工位，不走开
  }
  occupiedTiles() {
    const set = new Set();
    (this.M.agents || []).forEach(a => {
      if (a === this) return;
      set.add(a.tx + ',' + a.ty);
      if (a.path && a.path.length) { const [x, y] = a.path[a.path.length - 1]; set.add(x + ',' + y); }
    });
    return set;
  }
  roamZones() { return isFree(this.e.status) ? ROAM_ZONES : REST_ZONES; }
  zoneBounds(z) { return z === 'shared' ? SHARED : this.M.rooms[z]; }
  pickRoamPoi() {
    const taken = this.occupiedTiles();
    const last = this.poi && this.poi.zone;
    const zones = this.roamZones();
    const order = [];
    if (this.preferZone) order.push(this.preferZone);
    zones.forEach(z => { if (!order.includes(z) && z !== last) order.push(z); });
    if (last && !order.includes(last)) order.push(last);
    const others = (this.M.agents || []).filter(a => a !== this && isRoaming(a.e.status));
    const score = p => {
      let d = 99;
      others.forEach(a => { d = Math.min(d, Math.abs(a.tx - p.x) + Math.abs(a.ty - p.y)); });
      return d;
    };
    for (const z of order) {
      const free = this.M.pois.filter(p => p.zone === z && !p.busy && !taken.has(p.x + ',' + p.y));
      if (free.length) {
        free.sort((a, b) => score(b) - score(a) || (a.x - b.x) || (a.y - b.y));
        return free[0];
      }
    }
    for (const z of order) {
      const r = this.zoneBounds(z); if (!r) continue;
      const cells = [];
      for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) {
        if (!this.M.blocked[y] || this.M.blocked[y][x] || taken.has(x + ',' + y)) continue;
        cells.push({ x, y, face: pick(['up', 'down', 'left', 'right']), zone: z, label: '在' + (ZONE_CN[z] || z) + '走走', busy: null, ephemeral: true });
      }
      if (cells.length) { cells.sort((a, b) => score(b) - score(a)); return cells[Math.floor(cells.length * 0.3)]; }
    }
    return null;
  }
  goRoam() {
    if (this.poi && !this.poi.ephemeral) this.poi.busy = null;
    const p = this.pickRoamPoi();
    if (!p) { this.timer = rand(2, 4); return; }
    if (!p.ephemeral) p.busy = this;
    this.poi = p;
    const zones = this.roamZones();
    const i = zones.indexOf(p.zone);
    this.preferZone = zones[(Math.max(0, i) + 1 + (this.idx % 2)) % zones.length];
    this.activity = '前往' + (ZONE_CN[p.zone] || p.zone);
    this.goTo(p.x, p.y, ok => {
      if (!ok) {
        if (!p.ephemeral) p.busy = null;
        this.poi = null; this.timer = 0.4; this.state = 'idle';
        return;
      }
      this.state = 'idle'; this.dir = p.face || this.dir; this.activity = p.label; this.timer = rand(3.5, 8);
    });
  }
  frame() {
    if (this.path) return Math.floor(this.dist / 5) % 4;
    return 0;
  }
  inMeeting() { return this.state === 'meet' && !this.path; }
  drawPos() {
    let ox = 0, oy = 0;
    if (this.seated()) { ox = 6; oy = -8; }
    if (this.inMeeting()) {
      oy = Math.floor(performance.now() / 520 + this.idx) % 2 ? -1 : 0;   // 轻轻点头
    }
    if (this.state === 'wait' && !this.path) oy = Math.floor(performance.now() / 400 + this.idx) % 2 ? -1 : 0;
    return { x: this.x + ox, y: this.y + oy };
  }
  base() { return (this.seated() || this.inMeeting()) ? this.y + CHAR - 2 : this.y + CHAR; }
  draw(ctx) {
    const im = IMG['ch_' + this.sprite]; const p = this.drawPos();
    if (!this.seated() && IMG.shadow) ctx.drawImage(IMG.shadow, 0, 0, 12, 7, Math.round(p.x + (CHAR - 16) / 2), Math.round(p.y + CHAR - 6), 16, 9);
    if (!im) { ctx.fillStyle = '#f0f'; ctx.fillRect(p.x + 4, p.y + 2, 8, 12); return; }
    let fr = this.frame(); let dir = this.dir;
    if (this.seated()) { dir = 'up'; fr = 0; }
    if (this.inMeeting()) fr = 0;
    ctx.drawImage(im, DIRS[dir] * 16, fr * 16, 16, 16, Math.round(p.x), Math.round(p.y), CHAR, CHAR);
    if (this.seated()) { // typing hands bob
      const t = performance.now() / 120 + this.idx * 3;
      const hx = Math.round(p.x) + (Math.floor(t) % 2 ? 4 : 14), hy = Math.round(p.y) + 12;
      ctx.fillStyle = '#f6d2a8'; ctx.fillRect(hx, hy, 2, 1);
    }
  }
}

function parseLastActive(e) {
  if (!e) return 0;
  if (e.last_active) {
    const t = Date.parse(e.last_active);
    if (!Number.isNaN(t)) return t;
  }
  const m = String(e.updated || '').match(/(\d{2})-(\d{2})\s+(\d{2}):(\d{2})/);
  if (!m) return 0;
  const t = Date.parse(`2026-${m[1]}-${m[2]}T${m[3]}:${m[4]}:00+08:00`);
  return Number.isNaN(t) ? 0 : t;
}
const STALE_MS = 3 * 24 * 60 * 60 * 1000;
function isStale(e, now) {
  const t = parseLastActive(e);
  if (!t) return false;
  return (now - t) > STALE_MS;
}
// 根据备注判断是否「真的在做」：已交/已交付/待命/待选/待确认/待补/暂缓 → 空闲可走动；否则「在做」留在工位。
const DONE_NOTE = /已交|已交付|已入账|待命|待选|待确认|待补|暂缓/;
function inferWorking(e) {
  if (!e) return false;
  if (typeof e.working === 'boolean') return e.working;
  const st = e.status || '';
  const note = String(e.note || '');
  if (st === '等待批准' || isMeeting(st) || isResting(st)) return false;
  if (DONE_NOTE.test(note)) return false;
  return st === '在做' || st === '工作中';
}
// CEO 2026-12-04：默认绿灯；没做东西的标空闲可走动，仍为绿色；真的在做的留在工位。
// 等待批准 / 开会中保留原色；仅 last_active 距今超过 3 天才灰色。不再留守。
function applyActivityStatus(entries, boss) {
  const now = Date.now();
  const apply = e => {
    if (!e) return;
    e.stay = false;
    const wrk = inferWorking(e);
    e.working = wrk;
    if (e.status === '等待批准' || isMeeting(e.status)) return;
    if (isStale(e, now)) { e.status = '休息中'; e.working = false; }
    else if (wrk) e.status = '在做';
    else e.status = '空闲';
  };
  (entries || []).forEach(apply);
  apply(boss);
}
function isMeetingExcluded(e) { return e.id === 'ayin' || e.name === '阿印'; }
function areaOf(e) {
  if (e && (e.id === 'yingxin' || e.office === 'boss' || e.dept === '老板娘' || e.area === 'boss')) return 'boss';
  const o = OFFICES.find(o => (e.office && e.office === o.key) || (!e.office && e.dept === o.dept));
  if (o) return o.key;
  const g = GROUPS.find(g => (e.zone && e.zone === g.key) || (!e.zone && g.depts.includes(e.dept)));
  return g ? g.key : (e.area || null);
}
function enforceBusyFloor(entries) {
  // 新规则（CEO 2026-12-04）：会议室不一定要有人。只有 status.json 里真正开会的人才进会议室；
  // 闲置人员保持休息中，可在休息区走动。不再把闲置人员自动推进会议室。
  // 阿印：部门暂缓设立，不参加展示会议。
  entries.forEach(e => {
    if (isMeetingExcluded(e)) {
      if (isMeeting(e.status)) e.status = '休息中';
      e.note = '部门暂缓设立';
    }
  });
}

// ---------- banner / 自动刷新 ----------
function setBanner(data) {
  const bar = document.getElementById('noticebar'), el = document.getElementById('notice');
  if (data.offline || !data.updated || data.updated === '–') { el.textContent = data.notice || '状态暂时无法获取 · 显示离线占位'; bar.classList.add('stale'); return; }
  el.textContent = '最后更新 ' + data.updated;
  bar.classList.remove('stale');
}
function scheduleRefresh(data) {
  // CEO 已关掉自动同步，页面不再定时刷新。
}

// ======================================================================
//  MAIN
// ======================================================================
async function main() {
  const data = await loadData();
  applyMeetingTitle(data);
  const entries = (data.departments || []).map((e, i) => ({ id: e.id || 'd' + i, name: e.name || '?', dept: e.dept || '', status: e.status || '在做', note: e.note || '', updated: e.updated || '', last_active: e.last_active || '', working: e.working, sprite: e.sprite, zone: e.zone, office: e.office, area: e.area, stay: false }));
  const boss = Object.assign({}, data.boss || { name: 'Elvin', dept: 'CEO', status: '在做', note: '' });
  applyActivityStatus(entries, boss);
  enforceBusyFloor(entries);
  document.getElementById('count').textContent = entries.length;
  document.getElementById('source').textContent = data._source;
  setBanner(data);
  scheduleRefresh(data);

  const sprites = new Set([BOSS_SPRITE]); entries.forEach((e, i) => sprites.add(e.sprite || CHAR_POOL[i % CHAR_POOL.length]));
  await Promise.all([loadImg('ken', 'assets/kenney_indoor.png'), loadImg('pig', 'assets/pixeloffice_assets.png'), loadImg('shadow', 'assets/chars/Shadow.png'),
    ...[...sprites].map(s => loadImg('ch_' + s, 'assets/chars/' + s + '.png'))]);

  const M = buildMap(entries);
  furnish(M, entries);
  // soft cost: discourage walking through other people's chairs
  M.softCost = {}; M.desks.forEach(d => { M.softCost[d.chair.y * M.W + d.chair.x] = 8; });
  const NW = M.W * T, NH = M.H * T;

  // static background
  const bg = document.createElement('canvas'); bg.width = NW; bg.height = NH; const bc = bg.getContext('2d');
  for (let y = 0; y < M.H; y++) for (let x = 0; x < M.W; x++) { const z = M.grid[y][x]; if (z !== '#') FLOORS[M.rooms[z].floor](bc, x, y); }
  // shade floor under walls (ambient occlusion)
  for (let y = 1; y < M.H; y++) for (let x = 0; x < M.W; x++) if (M.grid[y][x] !== '#' && M.grid[y - 1][x] === '#') { bc.fillStyle = 'rgba(60,35,20,0.22)'; bc.fillRect(x * T, y * T, T, 3); }
  M.flats.forEach(f => f(bc));
  drawWalls(bc, M);
  // door frames
  M.doors.forEach(d => { if (d.vertical) { bc.fillStyle = '#7a573c'; if (M.grid[d.y - 1][d.x] === '#') bc.fillRect(d.x * T, d.y * T, T, 2); if (M.grid[d.y + 1][d.x] === '#') bc.fillRect(d.x * T, d.y * T + T - 2, T, 2); } if (!d.vertical) { bc.fillStyle = '#7a573c'; const left = M.grid[d.y][d.x - 1] === '#', right = M.grid[d.y][d.x + 1] === '#'; if (left) bc.fillRect(d.x * T, d.y * T, 2, T); if (right) bc.fillRect(d.x * T + T - 2, d.y * T, 2, T); } });

  // light layer
  const lg = document.createElement('canvas'); lg.width = NW; lg.height = NH; const lc = lg.getContext('2d');
  lc.fillStyle = 'rgba(40,22,60,0.20)'; lc.fillRect(0, 0, NW, NH);
  lc.globalCompositeOperation = 'destination-out';
  M.lights.forEach(L => { const g = lc.createRadialGradient(L.x, L.y, 0, L.x, L.y, L.r); g.addColorStop(0, `rgba(0,0,0,${Math.min(1, L.a * 4)})`); g.addColorStop(1, 'rgba(0,0,0,0)'); lc.fillStyle = g; lc.fillRect(L.x - L.r, L.y - L.r, L.r * 2, L.r * 2); });
  const glow = document.createElement('canvas'); glow.width = NW; glow.height = NH; const gc = glow.getContext('2d');
  M.lights.forEach(L => { const g = gc.createRadialGradient(L.x, L.y, 0, L.x, L.y, L.r); const col = L.cool ? '120,200,255' : '255,196,120'; g.addColorStop(0, `rgba(${col},${L.a})`); g.addColorStop(1, `rgba(${col},0)`); gc.fillStyle = g; gc.fillRect(L.x - L.r, L.y - L.r, L.r * 2, L.r * 2); });

  // agents
  const agents = [];
  entries.forEach((e, i) => agents.push(new Agent(M, e, i, M.desks[i])));
  M.agents = agents;
  agents.filter(a => isMeeting(a.e.status)).forEach((a, i) => a.sitInMeeting(i));
  const roamers = agents.filter(a => isRoaming(a.e.status));
  roamers.forEach((a, i) => {
    a.preferZone = a.roamZones()[i % a.roamZones().length];
    const p = a.pickRoamPoi();
    if (!p) { a.timer = 0.08 + (i % 10) * 0.1; return; }
    if (!p.ephemeral) p.busy = a;
    a.poi = p;
    a.tx = p.x; a.ty = p.y; a.x = p.x * T; a.y = p.y * T;
    a.dir = p.face || 'down'; a.state = 'idle'; a.path = null;
    a.activity = p.label; a.timer = 2 + (i % 5) * 0.8;
    const zs = a.roamZones(); const zi = zs.indexOf(p.zone);
    a.preferZone = zs[(Math.max(0, zi) + 1 + (a.idx % 2)) % zs.length];
  });
  M.agentAtDesk = i => agents.some(a => a.idx === i && a.seated());
  const elvin = { e: { ...boss, name: boss.name || 'Elvin' }, x: M.bossSeat.x * T, y: M.bossSeat.y * T + 4, dir: 'down', t: 4,
    draw(ctx) { const im = IMG['ch_' + BOSS_SPRITE]; if (im) ctx.drawImage(im, DIRS[this.dir] * 16, 0, 16, 16, this.x, this.y, CHAR, CHAR); },
    update(dt) { this.t -= dt; if (this.t < 0) { this.dir = this.dir === 'down' ? pick(['left', 'right', 'down']) : 'down'; this.t = this.dir === 'down' ? rand(4, 8) : rand(1, 2); } },
    base() { return this.y + CHAR; } };

  // ---------- camera: viewport canvas + HTML name tags ----------
  const cv = document.getElementById('office'); const ctx = cv.getContext('2d');
  const wrap = document.getElementById('mapwrap');
  const tagLayer = document.getElementById('tags');
  const zoneLayer = document.getElementById('zones');
  const zoomPct = document.getElementById('zoomPct');
  const scene = document.createElement('canvas'); scene.width = NW; scene.height = NH; const sc = scene.getContext('2d');

  const ZOOM_STEPS = [2, 3, 4, 5, 6];
  const MIN_LABEL_PX = 11;
  let DPR = window.devicePixelRatio || 1;
  let zoom = 4, camX = 0, camY = 0, viewW = 0, viewH = 0;
  let hoverId = null;

  const isMobile = () => wrap.clientWidth < 700;
  function fitZoomVal() {
    // 整层 1024×576（16:9）。按容器宽高取较小值，保证全图可见（不再设 0.75 下限，避免窄屏裁切）。
    if (viewW < 8 || viewH < 8) return 1;
    return Math.min(viewW / NW, viewH / NH);
  }
  function isNarrow() { return wrap.clientWidth <= 600; }
  function labelScale(cssPx) {
    // 名字标签在屏幕坐标系：不随地图缩小。窄屏用更小字号，避免全图时互相重叠。
    const min = isNarrow() ? 8 : MIN_LABEL_PX;
    return Math.max(1, min / cssPx);
  }
  function fitToWindow() {
    setZoom(fitZoomVal());
    camX = (NW * zoom - viewW) / 2;
    camY = (NH * zoom - viewH) / 2;
    clampCam();
  }
  function clampCam() {
    const maxX = Math.max(0, NW * zoom - viewW);
    const maxY = Math.max(0, NH * zoom - viewH);
    camX = Math.min(maxX, Math.max(0, camX));
    camY = Math.min(maxY, Math.max(0, camY));
    // snap to device pixels so texels stay crisp
    camX = Math.round(camX * DPR) / DPR;
    camY = Math.round(camY * DPR) / DPR;
  }
  function resizeCanvas() {
    DPR = window.devicePixelRatio || 1;
    viewW = wrap.clientWidth; viewH = wrap.clientHeight;
    cv.width = Math.max(1, Math.round(viewW * DPR));
    cv.height = Math.max(1, Math.round(viewH * DPR));
    cv.style.width = viewW + 'px'; cv.style.height = viewH + 'px';
  }
  function setZoom(z, focus) {
    const prev = zoom;
    zoom = Math.max(fitZoomVal(), Math.min(6, z));
    if (focus) {
      const worldX = (camX + focus.x) / prev, worldY = (camY + focus.y) / prev;
      camX = worldX * zoom - focus.x; camY = worldY * zoom - focus.y;
    } else {
      const cx = viewW / 2, cy = viewH / 2;
      const worldX = (camX + cx) / prev, worldY = (camY + cy) / prev;
      camX = worldX * zoom - cx; camY = worldY * zoom - cy;
    }
    clampCam();
    const shown = Math.round(zoom * 10) / 10;
    zoomPct.textContent = (Math.abs(shown - Math.round(shown)) < 0.05 ? Math.round(shown) : shown) + '×';
  }
  function defaultCam() {
    const wr = M.rooms.work, br = M.rooms.boss;
    // Desktop: include Elvin's desk + the door + first work columns.
    // Mobile: the door and first desks (narrow view can't fit the boss desk too).
    const left = isMobile() ? (wr.x0 - 2) * T : (br.x0 + 3) * T;
    camX = left * zoom;
    // Leave room above Elvin's seat so his name tag isn't clipped
    const top = M.bossSeat ? M.bossSeat.y * T - 20 : wr.y0 * T - 8;
    camY = Math.max(0, top * zoom);
    clampCam();
  }

  // zone labels (HTML, updated with camera)
  zoneLayer.innerHTML = '';
  const zoneEls = {};
  for (const k in M.rooms) {
    if (k === 'hall' || M.rooms[k].noTag) continue;
    const r = M.rooms[k];
    const el = document.createElement('div');
    el.className = 'zonetag' + (k === 'boss' ? ' boss' : '');
    el.textContent = r.name;
    zoneLayer.appendChild(el);
    zoneEls[k] = el;
  }
  // 部门门牌（HTML，随镜头移动）
  const signEls = M.signs.map(sg => {
    const el = document.createElement('div');
    el.className = 'zonetag dept' + (sg.office ? ' office' : '');
    el.style.borderLeftColor = sg.color;
    el.textContent = sg.name;
    zoneLayer.appendChild(el);
    return { sg, el };
  });
  const meetBanner = document.createElement('button');
  meetBanner.type = 'button';
  meetBanner.id = 'meet-banner';
  meetBanner.className = 'meet-banner';
  meetBanner.setAttribute('aria-label', MEET_TITLE);
  zoneLayer.appendChild(meetBanner);
  meetBanner.addEventListener('click', ev => {
    ev.preventDefault(); ev.stopPropagation();
    const r = meetBanner.getBoundingClientRect(), pr = document.getElementById('stage').getBoundingClientRect();
    showMeetTitleTip(r.left + r.width / 2, r.bottom, pr);
  });
  meetBanner.addEventListener('pointerdown', ev => ev.stopPropagation());
  function showMeetTitleTip(x, y, pr) {
    const tip = document.getElementById('tip');
    tip.innerHTML = `<b>会议室</b><span class="d">展示用</span><br><span class="chip" style="background:#8b6cc9">开会中</span><div class="n">${esc(MEET_TITLE)}</div>`;
    tip.hidden = false;
    let L = x - pr.left + 10, Tp = y - pr.top + 8;
    if (L + 240 > pr.width) L = Math.max(4, x - pr.left - 250);
    if (Tp + 140 > pr.height) Tp = Math.max(4, y - pr.top - 120);
    tip.style.left = L + 'px'; tip.style.top = Tp + 'px';
  }
  function placeMeetBanner() {
    const r = M.rooms.meet; if (!r) return;
    const compact = zoom < 0.85;
    meetBanner.textContent = compact ? MEET_TITLE_SHORT : MEET_TITLE;
    meetBanner.classList.toggle('compact', compact);
    const roomW = (r.x1 - r.x0 + 1) * T * zoom;
    const maxW = compact ? Math.max(112, Math.min(128, roomW + 4)) : Math.max(180, Math.min(roomW - 6, viewW - 16));
    meetBanner.style.maxWidth = maxW + 'px';
    const x = r.x0 * T * zoom - camX + 6;
    const bh = meetBanner.offsetHeight || 45;
    const y = compact ? (r.y0 * T - 14) * zoom - camY : r.y0 * T * zoom - camY - bh + 6;   // 放大时贴在会议室上沿外侧，不盖住围坐的人
    meetBanner.style.transform = `translate(${x}px, ${y}px)`;
    meetBanner.style.visibility = (x > viewW + 20 || y > viewH + 20 || x < -180 || y < -60) ? 'hidden' : 'visible';
  }
  function placeZones() {
    signEls.forEach(({ sg, el }) => {
      const x = sg.x * zoom - camX, y = sg.y * zoom - camY;
      const sc = labelScale(isNarrow() ? 9 : 13);
      el.style.transform = `translate(${x}px, ${y}px) scale(${sc})`;
      el.style.transformOrigin = 'top left';
      el.style.visibility = (x > viewW + 20 || y > viewH + 10 || x < -200 || y < -30) ? 'hidden' : 'visible';
    });
    const short = zoom < 2.2 || viewW < 520;
    for (const k in zoneEls) {
      const r = M.rooms[k], el = zoneEls[k];
      if (k === 'meet') { el.style.visibility = 'hidden'; continue; } // 改由会议标题横幅显示
      el.textContent = short && r.short ? r.short : r.name;
      const x = r.x0 * T * zoom - camX + 8, y = r.y0 * T * zoom - camY + 6;
      el.style.transform = `translate(${x}px, ${y}px)`;
      el.style.visibility = (x > viewW + 40 || y > viewH + 20 || x < -160 || y < -40) ? 'hidden' : 'visible';
    }
    placeMeetBanner();
  }

  // name tags (HTML overlays, crisp text, always visible)
  tagLayer.innerHTML = '';
  function makeTag(id, name, extra) {
    const el = document.createElement('div');
    el.className = 'nametag' + (extra ? ' ' + extra : '');
    el.dataset.id = id;
    el.innerHTML = `<span class="nm"></span><span class="bd"></span>`;
    el.querySelector('.nm').textContent = name;
    tagLayer.appendChild(el);
    return el;
  }
  const agentTags = agents.map(a => makeTag(a.e.id, a.e.name, isMeeting(a.e.status) ? 'meet' : isResting(a.e.status) ? 'rest' : ''));
  const elvinTag = makeTag('elvin', 'Elvin（CEO）', 'boss');

  function placeTag(el, wx, wy, status, opts = {}) {
    const s = statusOf(status);
    const bd = el.querySelector('.bd');
    bd.style.background = s.color;
    bd.textContent = opts.stay ? '守' : s.glyph;
    el.classList.toggle('stay', !!opts.stay);
    if (opts.label != null) el.querySelector('.nm').textContent = opts.label;
    el.classList.toggle('waiting', !!opts.waiting);
    el.classList.toggle('rest', isResting(status));
    el.classList.toggle('meet', isMeeting(status));
    el.classList.toggle('hover', hoverId && hoverId === el.dataset.id);
    let ox = 0, oy = 0, origin = 'translate(-50%, calc(-100% - 6px))';
    if (isMeeting(status)) {
      if (zoom < 0.7) { el.style.visibility = 'hidden'; return; } // 全图缩小时标题横幅已说明会议，避免名字盖住标题
      if (opts.meetBelow) { oy = 2; ox = (opts.meetDx || 0) * zoom; origin = 'translate(-50%, 0)'; }   // 圈子下半的人：名字放脚下；上半放头顶
    }
    if (opts.waiting) {
      ox = -12; oy = 10 + (opts.waitI || 0) * 6; origin = 'translate(-100%, -30%)';
      const leftEdge = wx * zoom - camX + ox - 130; // approx tag width
      if (leftEdge < 8) { ox = 0; oy = 0; origin = 'translate(-50%, calc(-100% - 6px))'; }
    }
    const x = wx * zoom - camX + ox, y = wy * zoom - camY + oy;
    const cssPx = isNarrow() ? 9 : (isMobile() ? 14 : 16);
    const tagScale = labelScale(cssPx);
    el.style.transform = `translate(${x}px, ${y}px) ${origin} scale(${tagScale})`;
    el.style.visibility = (x < -80 || y < -40 || x > viewW + 80 || y > viewH + 40) ? 'hidden' : 'visible';
  }
  function syncTags() {
    agents.forEach((a, i) => {
      const p = a.drawPos();
      const waiting = a.e.status === '等待批准' && a.state === 'wait' && !a.path;
      const waitI = (waiting && a.waitSpot) ? Math.max(0, a.M.waitSpots.indexOf(a.waitSpot)) : 0;
      const meetI = isMeeting(a.e.status) ? agents.filter(x => isMeeting(x.e.status)).indexOf(a) : 0;
      const meetBelow = isMeeting(a.e.status) && a.seat && a.seat.below;
      placeTag(agentTags[i], p.x + CHAR / 2, meetBelow ? p.y + CHAR : p.y + 2, a.e.status, {
        waiting, waitI, meetI, meetBelow, meetDx: a.seat ? a.seat.tagDx : 0, stay: a.e.stay,
        label: waiting ? `${a.e.name} · 等待批准` : a.e.name
      });
    });
    placeTag(elvinTag, elvin.x + CHAR / 2, elvin.y + 2, elvin.e.status, { label: 'Elvin（CEO）' });
    placeZones();
    clampOverlays();
    avoidZoombar();
    uncrowdTags();
    avoidZoombar();
  }
  function overlayInset(wr) {
    const pad = 2;
    const inset = { top: pad, right: pad, bottom: pad, left: pad };
    const zb = document.getElementById('zoombar');
    if (!zb) return inset;
    const zr = zb.getBoundingClientRect();
    const overlaps = zr.right > wr.left && zr.left < wr.right && zr.bottom > wr.top && zr.top < wr.bottom;
    // 只在缩放条位于地图下半（手机）时给名字让出底部空间；桌面缩放条在右上，保持 v5 行为
    if (overlaps && zr.top > wr.top + wr.height * 0.55) {
      inset.bottom = Math.max(inset.bottom, wr.bottom - zr.top + 4);
    }
    return inset;
  }
  function clampOverlays() {
    const wr = wrap.getBoundingClientRect();
    const inset = overlayInset(wr);
    const els = [...tagLayer.children, ...zoneLayer.children];
    els.forEach(el => {
      if (el.style.visibility === 'hidden') return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      let dx = 0, dy = 0;
      const maxW = wr.width - inset.left - inset.right;
      const maxH = wr.height - inset.top - inset.bottom;
      if (r.width >= maxW) dx = wr.left + inset.left - r.left;
      else {
        if (r.left < wr.left + inset.left) dx = wr.left + inset.left - r.left;
        if (r.right + dx > wr.right - inset.right) dx = wr.right - inset.right - r.right;
      }
      if (r.height >= maxH) dy = wr.top + inset.top - r.top;
      else {
        if (r.top < wr.top + inset.top) dy = wr.top + inset.top - r.top;
        if (r.bottom + dy > wr.bottom - inset.bottom) dy = wr.bottom - inset.bottom - r.bottom;
      }
      if (dx || dy) el.style.transform += ` translate(${dx}px, ${dy}px)`;
    });
  }
  function hitBox(a, b, gap) {
    const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
    const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
    return ox > gap && oy > gap ? { ox, oy } : null;
  }
  function clampDelta(wr, inset, r, dx, dy) {
    if (r.left + dx < wr.left + inset.left) dx = wr.left + inset.left - r.left;
    if (r.right + dx > wr.right - inset.right) dx = wr.right - inset.right - r.right;
    if (r.top + dy < wr.top + inset.top) dy = wr.top + inset.top - r.top;
    if (r.bottom + dy > wr.bottom - inset.bottom) dy = wr.bottom - inset.bottom - r.bottom;
    return { dx, dy };
  }
  function avoidZoombar() {
    const zb = document.getElementById('zoombar');
    if (!zb) return;
    const zr = zb.getBoundingClientRect();
    const wr = wrap.getBoundingClientRect();
    const inset = overlayInset(wr);
    const bar = { left: zr.left, right: zr.right, top: zr.top, bottom: zr.bottom };
    const barAtBottom = zr.top > wr.top + wr.height * 0.55;
    const els = [...tagLayer.children, ...zoneLayer.children].filter(el => el.style.visibility !== 'hidden');
    els.forEach(el => {
      const r = el.getBoundingClientRect();
      const hit = hitBox(r, bar, 0);
      if (!hit) return;
      let dx = 0, dy = 0;
      if (barAtBottom) dy = zr.top - 2 - r.bottom;
      else {
        const toLeft = zr.left - 2 - r.right;
        if (r.left + toLeft >= wr.left + inset.left) dx = toLeft;
        else dy = zr.bottom + 2 - r.top;
      }
      const d = clampDelta(wr, inset, r, dx, dy);
      if (d.dx || d.dy) el.style.transform += ` translate(${d.dx}px, ${d.dy}px)`;
    });
  }
  function uncrowdTags() {
    // 仅窄屏：把互相重叠或盖住角色的标签轻轻推开。桌面不跑，保证和 v5 一致。
    if (!isNarrow()) return;
    const wr = wrap.getBoundingClientRect();
    const inset = overlayInset(wr);
    const names = [...tagLayer.querySelectorAll('.nametag')].filter(el => el.style.visibility !== 'hidden');
    const zones = [...zoneLayer.children].filter(el => el.style.visibility !== 'hidden');
    const sprites = agents.map(a => {
      const p = a.drawPos();
      return { id: a.e.id, left: wr.left + p.x * zoom - camX, top: wr.top + p.y * zoom - camY, w: CHAR * zoom, h: CHAR * zoom, meetBelow: !!(isMeeting(a.e.status) && a.seat && a.seat.below) };
    });
    sprites.push({ id: 'elvin', left: wr.left + elvin.x * zoom - camX, top: wr.top + elvin.y * zoom - camY, w: CHAR * zoom, h: CHAR * zoom, meetBelow: false });
    const rectOf = el => el.getBoundingClientRect();
    const zbEl = document.getElementById('zoombar');
    const bar = zbEl ? zbEl.getBoundingClientRect() : null;
    const shift = (el, r, dx, dy) => {
      const d = clampDelta(wr, inset, r, dx, dy);
      if (!(d.dx || d.dy)) return false;
      if (bar) {
        const nxt = { left: r.left + d.dx, right: r.right + d.dx, top: r.top + d.dy, bottom: r.bottom + d.dy };
        const hit = hitBox(nxt, bar, 0);
        if (hit) {
          if (bar.top > wr.top + wr.height * 0.55) d.dy -= hit.oy + 1;
          else d.dx -= (nxt.right > bar.left ? hit.ox + 1 : 0);
          const d2 = clampDelta(wr, inset, r, d.dx, d.dy);
          d.dx = d2.dx; d.dy = d2.dy;
          const nxt2 = { left: r.left + d.dx, right: r.right + d.dx, top: r.top + d.dy, bottom: r.bottom + d.dy };
          if (hitBox(nxt2, bar, 0) || (!(d.dx || d.dy))) return false;
        }
      }
      el.style.transform += ` translate(${d.dx}px, ${d.dy}px)`;
      return true;
    };
    const separate = (elA, elB, a, b, moveA, moveB) => {
      const hit = hitBox(a, b, 0);
      if (!hit) return false;
      let dx = 0, dy = 0;
      if (hit.ox <= hit.oy) {
        const dir = ((a.left + a.right) / 2 <= (b.left + b.right) / 2) ? -1 : 1;
        dx = dir * (hit.ox / 2 + 0.5);
      } else {
        const dir = ((a.top + a.bottom) / 2 <= (b.top + b.bottom) / 2) ? -1 : 1;
        dy = dir * (hit.oy / 2 + 0.5);
      }
      let moved = false;
      if (moveA) moved = shift(elA, a, moveB ? dx : dx * 2, moveB ? dy : dy * 2) || moved;
      if (moveB) moved = shift(elB, b, moveA ? -dx : -dx * 2, moveA ? -dy : -dy * 2) || moved;
      return moved;
    };
    for (let iter = 0; iter < 12; iter++) {
      let moved = false;
      const nr = names.map(rectOf);
      for (let i = 0; i < names.length; i++) {
        for (let j = i + 1; j < names.length; j++) {
          if (separate(names[i], names[j], nr[i], nr[j], true, true)) {
            moved = true; nr[i] = rectOf(names[i]); nr[j] = rectOf(names[j]);
          }
        }
      }
      for (let i = 0; i < names.length; i++) {
        const id = names[i].dataset.id;
        for (const s of sprites) {
          const sr = { left: s.left, right: s.left + s.w, top: s.top, bottom: s.top + s.h };
          if (s.id === id) {
            const top = s.meetBelow ? sr.top : sr.top + s.h * 0.4;
            const bottom = s.meetBelow ? sr.top + s.h * 0.6 : sr.bottom;
            const body = { left: sr.left, right: sr.right, top, bottom };
            const hit = hitBox(nr[i], body, 0);
            if (!hit) continue;
            const mid = (sr.left + sr.right) / 2;
            const preferLeft = mid <= (wr.left + wr.width / 2);
            const dx = preferLeft ? -(nr[i].right - body.left + 2) : (body.right - nr[i].left + 2);
            const dy = s.meetBelow ? (body.bottom - nr[i].top + 1) : -(nr[i].bottom - body.top + 1);
            if (shift(names[i], nr[i], dx, 0) || shift(names[i], nr[i], -dx, 0) || shift(names[i], nr[i], 0, dy)) {
              moved = true; nr[i] = rectOf(names[i]);
            }
          } else if (hitBox(nr[i], sr, 0)) {
            const hit = hitBox(nr[i], sr, 0);
            let dx = 0, dy = 0;
            if (hit.oy <= hit.ox) dy = (nr[i].top + nr[i].bottom) / 2 < (sr.top + sr.bottom) / 2 ? -(hit.oy + 1) : (hit.oy + 1);
            else dx = (nr[i].left + nr[i].right) / 2 < (sr.left + sr.right) / 2 ? -(hit.ox + 1) : (hit.ox + 1);
            if (shift(names[i], nr[i], dx, dy)) { moved = true; nr[i] = rectOf(names[i]); }
          }
        }
      }
      const zr = zones.map(rectOf);
      for (let i = 0; i < zones.length; i++) {
        for (let j = 0; j < names.length; j++) {
          if (separate(zones[i], names[j], zr[i], nr[j], true, false)) {
            moved = true; zr[i] = rectOf(zones[i]);
          }
        }
        for (let j = i + 1; j < zones.length; j++) {
          if (separate(zones[i], zones[j], zr[i], zr[j], true, true)) {
            moved = true; zr[i] = rectOf(zones[i]); zr[j] = rectOf(zones[j]);
          }
        }
      }
      if (!moved) break;
    }
  }

  // init camera: 打开即适合窗口，整张地图落在容器内
  resizeCanvas();
  fitToWindow();

  let fitTimer = 0;
  function scheduleFit() {
    clearTimeout(fitTimer);
    fitTimer = setTimeout(() => { resizeCanvas(); fitToWindow(); }, 120);
  }
  window.addEventListener('resize', scheduleFit);
  window.addEventListener('orientationchange', scheduleFit);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', scheduleFit);

  document.getElementById('zoomIn').addEventListener('click', () => {
    const next = ZOOM_STEPS.find(z => z > zoom + 0.05) || 6;
    setZoom(next);
  });
  document.getElementById('zoomOut').addEventListener('click', () => {
    const lower = [...ZOOM_STEPS].reverse().find(z => z < zoom - 0.05);
    const fit = fitZoomVal();
    setZoom(lower != null && lower >= fit - 0.01 ? lower : fit);
  });
  document.getElementById('zoomFit').addEventListener('click', () => {
    fitToWindow();
  });

  // ---------- pan (drag) + pinch / ctrl-wheel zoom ----------
  const drag = { on: false, moved: false, id: null, x: 0, y: 0, cx: 0, cy: 0 };
  const pinch = { on: false, dist: 0, zoom: 4, midX: 0, midY: 0 };
  function pointerPos(ev) {
    const r = wrap.getBoundingClientRect();
    const t = ev.touches ? ev.touches[0] || ev.changedTouches[0] : ev;
    return { x: t.clientX - r.left, y: t.clientY - r.top, cx: t.clientX, cy: t.clientY };
  }
  function endDrag(ev) {
    if (!drag.on) return;
    const moved = drag.moved;
    drag.on = false; wrap.classList.remove('dragging');
    if (!moved) {
      const p = pointerPos(ev);
      showTip(hitTest(p.cx, p.cy), p.cx, p.cy);
    }
  }
  wrap.addEventListener('pointerdown', ev => {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    if (pinch.on) return;
    drag.on = true; drag.moved = false; drag.id = ev.pointerId;
    drag.x = ev.clientX; drag.y = ev.clientY; drag.cx = camX; drag.cy = camY;
    try { wrap.setPointerCapture(ev.pointerId); } catch (e) {}
  });
  wrap.addEventListener('pointermove', ev => {
    if (!drag.on || ev.pointerId !== drag.id || pinch.on) return;
    const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 6) return;
    drag.moved = true; wrap.classList.add('dragging');
    tip.hidden = true; hoverId = null;
    camX = drag.cx - dx; camY = drag.cy - dy; clampCam();
  });
  wrap.addEventListener('pointerup', endDrag);
  wrap.addEventListener('pointercancel', () => { drag.on = false; wrap.classList.remove('dragging'); });
  wrap.addEventListener('pointerleave', ev => {
    if (ev.pointerType === 'mouse' && !drag.on) showTip(null);
  });

  // hover tooltip (mouse only, when not dragging)
  wrap.addEventListener('mousemove', ev => {
    if (drag.on && drag.moved) return;
    showTip(hitTest(ev.clientX, ev.clientY), ev.clientX, ev.clientY);
  });

  // pinch zoom
  wrap.addEventListener('touchstart', ev => {
    if (ev.touches.length === 2) {
      ev.preventDefault();
      drag.on = false;
      const a = ev.touches[0], b = ev.touches[1];
      const r = wrap.getBoundingClientRect();
      pinch.on = true; pinch.dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      pinch.zoom = zoom;
      pinch.midX = (a.clientX + b.clientX) / 2 - r.left;
      pinch.midY = (a.clientY + b.clientY) / 2 - r.top;
    }
  }, { passive: false });
  wrap.addEventListener('touchmove', ev => {
    if (ev.touches.length === 2 && pinch.on) {
      ev.preventDefault();
      const a = ev.touches[0], b = ev.touches[1];
      const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      setZoom(pinch.zoom * (dist / Math.max(8, pinch.dist)), { x: pinch.midX, y: pinch.midY });
    }
  }, { passive: false });
  wrap.addEventListener('touchend', ev => { if (ev.touches.length < 2) pinch.on = false; });

  wrap.addEventListener('wheel', ev => {
    if (ev.ctrlKey || ev.metaKey) {
      ev.preventDefault();
      const r = wrap.getBoundingClientRect();
      const f = { x: ev.clientX - r.left, y: ev.clientY - r.top };
      const factor = ev.deltaY > 0 ? (1 / 1.12) : 1.12;
      setZoom(zoom * factor, f);
    } else {
      ev.preventDefault();
      camX += ev.deltaX; camY += ev.deltaY; clampCam();
    }
  }, { passive: false });

  // ---------- hover / tap tooltip ----------
  const tip = document.getElementById('tip');
  function hitTest(clientX, clientY) {
    const rect = cv.getBoundingClientRect();
    const wx = (camX + (clientX - rect.left)) / zoom;
    const wy = (camY + (clientY - rect.top)) / zoom;
    let best = null, bd = 16;
    agents.forEach(a => { const p = a.drawPos(); const d = Math.hypot(p.x + CHAR / 2 - wx, p.y + CHAR / 2 - wy); if (d < bd) { bd = d; best = { e: a.e, act: a.activity }; } });
    const dE = Math.hypot(elvin.x + CHAR / 2 - wx, elvin.y + CHAR / 2 - wy); if (dE < bd) best = { e: { ...elvin.e, name: 'Elvin', dept: 'CEO' }, act: '在老板办公室' };
    return best;
  }
  function showTip(h, x, y) {
    if (!h) { tip.hidden = true; hoverId = null; return; }
    hoverId = h.e.id; const s = statusOf(h.e.status);
    let act = esc(h.act || '');
    let extra = `${h.e.note ? `<div class="n">${esc(h.e.note)}</div>` : ''}${h.e.updated ? `<div class="ph">最后活动 ${esc(h.e.updated)}</div>` : ''}`;
    if (isMeeting(h.e.status)) {
      act = '开会中 · ' + esc(h.e.note || MEET_NOTE);
      extra = `<div class="n">${esc(MEET_TITLE)}</div>` + (h.e.updated ? `<div class="ph">最后活动 ${esc(h.e.updated)}</div>` : '');
    } else if (isResting(h.e.status)) {
      act = `超过 3 天未活动 · 最近：${esc(h.e.note || '待命')}${h.e.updated ? ' · 最后活动 ' + esc(h.e.updated) : ''}`;
      extra = h.act ? `<div class="n">${esc(h.act)}</div>` : '';
    }
    tip.innerHTML = `<b>${esc(h.e.name)}</b><span class="d">${esc(h.e.dept)}</span><br><span class="chip" style="background:${s.color}">${esc(s.label)}</span> <span class="act">${act}</span>${extra}`;
    tip.hidden = false; const pr = document.getElementById('stage').getBoundingClientRect();
    let L = x - pr.left + 14, Tp = y - pr.top + 14; if (L + 240 > pr.width) L = Math.max(4, x - pr.left - 250); if (Tp + 120 > pr.height) Tp = Math.max(4, y - pr.top - 80);
    tip.style.left = L + 'px'; tip.style.top = Tp + 'px';
  }

  // ---------- roster ----------
  const roster = document.getElementById('roster');
  roster.innerHTML = '';
  const mk = (e, sprite, i) => { const s = statusOf(e.status); const li = document.createElement('li'); li.className = 'card' + (isMeeting(e.status) ? ' meet' : isResting(e.status) ? ' rest' : '');
    li.innerHTML = `<i class="av" style="background-image:url(assets/chars/${sprite}.png)"></i><div><b>${esc(e.name)}</b><span class="d">${esc(e.dept)}</span><div class="n">${esc(e.note)}</div></div><span class="chip" style="background:${s.color}">${esc(s.label)}</span>`; roster.appendChild(li); };
  const rosterItems = [{ e: { ...boss, name: 'Elvin', dept: 'CEO · 老板办公室', status: boss.status }, sprite: BOSS_SPRITE, area: 'boss' }]
    .concat(entries.map((e, i) => ({ e, sprite: e.sprite || CHAR_POOL[i % CHAR_POOL.length], area: areaOf(e) })));
  const used = new Set();
  ROSTER_GROUPS.forEach(g => {
    const mem = rosterItems.filter(it => g.areas.includes(it.area));
    if (!mem.length) return;
    mem.forEach(it => used.add(it));
    const h = document.createElement('li'); h.className = 'grp'; h.textContent = g.name; roster.appendChild(h);
    mem.forEach(it => mk(it.e, it.sprite));
  });
  const rest = rosterItems.filter(it => !used.has(it));
  if (rest.length) { const h = document.createElement('li'); h.className = 'grp'; h.textContent = '其他'; roster.appendChild(h); rest.forEach(it => mk(it.e, it.sprite)); }

  // ---------- loop ----------
  let last = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    agents.forEach(a => a.update(dt)); elvin.update(dt);
    sc.drawImage(bg, 0, 0);
    const list = M.props.map(p => ({ b: p.base, d: p.draw }));
    agents.forEach(a => list.push({ b: a.base(), d: c => a.draw(c) }));
    list.push({ b: elvin.base(), d: c => elvin.draw(c) });
    list.sort((a, b) => a.b - b.b);
    list.forEach(o => o.d(sc));
    sc.drawImage(lg, 0, 0);
    sc.save(); sc.globalCompositeOperation = 'lighter'; sc.drawImage(glow, 0, 0); sc.restore();

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#120d0a'; ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.imageSmoothingEnabled = false;
    const sx = zoom * DPR;
    const ox = -Math.round(camX * DPR);
    const oy = -Math.round(camY * DPR);
    ctx.setTransform(sx, 0, 0, sx, ox, oy);
    ctx.drawImage(scene, 0, 0);
    syncTags();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
  function areaRect(k) {
    const o = OFFICES.find(o => o.key === k); if (o) return o;
    const g = GROUPS.find(g => g.key === k); return g ? g.slot : null;
  }
  window.__office = { M, agents, entries, get zoom() { return zoom; }, get cam() { return { camX, camY, viewW, viewH }; },
    focusRoom(key, z) {
      const r = M.rooms[key]; if (!r) return;
      setZoom(z || 2.2);
      camX = ((r.x0 + r.x1 + 1) / 2) * T * zoom - viewW / 2;
      camY = ((r.y0 + r.y1 + 1) / 2) * T * zoom - viewH / 2;
      clampCam();
    },
    snapshot() {
      return agents.map(a => {
        const tx = Math.round(a.x / T), ty = Math.round(a.y / T);
        const gx = (ty >= 0 && ty < M.H && tx >= 0 && tx < M.W) ? M.grid[ty][tx] : '#';
        const cxp = a.x + CHAR / 2, cyp = a.y + CHAR / 2; const ar = areaOf(a.e); const rc = areaRect(ar); const dk = a.desk;
        return { id: a.e.id, name: a.e.name, area: ar, stay: !!a.e.stay, atDesk: !!(dk && a.tx === dk.chair.x && a.ty === dk.chair.y && a.seated()), inArea: !!(rc && cxp / T >= rc.x0 && cxp / T < rc.x1 + 1 && cyp / T >= rc.y0 && cyp / T < rc.y1 + 1), cx: cxp, cy: cyp, status: a.e.status, state: a.state, act: a.activity, zone: a.poi && a.poi.zone, x: a.x, y: a.y, tx: a.tx, ty: a.ty, tile: gx, wall: gx === '#', walking: !!a.path };
      });
    }
  };
}

function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
main();
})();
