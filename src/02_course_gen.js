// =====================================================================
// 02_course_gen.js  ―  コース「設計図データ → 都度生成」エンジン
//
//  1) CourseGen.compile(design)  : 軽量な設計図を「セル格子」(地面種別・高さ・障害物・橋・ギミック) に展開
//  2) Course (runtime)           : 物理エンジンが参照する地形クエリ（ブロックを読まずに設計図から判定）
//  3) Builder                    : 格子を専用エリアへ 1 ホールずつブロック設置（tick ごとに予算分だけ）
//
// 物理はワールドのブロックを読まず、ここで作った格子を参照する。
// → チャンク未ロードやプレイヤーのいたずらでボール挙動が壊れない & 高速。
//
// 地形ギミック（設計図のキー。詳しい書式は 03_courses_normal.js 先頭と courses_battle/00_index.js）
//   heights : 高さの加工（set / add / ramp / pipe / cone / pyramid）→ 急斜面・段差・高台・螺旋・ハーフパイプ
//   paint s : ice（氷床）/ jump（ジャンプ台。v:[vx,vy,vz] で打ち出し速度）/ lava（溶岩）/ void（奈落）
//   bumpers : 跳ね返りブロック（ボールを加速して反射・プレイヤーを弾く）
//   decks   : 宙に浮いた床（橋・アーチ・トンネルの天井・2 階建ての上層）。下をくぐれる
//   movers  : 動くバンパー（回転バー spin / 往復ブロック slide）
//   cps     : チェックポイント（バトル）
// =====================================================================

const SURF = { VOID: 0, ROUGH: 1, FAIRWAY: 2, GREEN: 3, BUNKER: 4, WATER: 5, OB: 6, TEE: 7, ICE: 8, JUMP: 9, LAVA: 10 };
const SURF_BY_KEY = { void: 0, rough: 1, fairway: 2, green: 3, bunker: 4, water: 5, ob: 6, tee: 7, ice: 8, jump: 9, lava: 10 };
const OBST = { NONE: 0, TRUNK: 1, WALL: 2, STAKE: 3, BUMPER: 4 };
const NO_DECK = -9999;
const isHazard = (code) => code === SURF.WATER || code === SURF.LAVA;

const CourseGen = (() => {
  function distToSegment(px, pz, ax, az, bx, bz) {
    const vx = bx - ax, vz = bz - az;
    const wx = px - ax, wz = pz - az;
    const len2 = vx * vx + vz * vz;
    let t = len2 > 0 ? (wx * vx + wz * vz) / len2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = px - (ax + vx * t), dz = pz - (az + vz * t);
    return Math.sqrt(dx * dx + dz * dz);
  }

  // セル中心 (px,pz) が図形に含まれるか
  function inShape(sh, px, pz) {
    if (sh.rect) {
      const r = sh.rect;
      return px >= Math.min(r[0], r[2]) && px <= Math.max(r[0], r[2]) + 1 &&
             pz >= Math.min(r[1], r[3]) && pz <= Math.max(r[1], r[3]) + 1;
    }
    if (sh.circle) {
      const c = sh.circle; const dx = px - c[0], dz = pz - c[1];
      return dx * dx + dz * dz <= c[2] * c[2];
    }
    if (sh.ring) { // ドーナツ [x, z, 内半径, 外半径]
      const c = sh.ring; const dx = px - c[0], dz = pz - c[1]; const d2 = dx * dx + dz * dz;
      return d2 >= c[2] * c[2] && d2 <= c[3] * c[3];
    }
    if (sh.ellipse) {
      const e = sh.ellipse; const dx = (px - e[0]) / e[2], dz = (pz - e[1]) / e[3];
      return dx * dx + dz * dz <= 1;
    }
    if (sh.path) {
      const p = sh.path; const hw = (sh.w || 10) / 2;
      for (let i = 0; i < p.length - 1; i++) {
        if (distToSegment(px, pz, p[i][0], p[i][1], p[i + 1][0], p[i + 1][1]) <= hw) return true;
      }
      if (p.length === 1) { const dx = px - p[0][0], dz = pz - p[0][1]; return dx * dx + dz * dz <= hw * hw; }
      return false;
    }
    return false;
  }

  // path 上の位置パラメータ（0..1）。最も近い線分上の位置を全長で正規化
  function pathT(p, px, pz) {
    let total = 0;
    const lens = [];
    for (let i = 0; i < p.length - 1; i++) { const l = Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]); lens.push(l); total += l; }
    let best = 1e9, bestT = 0, acc = 0;
    for (let i = 0; i < p.length - 1; i++) {
      const ax = p[i][0], az = p[i][1], bx = p[i + 1][0], bz = p[i + 1][1];
      const vx = bx - ax, vz = bz - az, l2 = vx * vx + vz * vz;
      let t = l2 > 0 ? ((px - ax) * vx + (pz - az) * vz) / l2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(px - (ax + vx * t), pz - (az + vz * t));
      if (d < best) { best = d; bestT = (acc + t * lens[i]) / (total || 1); }
      acc += lens[i];
    }
    return bestT;
  }

  function hillHeight(d, px, pz) {
    let h = d.baseH || 0;
    if (d.tilt) h += px * d.tilt[0] + pz * d.tilt[1];
    for (const hl of d.hills || []) {
      const rx = hl.rx || hl.r, rz = hl.rz || hl.r;
      const dx = (px - hl.x) / rx, dz = (pz - hl.z) / rz;
      const dd = Math.sqrt(dx * dx + dz * dz);
      if (dd < 1) h += hl.h * (0.5 + 0.5 * Math.cos(Math.PI * dd));
    }
    return h;
  }

  // 高さの加工（順番に適用）
  //   {set:h, 図形} 平らな台地 / {add:h, 図形} 盛り土・掘り下げ
  //   {ramp:[h0,h1], path, w} path に沿って h0→h1 の坂（螺旋・滑り台・打ち上げ）
  //   {pipe:深さ, axis:"x"|"z", c:中心, c1?:終点側の中心, half:半幅, rect, rel?} ハーフパイプ（中央が低い。rel:true で既存の高さに上乗せ＝下り坂の溝）
  //   {cone:[中心h, 外周h], circle} 円錐（火山・山）  {pyramid:h, rect, step:段の幅} 階段ピラミッド
  function applyHeights(d, hf, W, L) {
    for (const op of d.heights || []) {
      for (let z = 0; z < L; z++) for (let x = 0; x < W; x++) {
        const px = x + 0.5, pz = z + 0.5;
        if (op.pyramid !== undefined) {
          const r = op.rect;
          const x1 = Math.min(r[0], r[2]), x2 = Math.max(r[0], r[2]) + 1, z1 = Math.min(r[1], r[3]), z2 = Math.max(r[1], r[3]) + 1;
          if (px < x1 || px > x2 || pz < z1 || pz > z2) continue;
          const edge = Math.min(px - x1, x2 - px, pz - z1, z2 - pz);
          hf[z * W + x] += Math.min(op.pyramid, Math.floor(edge / (op.step || 2)) + 1);
          continue;
        }
        if (op.cone) {
          const c = op.circle; const dd = Math.hypot(px - c[0], pz - c[1]);
          if (dd > c[2]) continue;
          hf[z * W + x] = op.cone[0] + (op.cone[1] - op.cone[0]) * (dd / c[2]);
          continue;
        }
        if (!inShape(op, px, pz)) continue;
        const i = z * W + x;
        if (op.set !== undefined) hf[i] = op.set;
        else if (op.add !== undefined) hf[i] += op.add;
        else if (op.ramp) hf[i] = op.ramp[0] + (op.ramp[1] - op.ramp[0]) * pathT(op.path, px, pz);
        else if (op.pipe !== undefined) {
          const v = op.axis === "z" ? pz : px;
          // c1 があれば中心が図形の範囲で c → c1 へずれる（曲がる溝）
          let cc = op.c;
          if (op.c1 !== undefined && op.rect) {
            const w = op.axis === "z" ? px : pz;
            const lo = Math.min(op.rect[op.axis === "z" ? 0 : 1], op.rect[op.axis === "z" ? 2 : 3]);
            const hi = Math.max(op.rect[op.axis === "z" ? 0 : 1], op.rect[op.axis === "z" ? 2 : 3]) + 1;
            const t = U.clamp((w - lo) / (hi - lo || 1), 0, 1);
            cc = op.c + (op.c1 - op.c) * (0.5 - 0.5 * Math.cos(Math.PI * t));
          }
          const u = (v - cc) / (op.half || 10);
          hf[i] = (op.rel ? hf[i] : (op.base || 0)) + op.pipe * Math.min(1, u * u);
        }
      }
    }
  }

  function compile(d) {
    const W = d.size[0], L = d.size[1];
    if (W > CFG.MAX_HOLE_W || L > CFG.MAX_HOLE_L) throw new Error("hole too large: " + d.id);
    const H_MIN = CFG.H_MIN, H_MAX = CFG.H_MAX;
    const N = W * L;
    const s = new Array(N).fill(SURF.ROUGH);
    const hf = new Array(N);
    const h = new Array(N);
    const obstTop = new Array(N).fill(-9999); // 固体障害物の上面 y（絶対）
    const obstKind = new Array(N).fill(OBST.NONE);
    const leafLo = new Array(N).fill(9999);   // 葉ブロックの範囲（絶対 y, 両端含む）
    const leafHi = new Array(N).fill(-9999);
    const padIdx = new Array(N).fill(-1);     // ジャンプ台（pads の index）
    const pads = [];
    const deckH = new Array(N).fill(NO_DECK); // 浮いた床の上面ブロックの高さ（相対）
    const deckT = new Array(N).fill(1);       // 厚さ
    const deckS = new Array(N).fill(SURF.FAIRWAY);
    const deckB = new Array(N).fill(null);    // 床のブロックキー（"bridge" など。null = 地面種別から）

    for (let z = 0; z < L; z++) for (let x = 0; x < W; x++) hf[z * W + x] = hillHeight(d, x + 0.5, z + 0.5);
    applyHeights(d, hf, W, L);

    // 塗り（順番に上書き）
    for (const p of d.paint || []) {
      const code = SURF_BY_KEY[p.s];
      if (code === undefined) continue;
      let pi = -1;
      if (code === SURF.JUMP) { pi = pads.length; pads.push({ v: p.v || [0, 14, 9], keep: !!p.keep }); }
      for (let z = 0; z < L; z++) for (let x = 0; x < W; x++) {
        if (!inShape(p, x + 0.5, z + 0.5)) continue;
        const i = z * W + x;
        s[i] = code;
        padIdx[i] = pi;
      }
    }
    // 外周 OB 帯
    const ob = d.obBorder === undefined ? 2 : d.obBorder;
    for (let z = 0; z < L; z++) for (let x = 0; x < W; x++) {
      if (x < ob || z < ob || x >= W - ob || z >= L - ob) {
        const i = z * W + x;
        if (!isHazard(s[i]) && s[i] !== SURF.VOID) { s[i] = SURF.OB; padIdx[i] = -1; }
      }
    }
    // ティーグラウンド（5x4）
    const tx = d.tee[0], tz = d.tee[1];
    for (let z = tz - 2; z <= tz + 1; z++) for (let x = tx - 2; x <= tx + 2; x++) {
      if (x >= 0 && z >= 0 && x < W && z < L && s[z * W + x] !== SURF.VOID) { s[z * W + x] = SURF.TEE; padIdx[z * W + x] = -1; }
    }

    // 整数高さ
    for (let i = 0; i < N; i++) h[i] = Math.round(hf[i]);
    const cupX = d.cup[0], cupZ = d.cup[1];
    const greenH = Math.round(hf[cupZ * W + cupX]) + (d.greenRaise || 0);
    const teeH = Math.round(hf[tz * W + tx]) + (d.teeRaise || 0);
    for (let i = 0; i < N; i++) {
      if (s[i] === SURF.GREEN) h[i] = greenH;
      else if (s[i] === SURF.TEE) h[i] = teeH;
    }
    // バンカーは 1 段沈める
    for (let i = 0; i < N; i++) if (s[i] === SURF.BUNKER) h[i] -= 1;
    // 池・溶岩：周囲の陸より 1 段低い液面（流れ出さないように）
    const pre = h.slice();
    for (let z = 0; z < L; z++) for (let x = 0; x < W; x++) {
      const i = z * W + x;
      if (!isHazard(s[i])) continue;
      let m = 99;
      for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
        const xx = x + dx, zz = z + dz;
        if (xx < 0 || zz < 0 || xx >= W || zz >= L) continue;
        const j = zz * W + xx;
        if (!isHazard(s[j]) && s[j] !== SURF.VOID && pre[j] < m) m = pre[j];
      }
      if (m === 99) m = pre[i];
      h[i] = Math.min(pre[i], m) - 1;
    }
    for (let i = 0; i < N; i++) h[i] = Math.max(H_MIN, Math.min(H_MAX, h[i]));

    const topBlockY = (i) => CFG.BASE_Y + h[i];

    // 木（幹 + 葉）
    for (const t of d.trees || []) {
      const x = t[0], z = t[1], th = t[2] || 4;
      if (x < 0 || z < 0 || x >= W || z >= L) continue;
      const i = z * W + x;
      if (s[i] === SURF.VOID) continue;
      const base = topBlockY(i);
      obstTop[i] = base + th + 1; obstKind[i] = OBST.TRUNK;
      for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
        const xx = x + dx, zz = z + dz;
        if (xx < 0 || zz < 0 || xx >= W || zz >= L) continue;
        const r2 = dx * dx + dz * dz;
        if (r2 > 5) continue;
        const j = zz * W + xx;
        const lo = base + th - (r2 <= 2 ? 1 : 0), hi = base + th + (r2 <= 1 ? 2 : 1);
        leafLo[j] = Math.min(leafLo[j], lo);
        leafHi[j] = Math.max(leafHi[j], hi);
      }
    }
    // 壁・岩・柱などの固体障害物 / バンパー
    const solid = (list, kind) => {
      for (const wl of list || []) {
        for (let z = 0; z < L; z++) for (let x = 0; x < W; x++) {
          if (!inShape(wl, x + 0.5, z + 0.5)) continue;
          const i = z * W + x;
          if (s[i] === SURF.VOID && !wl.anchor) continue;
          obstTop[i] = topBlockY(i) + (wl.h || 2) + 1; obstKind[i] = kind;
        }
      }
    };
    solid(d.walls, OBST.WALL);
    solid(d.bumpers, OBST.BUMPER);
    // 浮いた床（橋・アーチ・トンネルの天井・上層）
    for (const dk of d.decks || []) {
      const code = SURF_BY_KEY[dk.s || "fairway"];
      for (let z = 0; z < L; z++) for (let x = 0; x < W; x++) {
        if (!inShape(dk, x + 0.5, z + 0.5)) continue;
        const i = z * W + x;
        let top = dk.top;
        if (dk.ramp) top = Math.round(dk.ramp[0] + (dk.ramp[1] - dk.ramp[0]) * pathT(dk.path, x + 0.5, z + 0.5));
        top = Math.max(H_MIN + 2, Math.min(H_MAX + 4, top));
        deckH[i] = top; deckT[i] = dk.t || 1;
        deckS[i] = code === undefined || code === SURF.VOID ? SURF.FAIRWAY : code;
        deckB[i] = dk.s === "bridge" ? "bridge" : null;
        if (dk.s === "bridge") deckS[i] = SURF.FAIRWAY;
        // 床より上に飛び出す障害物・葉は床の下まで（トンネルの側壁はちょうど天井まで）
        const lo = CFG.BASE_Y + top - deckT[i] + 1;
        if (obstTop[i] > lo) obstTop[i] = Math.max(topBlockY(i) + 1, lo);
        if (leafHi[i] >= lo - 1) { leafHi[i] = Math.min(leafHi[i], lo - 2); }
      }
    }
    // OB 杭（内側境界に一定間隔）
    if (ob > 0) {
      for (let z = ob; z < L - ob; z += 6) for (const x of [ob - 1, W - ob]) {
        const i = z * W + x;
        if (s[i] === SURF.OB && obstKind[i] === OBST.NONE) { obstTop[i] = topBlockY(i) + 2; obstKind[i] = OBST.STAKE; }
      }
      for (let x = ob; x < W - ob; x += 6) for (const z of [ob - 1, L - ob]) {
        const i = z * W + x;
        if (s[i] === SURF.OB && obstKind[i] === OBST.NONE) { obstTop[i] = topBlockY(i) + 2; obstKind[i] = OBST.STAKE; }
      }
    }
    // カップ・ティーの上は障害物・橋なし
    for (const c of [[cupX, cupZ], [tx, tz]]) {
      const i = c[1] * W + c[0];
      obstTop[i] = -9999; obstKind[i] = OBST.NONE; leafLo[i] = 9999; leafHi[i] = -9999; deckH[i] = NO_DECK;
    }
    // ティーマーカー（左右に 1 個ずつ）
    const marks = [];
    for (const mx of [tx - 3, tx + 3]) {
      if (mx >= 0 && mx < W) {
        const i = tz * W + mx;
        if (s[i] !== SURF.VOID && obstKind[i] === OBST.NONE) { obstTop[i] = topBlockY(i) + 2; obstKind[i] = OBST.STAKE; marks.push(i); }
      }
    }

    if (s[cupZ * W + cupX] !== SURF.GREEN) throw new Error("cup is not on green: " + d.id);
    if (s[tz * W + tx] !== SURF.TEE) throw new Error("tee is on void: " + d.id);

    // 斜面の傾き（転がるボールに加える）：周囲 ±2 セルの高さの差
    const sx = new Array(N).fill(0), sz = new Array(N).fill(0);
    const H = (x, z, i0) => {
      if (x < 0 || z < 0 || x >= W || z >= L) return h[i0];
      const j = z * W + x;
      if (s[j] === SURF.VOID || isHazard(s[j]) || obstKind[j] !== OBST.NONE) return h[i0];
      return h[j];
    };
    for (let z = 0; z < L; z++) for (let x = 0; x < W; x++) {
      const i = z * W + x;
      if (s[i] === SURF.VOID || s[i] === SURF.GREEN || s[i] === SURF.TEE || isHazard(s[i])) continue;
      sx[i] = (H(x + 2, z, i) + H(x + 1, z, i) - H(x - 1, z, i) - H(x - 2, z, i)) / 6;
      sz[i] = (H(x, z + 2, i) + H(x, z + 1, i) - H(x, z - 1, i) - H(x, z - 2, i)) / 6;
    }

    // 置ける場所（アイテムボックス・チェックポイント）：void / 水の上は除外（橋の上は OK）
    const spots = (list) => {
      const out = [];
      for (const it of list || []) {
        const x = Math.floor(it[0]), z = Math.floor(it[1]);
        if (x < 0 || z < 0 || x >= W || z >= L) continue;
        const i = z * W + x;
        if (deckH[i] === NO_DECK && (s[i] === SURF.VOID || isHazard(s[i]))) continue;
        out.push([x, z]);
      }
      return out;
    };
    const items = spots(d.items);
    const cps = spots(d.cps);

    return {
      id: d.id, name: d.name, par: d.par, desc: d.desc || "", wind: d.wind || [0, 4], windDir: d.windDir,
      theme: d.theme || "meadow", items, cps, route: d.route || "", movers: (d.movers || []).slice(),
      W, L, N, s, h, obstTop, obstKind, leafLo, leafHi, teeMarks: marks, padIdx, pads, deckH, deckT, deckS, deckB, sx, sz,
      tee: [tx, tz], cup: [cupX, cupZ],
    };
  }

  return { compile, inShape };
})();

// ---------------------------------------------------------------------
// Course：コンパイル済み格子 + ワールド座標変換（物理エンジン用の地形クエリ）
// ---------------------------------------------------------------------
function Course(grid, arena) {
  const ox = arena.x, oz = arena.z, by = CFG.BASE_Y;
  const W = grid.W, L = grid.L;
  const theme = (CFG.THEMES && CFG.THEMES[grid.theme]) || {};
  const surfCache = {};
  const dyn = {};      // 動的障害物（バリアウォール等）: idx -> 上面 y
  const mdyn = {};     // 動くバンパー: idx -> { top, vx, vz }
  const tmp = { floor: 0, ceil: 0, surf: 0, deck: false, kind: 0, solid: false, obst: false };

  // ---- 動くバンパー（回転バー・往復ブロック） ----
  const movers = grid.movers.map((m) => {
    const piv = m.spin || (m.slide ? m.slide[0] : [0, 0]);
    const ix = Math.max(0, Math.min(W - 1, Math.floor(piv[0]))), iz = Math.max(0, Math.min(L - 1, Math.floor(piv[1])));
    const baseTop = by + grid.h[iz * W + ix] + 1 + (m.y || 0);
    return { def: m, baseTop, cubes: [], cells: [] };
  });

  const self = {
    grid, ox, oz, W, L, theme, arena, movers,
    // ワールド座標 → セル index（範囲外・void は -1。ただし橋のある void セルは有効）
    idx(wx, wz) {
      const x = Math.floor(wx - ox), z = Math.floor(wz - oz);
      if (x < 0 || z < 0 || x >= W || z >= L) return -1;
      const i = z * W + x;
      return grid.s[i] === SURF.VOID && grid.deckH[i] === NO_DECK ? -1 : i;
    },
    surf(i) { return i < 0 ? SURF.VOID : grid.s[i]; },
    // テーマで上書きされたサーフェス定義
    surfDef(code) {
      if (surfCache[code]) return surfCache[code];
      const base = CFG.SURFACES[code] || CFG.SURFACES[1];
      const o = theme.surf && theme.surf[code];
      const d = o ? Object.assign({}, base, { roll: base.roll * (o.roll || 1), lin: base.lin * (o.lin || 1), e: base.e * (o.e || 1) }) : base;
      surfCache[code] = d;
      return d;
    },
    hazardName(code) { return code === SURF.LAVA ? "溶岩" : (theme.hazardName || "池"); },
    // 地表の上面（ボールが乗る面）の y。void セル（橋の下）は奈落
    top(i) { return grid.s[i] === SURF.VOID ? -9999 : by + grid.h[i] + 1; },
    obstTop(i) {
      let t = grid.obstTop[i];
      const d = dyn[i]; if (d !== undefined && d > t) t = d;
      const m = mdyn[i]; if (m !== undefined && m.top > t) t = m.top;
      return t;
    },
    obstKind(i) { const m = mdyn[i]; if (m !== undefined && m.top >= grid.obstTop[i]) return OBST.BUMPER; return dyn[i] !== undefined ? OBST.WALL : grid.obstKind[i]; },
    moverVel(i) { const m = mdyn[i]; return m ? [m.vx, m.vz] : null; },
    setDyn(i, topY) { dyn[i] = topY; },
    clearDyn(i) { delete dyn[i]; },
    leafLo(i) { return grid.leafLo[i]; },
    leafHi(i) { return grid.leafHi[i] + 1; },
    hasDeck(i) { return i >= 0 && grid.deckH[i] !== NO_DECK; },
    deckTop(i) { return by + grid.deckH[i] + 1; },
    deckBottom(i) { return by + grid.deckH[i] - grid.deckT[i] + 1; },
    // 高さ y（ボール・足元）にいる時の「床・天井」。橋のあるセルでは上下どちらの層にいるかで変わる
    //   solid = 橋の側面にめり込む高さ（横から当たると壁）
    level(i, y, out) {
      const o = out || tmp;
      const g = self.top(i), ot = self.obstTop(i);
      const hasObst = ot > -9999 && ot > g;
      o.solid = false; o.deck = false; o.ceil = 1e9;
      const dh = grid.deckH[i];
      if (dh !== NO_DECK) {
        const dTop = by + dh + 1, dBot = by + dh - grid.deckT[i] + 1;
        if (y >= dTop - 0.45) { o.floor = dTop; o.surf = grid.deckS[i]; o.deck = true; o.kind = OBST.NONE; o.obst = false; return o; }
        if (y > dBot - 0.12) { o.solid = true; o.floor = dTop; o.surf = grid.deckS[i]; o.deck = true; o.kind = OBST.NONE; o.obst = false; return o; }
        o.ceil = dBot;
      }
      o.floor = hasObst ? ot : g;
      o.surf = hasObst ? SURF.ROUGH : grid.s[i];
      o.obst = hasObst;
      o.kind = hasObst ? self.obstKind(i) : OBST.NONE;
      return o;
    },
    pad(i) { const k = grid.padIdx[i]; return k >= 0 ? grid.pads[k] : null; },
    slope(i) { return [grid.sx[i], grid.sz[i]]; },
    cellCenter(x, z) { const i = z * W + x; return [ox + x + 0.5, by + grid.h[i] + 1, oz + z + 0.5]; },
    // 一番上の床（橋があれば橋の上）
    cellTopCenter(x, z) {
      const i = z * W + x;
      const y = grid.deckH[i] !== NO_DECK ? by + grid.deckH[i] + 1 : by + grid.h[i] + 1;
      return [ox + x + 0.5, y, oz + z + 0.5];
    },
    cupPos() { return self.cellCenter(grid.cup[0], grid.cup[1]); },
    cupIdx() { return grid.cup[1] * W + grid.cup[0]; },
    teePos() { return self.cellCenter(grid.tee[0], grid.tee[1]); },
    // プレイヤーが立てる高さ。nearY を渡すとその高さに近い層（橋の上 / 下）を選ぶ
    standY(wx, wz, nearY) {
      const i = self.idx(wx, wz);
      if (i < 0) return by + 2;
      const lv = self.level(i, nearY === undefined ? 1e9 : nearY + 0.5);
      if (lv.solid) return self.deckTop(i);
      return Math.max(lv.floor, by + CFG.H_MIN - 1);
    },
    center() { return [ox + W / 2, by, oz + L / 2]; },
    bounds() { return [ox, oz, ox + W, oz + L]; },

    // ---- 動くバンパーの更新（Core が毎 tick 呼ぶ）。戻り値 = 各キューブのワールド座標の配列（メッシュ用） ----
    updateMovers(tMs) {
      for (const k in mdyn) delete mdyn[k];
      const all = [];
      for (const mv of movers) {
        const m = mv.def;
        const pts = []; // [x, z, vx, vz]
        const per = m.period || 4000;
        if (m.spin) {
          const w = (Math.PI * 2) / per * (m.dir === -1 ? -1 : 1);
          const a0 = (m.phase || 0) + w * tMs;
          const arms = m.arms || 2, len = m.len || 5;
          for (let k = 0; k < arms; k++) {
            const a = a0 + k * Math.PI * 2 / arms;
            const c = Math.cos(a), sn = Math.sin(a);
            for (let r = 1; r <= len; r++) pts.push([m.spin[0] + c * r, m.spin[1] + sn * r, -sn * r * w * 1000, c * r * w * 1000]);
          }
          pts.push([m.spin[0], m.spin[1], 0, 0]);
        } else if (m.slide) {
          const a = m.slide[0], b = m.slide[1];
          const ph = (tMs / per + (m.phase || 0)) * Math.PI * 2;
          const u = 0.5 - 0.5 * Math.cos(ph), du = 0.5 * Math.sin(ph) * Math.PI * 2 / per * 1000;
          const cx = a[0] + (b[0] - a[0]) * u, cz = a[1] + (b[1] - a[1]) * u;
          const vx = (b[0] - a[0]) * du, vz = (b[1] - a[1]) * du;
          const wdt = m.w || 3;
          for (let k = 0; k < wdt; k++) {
            const o = k - (wdt - 1) / 2;
            pts.push(m.along === "z" ? [cx, cz + o, vx, vz] : [cx + o, cz, vx, vz]);
          }
        }
        const top = mv.baseTop + (m.h || 2);
        mv.cubes = [];
        for (const p of pts) {
          const x = Math.floor(p[0]), z = Math.floor(p[1]);
          mv.cubes.push([ox + p[0], mv.baseTop + (m.h || 2) / 2, oz + p[1]]);
          if (x < 0 || z < 0 || x >= W || z >= L) continue;
          const i = z * W + x;
          if (i === self.cupIdx()) continue;
          const prev = mdyn[i];
          if (!prev || prev.top < top) mdyn[i] = { top, vx: p[2], vz: p[3] };
        }
        for (const c of mv.cubes) all.push(c);
      }
      return all;
    },
    moverHeight(k) { const m = movers[k].def; return m.h || 2; },
  };
  return self;
}

// ---------------------------------------------------------------------
// Builder：格子 → ブロック設置（tick 予算制・未ロードチャンクは後回し）
// ---------------------------------------------------------------------
const BuilderStatic = {
  floorY() { return CFG.BASE_Y + CFG.H_MIN - CFG.FLOOR_DEPTH; },
  clearTop() { return CFG.BASE_Y + CFG.CLEAR_HEIGHT; },
};

// アリーナごとに 1 つ作る
//  高速化：前回このアリーナに「どの列のどの高さまで何を置いたか」を覚えておき、次のホールでは差分だけ書き換える
//   ・上空の Air 掃除は「前回置いた一番上」まで（毎回 CLEAR_HEIGHT まで掃除しない）
//   ・土は地表の下 SOIL_SKIN 段＋隣の低い列の地表の下まで（崖の側面に穴が開かない最小限）。同じ土で前回より高い/低い部分だけ書く
//   ・再起動直後（前回の状態が不明）の最初の 1 回だけ全範囲を掃除する
function makeBuilder(arena) {
  let job = null;
  const MW = CFG.MAX_HOLE_W, ML = CFG.MAX_HOLE_L;
  // 列ごとの記録（ワールドに残っている非 Air の範囲）。known=false の列は中身不明（全掃除が必要）
  const rec = { known: new Uint8Array(MW * ML), lo: new Int16Array(MW * ML), hi: new Int16Array(MW * ML), top: new Int16Array(MW * ML), soil: new Array(MW * ML).fill(null) };
  let lastExtent = [MW, ML]; // 起動直後は最大範囲が不明

  function floorY() { return BuilderStatic.floorY(); }
  function clearTop() { return BuilderStatic.clearTop(); }

  function surfBlock(code) {
    const B = (k) => Blocks.theme(job.grid.theme, k);
    switch (code) {
      case SURF.FAIRWAY: return B("fairway");
      case SURF.GREEN: return B("green");
      case SURF.BUNKER: return B("bunker");
      case SURF.WATER: return B("water");
      case SURF.OB: return B("ob");
      case SURF.TEE: return B("tee");
      case SURF.ICE: return B("ice");
      case SURF.JUMP: return B("jump");
      case SURF.LAVA: return B("lava");
      default: return B("rough");
    }
  }

  function start(grid) {
    const prev = lastExtent || [0, 0];
    const EW = Math.max(grid.W, prev[0]), EL = Math.max(grid.L, prev[1]);
    const T = (k) => Blocks.theme(grid.theme, k);
    job = {
      grid, EW, EL, total: EW * EL, next: 0, deferred: [], deferredSince: 0,
      loadedChunks: {}, startedAt: U.nowMs(), done: false, forced: false,
      blocks: {
        soil: T("soil"), sandSoil: T("sandSoil"), trunk: T("trunk"), leaves: T("leaves"), wall: T("wall"),
        stake: Blocks.get("stake"), teeMark: Blocks.get("teeMark"), bumper: T("bumper"), deck: T("deck"), bridge: T("bridge"),
      },
    };
    lastExtent = [EW, EL]; // 途中で中断されても次回は広い方を見る
  }

  function chunkLoaded(wx, wz) {
    const key = (wx >> 5) + "," + (wz >> 5);
    if (job.loadedChunks[key]) return true;
    if (!A.has("isBlockInLoadedChunk")) return true;
    let ok = false;
    try { ok = api.isBlockInLoadedChunk(wx, floorY(), wz) && api.isBlockInLoadedChunk(wx, clearTop(), wz); }
    catch (e) { ok = true; }
    if (ok) job.loadedChunks[key] = true;
    return ok;
  }

  function rect(x, y1, z, y2, name) {
    if (y2 < y1) return 0;
    if (y1 === y2) { api.setBlock(x, y1, z, name); return 1; }
    api.setBlockRect([x, y1, z], [x, y2, z], name);
    return y2 - y1 + 1;
  }

  // 地表の y（void は null）
  function topAt(g, x, z) {
    if (x < 0 || z < 0 || x >= g.W || z >= g.L) return null;
    const j = z * g.W + x;
    return g.s[j] === SURF.VOID ? null : CFG.BASE_Y + g.h[j];
  }

  // 1 列 (x,z) を設置。戻り値 = 設置したブロック数（予算計算用）
  function buildColumn(ci) {
    const g = job.grid;
    const x = ci % job.EW, z = Math.floor(ci / job.EW);
    const wx = arena.x + x, wz = arena.z + z;
    const fy = floorY(), cy = clearTop();
    const ri = x < MW && z < ML ? z * MW + x : -1;
    const known = ri >= 0 && rec.known[ri] === 1;
    const pLo = known ? rec.lo[ri] : fy, pHi = known ? rec.hi[ri] : cy; // 前回の非 Air 範囲（不明なら全部）
    const pTop = known ? rec.top[ri] : null, pSoil = known ? rec.soil[ri] : null;
    const out = x >= g.W || z >= g.L;
    const i = out ? -1 : z * g.W + x;
    const hasDeck = i >= 0 && g.deckH[i] !== NO_DECK;
    let n = 0;
    const save = (lo, hi, top, soil) => { if (ri < 0) return; rec.known[ri] = 1; rec.lo[ri] = lo; rec.hi[ri] = hi; rec.top[ri] = top; rec.soil[ri] = soil; };
    if (out || g.s[i] === SURF.VOID) {
      // 空っぽの列（範囲外・空中島の隙間・橋だけの奈落）：前回の残骸を消す
      if (pHi >= pLo) n += rect(wx, pLo, wz, pHi, "Air");
      if (!hasDeck) { save(0, -1, 0, null); return n; }
      const dTop = CFG.BASE_Y + g.deckH[i], dBot = Math.max(fy, dTop - g.deckT[i] + 1);
      n += rect(wx, dBot, wz, Math.min(cy, dTop - 1), job.blocks.deck);
      if (dTop <= cy) { api.setBlock(wx, dTop, wz, g.deckB[i] === "bridge" ? job.blocks.bridge : surfBlock(g.deckS[i])); n++; }
      save(dBot, Math.min(cy, dTop), 0, null);
      return n;
    }
    const sc = g.s[i];
    const top = CFG.BASE_Y + g.h[i];
    const soil = sc === SURF.BUNKER || isHazard(sc) ? job.blocks.sandSoil : job.blocks.soil;
    // 土の下端：地表の SOIL_SKIN 段下と、4 近傍の低い地表の 1 段下の低い方（崖の側面を埋める）
    let lo = top - CFG.SOIL_SKIN;
    for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const t2 = topAt(g, x + d[0], z + d[1]);
      if (t2 !== null && t2 - 1 < lo) lo = t2 - 1;
    }
    lo = Math.max(fy, lo);
    // 前回の非 Air のうち、今回の土より下に残る部分は消す
    if (pHi >= pLo && pLo < lo) n += rect(wx, pLo, wz, Math.min(pHi, lo - 1), "Air");
    // 土：前回と同じ土で範囲が重なっていれば、足りない所だけ
    if (known && pSoil === soil && pTop !== null && pLo <= lo) {
      // 前回の土は [pLo, pTop-1]。今回必要 [lo, top-1]。前回の地表ブロック pTop は土で上書きが必要（top > pTop の時）
      n += rect(wx, Math.max(lo, pTop), wz, top - 1, soil);
    } else {
      n += rect(wx, lo, wz, top - 1, soil);
    }
    const isCup = x === g.cup[0] && z === g.cup[1];
    api.setBlock(wx, top, wz, isCup ? "Air" : surfBlock(sc)); n++;
    // 上空：前回置いた一番上まで掃除
    if (pHi > top) n += rect(wx, top + 1, wz, Math.min(cy, pHi), "Air");
    let hi = top;
    // 障害物
    const ot = g.obstTop[i];
    if (ot > -9999) {
      const kind = g.obstKind[i];
      const name = kind === OBST.TRUNK ? job.blocks.trunk : kind === OBST.WALL ? job.blocks.wall : kind === OBST.BUMPER ? job.blocks.bumper
        : (g.teeMarks.indexOf(i) >= 0 ? job.blocks.teeMark : job.blocks.stake);
      const oy = Math.min(cy, ot - 1);
      n += rect(wx, top + 1, wz, oy, name);
      if (oy > hi) hi = oy;
    }
    if (g.leafHi[i] >= g.leafLo[i]) {
      for (let y = Math.max(top + 1, g.leafLo[i]); y <= Math.min(cy, g.leafHi[i]); y++) {
        if (ot > -9999 && y < ot) continue;
        api.setBlock(wx, y, wz, job.blocks.leaves); n++;
        if (y > hi) hi = y;
      }
    }
    // 浮いた床（橋・天井・上層）
    if (hasDeck) {
      const dTop = CFG.BASE_Y + g.deckH[i];
      const dBot = dTop - g.deckT[i] + 1;
      n += rect(wx, Math.max(fy, dBot), wz, Math.min(cy, dTop - 1), job.blocks.deck);
      if (dTop <= cy) { api.setBlock(wx, dTop, wz, g.deckB[i] === "bridge" ? job.blocks.bridge : surfBlock(g.deckS[i])); n++; }
      hi = Math.max(hi, Math.min(cy, dTop));
      lo = Math.min(lo, Math.max(fy, dBot));
    }
    save(lo, hi, top, soil);
    return n;
  }

  // 予算分だけ進める。戻り値 { done, progress(0..1), needViewerAt?:[x,z] }
  function step(budget) {
    if (!job) return { done: true, progress: 1 };
    if (job.done) return { done: true, progress: 1 };
    let used = 0;
    const now = U.nowMs();
    const force = now - job.startedAt > CFG.BUILD_GIVEUP_MS;
    if (force && !job.forced) { job.forced = true; Log.info("build: forcing unloaded columns"); }
    const tryCol = (ci) => {
      const x = ci % job.EW, z = Math.floor(ci / job.EW);
      if (!force && !chunkLoaded(arena.x + x, arena.z + z)) return false;
      try { used += buildColumn(ci); } catch (e) { Log.err("buildColumn", e); used += 20; }
      return true;
    };
    while (job.next < job.total && used < budget) {
      const ci = job.next++;
      if (!tryCol(ci)) job.deferred.push(ci);
    }
    if (job.next >= job.total && job.deferred.length && used < budget) {
      if (!job.deferredSince) job.deferredSince = now;
      const keep = [];
      for (const ci of job.deferred) {
        if (used >= budget || !tryCol(ci)) keep.push(ci);
      }
      job.deferred = keep;
    }
    const remaining = (job.total - job.next) + job.deferred.length;
    const progress = 1 - remaining / job.total;
    if (remaining === 0) {
      job.done = true;
      lastExtent = [job.grid.W, job.grid.L]; // 外側は Air になった
      return { done: true, progress: 1 };
    }
    const res = { done: false, progress };
    // 未ロード列が残り続けている → 視点（プレイヤー）をその付近へ移す提案
    if (job.deferred.length && job.next >= job.total) {
      let sx = 0, sz = 0;
      const k = Math.min(job.deferred.length, 200);
      for (let j = 0; j < k; j++) { const ci = job.deferred[j]; sx += ci % job.EW; sz += Math.floor(ci / job.EW); }
      res.needViewerAt = [arena.x + sx / k, arena.z + sz / k];
    }
    return res;
  }

  // ラウンド終了後の片付け：前回の範囲をすべて Air に戻す（旗・ブロック・木の残骸を残さない）
  function clear() {
    start({ W: 0, L: 0, s: [], theme: "meadow" });
    job.clearing = true;
  }
  function busy() { return !!job && !job.done; }
  function clearing() { return !!job && !!job.clearing && !job.done; }
  function cancel() { job = null; }
  return { start, step, busy, clear, clearing, cancel, floorY, clearTop };
}
