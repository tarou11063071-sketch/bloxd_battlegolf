// =====================================================================
// Bloxd Golf  World Code  (version 0.1.0-step1)
// 自動生成ファイル：直接編集せず src/ を編集して `node build.js` を実行してください。
// 使い方：Bloxd.io のワールドで F8 → World Code にこのファイルの中身を全部貼り付けて保存。
// files: 00_util.js, 01_config.js, 02_course_gen.js, 03_courses_normal.js, 04_ball_physics.js, 05_mesh_fx.js, 06_golf_core.js, 07_ui.js, 08_main.js
// =====================================================================

// ----- 00_util.js --------------------------------------------------
// =====================================================================
// 00_util.js  ―  共通ユーティリティ / 安全な API 呼び出し / ログ
// Bloxd.io World Code は 1 つのスクリプトとして連結されて実行される。
// どの callback でも例外を外に漏らさないことが最重要（1回の例外で全体が止まるため）。
// =====================================================================

const U = (() => {
  const nowMs = () => {
    try { if (typeof api !== "undefined" && api.now) return api.now(); } catch (e) { /* ignore */ }
    return Date.now();
  };
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const hyp2 = (x, z) => Math.sqrt(x * x + z * z);
  const rand = (a, b) => a + Math.random() * (b - a);
  const randInt = (a, b) => Math.floor(rand(a, b + 1));
  // おおよそ正規分布（-1..1 付近に集中）
  const randn = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
  const round1 = (v) => Math.round(v * 10) / 10;
  const yards = (blocks) => Math.max(0, Math.round(blocks * CFG.YARDS_PER_BLOCK));
  const pad = (s, n) => { s = String(s); while (s.length < n) s = " " + s; return s; };
  const toPar = (n) => (n === 0 ? "E" : n > 0 ? "+" + n : String(n));
  const shuffle = (arr) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  };
  return { nowMs, clamp, lerp, hyp2, rand, randInt, randn, round1, yards, pad, toPar, shuffle };
})();

const Log = (() => {
  const last = {};
  // 同じラベルのエラーは 5 秒に 1 回だけ出す（チャットが埋まらないように）
  function err(label, e) {
    const t = U.nowMs();
    if (last[label] && t - last[label] < 5000) return;
    last[label] = t;
    const msg = "[Golf] " + label + ": " + (e && e.stack ? String(e.stack).split("\n").slice(0, 3).join(" | ") : String(e));
    try { console.log(msg); } catch (x) { /* ignore */ }
  }
  function info(msg) {
    try { console.log("[Golf] " + msg); } catch (x) { /* ignore */ }
  }
  return { err, info };
})();

// api.xxx を「存在すれば・例外を握りつぶして」呼ぶ
const A = (() => {
  function has(name) {
    try { return typeof api !== "undefined" && typeof api[name] === "function"; } catch (e) { return false; }
  }
  function call(name, ...args) {
    if (!has(name)) return undefined;
    try { return api[name](...args); } catch (e) { Log.err("api." + name, e); return undefined; }
  }
  // 失敗を静かに無視する版（効果音など、無くても困らないもの）
  function quiet(name, ...args) {
    if (!has(name)) return undefined;
    try { return api[name](...args); } catch (e) { return undefined; }
  }
  return { has, call, quiet };
})();

// 例外を外に出さずに関数を実行
function guard(label, fn) {
  try { return fn(); } catch (e) { Log.err(label, e); return undefined; }
}

// ---------------------------------------------------------------------
// ブロック名リゾルバ：CFG.BLOCKS の候補から、このワールドで実在するものを選ぶ
// ---------------------------------------------------------------------
const Blocks = (() => {
  const resolved = {};
  function valid(name) {
    if (!A.has("blockNameToBlockId")) return true; // 検証手段がなければ候補先頭を信じる
    try { return api.blockNameToBlockId(name, true) !== null && api.blockNameToBlockId(name, true) !== undefined; }
    catch (e) { return false; }
  }
  function pick(key, avoid) {
    const list = CFG.BLOCKS[key] || ["Dirt"];
    let fallback = null;
    for (const n of list) {
      if (!valid(n)) continue;
      if (fallback === null) fallback = n;
      if (!avoid || avoid.indexOf(n) < 0) return n;
    }
    return fallback || "Dirt";
  }
  function resolveAll() {
    for (const key in CFG.BLOCKS) resolved[key] = pick(key);
    // 見た目の区別：グリーン≠フェアウェイ、ラフ≠両者 になるよう候補をずらす
    resolved.green = pick("green", [resolved.fairway]);
    resolved.rough = pick("rough", [resolved.fairway, resolved.green]);
    resolved.ob = pick("ob", [resolved.fairway, resolved.green]);
    Log.info("blocks: " + JSON.stringify(resolved));
  }
  function get(key) {
    if (!resolved[key]) resolved[key] = pick(key);
    return resolved[key];
  }
  function isValidName(name) { return valid(name); }
  return { resolveAll, get, isValidName };
})();

// ---------------------------------------------------------------------
// アイテム名の検証（実在しないアイテムを渡すと例外になるため）
// ---------------------------------------------------------------------
const Items = (() => {
  const cache = {};
  function valid(name) {
    if (name in cache) return cache[name];
    let ok = true;
    if (A.has("getInitialItemMetadata")) {
      try {
        const m = api.getInitialItemMetadata(name);
        ok = !!m && typeof m === "object" && Object.keys(m).length > 0;
      } catch (e) { ok = false; }
    }
    cache[name] = ok;
    return ok;
  }
  function pick(list) {
    for (const n of list) if (valid(n)) return n;
    return list[list.length - 1];
  }
  return { valid, pick };
})();

// ----- 01_config.js ------------------------------------------------
// =====================================================================
// 01_config.js  ―  全体設定（座標・クラブ・地面・ブロック名・演出・報酬）
// ここの数値を変えるだけで操作感やコース配置を調整できるようにしている。
// =====================================================================

const CFG = {
  VERSION: "0.1.0-step1",
  TITLE: "Bloxd Golf",

  // ---- ワールド配置 -------------------------------------------------
  // コースは「専用エリア」に 1 ホールずつ都度生成する。
  // ORIGIN = ホールローカル座標 (0,0) のワールド座標。BASE_Y = 地面の基準高さ。
  // 空中に浮いた島として生成するので、既存地形の高さに依存しない。
  COURSE_ORIGIN_X: 1000,
  COURSE_ORIGIN_Z: 1000,
  BASE_Y: 70,
  FLOOR_DEPTH: 3,        // 地表の下に敷く土の層数
  CLEAR_HEIGHT: 16,      // 地表から上をこの高さまで Air で掃除する（前ホールの残骸・木を消す）
  MAX_HOLE_W: 72,        // 設計図の最大サイズ（ビルド範囲の上限チェック用）
  MAX_HOLE_L: 220,

  // ロビー（ゲーム外の待機場所）。コースエリアの手前に浮島として生成。
  LOBBY_CENTER: [1036, 70, 960],
  LOBBY_RADIUS: 8,

  // ---- 生成エンジン -------------------------------------------------
  BUILD_BUDGET_PER_TICK: 6000,   // 1tick あたりに設置する最大ブロック数（目安）
  BUILD_RETRY_MS: 6000,          // 未ロードチャンクを待つ最大時間（以後は視点移動して再試行）
  BUILD_GIVEUP_MS: 30000,        // それでも無理なら強制設置
  HOLE_INTRO_MS: 3600,           // ホール紹介フライオーバー時間

  // Box メッシュの原点が「中心」なら true。実機でボールや旗が浮く/埋まる場合は false にする
  MESH_ORIGIN_CENTER: true,

  // ---- 表示 ---------------------------------------------------------
  YARDS_PER_BLOCK: 2.5,          // 表示用：1 ブロック = 2.5 ヤード
  HUD_INTERVAL_MS: 250,

  // ---- 物理 ---------------------------------------------------------
  PHYS: {
    GRAVITY: 12,          // ブロック/秒²
    AIR_DRAG: 0.12,       // 空気抵抗（速度に対する1秒あたりの減衰率）
    WIND_ACCEL: 0.55,     // 風速(m/s) → 横加速度(ブロック/秒²)
    BALL_R: 0.1,
    STOP_SPEED: 0.14,     // これ以下で停止
    BOUNCE_MIN_VY: 1.6,   // これ以下の落下速度なら跳ねずに転がりへ
    WALL_E: 0.38,         // 段差・壁に当たった時の反発
    STEP_CLIMB_MARGIN: 1.25, // 1段上りに必要なエネルギー倍率
    LEAF_DRAG: 5.5,       // 木の葉の中を通過する時の減速
    MAX_SIM_SEC: 30,
    CUP_R: 0.34,          // カップ捕捉半径
    CUP_PULL_R: 0.6,      // カップ周りの吸い込み半径
    CUP_PULL: 3.2,        // 吸い込み加速度
    CUP_ROLL_MAX: 6.5,    // これより速く転がると蹴られる（リップアウト）
    CUP_DUNK_MAX: 13,     // 直接カップインできる最大速度
    SUBSTEP_MAX_MOVE: 0.25,
  },

  // ---- 地面（サーフェス）ごとの挙動 ------------------------------------
  // e: 縦の反発係数 / keep: 着地時に残る横速度 / roll: 転がり減速(ブロック/秒²) / lin: 速度比例の減衰
  // lie: そこから打つ時の補正（power: 飛距離倍率, disp: 曲がりやすさ, wedgePower: ウェッジ使用時）
  SURFACES: {
    1: { key: "rough",   name: "ラフ",       e: 0.22, keep: 0.55, roll: 10.5, lin: 0.9, lie: { power: 0.82, disp: 1.45, wedgePower: 0.92 } },
    2: { key: "fairway", name: "フェアウェイ", e: 0.33, keep: 0.80, roll: 8,    lin: 0.6, lie: { power: 1.0, disp: 1.0, wedgePower: 1.0 } },
    3: { key: "green",   name: "グリーン",   e: 0.24, keep: 0.84, roll: 2.3,  lin: 0.22, lie: { power: 1.0, disp: 0.8, wedgePower: 1.0 } },
    4: { key: "bunker",  name: "バンカー",   e: 0.03, keep: 0.18, roll: 26,   lin: 2.5, lie: { power: 0.52, disp: 1.8, wedgePower: 0.88 } },
    5: { key: "water",   name: "池",         e: 0,    keep: 0,    roll: 99,   lin: 9,   lie: { power: 1, disp: 1, wedgePower: 1 } },
    6: { key: "ob",      name: "OB",         e: 0.2,  keep: 0.5,  roll: 12,   lin: 1,   lie: { power: 1, disp: 1, wedgePower: 1 } },
    7: { key: "tee",     name: "ティー",     e: 0.33, keep: 0.80, roll: 8,    lin: 0.6, lie: { power: 1.03, disp: 0.9, wedgePower: 1.0 } },
  },

  // ---- クラブ ---------------------------------------------------------
  // slot: ホットバー位置(0始まり) / items: 実在アイテム名の候補（先頭から有効なものを使う）
  // vmax: パワー100%の初速 / loft: 打ち出し角(度) / curveMax: 曲がり幅 / landKeep: 1バウンド目の横速度保持(スピン)
  // gaugeMs: ゲージ 0→100% の時間（遅いほど狙いやすい） / gaugeCurve: ゲージ値→パワーの曲線（>1 で短い距離を細かく狙える）
  CLUBS: [
    { id: "driver", slot: 0, name: "ドライバー", items: ["Diamond Sword", "Iron Sword", "Stick"],
      vmax: 46, loft: 14, curveMax: 7.0, landKeep: 0.8, bounceMul: 1.05, gaugeMs: 1050, putter: false,
      desc: "超長距離・低弾道。ティーショット用" },
    { id: "iron", slot: 1, name: "アイアン", items: ["Iron Sword", "Stone Sword", "Stick"],
      vmax: 32, loft: 26, curveMax: 4.5, landKeep: 0.65, bounceMul: 0.9, gaugeMs: 1100, putter: false,
      desc: "中距離・標準弾道。万能クラブ" },
    { id: "wedge", slot: 2, name: "ウェッジ", items: ["Iron Pickaxe", "Stone Pickaxe", "Wood Pickaxe", "Stick"],
      vmax: 22.5, loft: 50, curveMax: 2.0, landKeep: 0.25, bounceMul: 0.55, gaugeMs: 1200, putter: false,
      desc: "短距離・高弾道でピタッと止まる。バンカー・障害物越えに" },
    { id: "putter", slot: 3, name: "パター", items: ["Stick", "Wood Sword"],
      vmax: 13.8, loft: 0, curveMax: 0, landKeep: 1, bounceMul: 1, gaugeMs: 1500, gaugeCurve: 1.7, putter: true,
      desc: "転がし専用。グリーン上で精密に" },
  ],

  // ---- パワーゲージ -------------------------------------------------
  GAUGE: {
    JUST_LO: 0.86,         // ジャストゾーン（上昇中にここで止めるとナイスショット）
    JUST_HI: 0.96,
    JUST_BONUS: 1.05,      // ナイスショット時の飛距離ボーナス
    FALLING_DISP: 1.9,     // 下降中に止めた時の曲がり倍率
    BAR_SEGMENTS: 24,
    PRESS_GAP_MS: 190,     // AltAction 長押しリピートを1回の押下として扱う間隔
    LAG_COMP_MS: 90,       // 通信遅延の補正（決定クリックの瞬間より少し前のゲージ値を採用）
  },

  // ---- 進行 ---------------------------------------------------------
  TURN_DELAY_MS: 1100,          // ボール停止 → 次の人の番までの間
  HOLE_END_DELAY_MS: 4200,
  FINAL_DELAY_MS: 9000,
  LOBBY_COUNTDOWN_MS: 8000,     // スタートパッドを踏んでから開始までの受付時間
  MAX_OVER_PAR: 5,              // パー+5 打でホールアウト扱い（ギブアップ）
  TURN_TIMEOUT_MS: 60000,       // 複数人プレイ時、無操作なら空振り扱い
  MAX_PLAYERS: 8,
  RESCUE_FALL_Y: 40,            // これより下に落ちたら救出（島から落下対策）

  // ---- 報酬 ---------------------------------------------------------
  COIN_ID: "golfcoin",
  COINS: {
    PER_HOLE: 5, HIO: 100, ALBATROSS: 60, EAGLE: 30, BIRDIE: 15, PAR: 8, BOGEY: 3,
    ROUND_FINISH: 20, WINNER: 25, UNDER_PAR_ROUND: 30,
  },

  // ---- ブロック（実在名の候補。起動時に api.blockNameToBlockId で検証して先頭の有効なものを採用） ----
  BLOCKS: {
    fairway: ["Lime Wool", "Lime Concrete", "Grass Block"],
    rough:   ["Green Wool", "Green Concrete", "Grass Block"],
    green:   ["Lime Concrete", "Lime Wool", "Grass Block"],
    tee:     ["Lime Wool", "Lime Concrete", "Grass Block"],
    bunker:  ["Sand", "Dirt"],
    water:   ["Water"],
    ob:      ["Green Wool", "Green Concrete", "Grass Block"],
    soil:    ["Dirt"],
    sandSoil:["Sand", "Dirt"],
    trunk:   ["Oak Log", "Log", "Spruce Log", "Birch Log", "Stone Bricks", "Dirt"],
    leaves:  ["Oak Leaves", "Leaves", "Spruce Leaves", "Green Wool", "Dirt"],
    wall:    ["Stone Bricks", "Stone", "Dirt"],
    stake:   ["White Concrete", "White Wool", "Stone Bricks", "Dirt"],
    teeMark: ["Red Concrete", "Red Wool", "Stone Bricks", "Dirt"],
    flagBlk: ["Red Concrete", "Red Wool", "Dirt"],
    poleBlk: ["White Concrete", "White Wool", "Stone Bricks", "Dirt"],
    lobby:   ["Stone Bricks", "Stone", "Dirt"],
    lobbyEdge:["White Concrete", "Stone Bricks", "Dirt"],
    startPad:["Block of Gold", "Yellow Concrete", "Red Concrete", "Dirt"],
    viewer:  ["Glass", "Stone Bricks", "Dirt"],
  },

  // ---- 効果音（失敗しても無視。名前は前方一致で再生される） ----
  SFX: {
    shot: "hit",
    nice: "levelUp",
    putt: "equip_leather1",
    land: "step_grass",
    splash: "splash",
    cup: "pickup",
    fanfare: "levelUp",
    turn: "equip_leather1",
    error: "error",
  },
};

// ----- 02_course_gen.js --------------------------------------------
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
const SURF_BY_KEY = { rough: 1, fairway: 2, green: 3, bunker: 4, water: 5, ob: 6, tee: 7 };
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
      if (!code) continue;
      for (let z = 0; z < L; z++) for (let x = 0; x < W; x++) {
        if (inShape(p, x + 0.5, z + 0.5)) s[z * W + x] = code;
      }
    }
    // 外周 OB 帯
    const ob = d.obBorder === undefined ? 2 : d.obBorder;
    for (let z = 0; z < L; z++) for (let x = 0; x < W; x++) {
      if (x < ob || z < ob || x >= W - ob || z >= L - ob) {
        const i = z * W + x;
        if (s[i] !== SURF.WATER) s[i] = SURF.OB;
      }
    }
    // ティーグラウンド（5x4）
    const tx = d.tee[0], tz = d.tee[1];
    for (let z = tz - 2; z <= tz + 1; z++) for (let x = tx - 2; x <= tx + 2; x++) {
      if (x >= 0 && z >= 0 && x < W && z < L) s[z * W + x] = SURF.TEE;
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
        if (s[j] !== SURF.WATER && pre[j] < m) m = pre[j];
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

    return {
      id: d.id, name: d.name, par: d.par, desc: d.desc || "", wind: d.wind || [0, 4],
      W, L, N, s, h, obstTop, obstKind, leafLo, leafHi, teeMarks: marks,
      tee: [tx, tz], cup: [cupX, cupZ],
    };
  }

  return { compile, inShape };
})();

// ---------------------------------------------------------------------
// Course：コンパイル済み格子 + ワールド座標変換（物理エンジン用の地形クエリ）
// ---------------------------------------------------------------------
function Course(grid) {
  const ox = CFG.COURSE_ORIGIN_X, oz = CFG.COURSE_ORIGIN_Z, by = CFG.BASE_Y;
  const W = grid.W, L = grid.L;
  const self = {
    grid, ox, oz, W, L,
    // ワールド座標 → セル index（範囲外は -1）
    idx(wx, wz) {
      const x = Math.floor(wx - ox), z = Math.floor(wz - oz);
      if (x < 0 || z < 0 || x >= W || z >= L) return -1;
      return z * W + x;
    },
    surf(i) { return i < 0 ? SURF.VOID : grid.s[i]; },
    // 地表の上面（ボールが乗る面）の y
    top(i) { return by + grid.h[i] + 1; },
    obstTop(i) { return grid.obstTop[i]; },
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
      return Math.max(t, grid.obstTop[i] > -9999 ? grid.obstTop[i] : t);
    },
    center() { return [ox + W / 2, by, oz + L / 2]; },
    bounds() { return [ox, oz, ox + W, oz + L]; },
  };
  return self;
}

// ---------------------------------------------------------------------
// Builder：格子 → ブロック設置（tick 予算制・未ロードチャンクは後回し）
// ---------------------------------------------------------------------
const Builder = (() => {
  let job = null;
  let lastExtent = null; // 前回生成した範囲 [W, L]（次の生成時に残骸を消すため）

  function floorY() { return CFG.BASE_Y - CFG.FLOOR_DEPTH - 1; }
  function clearTop() { return CFG.BASE_Y + CFG.CLEAR_HEIGHT; }

  function surfBlock(code) {
    switch (code) {
      case SURF.FAIRWAY: return Blocks.get("fairway");
      case SURF.GREEN: return Blocks.get("green");
      case SURF.BUNKER: return Blocks.get("bunker");
      case SURF.WATER: return Blocks.get("water");
      case SURF.OB: return Blocks.get("ob");
      case SURF.TEE: return Blocks.get("tee");
      default: return Blocks.get("rough");
    }
  }

  function start(grid) {
    const prev = lastExtent || [0, 0];
    const EW = Math.max(grid.W, prev[0]), EL = Math.max(grid.L, prev[1]);
    job = {
      grid, EW, EL, total: EW * EL, next: 0, deferred: [], deferredSince: 0,
      loadedChunks: {}, startedAt: U.nowMs(), done: false, forced: false,
      blocks: {
        soil: Blocks.get("soil"), sandSoil: Blocks.get("sandSoil"), trunk: Blocks.get("trunk"),
        leaves: Blocks.get("leaves"), wall: Blocks.get("wall"), stake: Blocks.get("stake"), teeMark: Blocks.get("teeMark"),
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
    const wx = CFG.COURSE_ORIGIN_X + x, wz = CFG.COURSE_ORIGIN_Z + z;
    const fy = floorY(), cy = clearTop();
    if (x >= g.W || z >= g.L) {
      return rect(wx, fy, wz, cy, "Air"); // 前ホールの残骸を消す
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
      if (!force && !chunkLoaded(CFG.COURSE_ORIGIN_X + x, CFG.COURSE_ORIGIN_Z + z)) return false;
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
    if (remaining === 0) { job.done = true; return { done: true, progress: 1 }; }
    const res = { done: false, progress };
    // 未ロード列が残り続けている → 視点（プレイヤー）をその付近へ移す提案
    if (job.deferred.length && job.next >= job.total && now - job.deferredSince > CFG.BUILD_RETRY_MS / 3) {
      let sx = 0, sz = 0;
      const k = Math.min(job.deferred.length, 200);
      for (let j = 0; j < k; j++) { const ci = job.deferred[j]; sx += ci % job.EW; sz += Math.floor(ci / job.EW); }
      res.needViewerAt = [CFG.COURSE_ORIGIN_X + sx / k, CFG.COURSE_ORIGIN_Z + sz / k];
    }
    return res;
  }

  function busy() { return !!job && !job.done; }
  function cancel() { job = null; }
  return { start, step, busy, cancel, floorY, clearTop };
})();

// ----- 03_courses_normal.js ----------------------------------------
// =====================================================================
// 03_courses_normal.js  ―  普通のゴルフ用 5 ホールの「設計図データ」
//
// 設計図フォーマット（ホールローカル座標：x = 左右, z = ティー→グリーン方向, 1 = 1 ブロック）
//   id, name, par, desc
//   size  : [W, L]               ホールの大きさ
//   wind  : [min, max]           風速 m/s（向きはホール開始時にランダム）
//   tee   : [x, z]   cup: [x, z] カップは必ず green 上に置く
//   baseH : 基準高さ(整数)  tilt: [dx, dz] 全体の傾き(1ブロックあたり)
//   hills : [{x, z, r | rx,rz, h}] なだらかな丘（h<0 で窪地）
//   paint : 上から順に塗る。 s = fairway|rough|green|bunker|water|ob
//           形状 = path:[[x,z]...] + w | rect:[x1,z1,x2,z2] | circle:[x,z,r] | ellipse:[x,z,rx,rz]
//   trees : [[x, z, 幹の高さ?]]   walls: [{rect|circle|..., h}]  固体障害物
//   greenRaise / teeRaise : 砲台グリーン・打ち下ろしティー用の段差
//   obBorder : 外周 OB 帯の幅（既定 2）
// 将来の 30 ホール（バトルゴルフ 6 ステージ×5）も同じ形式で追加する。
// =====================================================================

const COURSES_NORMAL = [
  {
    id: "N1", name: "ファーストティー", par: 3,
    desc: "まずは小手調べ。アイアンでグリーンを狙おう",
    size: [44, 90], wind: [0, 3],
    tee: [22, 6], cup: [22, 69],
    hills: [{ x: 32, z: 36, r: 10, h: 2 }, { x: 10, z: 50, r: 8, h: 1 }],
    paint: [
      { s: "fairway", path: [[22, 10], [22, 62]], w: 13 },
      { s: "green", circle: [22, 68, 7] },
      { s: "bunker", circle: [13.5, 64, 3.2] },
      { s: "bunker", circle: [31, 72, 3] },
    ],
    trees: [[6, 24], [37, 20], [7, 44], [38, 56]],
  },
  {
    id: "N2", name: "ブルーラグーン", par: 3,
    desc: "打ち下ろしの池越え。キャリーで越えろ！",
    size: [48, 94], wind: [1, 5],
    tee: [24, 6], cup: [25, 70], teeRaise: 2,
    hills: [{ x: 40, z: 66, r: 8, h: 2 }],
    paint: [
      { s: "water", ellipse: [24, 39, 17, 11] },
      { s: "fairway", path: [[24, 55], [25, 61]], w: 14 },
      { s: "green", circle: [25, 69, 7] },
      { s: "bunker", circle: [31.5, 77, 3] },
      { s: "bunker", circle: [16, 66, 2.8] },
    ],
    trees: [[5, 28], [43, 32], [6, 56], [42, 54]],
  },
  {
    id: "N3", name: "ウッズ・ドッグレッグ", par: 4,
    desc: "右に曲がるドッグレッグ。林を越えるか、刻むか",
    size: [72, 156], wind: [0, 4],
    tee: [16, 6], cup: [57, 134],
    hills: [{ x: 50, z: 60, r: 18, h: 3 }, { x: 16, z: 40, rx: 8, rz: 12, h: 1 }],
    paint: [
      { s: "fairway", path: [[16, 9], [16, 86], [36, 108], [54, 124]], w: 13 },
      { s: "green", circle: [56, 132, 8] },
      { s: "bunker", circle: [12, 102, 4] },
      { s: "bunker", circle: [46.5, 139, 3] },
      { s: "bunker", circle: [65, 126, 2.8] },
    ],
    trees: [
      [30, 58], [36, 66], [30, 72], [40, 74], [34, 82], [44, 84], [40, 92], [48, 96], [52, 78], [56, 88],
      [5, 40], [5, 62], [6, 80], [24, 128], [30, 138],
    ],
  },
  {
    id: "N4", name: "サンドストーム", par: 4,
    desc: "バンカーだらけの砲台グリーン。ウェッジで止めろ",
    size: [60, 150], wind: [2, 6],
    tee: [30, 6], cup: [31, 129], greenRaise: 1,
    hills: [{ x: 13, z: 40, r: 10, h: 2 }, { x: 48, z: 56, r: 10, h: 3 }],
    paint: [
      { s: "fairway", path: [[30, 10], [28, 60], [32, 100], [30, 118]], w: 14 },
      { s: "bunker", ellipse: [20, 76, 3.5, 4] },
      { s: "bunker", ellipse: [41, 86, 3.5, 4] },
      { s: "bunker", ellipse: [30, 107, 9, 2.2] },
      { s: "green", circle: [30, 128, 7] },
      { s: "bunker", circle: [22, 134, 2.6] },
      { s: "bunker", circle: [39, 132, 2.6] },
    ],
    trees: [[8, 70], [52, 30], [52, 100], [8, 112]],
  },
  {
    id: "N5", name: "グランドフィナーレ", par: 5,
    desc: "S字の大ホール。クリークと池に気をつけて 2 オンを狙え",
    size: [72, 212], wind: [1, 6],
    tee: [20, 6], cup: [36, 189],
    hills: [{ x: 56, z: 60, r: 14, h: 3 }, { x: 14, z: 150, r: 12, h: 4 }, { x: 60, z: 175, r: 8, h: 2 }],
    paint: [
      { s: "fairway", path: [[20, 9], [22, 70], [46, 110], [48, 150], [36, 180]], w: 14 },
      { s: "water", rect: [4, 120, 67, 124] },
      { s: "green", circle: [36, 188, 8] },
      { s: "water", ellipse: [21, 186, 5, 7] },
      { s: "bunker", circle: [47, 196, 3] },
      { s: "bunker", circle: [45, 178, 2.6] },
      { s: "bunker", circle: [36, 86, 3.4] },
    ],
    trees: [[8, 40], [8, 52], [34, 50], [36, 62], [62, 96], [62, 132], [30, 140], [26, 152], [60, 150]],
    walls: [{ rect: [56, 160, 58, 166], h: 2 }],
  },
];

// ----- 04_ball_physics.js ------------------------------------------
// =====================================================================
// 04_ball_physics.js  ―  ボール物理（重力・風・空気抵抗・バウンド・転がり・段差・木・カップ）
//
// 純粋な計算モジュール。api を呼ばないので node 上でもテストできる。
// 地形は Course（02_course_gen.js）経由で設計図格子を参照する。
// =====================================================================

const BallPhysics = (() => {
  const P = CFG.PHYS;

  function surfDef(code) { return CFG.SURFACES[code] || CFG.SURFACES[1]; }

  // 新しいボール状態
  function create(pos) {
    return {
      pos: [pos[0], pos[1], pos[2]],
      vel: [0, 0, 0],
      moving: false,
      onGround: true,
      t: 0,
      bounces: 0,
      curve: [0, 0],     // サイドスピンによる横加速度（ブロック/秒²）
      club: null,
      lipCd: 0,
      maxY: pos[1],
      carry: null,       // 最初の着地点までの水平距離
      startPos: [pos[0], pos[1], pos[2]],
      inLeaves: false,
    };
  }

  // 打撃：dir = 水平単位ベクトル [x,z]
  // opts: { speed, loftDeg, putter, curveAccel, landKeep, bounceMul }
  function launch(ball, dir, opts) {
    const loft = (opts.loftDeg || 0) * Math.PI / 180;
    const v = opts.speed;
    ball.vel = [dir[0] * v * Math.cos(loft), v * Math.sin(loft), dir[1] * v * Math.cos(loft)];
    ball.moving = true;
    ball.onGround = !!opts.putter;
    ball.t = 0;
    ball.bounces = 0;
    ball.curve = [-dir[1] * (opts.curveAccel || 0), dir[0] * (opts.curveAccel || 0)]; // 右方向 = (-dz, dx)
    ball.club = opts;
    ball.lipCd = 0;
    ball.maxY = ball.pos[1];
    ball.carry = null;
    ball.startPos = ball.pos.slice();
    if (!opts.putter) ball.pos[1] += 0.05;
  }

  // dt 秒だけ進める。戻り値 = null | {type:'stop'|'water'|'ob'|'cup'|'land'|'wall', ...}
  // 'land' と 'wall' は演出用の通知（続行）
  function step(ball, course, wind, dt) {
    if (!ball.moving) return null;
    const g = P.GRAVITY;
    const R = P.BALL_R;
    const pos = ball.pos, vel = ball.vel;
    let note = null;
    ball.t += dt;
    if (ball.lipCd > 0) ball.lipCd -= dt;

    if (!ball.onGround) {
      vel[1] -= g * dt;
      vel[0] += (wind[0] * P.WIND_ACCEL + ball.curve[0]) * dt;
      vel[2] += (wind[1] * P.WIND_ACCEL + ball.curve[1]) * dt;
      const k = 1 - P.AIR_DRAG * dt;
      vel[0] *= k; vel[1] *= k; vel[2] *= k;
    }

    let nx = pos[0] + vel[0] * dt, ny = pos[1] + vel[1] * dt, nz = pos[2] + vel[2] * dt;
    const ci = course.idx(pos[0], pos[2]);
    const ni = course.idx(nx, nz);

    // ---- 範囲外（島の外） → 地表高さより下へ落ちたら OB ----
    if (ni < 0) {
      pos[0] = nx; pos[1] = ny; pos[2] = nz;
      if (ball.onGround) ball.onGround = false;
      if (ny < CFG.BASE_Y + 0.5 || ball.t > P.MAX_SIM_SEC) return { type: "ob" };
      return null;
    }

    // ---- 葉：大きく減速 + ランダムに散らす ----
    const inLeaf = ny >= course.leafLo(ni) && ny < course.leafHi(ni);
    if (inLeaf) {
      const k = Math.max(0, 1 - P.LEAF_DRAG * dt);
      vel[0] *= k; vel[1] *= k; vel[2] *= k;
      vel[0] += (Math.random() - 0.5) * 6 * dt; vel[2] += (Math.random() - 0.5) * 6 * dt;
      if (!ball.inLeaves) { ball.inLeaves = true; note = { type: "leaf" }; }
    } else ball.inLeaves = false;

    // 幹・壁・杭は「高くなった地面」として扱う（横からは壁、上からは着地面）
    const hasObst = course.obstTop(ni) > -9999;
    const sNew = hasObst ? SURF.ROUGH : course.surf(ni);
    const topNew = effTop(course, ni);
    const groundNew = topNew + R;

    // ---- カップ判定 ----
    if (ni === course.cupIdx()) {
      const cp = course.cupPos();
      const dx = nx - cp[0], dz = nz - cp[2];
      const d = Math.sqrt(dx * dx + dz * dz);
      const hs = Math.sqrt(vel[0] * vel[0] + vel[2] * vel[2]);
      if (d < P.CUP_PULL_R && ny < groundNew + 0.08 && ball.onGround && hs < 3.2 && d > 0.02) {
        // 縁に寄ったボールを吸い込む（気持ちよく入るように）
        vel[0] -= dx / d * P.CUP_PULL * dt;
        vel[2] -= dz / d * P.CUP_PULL * dt;
      }
      if (d < P.CUP_R && ny < groundNew + 0.6) {
        const sp = Math.sqrt(hs * hs + vel[1] * vel[1]);
        const descending = vel[1] <= 0.5;
        if ((ball.onGround && hs <= P.CUP_ROLL_MAX) || (!ball.onGround && descending && sp <= P.CUP_DUNK_MAX)) {
          pos[0] = cp[0]; pos[1] = cp[1] - 0.45; pos[2] = cp[2];
          ball.moving = false;
          return { type: "cup", dunk: !ball.onGround && ball.bounces === 0 };
        }
        if (ball.onGround && ball.lipCd <= 0) {
          // リップアウト：少し曲がって減速
          const ang = (Math.random() < 0.5 ? -1 : 1) * (0.25 + Math.random() * 0.35);
          const c = Math.cos(ang), s = Math.sin(ang);
          const vx = vel[0] * c - vel[2] * s, vz = vel[0] * s + vel[2] * c;
          vel[0] = vx * 0.72; vel[2] = vz * 0.72;
          ball.lipCd = 0.3;
          note = { type: "lip" };
        }
      }
    }

    // ---- 地面との接触 ----
    if (ny < groundNew) {
      const topCur = ci >= 0 ? effTop(course, ci) : topNew;
      const stepUp = topNew - topCur;
      const cameFromAbove = pos[1] >= groundNew - 0.02;
      if (!cameFromAbove && ni !== ci && stepUp > 0.5) {
        // 段差（横から当たった）
        const hs2 = vel[0] * vel[0] + vel[2] * vel[2];
        if (ball.onGround && !hasObst && stepUp <= 1.01 && hs2 > 2 * g * stepUp * P.STEP_CLIMB_MARGIN) {
          // 勢いがあれば 1 段乗り上げる（エネルギーを失う）
          const k = Math.sqrt((hs2 - 2 * g * stepUp * P.STEP_CLIMB_MARGIN) / hs2);
          vel[0] *= k; vel[2] *= k;
          ny = groundNew;
        } else {
          reflectXZ(ball, nx, nz, P.WALL_E);
          return note || { type: "wall" };
        }
      } else if (sNew === SURF.WATER) {
        pos[0] = nx; pos[1] = groundNew - 0.3; pos[2] = nz;
        ball.moving = false;
        return { type: "water" };
      } else {
        const sd = surfDef(sNew);
        const vy = -vel[1];
        if (!ball.onGround) {
          // 着地
          if (ball.carry === null) ball.carry = Math.sqrt((nx - ball.startPos[0]) ** 2 + (nz - ball.startPos[2]) ** 2);
          const first = ball.bounces === 0;
          const club = ball.club || {};
          if (vy > P.BOUNCE_MIN_VY) {
            let e = sd.e * (first ? (club.bounceMul || 1) : 1);
            let keep = sd.keep * (first ? (club.landKeep || 1) : 1);
            vel[1] = vy * e;
            vel[0] *= keep; vel[2] *= keep;
            ball.bounces++;
            if (vel[1] < P.BOUNCE_MIN_VY * 0.8) { vel[1] = 0; ball.onGround = true; }
            note = { type: "land", surf: sNew, first, impact: vy };
          } else {
            vel[1] = 0;
            ball.onGround = true;
            note = { type: "land", surf: sNew, first, impact: vy };
          }
          if (sNew === SURF.OB) { pos[0] = nx; pos[1] = groundNew; pos[2] = nz; ball.moving = false; return { type: "ob" }; }
        }
        ny = groundNew;
      }
    }

    // ---- 転がり ----
    if (ball.onGround) {
      // 足元が無くなった（段差を下りる / 池へ転がり落ちる）
      if (ny > groundNew + 0.05) {
        ball.onGround = false;
      } else {
        ny = groundNew;
        vel[1] = 0;
        const sd = surfDef(sNew);
        const hs = Math.sqrt(vel[0] * vel[0] + vel[2] * vel[2]);
        if (hs > 0) {
          let ns = hs - sd.roll * dt;
          ns *= Math.max(0, 1 - sd.lin * dt);
          if (ns < 0) ns = 0;
          const k = ns / hs;
          vel[0] *= k; vel[2] *= k;
        }
        if (sNew === SURF.OB) { pos[0] = nx; pos[1] = ny; pos[2] = nz; ball.moving = false; return { type: "ob" }; }
        if (Math.sqrt(vel[0] * vel[0] + vel[2] * vel[2]) < P.STOP_SPEED) {
          pos[0] = nx; pos[1] = ny; pos[2] = nz;
          vel[0] = vel[1] = vel[2] = 0;
          ball.moving = false;
          return { type: "stop" };
        }
      }
    }

    pos[0] = nx; pos[1] = ny; pos[2] = nz;
    if (ny > ball.maxY) ball.maxY = ny;
    if (ball.t > P.MAX_SIM_SEC) {
      ball.moving = false;
      vel[0] = vel[1] = vel[2] = 0;
      const i = course.idx(pos[0], pos[2]);
      if (i < 0) return { type: "ob" };
      if (course.surf(i) === SURF.WATER) return { type: "water" };
      pos[1] = effTop(course, i) + R;
      return { type: "stop" };
    }
    return note;
  }

  function effTop(course, i) {
    const t = course.top(i), o = course.obstTop(i);
    return o > t ? o : t;
  }

  // 壁反射：どの軸のセル境界をまたいだかで反転する軸を決める
  function reflectXZ(ball, nx, nz, e) {
    const pos = ball.pos, vel = ball.vel;
    const crossX = Math.floor(nx) !== Math.floor(pos[0]);
    const crossZ = Math.floor(nz) !== Math.floor(pos[2]);
    if (crossX) vel[0] = -vel[0] * e;
    if (crossZ) vel[2] = -vel[2] * e;
    if (!crossX && !crossZ) { vel[0] = -vel[0] * e; vel[2] = -vel[2] * e; }
    vel[1] *= 0.8;
    // y だけは進める（落下は続く）
    pos[1] += vel[1] * 0.001;
  }

  // tick（ms）ぶん進める。サブステップで細かく刻む。発生したイベントを配列で返す
  function advance(ball, course, wind, ms) {
    const events = [];
    if (!ball.moving) return events;
    const total = ms / 1000;
    const sp = Math.sqrt(ball.vel[0] ** 2 + ball.vel[1] ** 2 + ball.vel[2] ** 2);
    const n = Math.max(3, Math.min(40, Math.ceil(sp * total / P.SUBSTEP_MAX_MOVE)));
    const dt = total / n;
    for (let i = 0; i < n && ball.moving; i++) {
      const ev = step(ball, course, wind, dt);
      if (ev) {
        events.push(ev);
        if (ev.type === "stop" || ev.type === "water" || ev.type === "ob" || ev.type === "cup") break;
      }
    }
    return events;
  }

  // 平らなフェアウェイでの到達距離（HUD の目安表示用）。起動時に一度だけ計算してキャッシュ
  const distTable = {};
  function flatCourse(surfCode) {
    return {
      idx: (x, z) => 0, surf: () => surfCode, top: () => 0, obstTop: () => -9999,
      leafLo: () => 9999, leafHi: () => -9999, cupIdx: () => -1, cupPos: () => [0, 0, 0],
    };
  }
  function simulateDistance(club, power, surfCode) {
    const ball = create([0, P.BALL_R, 0]);
    launch(ball, [0, 1], shotOpts(club, power, 1, 0));
    const c = flatCourse(surfCode || (club.putter ? SURF.GREEN : SURF.FAIRWAY));
    for (let i = 0; i < 1000 && ball.moving; i++) advance(ball, c, [0, 0], 50);
    return { total: ball.pos[2], carry: ball.carry === null ? ball.pos[2] : ball.carry };
  }
  function estimate(club, power) {
    if (!distTable[club.id]) {
      const arr = [];
      for (let k = 0; k <= 10; k++) arr.push(simulateDistance(club, k / 10));
      distTable[club.id] = arr;
    }
    const arr = distTable[club.id];
    const f = U.clamp(power, 0, 1) * 10;
    const i0 = Math.floor(f), i1 = Math.min(10, i0 + 1), t = f - i0;
    return {
      total: U.lerp(arr[i0].total, arr[i1].total, t),
      carry: U.lerp(arr[i0].carry, arr[i1].carry, t),
    };
  }

  // クラブ・パワー・ライ補正から launch 用パラメータを作る
  function shotOpts(club, power, powerMul, curveAccel) {
    return {
      speed: club.vmax * Math.sqrt(U.clamp(power, 0, 1.2)) * powerMul,
      loftDeg: club.loft,
      putter: club.putter,
      curveAccel: curveAccel || 0,
      landKeep: club.landKeep,
      bounceMul: club.bounceMul,
    };
  }

  return { create, launch, step, advance, estimate, shotOpts, simulateDistance };
})();

// ----- 05_mesh_fx.js -----------------------------------------------
// =====================================================================
// 05_mesh_fx.js  ―  メッシュ一元管理 / パーティクル演出 / 効果音 / タイマー
//
// メッシュ上限（物理なし 400 個）対策：
//   すべてのメッシュは MeshMgr.create(tag, ...) 経由で作り、タグ単位で必ず deleteEntity する。
//   - "ball:<playerId>"  各プレイヤーのボール
//   - "hole"             旗など、ホール中だけ存在するもの
//   ホール終了・プレイヤー退出・ゲーム終了時に destroyTag / destroyAll を呼ぶ。
// 軌跡・花火・水しぶきはパーティクル（エンティティを作らない）なので上限を消費しない。
// =====================================================================

const MeshMgr = (() => {
  const ents = {}; // eId -> { tag, type }

  function create(tag, type, opts, pos) {
    if (!A.has("attemptCreateMeshEntity")) return null;
    let id = null;
    try { id = api.attemptCreateMeshEntity(type, opts, "", { doPhysics: false }); }
    catch (e) { Log.err("createMesh " + type, e); id = null; }
    if (id === null || id === undefined) return null;
    ents[id] = { tag, type };
    if (pos) move(id, pos);
    return id;
  }

  function move(id, pos) {
    if (id === null || id === undefined || !ents[id]) return;
    try { api.setPosition(id, pos[0], pos[1], pos[2]); } catch (e) { Log.err("meshMove", e); }
  }

  function update(id, type, opts) {
    if (id === null || id === undefined || !ents[id]) return;
    A.quiet("updateMeshEntity", id, type, opts);
  }

  function destroy(id) {
    if (id === null || id === undefined) return;
    const known = !!ents[id];
    delete ents[id];
    if (!known) return;
    let ok = false;
    if (A.has("deleteEntity")) { try { ok = api.deleteEntity(id); } catch (e) { ok = false; } }
    if (!ok && A.has("deleteMeshEntity")) { try { api.deleteMeshEntity(id); } catch (e) { /* 既に消えている */ } }
  }

  function destroyTag(tag) {
    for (const id of Object.keys(ents)) if (ents[id] && ents[id].tag === tag) destroy(isNaN(+id) ? id : +id);
  }
  function destroyPrefix(prefix) {
    for (const id of Object.keys(ents)) if (ents[id] && ents[id].tag.indexOf(prefix) === 0) destroy(isNaN(+id) ? id : +id);
  }
  function destroyAll() {
    for (const id of Object.keys(ents)) destroy(isNaN(+id) ? id : +id);
  }
  function count() { return Object.keys(ents).length; }

  return { create, move, update, destroy, destroyTag, destroyPrefix, destroyAll, count };
})();

// ---------------------------------------------------------------------
// タイマー（tick 駆動。setTimeout が無い環境用）
// ---------------------------------------------------------------------
const Timers = (() => {
  let list = [];
  let seq = 1;
  function after(ms, fn, group) {
    const id = seq++;
    list.push({ id, at: U.nowMs() + ms, fn, group: group || "" });
    return id;
  }
  function cancelGroup(group) { list = list.filter((t) => t.group !== group); }
  function run() {
    if (!list.length) return;
    const now = U.nowMs();
    const due = [];
    const keep = [];
    for (const t of list) (t.at <= now ? due : keep).push(t);
    list = keep;
    for (const t of due) guard("timer", t.fn);
  }
  return { after, cancelGroup, run };
})();

// ---------------------------------------------------------------------
// 演出：パーティクル・効果音
// ---------------------------------------------------------------------
const Fx = (() => {
  function particles(o) {
    const opts = {
      texture: o.texture || "square_particle",
      minLifeTime: o.life0 || 0.3, maxLifeTime: o.life1 || 0.7,
      minEmitPower: o.pow0 || 1, maxEmitPower: o.pow1 || 2,
      minSize: o.size0 || 0.1, maxSize: o.size1 || 0.2,
      gravity: o.gravity || [0, -6, 0],
      velocityGradients: [{ timeFraction: 0, factor: 1, factor2: 1 }],
      colorGradients: o.colors || [{ timeFraction: 0, minColor: [255, 255, 255, 1], maxColor: [255, 255, 255, 1] }],
      blendMode: o.blend === undefined ? 1 : o.blend,
      dir1: o.dir1 || [-1, -1, -1], dir2: o.dir2 || [1, 1, 1],
      pos1: o.pos1, pos2: o.pos2 || o.pos1,
      manualEmitCount: o.count || 10,
      hideDist: o.hideDist || 160,
    };
    A.quiet("playParticleEffect", opts);
  }

  // 飛翔中の残像（白く光る粒）
  function trail(p) {
    particles({
      texture: "glint", pos1: [p[0] - 0.05, p[1] - 0.05, p[2] - 0.05], pos2: [p[0] + 0.05, p[1] + 0.05, p[2] + 0.05],
      life0: 0.45, life1: 0.7, pow0: 0, pow1: 0.15, size0: 0.16, size1: 0.24, gravity: [0, 0, 0], count: 2, blend: 0,
      colors: [
        { timeFraction: 0, minColor: [255, 255, 255, 1], maxColor: [255, 255, 230, 1] },
        { timeFraction: 1, minColor: [180, 220, 255, 0], maxColor: [255, 255, 255, 0] },
      ],
    });
  }

  function burst(p, rgb, count, power) {
    particles({
      texture: "square_particle", pos1: p, pos2: p, life0: 0.6, life1: 1.3,
      pow0: (power || 6) * 0.6, pow1: power || 6, size0: 0.18, size1: 0.32, gravity: [0, -4, 0], count: count || 40, blend: 0,
      colors: [
        { timeFraction: 0, minColor: [rgb[0], rgb[1], rgb[2], 1], maxColor: [255, 255, 255, 1] },
        { timeFraction: 1, minColor: [rgb[0], rgb[1], rgb[2], 0], maxColor: [rgb[0], rgb[1], rgb[2], 0] },
      ],
    });
  }

  const FW_COLORS = [[255, 60, 60], [255, 200, 40], [60, 200, 255], [120, 255, 120], [255, 100, 255], [255, 255, 255]];
  // 花火：カップ上空で時間差に何発か打ち上げ
  function fireworks(p, shots) {
    const n = shots || 6;
    for (let k = 0; k < n; k++) {
      Timers.after(k * 280, () => {
        const q = [p[0] + U.rand(-3, 3), p[1] + U.rand(5, 9), p[2] + U.rand(-3, 3)];
        // 打ち上げの尾
        particles({ texture: "glint", pos1: [p[0], p[1] + 0.5, p[2]], pos2: [q[0], q[1] - 1, q[2]], life0: 0.3, life1: 0.5,
          pow0: 0, pow1: 0.2, size0: 0.12, size1: 0.2, gravity: [0, 0, 0], count: 14, blend: 0 });
        burst(q, FW_COLORS[(k + U.randInt(0, 5)) % FW_COLORS.length], 55, 7);
        sound(null, CFG.SFX.cup, 0.5, U.rand(0.8, 1.3), q, 60);
      }, "fx");
    }
  }

  function splash(p) {
    particles({ texture: "bubble", pos1: [p[0] - 0.4, p[1], p[2] - 0.4], pos2: [p[0] + 0.4, p[1] + 0.3, p[2] + 0.4],
      life0: 0.4, life1: 0.9, pow0: 2, pow1: 4, size0: 0.15, size1: 0.3, gravity: [0, -9, 0], count: 30,
      dir1: [-0.6, 1, -0.6], dir2: [0.6, 2, 0.6],
      colors: [{ timeFraction: 0, minColor: [80, 140, 255, 1], maxColor: [200, 230, 255, 1] }] });
  }

  function sandPuff(p) {
    particles({ texture: "pixel_puff_6", pos1: [p[0] - 0.3, p[1], p[2] - 0.3], pos2: [p[0] + 0.3, p[1] + 0.2, p[2] + 0.3],
      life0: 0.4, life1: 0.8, pow0: 1, pow1: 2.5, size0: 0.2, size1: 0.35, gravity: [0, -5, 0], count: 18,
      dir1: [-1, 0.5, -1], dir2: [1, 1.5, 1],
      colors: [{ timeFraction: 0, minColor: [230, 210, 150, 1], maxColor: [250, 235, 180, 1] }] });
  }

  function turfPuff(p) {
    particles({ texture: "square_particle", pos1: p, pos2: p, life0: 0.25, life1: 0.5, pow0: 1, pow1: 2.5,
      size0: 0.08, size1: 0.14, gravity: [0, -9, 0], count: 8, dir1: [-1, 1, -1], dir2: [1, 2, 1],
      colors: [{ timeFraction: 0, minColor: [70, 160, 60, 1], maxColor: [140, 220, 90, 1] }] });
  }

  function niceShot(p) {
    particles({ texture: "glint", pos1: [p[0] - 0.4, p[1], p[2] - 0.4], pos2: [p[0] + 0.4, p[1] + 0.6, p[2] + 0.4],
      life0: 0.5, life1: 1.0, pow0: 2, pow1: 4, size0: 0.2, size1: 0.35, gravity: [0, -2, 0], count: 30, blend: 0,
      colors: [{ timeFraction: 0, minColor: [255, 210, 60, 1], maxColor: [255, 255, 200, 1] },
               { timeFraction: 1, minColor: [255, 210, 60, 0], maxColor: [255, 255, 200, 0] }] });
  }

  // 効果音：pid=null なら全員へ。名前が無くても静かに無視
  function sound(pid, name, vol, rate, pos, dist) {
    if (!name) return;
    const ps = pos ? { playerIdOrPos: pos, maxHearDist: dist || 40, refDistance: 6 } : undefined;
    if (pid === null || pid === undefined) A.quiet("broadcastSound", name, vol || 1, rate || 1, ps, null);
    else A.quiet("playSound", pid, name, vol || 1, rate || 1, ps);
  }

  return { particles, trail, burst, fireworks, splash, sandPuff, turfPuff, niceShot, sound };
})();

// ----- 06_golf_core.js ---------------------------------------------
// =====================================================================
// 06_golf_core.js  ―  ゴルフ進行（ロビー → ホール生成 → ターン制ショット → スコア → リザルト）
//
// ステップ1：①普通のゴルフモード（1 人〜複数人ターン制、5 ホール）
// 将来：②バトルゴルフ / ③スコアアタック は S.mode で分岐させ、同じ生成エンジン・物理を使う。
// =====================================================================

const Coins = (() => {
  const local = {};
  function init(pid) {
    local[pid] = local[pid] || 0;
    let amt = A.quiet("getCurrencyAmount", pid, CFG.COIN_ID);
    if (amt === null || amt === undefined) {
      A.quiet("setCurrency", pid, CFG.COIN_ID, { amount: 0, icon: "coins", iconColour: "gold", persistent: true });
    }
  }
  function add(pid, n) {
    if (!n) return;
    local[pid] = (local[pid] || 0) + n;
    let ok = false;
    if (A.has("giveCurrencyAmount")) { try { api.giveCurrencyAmount(pid, CFG.COIN_ID, n); ok = true; } catch (e) { ok = false; } }
    if (!ok) { init(pid); A.quiet("giveCurrencyAmount", pid, CFG.COIN_ID, n); }
  }
  function get(pid) {
    const a = A.quiet("getCurrencyAmount", pid, CFG.COIN_ID);
    return typeof a === "number" ? a : (local[pid] || 0);
  }
  return { init, add, get };
})();

const Golf = (() => {
  // ---------------- セッション状態 ----------------
  const S = {
    active: false, mode: "normal", phase: "idle", phaseAt: 0,
    holes: [], holeIdx: 0, grid: null, course: null,
    order: [], P: {}, turn: null, turnAt: 0, turnWarned: false,
    flying: null, wind: [0, 0], windSpeed: 0,
    viewer: null, buildMinEnd: 0, flagIds: [], flagBlocks: [],
    sessionId: 0, lastShot: null,
  };
  const lastAlt = {};   // pid -> ms（長押しリピート判定）
  const lastWarn = {};

  const clubBySlot = (slot) => { for (const c of CFG.CLUBS) if (c.slot === slot) return c; return null; };
  const clubById = (id) => { for (const c of CFG.CLUBS) if (c.id === id) return c; return CFG.CLUBS[1]; };
  const name = (pid) => { const n = A.quiet("getEntityName", pid); return n ? String(n) : "Player"; };
  const inSession = (pid) => S.active && !!S.P[pid];
  const parTotal = () => { let t = 0; for (let i = 0; i <= Math.min(S.holeIdx, S.holes.length - 1); i++) t += S.holes[i].par; return t; };

  // ---------------- クラブ配布 ----------------
  function giveClubs(pid) {
    for (const c of CFG.CLUBS) {
      const item = Items.pick(c.items);
      A.call("setItemSlot", pid, c.slot, item, 1, {
        customDisplayName: (c.slot + 1) + ". " + c.name,
        customDescription: c.desc,
      });
    }
  }

  // メッシュの原点が中心か底面かの差を吸収（CFG.MESH_ORIGIN_CENTER）
  function meshY(centerY, height) { return CFG.MESH_ORIGIN_CENTER ? centerY : centerY - height / 2; }

  // ---------------- ボール ----------------
  function ballPos(pl) { const p = pl.ball.pos; return [p[0], meshY(p[1], 0.2), p[2]]; }
  function spawnBallMesh(pid) {
    const pl = S.P[pid];
    if (!pl) return;
    MeshMgr.destroyTag("ball:" + pid);
    pl.meshId = MeshMgr.create("ball:" + pid, "Box", {
      width: 0.2, height: 0.2, depth: 0.2,
      diffuseColor: [1, 1, 1], emissiveColor: [1, 1, 1],
    }, ballPos(pl));
    if (pl.meshId !== null && S.order.length > 1) {
      // 複数人ならボールに持ち主の名前を出す
      A.quiet("setTargetedPlayerSettingForEveryone", pl.meshId, "nameTagInfo", { content: [{ str: pl.name, style: { color: "#ffffff" } }], backgroundColor: "#00000066" }, true);
    }
  }
  function syncBallMesh(pl) { if (pl.meshId !== null) MeshMgr.move(pl.meshId, ballPos(pl)); }

  // ---------------- ロビー ----------------
  const Lobby = {
    built: false, entrants: [], countdownEnd: 0,
    spawn() { const c = CFG.LOBBY_CENTER; return [c[0] + 0.5, c[1] + 1.2, c[2] - 3.5]; },
    padCenter() { const c = CFG.LOBBY_CENTER; return [c[0], c[1], c[2] + 3]; },
  };

  function tryBuildLobby() {
    if (Lobby.built) return;
    const c = CFG.LOBBY_CENTER;
    const b = A.quiet("getBlock", c[0], c[1], c[2]);
    if (b === "Unloaded" || b === undefined) return;
    const r = CFG.LOBBY_RADIUS;
    const floor = Blocks.get("lobby"), edge = Blocks.get("lobbyEdge"), pad = Blocks.get("startPad");
    guard("buildLobby", () => {
      for (let dx = -r - 1; dx <= r + 1; dx++) for (let dz = -r - 1; dz <= r + 1; dz++) {
        const d2 = dx * dx + dz * dz;
        if (d2 > (r + 0.5) * (r + 0.5)) continue;
        const x = c[0] + dx, z = c[2] + dz;
        api.setBlockRect([x, c[1] - 1, z], [x, c[1] - 1, z], Blocks.get("soil"));
        api.setBlock(x, c[1], z, d2 > (r - 0.7) * (r - 0.7) ? edge : floor);
        api.setBlockRect([x, c[1] + 1, z], [x, c[1] + 6, z], "Air");
      }
      const p = Lobby.padCenter();
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) api.setBlock(p[0] + dx, p[1], p[2] + dz, pad);
      Lobby.built = true;
      Log.info("lobby built");
    });
  }

  function sendToLobby(pid) {
    const s = Lobby.spawn();
    A.call("setPosition", pid, s[0], s[1], s[2]);
    A.quiet("setCameraDirection", pid, [0, -0.1, 1]);
    A.quiet("setClientOption", pid, "gameCamera", { mode: "default" });
    A.quiet("clearDirectionArrow", pid, null);
    A.quiet("setClientOption", pid, "groundArrowPath", null);
    UI.clearGauge(pid);
  }

  function lobbyJoin(pid, startNow) {
    if (S.active) {
      UI.msg(pid, "現在ラウンド中です（ホール " + (S.holeIdx + 1) + "/" + S.holes.length + "）。終わったら参加できます！", "#ffcc66");
      return;
    }
    if (Lobby.entrants.indexOf(pid) < 0) {
      if (Lobby.entrants.length >= CFG.MAX_PLAYERS) { UI.msg(pid, "満員です（最大 " + CFG.MAX_PLAYERS + " 人）", "#ff6666"); return; }
      Lobby.entrants.push(pid);
      UI.broadcast("⛳ " + name(pid) + " がエントリー！（" + Lobby.entrants.length + " 人）", "#aaffaa");
      Fx.sound(pid, CFG.SFX.turn, 0.6, 1.2);
    }
    if (!Lobby.countdownEnd) {
      Lobby.countdownEnd = U.nowMs() + CFG.LOBBY_COUNTDOWN_MS;
      UI.broadcast("ノーマルゴルフ（5 ホール）を " + Math.round(CFG.LOBBY_COUNTDOWN_MS / 1000) + " 秒後に開始！ 金色のパッドに乗るか !golf で参加", "#ffff88");
    }
    if (startNow) Lobby.countdownEnd = U.nowMs();
  }

  function lobbyTick() {
    if (S.active || !Lobby.countdownEnd) return;
    const ids = A.quiet("getPlayerIds") || [];
    Lobby.entrants = Lobby.entrants.filter((p) => ids.indexOf(p) >= 0);
    if (!Lobby.entrants.length) { Lobby.countdownEnd = 0; return; }
    if (U.nowMs() >= Lobby.countdownEnd) {
      const list = Lobby.entrants.slice();
      Lobby.entrants = []; Lobby.countdownEnd = 0;
      startSession(list, "normal");
    }
  }

  // ---------------- セッション ----------------
  function startSession(pids, mode) {
    S.sessionId++;
    S.active = true; S.mode = mode || "normal";
    S.holes = COURSES_NORMAL.slice();
    S.holeIdx = 0;
    S.order = pids.slice();
    S.P = {};
    for (const pid of pids) {
      S.P[pid] = {
        pid, name: name(pid), strokes: 0, scores: [], holed: false, ball: BallPhysics.create([0, 0, 0]),
        meshId: null, lastShotPos: null, charging: null, coinsEarned: 0, lastScore: 0,
      };
      giveClubs(pid);
      Coins.init(pid);
    }
    UI.broadcast("🏌 " + CFG.TITLE + " ノーマルモード開始！ 参加: " + pids.map(name).join(", "), "#88ff88");
    startHole(0);
  }

  function endSession(silent) {
    Timers.cancelGroup("turn");
    Timers.cancelGroup("hole");
    Builder.cancel();
    removeViewer();
    clearHoleObjects();
    const pids = Object.keys(S.P);
    S.active = false; S.phase = "idle"; S.P = {}; S.order = []; S.turn = null; S.flying = null;
    S.grid = null; S.course = null;
    const ids = A.quiet("getPlayerIds") || [];
    for (const pid of pids) if (ids.indexOf(pid) >= 0) sendToLobby(pid);
    if (!silent) UI.broadcast("ロビーに戻りました。金色のパッドに乗ると次のラウンドに参加できます", "#aaddff");
  }

  function clearHoleObjects() {
    MeshMgr.destroyTag("hole");
    MeshMgr.destroyPrefix("ball:");
    Timers.cancelGroup("fx");
    for (const b of S.flagBlocks) A.quiet("setBlock", b[0], b[1], b[2], "Air");
    S.flagBlocks = [];
    for (const pid in S.P) S.P[pid].meshId = null;
  }

  // ---------------- ホール開始（設計図 → 生成） ----------------
  function startHole(i) {
    Timers.cancelGroup("turn");
    clearHoleObjects();
    S.holeIdx = i;
    const design = S.holes[i];
    let grid = null;
    try { grid = CourseGen.compile(design); } catch (e) { Log.err("compile " + design.id, e); }
    if (!grid) { // 壊れた設計図はスキップ
      if (i + 1 < S.holes.length) return startHole(i + 1);
      return finalResults();
    }
    S.grid = grid;
    S.course = Course(grid);
    // 風
    const ws = U.round1(U.rand(grid.wind[0], grid.wind[1]));
    const wa = Math.random() * Math.PI * 2;
    S.windSpeed = ws;
    S.wind = [Math.cos(wa) * ws, Math.sin(wa) * ws];
    // プレイヤー初期化
    const tee = S.course.teePos();
    for (const pid of S.order) {
      const pl = S.P[pid];
      pl.strokes = 0; pl.holed = false; pl.charging = null;
      pl.ball = BallPhysics.create([tee[0], tee[1] + CFG.PHYS.BALL_R, tee[2]]);
      pl.lastShotPos = pl.ball.pos.slice();
    }
    S.turn = null; S.flying = null;
    // 生成開始：プレイヤーは上空の見学台へ
    Builder.start(grid);
    S.phase = "build"; S.phaseAt = U.nowMs();
    S.buildMinEnd = U.nowMs() + 1200;
    const c = S.course.center();
    placeViewer(c[0], c[2]);
    for (const pid of S.order) {
      UI.big(pid, "HOLE " + (i + 1) + " を生成中…", 1600, "#ffffff");
    }
  }

  // 見学台（ガラス 3x3）：生成中にプレイヤーを置いてチャンクをロードさせる
  function placeViewer(x, z) {
    removeViewer();
    const y = Builder.clearTop() + 4;
    const bx = Math.floor(x), bz = Math.floor(z);
    const blk = Blocks.get("viewer");
    const cells = [];
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      if (A.call("setBlock", bx + dx, y, bz + dz, blk) !== false) cells.push([bx + dx, y, bz + dz]);
    }
    S.viewer = { x: bx, y, z: bz, cells, movedAt: U.nowMs() };
    for (const pid of S.order) {
      A.call("setPosition", pid, bx + 0.5, y + 1.1, bz + 0.5);
    }
  }
  function removeViewer() {
    if (!S.viewer) return;
    for (const c of S.viewer.cells) A.quiet("setBlock", c[0], c[1], c[2], "Air");
    S.viewer = null;
  }

  function buildTick() {
    const res = Builder.step(CFG.BUILD_BUDGET_PER_TICK);
    if (!res.done) {
      if (res.needViewerAt && S.viewer && U.nowMs() - S.viewer.movedAt > CFG.BUILD_RETRY_MS) {
        placeViewer(res.needViewerAt[0], res.needViewerAt[1]);
      }
      S.buildProgress = res.progress;
      return;
    }
    S.buildProgress = 1;
    if (U.nowMs() < S.buildMinEnd) return;
    onHoleBuilt();
  }

  function onHoleBuilt() {
    removeViewer();
    const course = S.course, grid = S.grid;
    const cup = course.cupPos();
    // 旗（メッシュ）：白いポール + 赤い旗。失敗したらブロックで代用
    const pole = MeshMgr.create("hole", "Box", { width: 0.07, height: 2.6, depth: 0.07, diffuseColor: [1, 1, 1], emissiveColor: [0.5, 0.5, 0.5] },
      [cup[0], meshY(cup[1] + 1.3, 2.6), cup[2]]);
    const flag = MeshMgr.create("hole", "Box", { width: 0.85, height: 0.55, depth: 0.04, diffuseColor: [1, 0.08, 0.08], emissiveColor: [0.75, 0, 0] },
      [cup[0] + 0.46, meshY(cup[1] + 2.28, 0.55), cup[2]]);
    if (pole === null || flag === null) {
      if (pole !== null) MeshMgr.destroy(pole);
      if (flag !== null) MeshMgr.destroy(flag);
      const fx = Math.floor(cup[0]) + 1, fz = Math.floor(cup[2]), fy = Math.floor(cup[1]);
      A.call("setBlock", fx, fy, fz, Blocks.get("poleBlk"));
      A.call("setBlock", fx, fy + 1, fz, Blocks.get("poleBlk"));
      A.call("setBlock", fx, fy + 2, fz, Blocks.get("flagBlk"));
      S.flagBlocks = [[fx, fy, fz], [fx, fy + 1, fz], [fx, fy + 2, fz]];
    }
    // ボール
    for (const pid of S.order) spawnBallMesh(pid);
    // ティーへ移動 + フライオーバー演出
    const tee = course.teePos();
    const dir = dirTo(tee, cup);
    const d = S.holes[S.holeIdx];
    const distY = U.yards(U.hyp2(cup[0] - tee[0], cup[2] - tee[2]));
    S.order.forEach((pid, k) => {
      const off = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 1.2;
      const px = tee[0] - dir[0] * 2.2 + dir[1] * off, pz = tee[2] - dir[1] * 2.2 - dir[0] * off;
      A.call("setPosition", pid, px, course.standY(px, pz) + 0.05, pz);
      A.quiet("setCameraDirection", pid, [dir[0], -0.2, dir[1]]);
      const mid = [(tee[0] + cup[0]) / 2, CFG.BASE_Y + 26, (tee[2] + cup[2]) / 2];
      A.quiet("setClientOption", pid, "gameCamera", {
        mode: "path",
        keyframes: [
          { timeMs: 0, position: [cup[0] + dir[0] * 10, cup[1] + 9, cup[2] + dir[1] * 10], lookAt: cup },
          { timeMs: Math.round(CFG.HOLE_INTRO_MS * 0.5), position: mid, lookAt: cup },
          { timeMs: CFG.HOLE_INTRO_MS, position: [tee[0] - dir[0] * 6, tee[1] + 4, tee[2] - dir[1] * 6], lookAt: cup },
        ],
      });
      UI.big(pid, "HOLE " + (S.holeIdx + 1) + "  PAR " + d.par, CFG.HOLE_INTRO_MS, "#ffffff");
      UI.msg(pid, "⛳ HOLE " + (S.holeIdx + 1) + "「" + d.name + "」 PAR " + d.par + " / " + distY + "y / 風 " + S.windSpeed + "m/s ― " + (d.desc || ""), "#ffffff");
    });
    S.phase = "intro"; S.phaseAt = U.nowMs();
    const sid = S.sessionId;
    Timers.after(CFG.HOLE_INTRO_MS + 150, () => {
      if (!S.active || S.sessionId !== sid || S.phase !== "intro") return;
      for (const pid of S.order) A.quiet("setClientOption", pid, "gameCamera", { mode: "default", blendInMs: 500 });
      S.phase = "play"; S.phaseAt = U.nowMs();
      nextTurn();
    }, "hole");
  }

  // ---------------- ターン ----------------
  function dirTo(a, b) {
    const dx = b[0] - a[0], dz = b[2] - a[2];
    const l = Math.sqrt(dx * dx + dz * dz) || 1;
    return [dx / l, dz / l];
  }
  function distToCup(pl) {
    const c = S.course.cupPos();
    return U.hyp2(c[0] - pl.ball.pos[0], c[2] - pl.ball.pos[2]);
  }
  function lieOf(pl) {
    const i = S.course.idx(pl.ball.pos[0], pl.ball.pos[2]);
    return S.course.surf(i) || SURF.ROUGH;
  }

  // 状況に合ったクラブを自動選択（テンポ重視）
  function suggestClub(pl) {
    const lie = lieOf(pl);
    const d = distToCup(pl);
    if (lie === SURF.GREEN) return clubById("putter");
    if (lie === SURF.BUNKER) return clubById("wedge");
    if (d <= 6 && lie === SURF.FAIRWAY) return clubById("putter");
    if (d <= BallPhysics.estimate(clubById("wedge"), 1).total * 1.05) return clubById("wedge");
    if (d <= BallPhysics.estimate(clubById("iron"), 1).total * 1.05 || lie === SURF.ROUGH) return clubById("iron");
    return clubById("driver");
  }

  function nextTurn() {
    if (!S.active || S.phase !== "play") return;
    const live = S.order.filter((pid) => S.P[pid] && !S.P[pid].holed);
    if (!live.length) return endHole();
    let pick = null;
    const onTee = live.filter((pid) => S.P[pid].strokes === 0);
    if (onTee.length) pick = onTee[0]; // オナー順（S.order は前ホールの成績順）
    else {
      let best = -1;
      for (const pid of live) { const d = distToCup(S.P[pid]); if (d > best) { best = d; pick = pid; } }
    }
    S.turn = pick; S.turnAt = U.nowMs(); S.turnWarned = false;
    for (const pid of S.order) if (pid !== pick) UI.clearGauge(pid);
    const pl = S.P[pick];
    // ボールの後ろへ移動してカップを向く
    const cup = S.course.cupPos();
    const dir = dirTo(pl.ball.pos, cup);
    const px = pl.ball.pos[0] - dir[0] * 1.6, pz = pl.ball.pos[2] - dir[1] * 1.6;
    const py = Math.max(S.course.standY(px, pz), pl.ball.pos[1] - CFG.PHYS.BALL_R) + 0.05;
    A.call("setPosition", pick, px, py, pz);
    A.quiet("setCameraDirection", pick, [dir[0], -0.32, dir[1]]);
    const club = suggestClub(pl);
    A.quiet("setSelectedInventorySlotI", pick, club.slot);
    pl.selectedSlot = club.slot;
    A.quiet("setDirectionArrow", pick, "cup", [cup[0], cup[1] + 0.5, cup[2]], "カップ", true, { color: "#ff5555" });
    if (lieOf(pl) === SURF.GREEN) A.quiet("setClientOption", pick, "groundArrowPath", { target: [cup[0], cup[1], cup[2]], colour: "#ffffff" });
    else A.quiet("setClientOption", pick, "groundArrowPath", null);
    Fx.sound(pick, CFG.SFX.turn, 0.7, 1);
    const left = U.yards(distToCup(pl));
    UI.big(pick, S.order.length > 1 ? "あなたの番！" : (pl.strokes + 1) + " 打目", 1300, "#ffff66");
    UI.msg(pick, "▶ " + (pl.strokes + 1) + " 打目 ・ 残り " + left + "y ・ " + CFG.SURFACES[lieOf(pl)].name + " ・ おすすめ: " + club.name, "#ffff99");
    for (const pid of S.order) if (pid !== pick) UI.msg(pid, "⏳ " + pl.name + " の番（" + (pl.strokes + 1) + " 打目・残り " + left + "y）", "#cccccc");
  }

  function endTurnDelayed() {
    const sid = S.sessionId;
    Timers.after(CFG.TURN_DELAY_MS, () => {
      if (!S.active || S.sessionId !== sid || S.phase !== "play") return;
      nextTurn();
    }, "turn");
  }

  // ---------------- 入力（右クリック / F キー / タップ） ----------------
  function onAltAction(pid) {
    const now = U.nowMs();
    const prev = lastAlt[pid] || 0;
    lastAlt[pid] = now;
    if (now - prev < CFG.GAUGE.PRESS_GAP_MS) return; // 長押しリピートは無視
    onPress(pid);
  }

  function onPress(pid) {
    if (!S.active) return;
    const pl = S.P[pid];
    if (!pl) return;
    if (S.phase !== "play") return;
    if (S.turn !== pid) {
      if (S.turn && !pl.holed && (!lastWarn[pid] || U.nowMs() - lastWarn[pid] > 2500)) {
        lastWarn[pid] = U.nowMs();
        const t = S.turn && S.P[S.turn] ? S.P[S.turn].name : "-";
        UI.flying(pid, "今は " + t + " の番です");
      }
      return;
    }
    if (S.flying || pl.ball.moving) return;
    if (!pl.charging) {
      const club = clubBySlot(currentSlot(pid)) || suggestClub(pl);
      pl.charging = { start: U.nowMs(), club };
      Fx.sound(pid, CFG.SFX.turn, 0.35, 1.6);
      return;
    }
    const g = gaugeValue(pl);
    shoot(pid, g.value, g.rising);
  }

  function currentSlot(pid) {
    const s = A.quiet("getSelectedInventorySlotI", pid);
    return typeof s === "number" ? s : (S.P[pid] && S.P[pid].selectedSlot) || 0;
  }

  function onSelectSlot(pid, slot) {
    const pl = S.P[pid];
    if (!pl) return;
    pl.selectedSlot = slot;
    if (pl.charging && clubBySlot(slot) && clubBySlot(slot).id !== pl.charging.club.id) {
      pl.charging = null;
      UI.clearGauge(pid);
      UI.flying(pid, "クラブ持ち替え：スイングをキャンセル");
    }
  }

  // ゲージ：0→1→0 を往復。ラグ補正込み
  function gaugeValue(pl, at) {
    const c = pl.charging;
    const t = Math.max(0, ((at || U.nowMs()) - c.start - (at ? 0 : CFG.GAUGE.LAG_COMP_MS)) / c.club.gaugeMs);
    const u = t % 2;
    return { value: u <= 1 ? u : 2 - u, rising: u <= 1 };
  }

  // ---------------- ショット ----------------
  function shoot(pid, power, rising) {
    const pl = S.P[pid];
    const club = pl.charging.club;
    pl.charging = null;
    UI.clearGauge(pid);
    const gaugeVal = U.clamp(power, 0, 1);
    power = U.clamp(Math.pow(gaugeVal, club.gaugeCurve || 1), 0.02, 1);
    const lie = lieOf(pl);
    const lieDef = (CFG.SURFACES[lie] || CFG.SURFACES[1]).lie;
    let powerMul = club.putter ? 1 : (club.id === "wedge" ? lieDef.wedgePower : lieDef.power);
    const G = CFG.GAUGE;
    const just = !club.putter && rising && gaugeVal >= G.JUST_LO && gaugeVal <= G.JUST_HI;
    if (just) powerMul *= G.JUST_BONUS;
    // 方向：カメラの水平向き
    let dir = null;
    const fi = A.quiet("getPlayerFacingInfo", pid);
    if (fi && fi.dir) {
      const l = U.hyp2(fi.dir[0], fi.dir[2]);
      if (l > 0.05) dir = [fi.dir[0] / l, fi.dir[2] / l];
    }
    if (!dir) dir = dirTo(pl.ball.pos, S.course.cupPos());
    // ばらつき（曲がり）
    let disp = 0, angleErr = 0, curve = 0;
    if (club.putter) {
      angleErr = rising ? 0 : U.randn() * 0.035;
    } else if (!just) {
      disp = lieDef.disp * Math.pow(power, 1.3) * (rising ? 1 : G.FALLING_DISP);
      curve = U.randn() * disp * club.curveMax;
      angleErr = U.randn() * disp * 0.035;
    }
    if (angleErr) {
      const c = Math.cos(angleErr), s = Math.sin(angleErr);
      dir = [dir[0] * c - dir[1] * s, dir[0] * s + dir[1] * c];
    }
    pl.lastShotPos = pl.ball.pos.slice();
    pl.strokes++;
    const opts = BallPhysics.shotOpts(club, power, powerMul, curve);
    BallPhysics.launch(pl.ball, dir, opts);
    S.flying = pid;
    S.lastShot = { pid, club, power, just, curve, start: pl.lastShotPos.slice(), lie };
    // 演出
    const p = pl.lastShotPos;
    if (lie === SURF.BUNKER) Fx.sandPuff(p); else if (!club.putter) Fx.turfPuff(p);
    Fx.sound(null, club.putter ? CFG.SFX.putt : CFG.SFX.shot, club.putter ? 0.6 : 1, club.putter ? 1.4 : U.rand(0.9, 1.1), p, 50);
    if (just) {
      Fx.niceShot(p);
      Fx.sound(pid, CFG.SFX.nice, 0.8, 1.2);
      for (const id of S.order) UI.big(id, id === pid ? "ナイスショット！" : pl.name + " ナイスショット！", 1400, "#ffd84a");
      A.quiet("shakePlayerCamera", pid, 0.25, 200);
    } else if (!club.putter && Math.abs(curve) > club.curveMax * 0.45) {
      UI.flying(pid, curve > 0 ? "フック！（左へ曲がる）" : "スライス！（右へ曲がる）");
    }
    if (!club.putter && pl.meshId !== null) {
      // ボールを追いかけるカメラ
      A.quiet("setClientOption", pid, "gameCamera", {
        mode: "follow", target: pl.meshId, offset: [-dir[0] * 6.5, 2.8, -dir[1] * 6.5], avoidTerrain: true, blendInMs: 250,
      });
    }
    A.quiet("clearDirectionArrow", pid, "cup");
    A.quiet("setClientOption", pid, "groundArrowPath", null);
  }

  // 飛翔中のボールを進める
  function flyTick(ms) {
    const pid = S.flying;
    const pl = S.P[pid];
    if (!pl) { S.flying = null; return; }
    const ball = pl.ball;
    const evs = BallPhysics.advance(ball, S.course, S.wind, ms);
    syncBallMesh(pl);
    if (!ball.onGround && ball.moving) Fx.trail(ball.pos);
    for (const ev of evs) {
      if (ev.type === "land" && ev.first) {
        if (ev.surf === SURF.BUNKER) Fx.sandPuff(ball.pos);
        else if (ev.impact > 6) Fx.turfPuff(ball.pos);
        if (S.lastShot && !S.lastShot.club.putter && ball.carry !== null) UI.flying(pid, "キャリー " + U.yards(ball.carry) + "y", 900);
      } else if (ev.type === "wall") {
        Fx.sound(null, CFG.SFX.land, 0.5, 0.8, ball.pos, 30);
      } else if (ev.type === "leaf") {
        UI.flying(pid, "木に当たった！");
      } else if (ev.type === "lip") {
        for (const id of S.order) UI.flying(id, "カップに蹴られた！");
      } else if (ev.type === "stop" || ev.type === "water" || ev.type === "ob" || ev.type === "cup") {
        resolveShot(pid, ev);
        return;
      }
    }
  }

  function scoreLabel(strokes, par) {
    if (strokes === 1) return { t: "ホールインワン!!", c: "#ff66ff", coin: CFG.COINS.HIO };
    const d = strokes - par;
    if (d <= -3) return { t: "アルバトロス!!", c: "#ff66ff", coin: CFG.COINS.ALBATROSS };
    if (d === -2) return { t: "イーグル！", c: "#ffaa00", coin: CFG.COINS.EAGLE };
    if (d === -1) return { t: "バーディー！", c: "#55ddff", coin: CFG.COINS.BIRDIE };
    if (d === 0) return { t: "パー", c: "#88ff88", coin: CFG.COINS.PAR };
    if (d === 1) return { t: "ボギー", c: "#dddddd", coin: CFG.COINS.BOGEY };
    if (d === 2) return { t: "ダブルボギー", c: "#bbbbbb", coin: 0 };
    if (d === 3) return { t: "トリプルボギー", c: "#999999", coin: 0 };
    return { t: "+" + d, c: "#999999", coin: 0 };
  }

  function resolveShot(pid, ev) {
    const pl = S.P[pid];
    S.flying = null;
    S.turn = null; // 次のターンが始まるまで入力を受け付けない
    const sid = S.sessionId;
    Timers.after(900, () => { if (S.sessionId === sid) A.quiet("setClientOption", pid, "gameCamera", { mode: "default", blendInMs: 450 }); }, "turn");
    const par = S.holes[S.holeIdx].par;
    if (ev.type === "water" || ev.type === "ob") {
      if (ev.type === "water") { Fx.splash(pl.ball.pos); Fx.sound(null, CFG.SFX.splash, 0.8, 1, pl.ball.pos, 50); }
      pl.strokes++;
      const label = ev.type === "water" ? "池ポチャ！" : "OB！";
      for (const id of S.order) UI.big(id, (id === pid ? "" : pl.name + " ") + label, 1500, "#66aaff");
      UI.msg(pid, label + " 1 打罰。直前の位置から打ち直し（次は " + (pl.strokes + 1) + " 打目）", "#88bbff");
      const back = pl.lastShotPos;
      Timers.after(700, () => {
        if (S.sessionId !== sid) return;
        pl.ball = BallPhysics.create(back);
        syncBallMesh(pl);
        checkGiveUp(pl, par);
        endTurnDelayed();
      }, "turn");
      return;
    }
    if (ev.type === "cup") {
      syncBallMesh(pl);
      pl.holed = true;
      const lab = scoreLabel(pl.strokes, par);
      pl.lastScore = pl.strokes;
      pl.scores[S.holeIdx] = pl.strokes;
      const cup = S.course.cupPos();
      Fx.fireworks(cup, pl.strokes <= par - 1 ? 9 : 6);
      Fx.sound(null, CFG.SFX.fanfare, 1, pl.strokes < par ? 1.2 : 1, cup, 80);
      for (const id of S.order) UI.big(id, (id === pid ? "カップイン！ " : pl.name + " ") + lab.t, 2200, lab.c);
      UI.broadcastIn(S.order, "🏆 " + pl.name + " が " + pl.strokes + " 打でカップイン（" + lab.t + "）" + (ev.dunk ? " ダイレクトイン！" : ""), lab.c);
      const coin = CFG.COINS.PER_HOLE + lab.coin;
      Coins.add(pid, coin); pl.coinsEarned += coin;
      UI.flying(pid, "+" + coin + " コイン", 1500);
      Timers.after(1400, () => { if (S.sessionId === sid) { MeshMgr.destroyTag("ball:" + pid); pl.meshId = null; } }, "turn");
      endTurnDelayed();
      return;
    }
    // stop
    syncBallMesh(pl);
    const lie = lieOf(pl);
    if (!checkGiveUp(pl, par)) {
      const left = U.yards(distToCup(pl));
      const moved = S.lastShot ? U.yards(U.hyp2(pl.ball.pos[0] - S.lastShot.start[0], pl.ball.pos[2] - S.lastShot.start[2])) : 0;
      UI.msg(pid, "● " + moved + "y 飛んで " + CFG.SURFACES[lie].name + " へ。残り " + left + "y", "#dddddd");
      if (lie === SURF.BUNKER) UI.flying(pid, "バンカー… ウェッジで脱出！");
    }
    endTurnDelayed();
  }

  // 打数上限（パー + MAX_OVER_PAR）に達したらホールアウト扱い
  function checkGiveUp(pl, par) {
    const cap = par + CFG.MAX_OVER_PAR;
    if (pl.holed || pl.strokes < cap) return false;
    pl.holed = true;
    pl.lastScore = cap;
    pl.scores[S.holeIdx] = cap;
    UI.broadcastIn(S.order, "😵 " + pl.name + " はギブアップ（" + cap + " 打扱い）", "#bbbbbb");
    Coins.add(pl.pid, CFG.COINS.PER_HOLE); pl.coinsEarned += CFG.COINS.PER_HOLE;
    MeshMgr.destroyTag("ball:" + pl.pid); pl.meshId = null;
    return true;
  }

  // ---------------- ホール終了 / リザルト ----------------
  function endHole() {
    if (S.phase === "holeEnd") return;
    S.phase = "holeEnd"; S.phaseAt = U.nowMs(); S.turn = null;
    const d = S.holes[S.holeIdx];
    const lines = ["―― HOLE " + (S.holeIdx + 1) + " 結果（PAR " + d.par + "）――"];
    const ranked = S.order.slice().sort((a, b) => S.P[a].lastScore - S.P[b].lastScore);
    for (const pid of ranked) {
      const pl = S.P[pid];
      lines.push(pl.name + "：" + pl.lastScore + " 打（" + scoreLabel(pl.lastScore, d.par).t + "） 通算 " + U.toPar(totalToPar(pl)));
    }
    UI.broadcastIn(S.order, lines.join("\n"), "#ffffff");
    // 次ホールのオナー：今ホールのスコア順（同点は前の順番を維持）
    S.order = S.order.map((p, k) => [p, k]).sort((a, b) => (S.P[a[0]].lastScore - S.P[b[0]].lastScore) || (a[1] - b[1])).map((x) => x[0]);
    const sid = S.sessionId;
    Timers.after(CFG.HOLE_END_DELAY_MS, () => {
      if (!S.active || S.sessionId !== sid) return;
      if (S.holeIdx + 1 < S.holes.length) startHole(S.holeIdx + 1);
      else finalResults();
    }, "hole");
  }

  function totalStrokes(pl) { let t = 0; for (let i = 0; i < pl.scores.length; i++) t += pl.scores[i] || 0; return t; }
  function totalToPar(pl) {
    let t = 0;
    for (let i = 0; i < pl.scores.length; i++) if (pl.scores[i]) t += pl.scores[i] - S.holes[i].par;
    return t;
  }

  function finalResults() {
    S.phase = "final"; S.phaseAt = U.nowMs(); S.turn = null;
    clearHoleObjects();
    const ranked = S.order.slice().sort((a, b) => totalStrokes(S.P[a]) - totalStrokes(S.P[b]));
    let par = 0; for (const h of S.holes) par += h.par;
    const lines = ["=========== 🏁 最終リザルト（PAR " + par + "）==========="];
    let rank = 0, prev = null;
    ranked.forEach((pid, k) => {
      const pl = S.P[pid];
      const tot = totalStrokes(pl);
      if (tot !== prev) rank = k + 1;
      prev = tot;
      let bonus = CFG.COINS.ROUND_FINISH;
      if (rank === 1 && ranked.length > 1) bonus += CFG.COINS.WINNER;
      if (totalToPar(pl) < 0) bonus += CFG.COINS.UNDER_PAR_ROUND;
      Coins.add(pid, bonus); pl.coinsEarned += bonus;
      lines.push(rank + "位 " + pl.name + "  " + tot + " 打（" + U.toPar(totalToPar(pl)) + "）  [" + pl.scores.join("-") + "]  +" + pl.coinsEarned + " コイン");
    });
    UI.broadcastIn(S.order, lines.join("\n"), "#ffff88");
    for (const pid of S.order) {
      const pl = S.P[pid];
      const me = ranked.indexOf(pid);
      UI.big(pid, ranked.length > 1 ? (me === 0 ? "🏆 優勝！" : (me + 1) + " 位") : "ラウンド終了！ " + totalStrokes(pl) + " 打（" + U.toPar(totalToPar(pl)) + "）", 5000, "#ffd84a");
      const p = A.quiet("getPosition", pid);
      if (p) Fx.fireworks([p[0], p[1], p[2]], 5);
    }
    S.result = { at: U.nowMs(), lines };
    const sid = S.sessionId;
    Timers.after(CFG.FINAL_DELAY_MS, () => { if (S.sessionId === sid) endSession(false); }, "hole");
  }

  // ---------------- プレイヤー出入り ----------------
  function onJoin(pid) {
    giveClubs(pid);
    Coins.init(pid);
    sendToLobby(pid);
    UI.msg(pid, "⛳ " + CFG.TITLE + " へようこそ！ 金色のパッドに乗る or チャットで !golf でエントリー（!help で操作説明）", "#aaffaa");
    if (S.active) UI.msg(pid, "現在ラウンド進行中です。終わるまでロビーでお待ちください", "#ffcc66");
  }

  function onLeave(pid) {
    delete lastAlt[pid]; delete lastWarn[pid];
    UI.forget(pid);
    const li = Lobby.entrants.indexOf(pid);
    if (li >= 0) Lobby.entrants.splice(li, 1);
    if (!S.P[pid]) return;
    MeshMgr.destroyTag("ball:" + pid);
    const wasTurn = S.turn === pid;
    if (S.flying === pid) S.flying = null;
    delete S.P[pid];
    S.order = S.order.filter((p) => p !== pid);
    if (!S.order.length) { endSession(true); return; }
    if (S.phase === "play" && wasTurn) { S.turn = null; endTurnDelayed(); }
  }

  // ---------------- tick ----------------
  let hudAcc = 0, slowAcc = 0;
  function tick(ms) {
    Timers.run();
    if (!Lobby.built) tryBuildLobby();
    lobbyTick();
    if (S.active) {
      if (S.phase === "build") buildTick();
      else if (S.phase === "play") {
        if (S.flying) flyTick(ms);
        // ゲージ表示
        if (S.turn && S.P[S.turn]) {
          const pl = S.P[S.turn];
          if (pl.charging) {
            const g = gaugeValue(pl, U.nowMs());
            const club = pl.charging.club;
            const lie = lieOf(pl);
            const lieDef = CFG.SURFACES[lie].lie;
            const mul = club.putter ? 1 : (club.id === "wedge" ? lieDef.wedgePower : lieDef.power);
            const est = BallPhysics.estimate(club, Math.pow(g.value, club.gaugeCurve || 1)).total * mul * mul;
            UI.gauge(S.turn, g.value, g.rising, club, U.yards(est));
          } else if (!S.flying) {
            UI.hint(S.turn);
          }
          // 無操作タイムアウト（複数人時のみ）
          if (S.order.length > 1 && !S.flying && !pl.charging) {
            const idle = U.nowMs() - S.turnAt;
            if (!S.turnWarned && idle > CFG.TURN_TIMEOUT_MS - 10000) { S.turnWarned = true; UI.big(S.turn, "あと 10 秒で空振り扱い！", 1500, "#ff8888"); }
            if (idle > CFG.TURN_TIMEOUT_MS) {
              pl.strokes++;
              UI.broadcastIn(S.order, "⌛ " + pl.name + " は時間切れ（空振り扱い +1）", "#ff9999");
              checkGiveUp(pl, S.holes[S.holeIdx].par);
              S.turnAt = U.nowMs() + 999999;
              endTurnDelayed();
            }
          }
        }
      }
    }
    hudAcc += ms; slowAcc += ms;
    if (hudAcc >= CFG.HUD_INTERVAL_MS) { hudAcc = 0; guard("hud", () => UI.refreshAll()); }
    if (slowAcc >= 1000) { slowAcc = 0; guard("rescue", rescueFallen); }
  }

  // 島から落ちたプレイヤーを救出
  function rescueFallen() {
    const ids = A.quiet("getPlayerIds") || [];
    for (const pid of ids) {
      const p = A.quiet("getPosition", pid);
      if (!p || p[1] > CFG.RESCUE_FALL_Y) continue;
      if (inSession(pid) && S.course && S.phase !== "build") {
        const b = S.P[pid].ball.pos;
        A.call("setPosition", pid, b[0], S.course.standY(b[0], b[2]) + 0.1, b[2]);
      } else if (inSession(pid) && S.viewer) {
        A.call("setPosition", pid, S.viewer.x + 0.5, S.viewer.y + 1.1, S.viewer.z + 0.5);
      } else sendToLobby(pid);
    }
    // ロビー未完成の間は待機位置に保持
    if (!Lobby.built) for (const pid of ids) if (!inSession(pid)) sendToLobby(pid);
  }

  // ---------------- チャットコマンド ----------------
  function onChat(pid, msg) {
    const m = String(msg || "").trim().toLowerCase();
    if (m === "!golf" || m === "!join") { lobbyJoin(pid, false); return false; }
    if (m === "!start" || m === "!solo") { lobbyJoin(pid, true); return false; }
    if (m === "!end" || m === "!quit") {
      if (S.active && S.P[pid]) { UI.broadcast(name(pid) + " がラウンドを終了しました", "#ffaaaa"); endSession(false); }
      return false;
    }
    if (m === "!lobby") { if (!inSession(pid)) sendToLobby(pid); return false; }
    if (m === "!help") { UI.help(pid); return false; }
    if (m === "!score") { UI.scorecard(pid); return false; }
    return undefined;
  }

  function onStandStart(pid, x, y, z, blockName) {
    if (S.active) return;
    if (blockName !== Blocks.get("startPad")) return;
    const p = Lobby.padCenter();
    if (Math.abs(x - p[0]) <= 1 && Math.abs(z - p[2]) <= 1 && Math.abs(y - p[1]) <= 1) lobbyJoin(pid, false);
  }

  // コースエリア・ロビーの保護判定
  function isProtected(x, y, z) {
    const ox = CFG.COURSE_ORIGIN_X, oz = CFG.COURSE_ORIGIN_Z;
    if (x >= ox - 2 && x <= ox + CFG.MAX_HOLE_W + 2 && z >= oz - 2 && z <= oz + CFG.MAX_HOLE_L + 2 &&
        y >= Builder.floorY() - 1 && y <= Builder.clearTop() + 6) return true;
    const c = CFG.LOBBY_CENTER, r = CFG.LOBBY_RADIUS + 1;
    return Math.abs(x - c[0]) <= r && Math.abs(z - c[2]) <= r && y >= c[1] - 2 && y <= c[1] + 7;
  }

  // UI から参照する読み取り専用ビュー
  function view() { return S; }

  return {
    tick, onJoin, onLeave, onAltAction, onPress, onSelectSlot, onChat, onStandStart,
    view, inSession, isProtected, distToCup, lieOf, clubBySlot, suggestClub, totalStrokes, totalToPar, currentSlot,
    Lobby, parTotal,
    // テスト用
    _startSession: startSession, _gaugeValue: gaugeValue,
  };
})();

// ----- 07_ui.js ----------------------------------------------------
// =====================================================================
// 07_ui.js  ―  HUD（RightInfoText）・パワーゲージ・メッセージ類
// =====================================================================

const UI = (() => {
  const st = (str, color) => ({ str: String(str), style: color ? { color } : {} });

  function msg(pid, text, color) { A.call("sendMessage", pid, text, color ? { color } : undefined); }
  function broadcast(text, color) { A.call("broadcastMessage", text, color ? { color } : undefined); }
  function broadcastIn(pids, text, color) { for (const p of pids) msg(p, text, color); }
  function big(pid, text, ms, color) { A.quiet("queueMiddleTextUpper", pid, [st(text, color || "#ffffff")], ms || 1500); }
  function flying(pid, text, ms) { A.quiet("sendFlyingMiddleMessage", pid, [text], 30, ms || 1200); }

  // ---------------- パワーゲージ（middleTextLower） ----------------
  const lowerState = {};
  function setLower(pid, content, key) {
    if (lowerState[pid] === key) return;
    lowerState[pid] = key;
    A.quiet("setClientOption", pid, "middleTextLower", content);
  }

  function gauge(pid, value, rising, club, estY) {
    const G = CFG.GAUGE;
    const N = G.BAR_SEGMENTS;
    const filled = Math.round(value * N);
    const j0 = club.putter ? -1 : Math.floor(G.JUST_LO * N), j1 = club.putter ? -2 : Math.ceil(G.JUST_HI * N) - 1;
    const segs = [];
    let cur = null;
    for (let k = 0; k < N; k++) {
      const isJust = k >= j0 && k <= j1;
      let color, ch;
      if (k < filled) {
        ch = "■";
        color = isJust ? "#ffd84a" : (k / N < 0.5 ? "#7cff6b" : k / N < 0.8 ? "#ffe066" : "#ff8a4a");
      } else {
        ch = "□";
        color = isJust ? "#a08a30" : "#666666";
      }
      if (cur && cur.style.color === color) cur.str += ch;
      else { cur = st(ch, color); segs.push(cur); }
    }
    const pct = Math.round(value * 100);
    const inJust = !club.putter && rising && value >= G.JUST_LO && value <= G.JUST_HI;
    const head = st(club.name + "  ", "#ffffff");
    const tail = st("  " + (rising ? "▲" : "▼") + " " + pct + "%  ~" + estY + "y" + (inJust ? "  JUST!" : ""), inJust ? "#ffd84a" : "#ffffff");
    setLower(pid, [head].concat(segs, [tail]), "g" + pct + (rising ? "u" : "d") + club.id);
  }

  function hint(pid) {
    const slot = Golf.currentSlot(pid);
    const club = Golf.clubBySlot(slot);
    const t = club ? "▶ " + club.name + "：右クリック（F キー / タップ）でスイング開始 → もう一度で決定"
      : "▶ 1〜4 番でクラブを選んで右クリック";
    setLower(pid, [st(t, "#ffffaa")], "h" + slot);
  }

  function clearGauge(pid) { setLower(pid, "", ""); }

  // ---------------- 風の表示（ボール→カップ方向を基準にした相対矢印） ----------------
  function windText(from, to) {
    const S = Golf.view();
    const ws = S.windSpeed;
    if (ws < 0.3) return { arrow: "・", text: "無風" };
    const dx = to[0] - from[0], dz = to[2] - from[2];
    const l = Math.sqrt(dx * dx + dz * dz) || 1;
    const fx = dx / l, fz = dz / l;
    const fwd = S.wind[0] * fx + S.wind[1] * fz;
    const right = S.wind[0] * fz - S.wind[1] * fx; // 右方向 = (fz, -fx)
    const ang = Math.atan2(right, fwd) * 180 / Math.PI; // 0 = 追い風
    const arrows = ["↑", "↗", "→", "↘", "↓", "↙", "←", "↖"];
    const k = ((Math.round(ang / 45) % 8) + 8) % 8;
    const label = Math.abs(ang) < 30 ? "追い風" : Math.abs(ang) > 150 ? "向かい風" : (ang > 0 ? "右へ流される" : "左へ流される");
    return { arrow: arrows[k], text: ws + "m/s " + label };
  }

  // ---------------- 右側 HUD ----------------
  const hudCache = {};
  function refreshAll() {
    const ids = A.quiet("getPlayerIds") || [];
    for (const pid of ids) {
      const content = Golf.inSession(pid) ? sessionHud(pid) : lobbyHud(pid);
      const key = JSON.stringify(content);
      if (hudCache[pid] === key) continue; // 変化がなければ送らない
      hudCache[pid] = key;
      A.quiet("setClientOption", pid, "RightInfoText", content);
    }
  }
  function forget(pid) { delete hudCache[pid]; delete lowerState[pid]; }

  function line(arr, label, value, color) {
    arr.push(st(label, "#aaaaaa"), st(value + "\n", color || "#ffffff"));
  }

  function sessionHud(pid) {
    const S = Golf.view();
    const out = [st("⛳ " + CFG.TITLE + "  ノーマル\n", "#7cff6b")];
    const hole = S.holes[S.holeIdx];
    if (!hole) return out;
    if (S.phase === "build") {
      out.push(st("HOLE " + (S.holeIdx + 1) + "/" + S.holes.length + "  PAR " + hole.par + "\n", "#ffffff"));
      out.push(st("コース生成中… " + Math.round((S.buildProgress || 0) * 100) + "%\n", "#ffff88"));
      return out;
    }
    if (S.phase === "final") {
      out.push(st("🏁 ラウンド終了\n", "#ffd84a"));
      const ranked = S.order.slice().sort((a, b) => Golf.totalStrokes(S.P[a]) - Golf.totalStrokes(S.P[b]));
      ranked.forEach((p, k) => out.push(st((k + 1) + ". " + S.P[p].name + "  " + Golf.totalStrokes(S.P[p]) + " (" + U.toPar(Golf.totalToPar(S.P[p])) + ")\n", p === pid ? "#ffff66" : "#ffffff")));
      out.push(st("まもなくロビーへ戻ります\n", "#aaaaaa"));
      return out;
    }
    const pl = S.P[pid];
    const cup = S.course ? S.course.cupPos() : null;
    const tee = S.course ? S.course.teePos() : null;
    const len = cup && tee ? U.yards(U.hyp2(cup[0] - tee[0], cup[2] - tee[2])) : 0;
    out.push(st("HOLE " + (S.holeIdx + 1) + "/" + S.holes.length + "  PAR " + hole.par + "  " + len + "y\n", "#ffffff"));
    out.push(st(hole.name + "\n", "#bbbbbb"));
    out.push(st("━━━━━━━━━━━━━━\n", "#555555"));
    if (pl && S.course) {
      const toPar = Golf.totalToPar(pl);
      line(out, "打数   ", pl.holed ? "ホールアウト（" + pl.lastScore + "）" : (pl.strokes + 1) + " 打目", pl.holed ? "#88ff88" : "#ffffff");
      line(out, "通算   ", U.toPar(toPar), toPar < 0 ? "#55ddff" : toPar > 0 ? "#ffaaaa" : "#ffffff");
      if (!pl.holed) {
        const lie = Golf.lieOf(pl);
        line(out, "残り   ", U.yards(Golf.distToCup(pl)) + "y  (" + CFG.SURFACES[lie].name + ")", lie === SURF.BUNKER ? "#ffdd88" : "#ffffff");
        const w = windText(pl.ball.pos, cup);
        line(out, "風     ", w.arrow + " " + w.text, "#aaddff");
        const club = Golf.clubBySlot(Golf.currentSlot(pid));
        if (club) line(out, "クラブ ", club.name + "（最大 " + U.yards(BallPhysics.estimate(club, 1).total) + "y）", "#ffff88");
        else line(out, "クラブ ", "1〜4 番で選択", "#ff9999");
      }
    }
    out.push(st("━━━━━━━━━━━━━━\n", "#555555"));
    for (const p of S.order) {
      const q = S.P[p];
      if (!q) continue;
      const isTurn = S.turn === p;
      const status = q.holed ? "IN " + q.lastScore : (q.strokes + "打 残" + U.yards(Golf.distToCup(q)) + "y");
      out.push(st((isTurn ? "▶ " : "   ") + q.name + "  " + status + "\n", isTurn ? "#ffff66" : q.holed ? "#88ff88" : "#dddddd"));
    }
    out.push(st("コイン " + Coins.get(pid) + "\n", "#ffd84a"));
    return out;
  }

  function lobbyHud(pid) {
    const S = Golf.view();
    const L = Golf.Lobby;
    const out = [st("⛳ " + CFG.TITLE + "\n", "#7cff6b"), st("ロビー\n", "#ffffff")];
    if (S.active) {
      out.push(st("ラウンド進行中（HOLE " + (S.holeIdx + 1) + "/" + S.holes.length + "）\n", "#ffcc66"));
      out.push(st("終了後に参加できます\n", "#aaaaaa"));
    } else {
      out.push(st("金色のパッド / !golf でエントリー\n", "#ffff88"));
      if (L.countdownEnd) {
        const sec = Math.max(0, Math.ceil((L.countdownEnd - U.nowMs()) / 1000));
        out.push(st("エントリー " + L.entrants.length + " 人 ・ 開始まで " + sec + " 秒\n", "#88ff88"));
        out.push(st("!start ですぐ開始\n", "#aaaaaa"));
      }
    }
    out.push(st("━━━━━━━━━━━━━━\n", "#555555"));
    out.push(st("1〜4: クラブ選択\n右クリック: スイング開始→決定\n金色ゾーンで止めるとナイスショット！\n", "#dddddd"));
    out.push(st("コイン " + Coins.get(pid) + "\n", "#ffd84a"));
    return out;
  }

  function help(pid) {
    const lines = [
      "―― " + CFG.TITLE + " 操作説明 ――",
      "・ホットバー 1:ドライバー 2:アイアン 3:ウェッジ 4:パター（自分の番に自動でおすすめを選択）",
      "・打ちたい方向へカメラを向けて 右クリック（F キー / タップ）でゲージ開始 → もう一度で決定",
      "・ゲージ上昇中の金色ゾーンで止めると「ナイスショット！」：まっすぐ＆飛距離 UP",
      "・下降中に止めると曲がりやすい。パワーが大きいほど曲がりやすい",
      "・ラフ=飛距離減 / バンカー=大きく減速（ウェッジ推奨） / 池・OB=1 打罰で前の位置から",
      "・HUD の風矢印は「カップ方向を↑」とした向き",
      "・コマンド: !golf 参加 / !start すぐ開始 / !score スコア / !end 終了 / !lobby ロビーへ",
    ];
    msg(pid, lines.join("\n"), "#aaffaa");
  }

  function scorecard(pid) {
    const S = Golf.view();
    if (!S.active) { msg(pid, "ラウンド中ではありません", "#cccccc"); return; }
    const lines = ["―― スコアカード ――", "PAR: " + S.holes.map((h) => h.par).join(" ")];
    for (const p of S.order) {
      const q = S.P[p];
      lines.push(q.name + ": " + S.holes.map((h, i) => (q.scores[i] ? q.scores[i] : "-")).join(" ") + "  (" + U.toPar(Golf.totalToPar(q)) + ")");
    }
    msg(pid, lines.join("\n"), "#ffffff");
  }

  return { forget, msg, broadcast, broadcastIn, big, flying, gauge, hint, clearGauge, refreshAll, help, scorecard, windText };
})();

// ----- 08_main.js --------------------------------------------------
// =====================================================================
// 08_main.js  ―  Bloxd.io コールバック登録（エントリポイント）
// すべての callback は guard() で包み、例外でワールドコードが止まらないようにする。
// =====================================================================

let __golfBooted = false;
function golfBoot() {
  if (__golfBooted) return;
  __golfBooted = true;
  guard("resolveBlocks", () => Blocks.resolveAll());
  // 距離テーブルを先に計算しておく（初回ショット時のカクつき防止）
  guard("distTable", () => { for (const c of CFG.CLUBS) BallPhysics.estimate(c, 1); });
  Log.info(CFG.TITLE + " " + CFG.VERSION + " booted");
}

tick = (ms) => {
  guard("tick", () => {
    golfBoot();
    Golf.tick(ms || 50);
  });
};

onPlayerJoin = (playerId) => {
  guard("onPlayerJoin", () => {
    golfBoot();
    A.quiet("setClientOptions", playerId, {
      invincible: true,
      fallDamage: false,
      customButtons: [{ id: "golf_shot", icon: "flag", keycode: "KeyF", description: "ショット（右クリックと同じ）" }],
    });
    Golf.onJoin(playerId);
  });
};

onPlayerLeave = (playerId) => {
  guard("onPlayerLeave", () => Golf.onLeave(playerId));
};

// 右クリック / E / タップ：長押し中は 50〜150ms ごとに繰り返し呼ばれるので Golf 側で押下判定する
onPlayerAltAction = (playerId, x, y, z, block, targetEId) => {
  guard("onPlayerAltAction", () => Golf.onAltAction(playerId));
};

// 予備：右クリックが onPlayerClick 側にだけ届く環境向け（AltAction と同時に来ても押下判定で 1 回にまとまる）
// ※ onPlayerAttemptAltAction で "preventAction" を返すと onPlayerAltAction 自体が止まる恐れがあるので使わない
onPlayerClick = (playerId, wasAltClick) => {
  if (!wasAltClick) return;
  guard("onPlayerClick", () => Golf.onAltAction(playerId));
};

onPlayerPressedButton = (playerId, buttonId) => {
  guard("onPlayerPressedButton", () => { if (buttonId === "golf_shot") Golf.onAltAction(playerId); });
};

onPlayerSelectInventorySlot = (playerId, slotIndex) => {
  guard("onPlayerSelectInventorySlot", () => Golf.onSelectSlot(playerId, slotIndex));
};

onPlayerChat = (playerId, chatMessage) => {
  let r;
  guard("onPlayerChat", () => { r = Golf.onChat(playerId, chatMessage); });
  return r;
};

onBlockStandStart = (playerId, x, y, z, blockName) => {
  guard("onBlockStandStart", () => Golf.onStandStart(playerId, x, y, z, blockName));
};

// コース・ロビーのブロックは壊させない（それ以外の場所はワールド主が自由に編集できる）
onPlayerAttemptChangeBlock = (playerId, x, y, z) => {
  let r;
  guard("onPlayerAttemptChangeBlock", () => { if (Golf.inSession(playerId) || Golf.isProtected(x, y, z)) r = "preventChange"; });
  return r;
};

// ラウンド中はクラブを捨てられない
onPlayerDropItem = (playerId) => (Golf.inSession(playerId) ? "preventDrop" : undefined);

onRespawnRequest = (playerId) => {
  let pos;
  guard("onRespawnRequest", () => { pos = Golf.Lobby.spawn(); });
  return pos;
};

