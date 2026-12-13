// =====================================================================
// 02_course_gen.js  ―  コース「設計図データ → 都度生成」エンジン
//
//  1) CourseGen.compile(design)  : 軽量な設計図を「セル格子」(地面種別・高さ・障害物) に展開
//  2) Course (runtime)           : 物理エンジンが参照する地形クエリ（ブロックを読まずに設計図から判定）
//  3) Builder                    : 格子を専用エリアへ 1 ホールずつブロック設置（tick ごとに予算分だけ）
//
// 物理はワールドのブロックを読まず、ここで作った格子を参照する。
// → チャンク未ロードやプレイヤーのいたずらでボール挙動が壊れない & 高速。
// =====================================================================

const SURF = { VOID: 0, ROUGH: 1, FAIRWAY: 2, GREEN: 3, BUNKER: 4, WATER: 5, OB: 6, TEE: 7 };
const SURF_BY_KEY = { void: 0, rough: 1, fairway: 2, green: 3, bunker: 4, water: 5, ob: 6, tee: 7 };
const OBST = { NONE: 0, TRUNK: 1, WALL: 2, STAKE: 3 };

const CourseGen = (() => {
  const H_MIN = -2, H_MAX = 9;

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

  function compile(d) {
    const W = d.size[0], L = d.size[1];
    if (W > CFG.MAX_HOLE_W || L > CFG.MAX_HOLE_L) throw new Error("hole too large: " + d.id);
    const N = W * L;
    const s = new Array(N).fill(SURF.ROUGH);
    const hf = new Array(N);
    const h = new Array(N);
    const obstTop = new Array(N).fill(-9999); // 固体障害物の上面 y（絶対）
    const obstKind = new Array(N).fill(OBST.NONE);
    const leafLo = new Array(N).fill(9999);   // 葉ブロックの範囲（絶対 y, 両端含む）
    const leafHi = new Array(N).fill(-9999);

    for (let z = 0; z < L; z++) for (let x = 0; x < W; x++) hf[z * W + x] = hillHeight(d, x + 0.5, z + 0.5);

    // 塗り（順番に上書き）
    for (const p of d.paint || []) {
      const code = SURF_BY_KEY[p.s];
      if (code === undefined) continue;
      for (let z = 0; z < L; z++) for (let x = 0; x < W; x++) {
        if (inShape(p, x + 0.5, z + 0.5)) s[z * W + x] = code;
      }
    }
    // 外周 OB 帯
    const ob = d.obBorder === undefined ? 2 : d.obBorder;
    for (let z = 0; z < L; z++) for (let x = 0; x < W; x++) {
      if (x < ob || z < ob || x >= W - ob || z >= L - ob) {
        const i = z * W + x;
        if (s[i] !== SURF.WATER && s[i] !== SURF.VOID) s[i] = SURF.OB;
      }
    }
    // ティーグラウンド（5x4）
    const tx = d.tee[0], tz = d.tee[1];
    for (let z = tz - 2; z <= tz + 1; z++) for (let x = tx - 2; x <= tx + 2; x++) {
      if (x >= 0 && z >= 0 && x < W && z < L && s[z * W + x] !== SURF.VOID) s[z * W + x] = SURF.TEE;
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
    // 池：周囲の陸より 1 段低い水面（水が流れ出さないように）
    const pre = h.slice();
    for (let z = 0; z < L; z++) for (let x = 0; x < W; x++) {
      const i = z * W + x;
      if (s[i] !== SURF.WATER) continue;
      let m = 99;
      for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) {
        const xx = x + dx, zz = z + dz;
        if (xx < 0 || zz < 0 || xx >= W || zz >= L) continue;
        const j = zz * W + xx;
        if (s[j] !== SURF.WATER && s[j] !== SURF.VOID && pre[j] < m) m = pre[j];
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
    // 壁・岩などの固体障害物
    for (const wl of d.walls || []) {
      for (let z = 0; z < L; z++) for (let x = 0; x < W; x++) {
        if (!inShape(wl, x + 0.5, z + 0.5)) continue;
        const i = z * W + x;
        obstTop[i] = topBlockY(i) + (wl.h || 2) + 1; obstKind[i] = OBST.WALL;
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
    // カップ・ティーの上は障害物なし
    for (const c of [[cupX, cupZ], [tx, tz]]) {
      const i = c[1] * W + c[0];
      obstTop[i] = -9999; obstKind[i] = OBST.NONE; leafLo[i] = 9999; leafHi[i] = -9999;
    }
    // ティーマーカー（左右に 1 個ずつ）
    const marks = [];
    for (const mx of [tx - 3, tx + 3]) {
      if (mx >= 0 && mx < W) { const i = tz * W + mx; obstTop[i] = topBlockY(i) + 2; obstKind[i] = OBST.STAKE; marks.push(i); }
    }

    if (s[cupZ * W + cupX] !== SURF.GREEN) throw new Error("cup is not on green: " + d.id);

    // アイテムボックス位置（バトル用）。void / 水の上は除外
    const items = [];
    for (const it of d.items || []) {
      const x = Math.floor(it[0]), z = Math.floor(it[1]);
      if (x < 0 || z < 0 || x >= W || z >= L) continue;
      const sc = s[z * W + x];
      if (sc === SURF.VOID || sc === SURF.WATER) continue;
      items.push([x, z]);
    }

    return {
      id: d.id, name: d.name, par: d.par, desc: d.desc || "", wind: d.wind || [0, 4],
      theme: d.theme || "meadow", items,
      W, L, N, s, h, obstTop, obstKind, leafLo, leafHi, teeMarks: marks,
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
  const dyn = {}; // 動的障害物（バリアウォール等）: idx -> 上面 y
  const self = {
    grid, ox, oz, W, L, theme, arena,
    // ワールド座標 → セル index（範囲外・void は -1）
    idx(wx, wz) {
      const x = Math.floor(wx - ox), z = Math.floor(wz - oz);
      if (x < 0 || z < 0 || x >= W || z >= L) return -1;
      const i = z * W + x;
      return grid.s[i] === SURF.VOID ? -1 : i;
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
    hazardName() { return theme.hazardName || "池"; },
    // 地表の上面（ボールが乗る面）の y
    top(i) { return by + grid.h[i] + 1; },
    obstTop(i) { const d = dyn[i]; const g = grid.obstTop[i]; return d !== undefined && d > g ? d : g; },
    setDyn(i, topY) { dyn[i] = topY; },
    clearDyn(i) { delete dyn[i]; },
    leafLo(i) { return grid.leafLo[i]; },
    leafHi(i) { return grid.leafHi[i] + 1; },
    cellCenter(x, z) { const i = z * W + x; return [ox + x + 0.5, by + grid.h[i] + 1, oz + z + 0.5]; },
    cupPos() { return self.cellCenter(grid.cup[0], grid.cup[1]); },
    cupIdx() { return grid.cup[1] * W + grid.cup[0]; },
    teePos() { return self.cellCenter(grid.tee[0], grid.tee[1]); },
    // プレイヤーが立てる高さ（障害物は避けない簡易版）
    standY(wx, wz) {
      const i = self.idx(wx, wz);
      if (i < 0) return by + 2;
      const t = self.top(i);
      const o = self.obstTop(i);
      return Math.max(t, o > -9999 ? o : t);
    },
    center() { return [ox + W / 2, by, oz + L / 2]; },
    bounds() { return [ox, oz, ox + W, oz + L]; },
  };
  return self;
}

// ---------------------------------------------------------------------
// Builder：格子 → ブロック設置（tick 予算制・未ロードチャンクは後回し）
// ---------------------------------------------------------------------
const BuilderStatic = {
  floorY() { return CFG.BASE_Y - CFG.FLOOR_DEPTH - 1; },
  clearTop() { return CFG.BASE_Y + CFG.CLEAR_HEIGHT; },
};

// アリーナごとに 1 つ作る
function makeBuilder(arena) {
  let job = null;
  // 前回生成した範囲 [W, L]（次の生成時に残骸を消すため）。
  // 起動直後は「前回の実行（再起動前）が何を残したか分からない」ので最大サイズ全体を掃除対象にする
  let lastExtent = [CFG.MAX_HOLE_W, CFG.MAX_HOLE_L];

  function floorY() { return CFG.BASE_Y - CFG.FLOOR_DEPTH - 1; }
  function clearTop() { return CFG.BASE_Y + CFG.CLEAR_HEIGHT; }

  function surfBlock(code) {
    const B = (k) => Blocks.theme(job.grid.theme, k);
    switch (code) {
      case SURF.FAIRWAY: return B("fairway");
      case SURF.GREEN: return B("green");
      case SURF.BUNKER: return B("bunker");
      case SURF.WATER: return B("water");
      case SURF.OB: return B("ob");
      case SURF.TEE: return B("tee");
      default: return B("rough");
    }
  }

  function start(grid) {
    const prev = lastExtent || [0, 0];
    const EW = Math.max(grid.W, prev[0]), EL = Math.max(grid.L, prev[1]);
    job = {
      grid, EW, EL, total: EW * EL, next: 0, deferred: [], deferredSince: 0,
      loadedChunks: {}, startedAt: U.nowMs(), done: false, forced: false,
      blocks: {
        soil: Blocks.theme(grid.theme, "soil"), sandSoil: Blocks.theme(grid.theme, "sandSoil"), trunk: Blocks.theme(grid.theme, "trunk"),
        leaves: Blocks.theme(grid.theme, "leaves"), wall: Blocks.theme(grid.theme, "wall"), stake: Blocks.get("stake"), teeMark: Blocks.get("teeMark"),
      },
    };
    lastExtent = [EW, EL];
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

  // 1 列 (x,z) を設置。戻り値 = 設置したブロック数（予算計算用）
  function buildColumn(ci) {
    const g = job.grid;
    const x = ci % job.EW, z = Math.floor(ci / job.EW);
    const wx = arena.x + x, wz = arena.z + z;
    const fy = floorY(), cy = clearTop();
    if (x >= g.W || z >= g.L || g.s[z * g.W + x] === SURF.VOID) {
      return rect(wx, fy, wz, cy, "Air"); // 前ホールの残骸を消す / 空中島の隙間
    }
    const i = z * g.W + x;
    const top = CFG.BASE_Y + g.h[i];
    const sc = g.s[i];
    let n = 0;
    const soil = sc === SURF.BUNKER || sc === SURF.WATER ? job.blocks.sandSoil : job.blocks.soil;
    n += rect(wx, fy, wz, top - 1, soil);
    const isCup = x === g.cup[0] && z === g.cup[1];
    api.setBlock(wx, top, wz, isCup ? "Air" : surfBlock(sc)); n++;
    n += rect(wx, top + 1, wz, cy, "Air");
    // 障害物
    const ot = g.obstTop[i];
    if (ot > -9999) {
      const kind = g.obstKind[i];
      const name = kind === OBST.TRUNK ? job.blocks.trunk : kind === OBST.WALL ? job.blocks.wall
        : (g.teeMarks.indexOf(i) >= 0 ? job.blocks.teeMark : job.blocks.stake);
      n += rect(wx, top + 1, wz, Math.min(cy, ot - 1), name);
    }
    if (g.leafHi[i] >= g.leafLo[i]) {
      for (let y = Math.max(top + 1, g.leafLo[i]); y <= Math.min(cy, g.leafHi[i]); y++) {
        if (ot > -9999 && y < ot) continue;
        api.setBlock(wx, y, wz, job.blocks.leaves); n++;
      }
    }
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
      if (job.clearing) lastExtent = [0, 0];
      return { done: true, progress: 1 };
    }
    const res = { done: false, progress };
    // 未ロード列が残り続けている → 視点（プレイヤー）をその付近へ移す提案
    if (job.deferred.length && job.next >= job.total && now - job.deferredSince > CFG.BUILD_RETRY_MS / 3) {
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
