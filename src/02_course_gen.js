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
//             boost（ダッシュパネル。v:[vx,vz] = 転がるボールをこの向き・速さまで加速。人も押し出す）
//   warps   : [{ at:[x,z], r?, to:[x,z], v?:[vx,vy,vz] }] ワープホール。at の円に入ったボール・人が to へ飛ぶ（出口で速度 v）
//   bumpers : 跳ね返りブロック（ボールを加速して反射・プレイヤーを弾く）
//   decks   : 宙に浮いた床（橋・アーチ・トンネルの天井・2 階建ての上層）。下をくぐれる
//   movers  : 動くバンパー（回転バー spin / 往復ブロック slide）
//   cps     : チェックポイント（バトル）
// =====================================================================

const SURF = { VOID: 0, ROUGH: 1, FAIRWAY: 2, GREEN: 3, BUNKER: 4, WATER: 5, OB: 6, TEE: 7, ICE: 8, JUMP: 9, LAVA: 10, BOOST: 11, WARP: 12 };
const SURF_BY_KEY = { void: 0, rough: 1, fairway: 2, green: 3, bunker: 4, water: 5, ob: 6, tee: 7, ice: 8, jump: 9, lava: 10, boost: 11, warp: 12 };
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

  // ---- 自動の地形と構造物（バトル用）----
  //   ラフにこんもりした丘（高低差）と、テーマ別の塔・家・見張り台・アーチを置く。
  //   打つライン（ティー→カップ）・ティー・カップ・チェックポイント・アイテムの近くには置かない。
  function autoDecor(d, W, L, s, h, tx, tz) {
    let seed = 0;
    for (const ch of String(d.id || d.name || "x")) seed = (seed * 31 + ch.charCodeAt(0)) >>> 0;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const A = CFG.AUTO_DECOR;
    const cup = d.cup, keep = [[tx, tz, 16], [cup[0], cup[1], 20]];
    for (const p of d.cps || []) keep.push([p[0], p[1], 8]);
    for (const p of d.items || []) keep.push([p[0], p[1], 6]);
    for (const wp of d.warps || []) { keep.push([wp.at[0], wp.at[1], 6]); keep.push([wp.to[0], wp.to[1], 6]); }
    // ティー→カップの線（折れ線にはできないので直線）からの距離
    const lx = cup[0] - tx, lz = cup[1] - tz, ll = Math.hypot(lx, lz) || 1;
    const offLine = (x, z) => Math.abs((x - tx) * lz - (z - tz) * lx) / ll;
    const roughOnly = (x, z, r) => {
      for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
        const xx = x + dx, zz = z + dz;
        if (xx < 1 || zz < 1 || xx >= W - 1 || zz >= L - 1) return false;
        if (s[zz * W + xx] !== SURF.ROUGH) return false;
      }
      return true;
    };
    const ok = (x, z, r, used) => {
      if (offLine(x, z) < A.LINE_CLEAR) return false;
      for (const k of keep) if (Math.hypot(x - k[0], z - k[1]) < k[2] + r) return false;
      for (const u of used) if (Math.hypot(x - u[0], z - u[1]) < u[2] + r + A.GAP) return false;
      return roughOnly(x, z, r);
    };
    const cands = [];
    for (let z = 4; z < L - 4; z += 3) for (let x = 4; x < W - 4; x += 3) cands.push([x, z, rnd()]);
    cands.sort((a, b) => a[2] - b[2]);
    const used = [], walls = [], decks = [];
    const th = (CFG.THEMES[d.theme] || {}).decor || A.DEFAULT;
    const nMax = Math.min(A.MAX, 1 + Math.floor(L / A.PER_LEN));
    let nMound = 0, nStruct = 0;
    for (const c of cands) {
      if (nMound >= nMax && nStruct >= nMax) break;
      const x = c[0], z = c[1];
      // こんもりした丘（ラフだけ持ち上げる＝フェアウェイ脇の土手・高台）
      if (nMound < nMax && th.mound && ok(x, z, 6, used)) {
        const r = 5 + Math.floor(rnd() * 4), H = 2 + Math.floor(rnd() * (th.mound - 1));
        for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
          const xx = x + dx, zz = z + dz;
          if (xx < 0 || zz < 0 || xx >= W || zz >= L) continue;
          const i = zz * W + xx;
          if (s[i] !== SURF.ROUGH) continue;
          const q = 1 - (dx * dx + dz * dz) / (r * r);
          if (q > 0) h[i] += Math.round(H * q);
        }
        used.push([x, z, r]); nMound++;
        continue;
      }
      if (nStruct < nMax && ok(x, z, 4, used)) {
        const kind = th.kinds[Math.floor(rnd() * th.kinds.length)];
        const g = h[z * W + x];
        if (kind === "tower") {
          const r = 1.5 + rnd() * 1.2, hh = th.towerH[0] + Math.floor(rnd() * (th.towerH[1] - th.towerH[0] + 1));
          walls.push({ circle: [x + 0.5, z + 0.5, r], h: hh });
          if (rnd() < 0.5) decks.push({ circle: [x + 0.5, z + 0.5, r + 1.6], top: g + hh + 1, t: 1 }); // 見張り台（ボールが乗る）
        } else if (kind === "house") {
          const hw = 2 + Math.floor(rnd() * 2), hd = 2 + Math.floor(rnd() * 2), hh = 3 + Math.floor(rnd() * 2);
          walls.push({ rect: [x - hw, z - hd, x + hw, z + hd], h: hh });
          decks.push({ rect: [x - hw - 1, z - hd - 1, x + hw + 1, z + hd + 1], top: g + hh + 1, t: 1, s: "rough" }); // 屋根（ひさし）
        } else if (kind === "arch") {
          const ang = rnd() * Math.PI, ex = Math.cos(ang) * 4, ez = Math.sin(ang) * 4, hh = 4 + Math.floor(rnd() * 3);
          walls.push({ circle: [x + 0.5 + ex, z + 0.5 + ez, 1.1], h: hh }, { circle: [x + 0.5 - ex, z + 0.5 - ez, 1.1], h: hh });
          decks.push({ path: [[x + 0.5 + ex, z + 0.5 + ez], [x + 0.5 - ex, z + 0.5 - ez]], w: 2.4, top: g + hh + 1, t: 1, s: "bridge" });
        } else if (kind === "pillars") {
          for (let k = 0; k < 3; k++) {
            const a = k / 3 * Math.PI * 2 + rnd();
            walls.push({ circle: [x + 0.5 + Math.cos(a) * 3, z + 0.5 + Math.sin(a) * 3, 0.9], h: th.towerH[0] + Math.floor(rnd() * 4) });
          }
        }
        used.push([x, z, 4]); nStruct++;
      }
    }
    return { walls, decks };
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
      else if (code === SURF.BOOST) { pi = pads.length; pads.push({ boost: p.v || [0, 16] }); }
      else if (code === SURF.WARP) continue; // ワープは warps で置く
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
    // ティーグラウンド（既定 5x4。teeHalfW で横長に＝バトルは全員が横一列に並ぶ。void・池・溶岩・OB の上には広げない）
    const tx = d.tee[0], tz = d.tee[1], thw = d.teeHalfW || 2;
    for (let z = tz - 2; z <= tz + 1; z++) for (let x = tx - thw; x <= tx + thw; x++) {
      if (x < 0 || z < 0 || x >= W || z >= L) continue;
      const i = z * W + x, far = Math.abs(x - tx) > 2;
      if (s[i] === SURF.VOID || (far && (isHazard(s[i]) || s[i] === SURF.OB))) continue;
      s[i] = SURF.TEE; padIdx[i] = -1;
    }

    // ワープホール（入口の円）。出口は to のセル
    const warps = [];
    for (const w of d.warps || []) {
      const r = w.r || 1.6;
      const ex = Math.floor(w.to[0]), ez = Math.floor(w.to[1]);
      if (ex < 0 || ez < 0 || ex >= W || ez >= L) throw new Error("warp exit out of hole: " + d.id);
      const pi = pads.length;
      const wp = { warp: true, k: warps.length, at: w.at.slice(), r, to: [ex, ez], v: w.v || [0, 7, 0], cells: [] };
      pads.push(wp);
      warps.push(wp);
      for (let z = 0; z < L; z++) for (let x = 0; x < W; x++) {
        const dx = x + 0.5 - w.at[0], dz = z + 0.5 - w.at[1];
        if (dx * dx + dz * dz > r * r) continue;
        const i = z * W + x;
        if (s[i] === SURF.VOID) continue;
        s[i] = SURF.WARP; padIdx[i] = pi; wp.cells.push(i);
      }
    }

    // 整数高さ
    for (let i = 0; i < N; i++) h[i] = Math.round(hf[i]);
    // 自動の地形・構造物（バトル：d.auto）。ホール id のハッシュで決まるので毎回同じ形になる
    const auto = d.auto ? autoDecor(d, W, L, s, h, tx, tz) : null;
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
    solid(auto ? (d.walls || []).concat(auto.walls) : d.walls, OBST.WALL);
    solid(d.bumpers, OBST.BUMPER);
    // 浮いた床（橋・アーチ・トンネルの天井・上層）
    for (const dk of auto ? (d.decks || []).concat(auto.decks) : (d.decks || [])) {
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
    const mk = thw > 2 ? thw : 3; // 横長ティー（バトル）は両端に。並んだ人の邪魔にならないように
    for (const mx of [tx - mk, tx + mk]) {
      if (mx >= 0 && mx < W) {
        const i = tz * W + mx;
        if (s[i] !== SURF.VOID && obstKind[i] === OBST.NONE) { obstTop[i] = topBlockY(i) + 2; obstKind[i] = OBST.STAKE; marks.push(i); }
      }
    }

    if (s[cupZ * W + cupX] !== SURF.GREEN) throw new Error("cup is not on green: " + d.id);
    if (s[tz * W + tx] !== SURF.TEE) throw new Error("tee is on void: " + d.id);
    for (const wp of warps) {
      const j = wp.to[1] * W + wp.to[0];
      if ((s[j] === SURF.VOID && deckH[j] === NO_DECK) || isHazard(s[j]) || s[j] === SURF.WARP) throw new Error("warp exit must be on solid ground: " + d.id);
      if (!wp.cells.length) throw new Error("warp entrance is empty: " + d.id);
    }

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
      theme: d.theme || "meadow", items, cps, route: d.route || "", movers: (d.movers || []).slice(), warps,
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
    // 横一列のティー位置（中央から左右交互に spacing ずつ）。ティー面・障害物なし・橋なし・同じ高さの所だけ。足りなければ中央
    teeSlots(n, spacing) {
      const out = [], tx = grid.tee[0], tz0 = grid.tee[1], h0 = grid.h[tz0 * W + tx];
      const sp = Math.max(1, Math.round(spacing));
      // 1 列目に入りきらなければ（細い崖道など）2 段後ろにもう 1 列（半分ずらす）
      for (const row of [[tz0, 0], [tz0 - 2, Math.floor(sp / 2)]]) {
        const tz = row[0];
        if (tz < 0) continue;
        for (let k = 0; out.length < n && k < 40; k++) {
          const off = (k % 2 ? 1 : -1) * Math.ceil(k / 2);
          const x = tx + off * sp + row[1];
          if (x < 0 || x >= W) continue;
          const i = tz * W + x;
          if (grid.s[i] !== SURF.TEE || grid.h[i] !== h0 || grid.deckH[i] !== NO_DECK || self.obstTop(i) > self.top(i)) continue;
          out.push(self.cellCenter(x, tz));
        }
      }
      while (out.length < n) out.push(self.teePos());
      return out;
    },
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
  margin() { return CFG.SCENERY && CFG.SCENERY.ON ? CFG.SCENERY.MARGIN : 0; },
  // アリーナでブロックを置きうる範囲（ローカル x,z の [lo, hi]）。保護・残骸掃除・テストで使う
  extent() { const m = BuilderStatic.margin(); return { x0: -m, z0: -m, x1: CFG.MAX_HOLE_W + m - 1, z1: CFG.MAX_HOLE_L + m - 1 }; },
};

// =====================================================================
// Scenery：コースの周りの景色（テーマ別）。純関数（api を呼ばない）。
//   column(ctx, wx, wz) → そのワールド列に置くブロックの区間 [[y1, y2, key], …]（下から順・重なりなし）
//   key は CFG.BLOCKS / THEMES[*].blocks のキー（"scGround" など）。builder が実名に解決する。
//   ctx = { theme, dist(wx,wz) → コースの外側への距離（列数・チェビシェフ）, fy, cy }
//   ワールド座標基準のノイズなので、同じテーマなら同じ場所に同じ景色ができる（差分生成が効く）。
//   コースのすぐ外（dist <= 2）は低い平地にして、コースの縁が見やすく・歩いて落ちても戻りやすくする。
// =====================================================================
const Scenery = (() => {
  function hash(x, z, seed) {
    let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }
  const sm = (t) => t * t * (3 - 2 * t);
  function vnoise(x, z, seed) {
    const ix = Math.floor(x), iz = Math.floor(z), fx = sm(x - ix), fz = sm(z - iz);
    const a = hash(ix, iz, seed), b = hash(ix + 1, iz, seed), c = hash(ix, iz + 1, seed), d = hash(ix + 1, iz + 1, seed);
    return (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fz;
  }
  function fbm(x, z, seed) { return vnoise(x, z, seed) * 0.6 + vnoise(x * 2.03, z * 2.03, seed + 7) * 0.28 + vnoise(x * 4.1, z * 4.1, seed + 13) * 0.12; }
  const ramp = (d, a, b) => U.clamp((d - a) / (b - a), 0, 1);

  // ---- 地形の高さ（BASE_Y からの相対。null = 地面なし） ----
  function height(theme, wx, wz, d) {
    const r = ramp(d, 2, 16);
    const n1 = fbm(wx / 30, wz / 30, 11), n2 = fbm(wx / 9, wz / 9, 23);
    switch (theme) {
      case "sky": return null;
      case "neon": return -1;
      case "desert": {
        // メサ（台地）：ノイズが高い所を 3 段刻みの段々にする
        const m = fbm(wx / 24, wz / 24, 31);
        let h = -1 + Math.round(n2 * 2 * r);
        if (m > 0.52) h = Math.max(h, Math.floor((3 + (m - 0.52) * 55) * r / 3) * 3);
        return Math.min(h, 22);
      }
      case "ice": return Math.min(24, -1 + Math.round(r * (3 + n1 * 22 + n2 * 4)));
      case "lava": return Math.min(20, -2 + Math.round(r * (n1 * 14 + n2 * 7)));
      default: return Math.min(20, -1 + Math.round(r * (2 + n1 * 15 + n2 * 3)));
    }
  }
  function surfaceKey(theme, h, wx, wz) {
    const n = hash(wx, wz, 77);
    switch (theme) {
      case "ice": return h >= 12 ? (n < 0.3 ? "scRock" : "scSnow") : "scGround";
      case "lava": return fbm(wx / 7, wz / 7, 5) > 0.66 ? "scAccent" : (h >= 8 ? "scRock2" : "scGround");
      case "desert": return h >= 3 ? "scSnow" : (n < 0.15 ? "scAccent" : "scGround");
      case "neon": return "scGround";
      default: return h >= 15 ? "scSnow" : h >= 10 ? (n < 0.5 ? "scRock" : "scRock2") : "scGround";
    }
  }
  // 地中：地表の下 3 段は土、それより下は岩（メサは 2 段ごとの縞模様）
  function underKey(theme, y, top) {
    if (theme === "desert" && top - y > 1) return Math.floor(y / 2) % 2 ? "scRock" : "scRock2";
    return top - y <= 3 ? "scSoil" : "scRock";
  }

  // ---- 物（木・サボテン・岩・塔・雲・浮島・ビル）：セル（格子）ごとに最大 1 個。周りの列から参照される ----
  const CELL = { meadow: 7, desert: 8, ice: 7, lava: 8, sky: 11, neon: 16 };
  function objectAt(ctx, cx, cz) {
    const th = ctx.theme, C = CELL[th] || 7;
    const h0 = hash(cx, cz, 101);
    const x = cx * C + 1 + Math.floor(hash(cx, cz, 102) * (C - 2));
    const z = cz * C + 1 + Math.floor(hash(cx, cz, 103) * (C - 2));
    const d = ctx.dist(x, z);
    const t = hash(cx, cz, 104);
    if (th === "neon") {
      // ビル：セルの中央に正方形。近くは低く、遠くほど高い
      if (d < 4) return null;
      const half = 2 + Math.floor(t * 3);
      const bx = cx * C + 8, bz = cz * C + 8;
      if (ctx.dist(bx, bz) < half + 3) return null;
      const H = Math.round(6 + ramp(ctx.dist(bx, bz), 4, 20) * (8 + hash(cx, cz, 105) * 14));
      return { kind: "tower", x: bx, z: bz, half, H, neon: ["scNeonA", "scNeonB", "scNeonC", "scNeonD"][Math.floor(hash(cx, cz, 106) * 4)] };
    }
    if (th === "sky") {
      if (d < 4 || h0 > 0.75) return null;
      const y = Math.round(-6 + hash(cx, cz, 107) * 26);
      if (t < 0.3) return { kind: "islet", x, z, r: 2 + Math.floor(hash(cx, cz, 108) * 2), y: Math.min(y, 12) };
      return { kind: "cloud", x, z, rx: 3 + Math.floor(hash(cx, cz, 109) * 4), rz: 2 + Math.floor(hash(cx, cz, 110) * 3), y };
    }
    if (d < 4 || h0 > 0.62) return null;
    const gh = height(th, x, z, d);
    if (gh === null) return null;
    if (th === "desert") {
      if (gh >= 3) return null;
      if (t < 0.7) return { kind: "cactus", x, z, gh, H: 2 + Math.floor(hash(cx, cz, 111) * 3) };
      return { kind: "palm", x, z, gh, H: 5 + Math.floor(hash(cx, cz, 112) * 2) };
    }
    if (th === "ice") {
      if (gh >= 14) return null;
      if (t < 0.25) return { kind: "spike", x, z, gh, H: 4 + Math.floor(hash(cx, cz, 113) * 6) };
      return { kind: "pine", x, z, gh, H: 6 + Math.floor(hash(cx, cz, 114) * 3) };
    }
    if (th === "lava") {
      if (t < 0.55) return { kind: "spire", x, z, gh, H: 5 + Math.floor(hash(cx, cz, 115) * 10) };
      return { kind: "boulder", x, z, gh, r: 1 + Math.floor(hash(cx, cz, 116) * 2) };
    }
    // 草原：広葉樹・桜・岩
    if (gh >= 10) return t < 0.4 ? { kind: "boulder", x, z, gh, r: 1 } : null;
    if (t < 0.15) return { kind: "boulder", x, z, gh, r: 1 + Math.floor(hash(cx, cz, 117) * 2) };
    return { kind: t < 0.35 ? "cherry" : "tree", x, z, gh, H: 4 + Math.floor(hash(cx, cz, 118) * 2) };
  }

  // 物がこの列に置くブロックを塗る（paint(y, key)）
  function paintObject(o, wx, wz, paint) {
    const B = CFG.BASE_Y;
    const dx = wx - o.x, dz = wz - o.z, ad = Math.max(Math.abs(dx), Math.abs(dz)), e2 = dx * dx + dz * dz;
    switch (o.kind) {
      case "tree": case "cherry": {
        const base = B + o.gh + 1, top = base + o.H;
        if (dx === 0 && dz === 0) for (let y = base; y < top; y++) paint(y, o.kind === "cherry" ? "scTrunk2" : "scTrunk");
        const lk = o.kind === "cherry" ? "scLeaves2" : "scLeaves";
        for (let y = top - 2; y <= top + 1; y++) {
          const rr = y >= top + 1 ? 1 : 2;
          if (e2 <= rr * rr + (rr > 1 ? 1 : 0) && !(dx === 0 && dz === 0 && y < top)) paint(y, lk);
        }
        return;
      }
      case "pine": {
        const base = B + o.gh + 1, top = base + o.H;
        if (dx === 0 && dz === 0) for (let y = base; y < top - 1; y++) paint(y, "scTrunk");
        for (let y = base + 2; y <= top; y++) {
          const rr = Math.max(0, Math.round((top - y) * 0.45));
          if (ad <= rr && e2 <= rr * rr + 1 && !(dx === 0 && dz === 0 && y < top - 1)) paint(y, (y - base) % 3 === 0 ? "scSnow" : "scLeaves");
        }
        return;
      }
      case "cactus": {
        if (dx === 0 && dz === 0) for (let y = B + o.gh + 1; y <= B + o.gh + o.H; y++) paint(y, "scTrunk");
        // 腕（高いサボテンだけ）
        if (o.H >= 4 && Math.abs(dx) === 1 && dz === 0) paint(B + o.gh + 2 + (dx > 0 ? 0 : 1), "scTrunk");
        return;
      }
      case "palm": {
        const top = B + o.gh + o.H;
        if (dx === 0 && dz === 0) for (let y = B + o.gh + 1; y <= top; y++) paint(y, "scTrunk2");
        if ((dx === 0 || dz === 0) && ad <= 2 && ad > 0) paint(top + (ad === 2 ? 0 : 1), "scLeaves2");
        if (dx === 0 && dz === 0) paint(top + 1, "scLeaves2");
        return;
      }
      case "spike": {
        const rr = o.H >= 7 ? 1 : 0;
        if (ad > rr) return;
        const H = ad === 0 ? o.H : Math.floor(o.H / 2);
        for (let y = B + o.gh + 1; y <= B + o.gh + H; y++) paint(y, "scAccent");
        return;
      }
      case "spire": {
        if (ad > 1) return;
        const H = ad === 0 ? o.H : (Math.abs(dx) + Math.abs(dz) === 1 ? Math.floor(o.H * 0.45) : 1);
        for (let y = B + o.gh + 1; y <= B + o.gh + H; y++) paint(y, y === B + o.gh + o.H ? "scAccent" : "scTrunk");
        return;
      }
      case "boulder": {
        if (e2 > o.r * o.r + 1) return;
        const H = e2 <= o.r * o.r - 1 ? o.r + 1 : 1;
        for (let y = B + o.gh + 1; y <= B + o.gh + H; y++) paint(y, (wx + y + wz) % 3 ? "scRock" : "scRock2");
        return;
      }
      case "cloud": {
        const q = (dx * dx) / (o.rx * o.rx) + (dz * dz) / (o.rz * o.rz);
        if (q > 1) return;
        const y0 = B + o.y;
        paint(y0, "scCloud");
        if (q < 0.55) paint(y0 + 1, "scCloud");
        if (q < 0.25) paint(y0 - 1, "scCloud");
        return;
      }
      case "islet": {
        if (e2 > o.r * o.r + 1) return;
        const y0 = B + o.y;
        paint(y0, "scGround");
        const depth = Math.max(1, o.r + 1 - Math.round(Math.sqrt(e2)));
        for (let k = 1; k <= depth; k++) paint(y0 - k, k === 1 ? "scSoil" : "scRock");
        if (dx === 0 && dz === 0) { for (let y = y0 + 1; y <= y0 + 3; y++) paint(y, "scTrunk"); }
        if (e2 <= 2 && !(dx === 0 && dz === 0)) { paint(y0 + 3, "scLeaves"); paint(y0 + 4, "scLeaves"); }
        if (dx === 0 && dz === 0) { paint(y0 + 4, "scLeaves"); paint(y0 + 5, "scLeaves"); }
        return;
      }
      case "tower": {
        if (ad > o.half) return;
        const y0 = B, top = B + o.H;
        const edge = ad === o.half;
        for (let y = y0; y <= top; y++) {
          let k = "scRock";
          if (edge) {
            const lvl = y - y0;
            if (lvl % 4 === 3) k = o.neon;                               // 階ごとのネオンの帯
            else if ((dx + dz + 64) % 2 === 0 && lvl % 4 !== 0) k = "scGlass"; // 窓
          }
          if (y === top) k = ad === 0 ? o.neon : (edge ? o.neon : "scRock2"); // 屋上
          paint(y, k);
        }
        return;
      }
    }
  }

  function column(ctx, wx, wz) {
    const th = ctx.theme;
    const fy = ctx.fy, cy = ctx.cy;
    const N = cy - fy + 1;
    const col = new Array(N).fill(null);
    const paint = (y, key) => { if (y >= fy && y <= cy) col[y - fy] = key; };
    const d = ctx.dist(wx, wz);
    const h = height(th, wx, wz, d);
    if (h !== null) {
      const top = CFG.BASE_Y + h;
      // 崖の側面に穴が開かないよう、4 近傍の低い地表の 1 段下まで埋める
      let lo = top - 3;
      for (const q of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const h2 = height(th, wx + q[0], wz + q[1], ctx.dist(wx + q[0], wz + q[1]));
        if (h2 !== null && CFG.BASE_Y + h2 - 1 < lo) lo = CFG.BASE_Y + h2 - 1;
      }
      for (let y = Math.max(fy, lo); y < top; y++) paint(y, underKey(th, y, top));
      if (th === "neon") {
        // 道路（16 マスごと）と中央線
        const mx = ((wx % 16) + 16) % 16, mz = ((wz % 16) + 16) % 16;
        const road = mx < 3 || mz < 3;
        paint(top, road ? ((mx === 1 && mz >= 3 && wz % 4 !== 0) || (mz === 1 && mx >= 3 && wx % 4 !== 0) ? "scLine" : "scRoad") : "scGround");
      } else paint(top, surfaceKey(th, h, wx, wz));
      // 草花・枯れ草（地面の上に 1 ブロック）
      if (th !== "neon" && th !== "lava" && d >= 3) {
        const f = hash(wx, wz, 55);
        if (f < (th === "meadow" ? 0.07 : 0.02) && h < 10) paint(top + 1, f < 0.03 ? "scFlower" : "scFlower2");
      }
    }
    const C = CELL[th] || 7;
    const ccx = Math.floor(wx / C), ccz = Math.floor(wz / C);
    for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) {
      const o = objectAt(ctx, ccx + ox, ccz + oz);
      if (o) paintObject(o, wx, wz, paint);
    }
    // 区間にまとめる
    const out = [];
    for (let k = 0; k < N; k++) {
      if (col[k] === null) continue;
      const last = out[out.length - 1];
      if (last && last[2] === col[k] && last[1] === fy + k - 1) last[1]++;
      else out.push([fy + k, fy + k, col[k]]);
    }
    return out;
  }
  return { column, height, hash };
})();

// アリーナごとに 1 つ作る
//  高速化：前回このアリーナに「どの列のどの高さまで何を置いたか」を覚えておき、次のホールでは差分だけ書き換える
//   ・上空の Air 掃除は「前回置いた一番上」まで（毎回 CLEAR_HEIGHT まで掃除しない）
//   ・土は地表の下 SOIL_SKIN 段＋隣の低い列の地表の下まで（崖の側面に穴が開かない最小限）。同じ土で前回より高い/低い部分だけ書く
//   ・再起動直後（前回の状態が不明）の最初の 1 回だけ全範囲を掃除する
function makeBuilder(arena) {
  let job = null;
  const MW = CFG.MAX_HOLE_W, ML = CFG.MAX_HOLE_L;
  const M = BuilderStatic.margin(); // 周りの景色の幅（列）。生成範囲は [-M, W+M) × [-M, L+M)
  const RW = MW + 2 * M, RL = ML + 2 * M;
  // 列ごとの記録（ワールドに残っている非 Air の範囲）。known=false の列は中身不明（全掃除が必要）
  //   sig = 景色の列の中身（同じなら書き込みゼロ）
  const rec = { known: new Array(RW * RL).fill(0), lo: new Array(RW * RL).fill(0), hi: new Array(RW * RL).fill(0), top: new Array(RW * RL).fill(0), soil: new Array(RW * RL).fill(null), sig: new Array(RW * RL).fill(null) };
  let lastExtent = [MW, ML]; // 起動直後は最大範囲が不明

  function floorY() { return BuilderStatic.floorY(); }
  function clearTop() { return BuilderStatic.clearTop(); }

  function surfBlock(code, i) {
    const B = (k) => Blocks.theme(job.grid.theme, k);
    const g = job.grid;
    if ((code === SURF.BOOST || code === SURF.WARP) && i !== undefined && i >= 0) {
      const pd = g.padIdx[i] >= 0 ? g.pads[g.padIdx[i]] : null;
      const x = i % g.W + 0.5, z = Math.floor(i / g.W) + 0.5;
      if (code === SURF.BOOST && pd && pd.boost) {
        // 進行方向に向いた「く」の字の矢印模様
        const l = Math.hypot(pd.boost[0], pd.boost[1]) || 1, ux = pd.boost[0] / l, uz = pd.boost[1] / l;
        const along = x * ux + z * uz, perp = Math.abs(-x * uz + z * ux);
        return ((Math.floor(along - perp * 0.9) % 4) + 4) % 4 < 2 ? B("boost") : B("boost2");
      }
      if (code === SURF.WARP && pd && pd.warp) {
        const d = Math.hypot(x - pd.at[0], z - pd.at[1]);
        return d > pd.r - 0.75 ? B("warpEdge") : B("warp");
      }
    }
    // 芝刈りの縞（フェアウェイは 3 列ごとの帯、グリーンは 2x2 の市松）。テーマが地面を上書きしていて縞を決めていなければ縞なし
    if ((code === SURF.FAIRWAY || code === SURF.GREEN) && i !== undefined && i >= 0 && CFG.STRIPES) {
      const key = code === SURF.FAIRWAY ? "fairway" : "green";
      const tb = (CFG.THEMES[g.theme] || {}).blocks || {};
      if (!tb[key] || tb[key + "2"]) {
        const x = i % g.W, z = Math.floor(i / g.W);
        const alt = code === SURF.FAIRWAY ? Math.floor(z / 3) % 2 === 1 : (Math.floor(x / 2) + Math.floor(z / 2)) % 2 === 1;
        if (alt) return B(key + "2");
      }
    }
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
      case SURF.BOOST: return B("boost");
      case SURF.WARP: return B("warp");
      default: return B("rough");
    }
  }

  function start(grid) {
    const prev = lastExtent || [0, 0];
    const EW = Math.max(grid.W, prev[0]), EL = Math.max(grid.L, prev[1]);
    const T = (k) => Blocks.theme(grid.theme, k);
    const TW = EW + 2 * M, TL = EL + 2 * M;
    const W = grid.W, L = grid.L;
    // 並び順：コース（+1 列の縁）を先に、景色・はみ出しの掃除は後（コースができたらプレイ開始、景色は裏で続ける）
    const order = [], rest = [];
    for (let ci = 0; ci < TW * TL; ci++) {
      const x = ci % TW - M, z = Math.floor(ci / TW) - M;
      (x >= -1 && z >= -1 && x <= W && z <= L ? order : rest).push(ci);
    }
    const nCourse = order.length;
    for (const ci of rest) order.push(ci);
    job = {
      grid, EW, EL, TW, TL, total: TW * TL, next: 0, deferred: [], deferredSince: 0, order, nCourse,
      // 景色：片付け（W=0）の時は作らない
      scenery: M > 0 && W > 0 ? {
        theme: grid.theme || "meadow", fy: floorY(), cy: clearTop(),
        dist: (wx, wz) => { const lx = wx - arena.x, lz = wz - arena.z; return Math.max(-lx, lx - (W - 1), -lz, lz - (L - 1)); },
      } : null,
      scBlocks: {},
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

  // ---- 1 列の中身をいったん集めて（後に書いた方が勝つ）、隣の列と同じ区間はまとめて 1 回の setBlockRect にする ----
  let col = [];
  function put(y1, y2, name) {
    if (y2 < y1) return 0;
    const out = [];
    for (const g of col) {
      if (g[1] < y1 || g[0] > y2) { out.push(g); continue; }
      if (g[0] < y1) out.push([g[0], y1 - 1, g[2]]);
      if (g[1] > y2) out.push([y2 + 1, g[1], g[2]]);
    }
    out.push([y1, y2, name]);
    col = out;
    return y2 - y1 + 1;
  }
  function rect(x, y1, z, y2, name) { return put(y1, y2, name); }
  function put1(y, name) { put(y, y, name); }
  // x 方向に続く同じ区間（y1, y2, ブロック）をまとめる
  let runs = {};
  function flushRun(r) {
    if (r.x0 === r.x1 && r.y1 === r.y2) api.setBlock(r.x0, r.y1, r.z, r.name);
    else {
      // setBlockRect は 1 回 360 ブロックまで（超えると ApiError）→ 分割
      const MAX = CFG.RECT_MAX || 360, h = r.y2 - r.y1 + 1;
      if (h > MAX) { for (let x = r.x0; x <= r.x1; x++) for (let y = r.y1; y <= r.y2; y += MAX) api.setBlockRect([x, y, r.z], [x, Math.min(r.y2, y + MAX - 1), r.z], r.name); return; }
      const step = Math.max(1, Math.floor(MAX / h));
      for (let x = r.x0; x <= r.x1; x += step) api.setBlockRect([x, r.y1, r.z], [Math.min(r.x1, x + step - 1), r.y2, r.z], r.name);
    }
  }
  function addColumn(wx, wz) {
    for (const k in runs) { const r = runs[k]; if (r.z !== wz || r.x1 !== wx - 1) { flushRun(r); delete runs[k]; } }
    for (const g of col) {
      const k = g[0] + "|" + g[1] + "|" + g[2];
      const r = runs[k];
      if (r) r.x1 = wx;
      else runs[k] = { x0: wx, x1: wx, z: wz, y1: g[0], y2: g[1], name: g[2] };
    }
    col = [];
  }
  function flushAll() { for (const k in runs) flushRun(runs[k]); runs = {}; }

  // 地表の y（void は null）
  function topAt(g, x, z) {
    if (x < 0 || z < 0 || x >= g.W || z >= g.L) return null;
    const j = z * g.W + x;
    return g.s[j] === SURF.VOID ? null : CFG.BASE_Y + g.h[j];
  }

  // 景色の 1 列：前回と同じ中身なら何もしない。違えば、新しい区間を置き、それ以外の前回の範囲を Air に
  function scBlock(key) {
    if (!job.scBlocks[key]) job.scBlocks[key] = Blocks.theme(job.scenery.theme, key);
    return job.scBlocks[key];
  }
  function buildScenery(ri, wx, wz, known, pLo, pHi) {
    const segs = Scenery.column(job.scenery, wx, wz);
    let sig = "";
    for (const sg of segs) { sg[2] = scBlock(sg[2]); sig += sg[0] + "," + sg[1] + "," + sg[2] + ";"; } // 実名で比較（テーマが変われば書き直す）
    if (known && rec.sig[ri] === sig) return 0;
    let n = 0;
    if (pHi >= pLo) {
      let y = pLo;
      for (const sg of segs) {
        if (y > pHi) break;
        if (sg[0] > y) n += rect(wx, y, wz, Math.min(pHi, sg[0] - 1), "Air");
        y = Math.max(y, sg[1] + 1);
      }
      if (y <= pHi) n += rect(wx, y, wz, pHi, "Air");
    }
    for (const sg of segs) n += rect(wx, sg[0], wz, sg[1], sg[2]);
    rec.known[ri] = 1;
    rec.lo[ri] = segs.length ? segs[0][0] : 0; rec.hi[ri] = segs.length ? segs[segs.length - 1][1] : -1;
    rec.top[ri] = 0; rec.soil[ri] = null; rec.sig[ri] = sig;
    return n;
  }

  // 1 列を設置。ci は生成範囲 [-M, EW+M) × [-M, EL+M) の通し番号。戻り値 = 設置したブロック数（予算計算用）
  function colXZ(ci) { return [ci % job.TW - M, Math.floor(ci / job.TW) - M]; }
  function buildColumn(ci) {
    const g = job.grid;
    const xz = colXZ(ci), x = xz[0], z = xz[1];
    const wx = arena.x + x, wz = arena.z + z;
    const fy = floorY(), cy = clearTop();
    const ri = (z + M) * RW + (x + M);
    const known = rec.known[ri] === 1;
    const pLo = known ? rec.lo[ri] : fy, pHi = known ? rec.hi[ri] : cy; // 前回の非 Air 範囲（不明なら全部）
    const pTop = known ? rec.top[ri] : null, pSoil = known ? rec.soil[ri] : null;
    const out = x < 0 || z < 0 || x >= g.W || z >= g.L;
    // コースの外：景色の範囲なら景色、それより外（前のホールの方が大きかった所）は掃除
    if (out && job.scenery && x >= -M && z >= -M && x < g.W + M && z < g.L + M) return buildScenery(ri, wx, wz, known, pLo, pHi);
    const i = out ? -1 : z * g.W + x;
    const hasDeck = i >= 0 && g.deckH[i] !== NO_DECK;
    let n = 0;
    const save = (lo, hi, top, soil) => { rec.known[ri] = 1; rec.lo[ri] = lo; rec.hi[ri] = hi; rec.top[ri] = top; rec.soil[ri] = soil; rec.sig[ri] = null; };
    if (out || g.s[i] === SURF.VOID) {
      // 空っぽの列（範囲外・空中島の隙間・橋だけの奈落）：前回の残骸を消す
      if (pHi >= pLo) n += rect(wx, pLo, wz, pHi, "Air");
      if (!hasDeck) { save(0, -1, 0, null); return n; }
      const dTop = CFG.BASE_Y + g.deckH[i], dBot = Math.max(fy, dTop - g.deckT[i] + 1);
      n += rect(wx, dBot, wz, Math.min(cy, dTop - 1), job.blocks.deck);
      if (dTop <= cy) { put1(dTop, g.deckB[i] === "bridge" ? job.blocks.bridge : surfBlock(g.deckS[i])); n++; }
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
    put1(top, isCup ? "Air" : surfBlock(sc, i)); n++;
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
        put1(y, job.blocks.leaves); n++;
        if (y > hi) hi = y;
      }
    }
    // 浮いた床（橋・天井・上層）
    if (hasDeck) {
      const dTop = CFG.BASE_Y + g.deckH[i];
      const dBot = dTop - g.deckT[i] + 1;
      n += rect(wx, Math.max(fy, dBot), wz, Math.min(cy, dTop - 1), job.blocks.deck);
      if (dTop <= cy) { put1(dTop, g.deckB[i] === "bridge" ? job.blocks.bridge : surfBlock(g.deckS[i])); n++; }
      hi = Math.max(hi, Math.min(cy, dTop));
      lo = Math.min(lo, Math.max(fy, dBot));
    }
    save(lo, hi, top, soil);
    return n;
  }

  // 予算分だけ進める。戻り値 { done, progress(0..1), needViewerAt?:[x,z] }
  function step(budget, msBudget) {
    if (!job) return { done: true, progress: 1, courseDone: true };
    if (job.done) return { done: true, progress: 1, courseDone: true };
    let used = 0;
    const now = U.nowMs();
    const tEnd = msBudget ? Date.now() + msBudget : 0;
    const timeUp = () => (tEnd > 0 && Date.now() > tEnd) || (A.has("isNearInterrupt") && api.isNearInterrupt());
    const force = now - job.startedAt > CFG.BUILD_GIVEUP_MS;
    if (force && !job.forced) { job.forced = true; Log.info("build: forcing unloaded columns"); }
    const tryCol = (ci) => {
      const xz = colXZ(ci);
      if (!force && !chunkLoaded(arena.x + xz[0], arena.z + xz[1])) return false;
      col = [];
      try { used += buildColumn(ci); addColumn(arena.x + xz[0], arena.z + xz[1]); } catch (e) { col = []; Log.err("buildColumn", e); used += 20; }
      return true;
    };
    let k = 0;
    while (job.next < job.total && used < budget) {
      if ((++k & 63) === 0 && timeUp()) break;
      const ci = job.order[job.next++];
      if (!tryCol(ci)) job.deferred.push(ci);
    }
    // 未ロードで後回しにした列：コースの列を優先して再試行
    if ((job.next >= job.total || job.next >= job.nCourse) && job.deferred.length && used < budget && !timeUp()) {
      if (!job.deferredSince) job.deferredSince = now;
      const keep = [];
      for (const ci of job.deferred) {
        if (used >= budget || !tryCol(ci)) keep.push(ci);
      }
      job.deferred = keep;
    }
    flushAll();
    const remaining = (job.total - job.next) + job.deferred.length;
    const progress = 1 - remaining / job.total;
    if (remaining === 0) {
      job.done = true;
      lastExtent = [job.grid.W, job.grid.L]; // 外側は Air になった
      return { done: true, progress: 1, courseDone: true };
    }
    // コースの列が全部できたか（後回しの列にコースの列が残っていないか）
    let courseDone = job.next >= job.nCourse;
    if (courseDone) for (const ci of job.deferred) { const xz = colXZ(ci); if (xz[0] >= -1 && xz[1] >= -1 && xz[0] <= job.grid.W && xz[1] <= job.grid.L) { courseDone = false; break; } }
    const res = { done: false, progress: Math.min(1, job.next / Math.max(1, job.nCourse)), courseDone };
    // 未ロード列が残り続けている → 視点（プレイヤー）をその付近へ移す提案
    if (job.deferred.length && job.next >= job.total) {
      let sx = 0, sz = 0;
      const k = Math.min(job.deferred.length, 200);
      for (let j = 0; j < k; j++) { const xz = colXZ(job.deferred[j]); sx += xz[0]; sz += xz[1]; }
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
