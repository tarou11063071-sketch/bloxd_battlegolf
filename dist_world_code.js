// =====================================================================
// Bloxd Golf  World Code  (version 0.2.1)
// 自動生成ファイル：直接編集せず src/ を編集して `node build.js` を実行してください。
// 使い方：Bloxd.io のワールドで F8 → World Code にこのファイルの中身を全部貼り付けて保存。
// files: 00_util.js, 01_config.js, 02_course_gen.js, 03_courses_normal.js, 04_ball_physics.js, 05_mesh_fx.js, 06_session.js, 07_mode_normal.js, 08_mode_score.js, 09_mode_battle.js, 10_items.js, 11_hub.js, 12_ui.js, 13_main.js, courses_battle/00_index.js, courses_battle/01_meadow.js, courses_battle/02_desert.js, courses_battle/03_ice.js, courses_battle/04_lava.js, courses_battle/05_sky.js, courses_battle/06_neon.js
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
  // テーマ別のブロック：CFG.THEMES[theme].blocks[key] があればそちらの候補から選ぶ
  const themeCache = {};
  function theme(themeId, key) {
    const t = CFG.THEMES && CFG.THEMES[themeId];
    if (!t || !t.blocks || !t.blocks[key]) return get(key);
    const ck = themeId + ":" + key;
    if (!themeCache[ck]) {
      let found = null;
      for (const n of t.blocks[key]) if (valid(n)) { found = n; break; }
      themeCache[ck] = found || get(key);
    }
    return themeCache[ck];
  }
  return { resolveAll, get, theme, isValidName };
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

// ---------------------------------------------------------------------
// プレイヤー DB（永続保存）：スコアアタックのベスト記録など
// ---------------------------------------------------------------------
const Db = (() => {
  function get(pid, key) {
    const v = A.quiet("getPlayerDbValue", pid, key);
    return v === undefined ? null : v;
  }
  function getNum(pid, key) {
    const v = get(pid, key);
    const n = typeof v === "number" ? v : v === null ? NaN : parseFloat(v);
    return isFinite(n) ? n : null;
  }
  function set(pid, key, value) { A.call("setPlayerDbValue", pid, key, value); }
  return { get, getNum, set };
})();

// ----- 01_config.js ------------------------------------------------
// =====================================================================
// 01_config.js  ―  全体設定（座標・クラブ・地面・ブロック名・演出・報酬）
// ここの数値を変えるだけで操作感やコース配置を調整できるようにしている。
// =====================================================================

const CFG = {
  VERSION: "0.2.1",
  TITLE: "Bloxd Golf",

  // ---- ワールド配置 -------------------------------------------------
  // コースは「専用エリア（アリーナ）」に 1 ホールずつ都度生成する。モードごとに別アリーナなので同時進行できる。
  // アリーナ原点 = ホールローカル座標 (0,0) のワールド座標。BASE_Y = 地面の基準高さ。
  // 空中に浮いた島として生成するので、既存地形の高さに依存しない。
  ARENAS: {
    normal: { x: 1000, z: 1000 },
    score:  { x: 1200, z: 1000 },
    battle: { x: 1400, z: 1000 },
  },
  BASE_Y: 70,
  FLOOR_DEPTH: 3,        // 地表の下に敷く土の層数
  CLEAR_HEIGHT: 16,      // 地表から上をこの高さまで Air で掃除する（前ホールの残骸・木を消す）
  MAX_HOLE_W: 90,        // 設計図の最大サイズ（アリーナ間隔 200 未満に収める）
  MAX_HOLE_L: 230,

  // ホーム（ハブ）：3 つの端末（バトルゴルフ / ゴルフ / スコアアタック）を押すと各待機部屋へ飛ぶ
  HUB: { center: [1200, 70, 856], radius: 13 },
  ROOMS: {
    normal: { center: [1160, 70, 908], radius: 9, title: "ゴルフ（ノーマル）", floor: "roomNormal", trim: "trimNormal", color: "#7cff6b", rgb: [124, 255, 107] },
    score:  { center: [1200, 70, 918], radius: 9, title: "スコアアタック",       floor: "roomScore",  trim: "trimScore",  color: "#66ccff", rgb: [102, 204, 255] },
    battle: { center: [1240, 70, 908], radius: 9, title: "バトルゴルフ",         floor: "roomBattle", trim: "trimBattle", color: "#ff7766", rgb: [255, 119, 102] },
  },
  WALL_HEIGHT: 7,          // ホーム・待機部屋を囲む見えない壁の高さ
  // 旧バージョン（ステップ1）のロビー。見つけたら一度だけ片付ける
  LEGACY_LOBBY: { center: [1036, 70, 960], radius: 8, pad: [1036, 70, 963] },
  ORPHAN_SWEEP_MS: 5000,   // 管理外のメッシュ（再起動前の旗など）を探して消す間隔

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

  // ---- 方向指定（エイム）：1 回目の押下でマップ視点 + 落下予測を表示 ----
  AIM: {
    ROT_DEG_PER_SEC: 70,   // ←/→ ボタン長押しの回転速度
    TAP_DEG: 1.5,          // ←/→ を 1 回押した時の回転
    MOUSE_FOLLOW: true,    // マップ中にプレイヤーの向き（マウス）が変わったらエイムにも反映
    MAP_ELEVATION: 64,     // マップカメラの見下ろし角(度)
    PREDICT_INTERVAL_MS: 120,
    PATH_DOT_INTERVAL_MS: 350,
  },

  // ---- スコアアタック（1 人用） ----
  SCORE: {
    RETRY_SLOT: 8,         // ホットバー 9 番 = 即リトライ
    RETRY_ITEMS: ["Compass", "Iron Bar", "Stick"],
    DB: "sa_",             // setPlayerDbValue のキー接頭辞
  },

  // ---- バトルゴルフ ----
  BATTLE: {
    REACH: 3.2,                 // 自分のボールからこの距離以内なら打てる（走って近づく）
    HOLE_TIME_MS: 180000,       // 1 ホールの制限時間
    AFTER_FIRST_MS: 30000,      // 誰かがカップインしたら残りはこの時間で締め切り
    POINTS: [10, 8, 6, 5, 4, 3, 2, 1],
    ITEM_SLOTS: [5, 6, 7, 8],   // ホットバー 6〜9 番にアイテム（最大 4 個）
    BOX_TOUCH_R: 1.5,
    BOX_RESPAWN_MS: 9000,
    GAUGE_MUL: 0.85,            // バトルはゲージが少し速い
    DEFAULT_STAGE: 1,
  },

  // ---- 全 15 種アイテム（バトルゴルフ） ----
  // tier: weak / mid / strong（後ろの順位ほど strong が出やすい重み付け抽選）
  // items: インベントリに表示する実在アイテム名の候補（無効なら次。最後は確実に存在する名前）
  ITEMS: [
    { id: "rocket",   name: "ロケットランチャー", tier: "mid",    items: ["Siege Core", "Iron Bar"], desc: "向いた方向へ発射。着弾で爆発＆吹き飛ばし" },
    { id: "airhorn",  name: "エアホーン",         tier: "weak",   items: ["Choir Bell", "Iron Bar"], desc: "周囲の敵のショットを妨害＆弾き飛ばす" },
    { id: "mine",     name: "地雷",               tier: "mid",    items: ["Molten Cog", "Iron Bar"], desc: "足元に設置。踏んだ敵を空へ吹き飛ばす" },
    { id: "cart",     name: "ゴルフカート",       tier: "mid",    items: ["Flywheel", "Iron Bar"], desc: "8 秒間超高速移動＋体当たりで吹き飛ばし" },
    { id: "laser",    name: "軌道レーザー",       tier: "strong", items: ["Radiant Spark", "Iron Bar"], desc: "狙った敵（いなければ 1 位）の頭上から極太レーザー" },
    { id: "boots",    name: "スプリングブーツ",   tier: "weak",   items: ["Leather", "Iron Bar"], desc: "10 秒間超ハイジャンプ" },
    { id: "pistol",   name: "決闘ピストル",       tier: "mid",    items: ["Ammo", "Iron Bar"], desc: "遠距離の敵をスタン＆ノックバック" },
    { id: "coffee",   name: "コーヒー",           tier: "weak",   items: ["Coal", "Iron Bar"], desc: "12 秒間 移動速度＆パワー溜め速度 UP" },
    { id: "freeze",   name: "フリーズボム",       tier: "mid",    items: ["Frost Shard", "Iron Bar"], desc: "投げて着弾範囲の敵を氷漬け" },
    { id: "rdriver",  name: "ロケットドライバー", tier: "strong", items: ["Gold Sword", "Diamond Sword"], desc: "次の 1 打が超飛距離＋着弾爆発" },
    { id: "tornado",  name: "トルネードボム",     tier: "strong", items: ["Cotton", "Iron Bar"], desc: "竜巻で敵とボールを吹き飛ばす" },
    { id: "magnet",   name: "カップマグネット",   tier: "strong", items: ["Iron Fragment", "Iron Bar"], desc: "10 秒間、カップ 3 ブロック以内のボールを自動吸引" },
    { id: "wall",     name: "バリアウォール",     tier: "weak",   items: ["Moonstone", "Iron Bar"], desc: "背後に 3×3 の壁を一時的に出して足止め" },
    { id: "swap",     name: "スワップオーブ",     tier: "strong", items: ["Lunite", "Iron Bar"], desc: "1 位のプレイヤーと位置（ボールごと）を入れ替える" },
    { id: "ghost",    name: "ゴーストマント",     tier: "weak",   items: ["Golem Eye", "Iron Bar"], desc: "6 秒間 透明化＋全妨害無効" },
  ],
  // 順位重み：r = 0（1 位）〜 1（最下位）
  ITEM_TIER_WEIGHT: {
    weak:   (r) => 1.6 - 1.2 * r,
    mid:    (r) => 1.0,
    strong: (r) => 0.15 + 1.7 * r,
  },
  ITEM_FX: {
    ROCKET_SPEED: 34, ROCKET_RANGE: 70, BLAST_R: 4.5,
    THROW_SPEED: 17, THROW_UP: 0.55, THROW_GRAVITY: 18,
    FREEZE_MS: 3000, STUN_PISTOL_MS: 1400, STUN_LASER_MS: 2200,
    JAM_MS: 2500, AIRHORN_R: 8,
    MINE_ARM_MS: 1200, MINE_R: 1.3, MINE_TTL_MS: 90000,
    CART_MS: 8000, CART_SPEED: 2.6, BOOTS_MS: 10000, BOOTS_JUMP: 22,
    COFFEE_MS: 12000, COFFEE_SPEED: 1.6, COFFEE_GAUGE: 0.65,
    LASER_WARN_MS: 1100, LASER_R: 2.5, PISTOL_RANGE: 50,
    TORNADO_MS: 3500, TORNADO_R: 5.5, MAGNET_MS: 10000, MAGNET_R: 3,
    WALL_MS: 8000, GHOST_MS: 6000, RDRIVER_SPEED: 1.32,
  },

  // テーマ（バトルの 6 ステージ）：ブロック候補とサーフェス挙動の上書き
  THEMES: {
    meadow: { name: "草原" },
    desert: { name: "砂漠",
      blocks: { fairway: ["Sandstone", "Smooth Sandstone", "Sand"], rough: ["Red Sand", "Sand"], ob: ["Red Sand", "Sand"],
        tee: ["Smooth Sandstone", "Sandstone", "Sand"], soil: ["Sandstone", "Sand", "Dirt"], trunk: ["Cactus", "Green Concrete", "Green Wool"],
        leaves: ["Cactus", "Green Wool", "Dirt"], bunker: ["Red Sand", "Sand"] } },
    ice: { name: "氷雪", surf: { 2: { roll: 0.45, lin: 0.5 }, 7: { roll: 0.45 }, 3: { roll: 0.7 } },
      blocks: { fairway: ["Snow", "White Wool", "White Concrete"], rough: ["Packed Snow", "White Concrete", "White Wool"],
        ob: ["White Concrete", "White Wool"], tee: ["Ice Bricks", "Ice", "Snow", "White Wool"], green: ["Light Blue Concrete", "Cyan Concrete", "Lime Concrete"],
        bunker: ["Ice", "Light Blue Wool", "Sand"], trunk: ["Pine Log", "Maple Log"], leaves: ["Pine Leaves", "White Wool"] } },
    lava: { name: "溶岩", hazardName: "溶岩",
      blocks: { fairway: ["Gray Concrete", "Stone", "Stone Bricks"], rough: ["Magma", "Dark Red Brick", "Black Concrete", "Stone"], ob: ["Black Concrete", "Stone"],
        tee: ["Stone Bricks", "Stone"], water: ["Lava", "Water"], soil: ["Stone", "Dirt"], bunker: ["Gravel", "Sand"],
        trunk: ["Obsidian", "Stone Bricks"], leaves: ["Red Concrete", "Red Wool"], wall: ["Obsidian", "Stone Bricks"] } },
    sky: { name: "空中島",
      blocks: { rough: ["White Wool", "White Concrete"], ob: ["White Wool", "White Concrete"], soil: ["White Wool", "Dirt"] } },
    neon: { name: "ネオン立体", surf: { 2: { roll: 0.8 } },
      blocks: { fairway: ["Cyan Concrete", "Light Blue Concrete", "Blue Concrete"], rough: ["Black Concrete", "Gray Concrete"],
        ob: ["Black Concrete", "Gray Concrete"], green: ["Lime Concrete", "Lime Wool"], tee: ["Magenta Concrete", "Pink Concrete", "Purple Concrete"],
        bunker: ["Yellow Concrete", "Sand"], soil: ["Black Concrete", "Stone"], wall: ["Purple Concrete", "Magenta Concrete", "Blue Concrete"],
        trunk: ["Magenta Concrete", "Purple Concrete"], leaves: ["Pink Concrete", "Magenta Concrete"] } },
  },

  // ---- 進行 ---------------------------------------------------------
  TURN_DELAY_MS: 1100,          // ボール停止 → 次の人の番までの間
  HOLE_END_DELAY_MS: 4200,
  FINAL_DELAY_MS: 9000,
  LOBBY_COUNTDOWN_MS: 8000,     // 待機部屋でスタートパッドを踏んでから開始までの受付時間
  MAX_OVER_PAR: 5,              // パー+5 打でホールアウト扱い（ギブアップ）
  TURN_TIMEOUT_MS: 60000,       // 複数人プレイ時、無操作なら空振り扱い
  MAX_PLAYERS: 8,
  RESCUE_FALL_Y: 40,            // これより下に落ちたら救出（島から落下対策）

  // ---- 報酬 ---------------------------------------------------------
  COIN_ID: "golfcoin",
  COINS: {
    PER_HOLE: 5, HIO: 100, ALBATROSS: 60, EAGLE: 30, BIRDIE: 15, PAR: 8, BOGEY: 3,
    ROUND_FINISH: 20, WINNER: 25, UNDER_PAR_ROUND: 30,
    SA_NEW_BEST: 15, SA_NEW_BEST_TOTAL: 40, BATTLE_PER_POINT: 2,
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
    trunk:   ["Maple Log", "Pine Log", "Stone Bricks", "Dirt"],
    leaves:  ["Maple Leaves", "Pine Leaves", "Green Wool", "Dirt"],
    wall:    ["Stone Bricks", "Stone", "Dirt"],
    stake:   ["White Concrete", "White Wool", "Stone Bricks", "Dirt"],
    teeMark: ["Red Concrete", "Red Wool", "Stone Bricks", "Dirt"],
    flagBlk: ["Red Concrete", "Red Wool", "Dirt"],
    poleBlk: ["White Concrete", "White Wool", "Stone Bricks", "Dirt"],
    lobby:   ["Block of Quartz", "White Concrete", "Stone Bricks"],
    lobbyEdge:["Block of Gold", "Yellow Concrete", "Stone Bricks"],
    startPad:["Block of Gold", "Yellow Concrete", "Red Concrete", "Dirt"],
    homePad: ["White Concrete", "White Wool", "Stone Bricks", "Dirt"],
    roomNormal:["Lime Concrete", "Lime Wool", "Stone Bricks"],
    roomScore: ["Light Blue Concrete", "Blue Concrete", "Stone Bricks"],
    roomBattle:["Red Concrete", "Red Wool", "Stone Bricks"],
    termNormal:["Block of Emerald", "Lime Concrete", "Block of Gold"],
    termScore: ["Block of Diamond", "Light Blue Concrete", "Block of Gold"],
    termBattle:["Dark Red Brick", "Red Concrete", "Block of Gold"],
    trimNormal:["Green Concrete", "Lime Wool", "Stone Bricks"],
    trimScore: ["Blue Concrete", "Light Blue Concrete", "Stone Bricks"],
    trimBattle:["Dark Red Brick", "Red Wool", "Stone Bricks"],
    // ---- ホーム・待機部屋の装飾 ----
    invisWall: ["Invisible Solid", "Glass"],            // 見えない壁（無ければガラス）
    label:     ["Invisible Solid", "Glass"],            // 名札用メッシュの見た目
    hubFloorA: ["Block of Quartz", "White Concrete", "Stone Bricks"],
    hubFloorB: ["Smooth Stone", "Light Gray Concrete", "Stone"],
    hubBase:   ["Stone Bricks", "Stone", "Dirt"],
    goldTrim:  ["Block of Gold", "Golden Decoration", "Yellow Concrete"],
    pillar:    ["Chiseled Block of Quartz", "Block of Quartz", "White Concrete"],
    lamp:      ["Dim Lamp On", "Block of Gold"],
    path:      ["Red Concrete", "Red Wool"],
    planter:   ["Grass Block", "Green Wool", "Dirt"],
    flowerA:   ["Red Tulip", "Daisy"],
    flowerB:   ["Daisy", "White Tulip", "Red Tulip"],
    putting:   ["Lime Concrete", "Lime Wool", "Grass Block"],
    barrier: ["Glass", "Ice", "Stone Bricks", "Dirt"],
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
    boom: "explosion",
    laser: "laser",
    item: "pickup",
    freeze: "glass",
    horn: "horn",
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

  function surfDef(code, course) {
    if (course && course.surfDef) return course.surfDef(code);
    return CFG.SURFACES[code] || CFG.SURFACES[1];
  }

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

    // ---- カップマグネット（アイテム）：カップ周辺の転がるボールを強く引き寄せる ----
    if (ball.magnet && ball.onGround && ni >= 0) {
      const cp = course.cupPos();
      const dx = nx - cp[0], dz = nz - cp[2];
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d < CFG.ITEM_FX.MAGNET_R && d > 0.05) {
        vel[0] -= dx / d * 9 * dt; vel[2] -= dz / d * 9 * dt;
        const hs = Math.sqrt(vel[0] * vel[0] + vel[2] * vel[2]);
        if (hs > 4) { vel[0] *= 4 / hs; vel[2] *= 4 / hs; }
      }
    }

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
        const sd = surfDef(sNew, course);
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
        const sd = surfDef(sNew, course);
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

  // 外から力を加える（爆発・竜巻など）。止まっているボールも飛ぶ
  function push(ball, v) {
    if (!ball.moving) {
      ball.t = 0; ball.bounces = 0; ball.curve = [0, 0]; ball.club = null; ball.lipCd = 0;
      ball.carry = null; ball.startPos = ball.pos.slice(); ball.maxY = ball.pos[1];
    }
    ball.vel[0] += v[0]; ball.vel[1] += v[1]; ball.vel[2] += v[2];
    if (v[1] > 0.5) { ball.onGround = false; ball.pos[1] += 0.05; }
    ball.moving = true;
  }

  // 落下予測（曲がり・ランダムなし）。{ carry:[x,y,z], rest:[x,y,z], path:[[x,y,z]...], end:'stop'|'water'|'ob'|'cup' }
  function predict(fromPos, dir, opts, course, wind) {
    const b = create(fromPos);
    const o = Object.assign({}, opts, { curveAccel: 0 });
    launch(b, dir, o);
    const path = [b.pos.slice()];
    let carry = null, end = "stop", acc = 0;
    for (let i = 0; i < 700 && b.moving; i++) {
      const evs = advance(b, course, wind, 50);
      acc += 50;
      if (!b.onGround && acc >= 150) { acc = 0; path.push(b.pos.slice()); }
      for (const e of evs) {
        if (e.type === "land" && carry === null) carry = b.pos.slice();
        if (e.type === "water" || e.type === "ob" || e.type === "cup") end = e.type;
      }
    }
    path.push(b.pos.slice());
    return { carry: carry || b.pos.slice(), rest: b.pos.slice(), path, end };
  }

  return { create, launch, step, advance, estimate, shotOpts, simulateDistance, push, predict };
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
  const ents = {}; // eId -> { tag, type, expireAt }

  // name: 名札に出す文字（"" で非表示）
  function create(tag, type, opts, pos, name) {
    if (!A.has("attemptCreateMeshEntity")) return null;
    let id = null;
    try { id = api.attemptCreateMeshEntity(type, opts, name || "", { doPhysics: false }); }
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
  function countTag(tag) { let n = 0; for (const id in ents) if (ents[id].tag === tag) n++; return n; }

  // 寿命付きメッシュ（爆発・レーザー・氷など）：ttlMs 後に必ず deleteEntity される
  function createTemp(tag, type, opts, pos, ttlMs, name) {
    const id = create(tag, type, opts, pos, name);
    if (id !== null) ents[id].expireAt = U.nowMs() + (ttlMs || 1000);
    return id;
  }
  function setTtl(id, ttlMs) { if (id !== null && ents[id]) ents[id].expireAt = U.nowMs() + ttlMs; }
  function exists(id) { return id !== null && id !== undefined && !!ents[id]; }
  // tick ごとに期限切れを削除
  function sweep() {
    const now = U.nowMs();
    for (const id of Object.keys(ents)) {
      const e = ents[id];
      if (e && e.expireAt && e.expireAt <= now) destroy(isNaN(+id) ? id : +id);
    }
  }

  // 管理外の残骸を掃除：ワールドコードの再保存・再起動で MeshMgr の記録が消えても、
  // 前回作った旗・ボール・端末などのメッシュはワールドに残る。ゲーム用の範囲（rects）にある
  // 「プレイヤー以外 & この MeshMgr が知らない」エンティティを deleteEntity する。
  // rects: [[minX,minY,minZ],[maxX,maxY,maxZ]] の配列。戻り値 = 削除数
  function sweepOrphans(rects) {
    if (!A.has("getEntitiesInRect")) return 0;
    const players = {};
    for (const p of A.quiet("getPlayerIds") || []) players[p] = true;
    let n = 0;
    for (const r of rects) {
      const list = A.quiet("getEntitiesInRect", r[0], r[1]) || [];
      for (const id of list) {
        if (players[id] || ents[id]) continue;
        if (A.quiet("getEntityType", id) === "Player") continue;
        let ok = false;
        if (A.has("deleteEntity")) { try { ok = api.deleteEntity(id); } catch (e) { ok = false; } }
        if (!ok && A.has("deleteMeshEntity")) { try { api.deleteMeshEntity(id); } catch (e) { /* 既に消えている */ } }
        n++;
      }
    }
    if (n) Log.info("removed " + n + " orphan entities");
    return n;
  }

  return { create, createTemp, setTtl, exists, sweep, sweepOrphans, move, update, destroy, destroyTag, destroyPrefix, destroyAll, count, countTag };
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

  function explosion(p, r, tag) {
    burst(p, [255, 140, 40], 70, 9);
    burst(p, [255, 230, 120], 40, 5);
    particles({ texture: "pixel_puff_6", pos1: [p[0] - 1, p[1], p[2] - 1], pos2: [p[0] + 1, p[1] + 1.5, p[2] + 1],
      life0: 0.6, life1: 1.2, pow0: 1, pow1: 3, size0: 0.6, size1: 1.1, gravity: [0, 2, 0], count: 25,
      colors: [{ timeFraction: 0, minColor: [90, 90, 90, 1], maxColor: [160, 160, 160, 1] }] });
    // 一瞬だけ光る火球メッシュ（寿命付き）
    const s = Math.max(1, (r || 4) * 0.7);
    MeshMgr.createTemp(tag || "fx", "Box", { width: s, height: s, depth: s, diffuseColor: [1, 0.5, 0.1], emissiveColor: [1, 0.45, 0.05] },
      [p[0], CFG.MESH_ORIGIN_CENTER ? p[1] + s / 2 : p[1], p[2]], 260);
    sound(null, CFG.SFX.boom, 1, U.rand(0.8, 1.1), p, 60);
  }
  function ring(p, rgb, r) {
    for (let k = 0; k < 10; k++) {
      const a = k / 10 * Math.PI * 2;
      const q = [p[0] + Math.cos(a) * r, p[1] + 0.3, p[2] + Math.sin(a) * r];
      particles({ texture: "square_particle", pos1: q, pos2: q, life0: 0.3, life1: 0.6, pow0: 0.3, pow1: 1, size0: 0.2, size1: 0.3,
        gravity: [0, 1, 0], count: 4, blend: 0, colors: [{ timeFraction: 0, minColor: [rgb[0], rgb[1], rgb[2], 1], maxColor: [255, 255, 255, 1] }] });
    }
  }
  function line(a, b, rgb, n) {
    const k = n || 8;
    for (let i = 0; i <= k; i++) {
      const t = i / k;
      const q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      particles({ texture: "glint", pos1: q, pos2: q, life0: 0.15, life1: 0.3, pow0: 0, pow1: 0.1, size0: 0.15, size1: 0.22,
        gravity: [0, 0, 0], count: 1, blend: 0, colors: [{ timeFraction: 0, minColor: [rgb[0], rgb[1], rgb[2], 1], maxColor: [255, 255, 255, 1] }] });
    }
  }
  function dot(p, rgb, life) {
    particles({ texture: "glint", pos1: p, pos2: p, life0: life || 0.4, life1: life || 0.4, pow0: 0, pow1: 0, size0: 0.25, size1: 0.25,
      gravity: [0, 0, 0], count: 1, blend: 0, colors: [{ timeFraction: 0, minColor: [rgb[0], rgb[1], rgb[2], 1], maxColor: [rgb[0], rgb[1], rgb[2], 1] }] });
  }

  return { particles, trail, burst, fireworks, splash, sandPuff, turfPuff, niceShot, sound, explosion, ring, line, dot };
})();

// ----- 06_session.js -----------------------------------------------
// =====================================================================
// 06_session.js  ―  共通セッションエンジン（全モード共通）
//
//  セッション = 1 つのモードの 1 ラウンド。モードごとに専用アリーナを持つので同時進行できる。
//  ・ホール生成（設計図 → Builder）→ フライオーバー紹介 → プレイ → 次ホール → リザルト
//  ・ショット操作（3 段階）
//      ① 1 回目の押下：方向指定モード。マップ（見下ろし）視点 + 落下予測マーカー＆軌道を表示
//                      ←/→ ボタン（またはマウス）で向きを調整、クラブ持ち替えで予測も更新
//      ② 2 回目の押下：方向決定 → パワーゲージ開始（マーカーは現在のパワーでの落下点に追従）
//      ③ 3 回目の押下：パワー決定 → ショット！
//  ・ボール物理の進行、池/OB/カップイン/ギブアップの共通処理
//  モード固有のルールは MODES[mode]（07〜09）が持つ。
// =====================================================================

const Coins = (() => {
  const local = {};
  function init(pid) {
    local[pid] = local[pid] || 0;
    const amt = A.quiet("getCurrencyAmount", pid, CFG.COIN_ID);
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

const MODES = {}; // 07_mode_normal / 08_mode_score / 09_mode_battle が登録する

const Core = (() => {
  const sessions = {};   // mode -> session
  const byPlayer = {};   // pid -> session
  const builders = {};   // mode -> アリーナ専用 Builder（セッションをまたいで使い回す：片付けの続きと前回範囲を覚えておく）
  function builderOf(mode) { if (!builders[mode]) builders[mode] = makeBuilder(CFG.ARENAS[mode]); return builders[mode]; }
  let seq = 0;

  const clubBySlot = (slot) => { for (const c of CFG.CLUBS) if (c.slot === slot) return c; return null; };
  const clubById = (id) => { for (const c of CFG.CLUBS) if (c.id === id) return c; return CFG.CLUBS[1]; };
  const pname = (pid) => { const n = A.quiet("getEntityName", pid); return n ? String(n) : "Player"; };
  const tag = (s, name) => "s" + s.id + ":" + name;

  function sessionOf(pid) { return byPlayer[pid] || null; }
  function get(mode) { return sessions[mode] || null; }
  function all() { return Object.keys(sessions).map((k) => sessions[k]); }

  // ---------------- クラブ配布 ----------------
  function giveClubs(pid) {
    for (const c of CFG.CLUBS) {
      A.call("setItemSlot", pid, c.slot, Items.pick(c.items), 1, {
        customDisplayName: (c.slot + 1) + ". " + c.name, customDescription: c.desc,
      });
    }
  }
  function clearExtraSlots(pid) { for (let k = 4; k <= 9; k++) A.quiet("setItemSlot", pid, k, "Air"); }

  // メッシュの原点が中心か底面かの差を吸収
  function meshY(centerY, height) { return CFG.MESH_ORIGIN_CENTER ? centerY : centerY - height / 2; }

  // ---------------- 開始・終了 ----------------
  function start(mode, pids, opts) {
    if (sessions[mode]) return null;
    const rules = MODES[mode];
    const s = {
      id: ++seq, mode, rules, arena: CFG.ARENAS[mode], builder: builderOf(mode),
      holes: rules.holes(opts || {}), holeIdx: 0, grid: null, course: null,
      phase: "idle", phaseAt: 0, P: {}, order: pids.slice(), turn: null,
      wind: [0, 0], windSpeed: 0, viewer: null, flagBlocks: [], buildMinEnd: 0, buildProgress: 0,
      data: {}, opts: opts || {}, result: null,
    };
    if (!s.holes.length) return null;
    sessions[mode] = s;
    for (const pid of pids) {
      byPlayer[pid] = s;
      s.P[pid] = {
        pid, name: pname(pid), strokes: 0, scores: [], holed: false, ball: BallPhysics.create([0, 0, 0]),
        meshId: null, lastShotPos: null, shot: { state: "idle" }, coinsEarned: 0, lastScore: 0,
        selectedSlot: 0, fx: {}, items: [], points: 0,
      };
      giveClubs(pid);
      clearExtraSlots(pid);
      Coins.init(pid);
    }
    if (rules.onStart) rules.onStart(s);
    startHole(s, 0);
    return s;
  }

  function end(s, silent) {
    if (sessions[s.mode] !== s) return;
    Timers.cancelGroup(tag(s, "turn"));
    Timers.cancelGroup(tag(s, "hole"));
    removeViewer(s);
    clearHoleObjects(s);
    s.builder.clear(); // コース（旗・木・地面）を片付けて、マップに何も残さない
    MeshMgr.destroyPrefix("s" + s.id + ":");
    if (s.rules.onEnd) guard("rules.onEnd", () => s.rules.onEnd(s));
    delete sessions[s.mode];
    const ids = A.quiet("getPlayerIds") || [];
    for (const pid of Object.keys(s.P)) {
      delete byPlayer[pid];
      if (ids.indexOf(pid) >= 0) {
        resetPlayerView(pid);
        clearExtraSlots(pid);
        Hub.sendToRoom(pid, s.mode);
      }
    }
    s.phase = "ended";
    if (!silent) UI.broadcastIn(Object.keys(s.P).filter((p) => ids.indexOf(p) >= 0), s.rules.title + " 終了。待機部屋に戻りました", "#aaddff");
  }

  function resetPlayerView(pid) {
    A.quiet("setClientOption", pid, "gameCamera", { mode: "default" });
    A.quiet("clearDirectionArrow", pid, null);
    A.quiet("setClientOption", pid, "groundArrowPath", null);
    UI.clearGauge(pid);
  }

  function clearHoleObjects(s) {
    MeshMgr.destroyTag(tag(s, "hole"));
    MeshMgr.destroyPrefix(tag(s, "ball:"));
    MeshMgr.destroyPrefix(tag(s, "aim:"));
    MeshMgr.destroyPrefix(tag(s, "fx"));
    Timers.cancelGroup(tag(s, "fx"));
    for (const b of s.flagBlocks) A.quiet("setBlock", b[0], b[1], b[2], "Air");
    s.flagBlocks = [];
    for (const pid in s.P) { s.P[pid].meshId = null; s.P[pid].shot = { state: "idle" }; }
    if (s.rules.onClearHole) guard("rules.onClearHole", () => s.rules.onClearHole(s));
  }

  // ---------------- ホール開始（設計図 → 生成） ----------------
  function startHole(s, i) {
    Timers.cancelGroup(tag(s, "turn"));
    clearHoleObjects(s);
    s.holeIdx = i;
    const design = s.holes[i];
    let grid = null;
    try { grid = CourseGen.compile(design); } catch (e) { Log.err("compile " + design.id, e); }
    if (!grid) {
      if (i + 1 < s.holes.length) return startHole(s, i + 1);
      return s.rules.finish(s);
    }
    s.grid = grid;
    s.course = Course(grid, s.arena);
    const ws = U.round1(U.rand(grid.wind[0], grid.wind[1]));
    const wa = Math.random() * Math.PI * 2;
    s.windSpeed = ws;
    s.wind = [Math.cos(wa) * ws, Math.sin(wa) * ws];
    const tee = s.course.teePos();
    for (const pid of s.order) {
      const pl = s.P[pid];
      pl.strokes = 0; pl.holed = false; pl.finishOrder = 0; pl.shot = { state: "idle" };
      pl.ball = BallPhysics.create([tee[0], tee[1] + CFG.PHYS.BALL_R, tee[2]]);
      pl.lastShotPos = pl.ball.pos.slice();
    }
    s.turn = null;
    s.builder.start(grid);
    s.phase = "build"; s.phaseAt = U.nowMs();
    s.buildMinEnd = U.nowMs() + 1200;
    const c = s.course.center();
    placeViewer(s, c[0], c[2]);
    for (const pid of s.order) UI.big(pid, "HOLE " + (i + 1) + " を生成中…", 1600, "#ffffff");
  }

  // 見学台（ガラス 3x3）：生成中にプレイヤーを置いてチャンクをロードさせる
  function placeViewer(s, x, z) {
    removeViewer(s);
    const y = BuilderStatic.clearTop() + 4;
    const bx = Math.floor(x), bz = Math.floor(z);
    const blk = Blocks.get("viewer");
    const cells = [];
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
      A.call("setBlock", bx + dx, y, bz + dz, blk);
      cells.push([bx + dx, y, bz + dz]);
    }
    s.viewer = { x: bx, y, z: bz, cells, movedAt: U.nowMs() };
    for (const pid of s.order) A.call("setPosition", pid, bx + 0.5, y + 1.1, bz + 0.5);
  }
  function removeViewer(s) {
    if (!s.viewer) return;
    for (const c of s.viewer.cells) A.quiet("setBlock", c[0], c[1], c[2], "Air");
    s.viewer = null;
  }

  function buildTick(s) {
    const res = s.builder.step(CFG.BUILD_BUDGET_PER_TICK);
    if (!res.done) {
      if (res.needViewerAt && s.viewer && U.nowMs() - s.viewer.movedAt > CFG.BUILD_RETRY_MS) placeViewer(s, res.needViewerAt[0], res.needViewerAt[1]);
      s.buildProgress = res.progress;
      return;
    }
    s.buildProgress = 1;
    if (U.nowMs() < s.buildMinEnd) return;
    onHoleBuilt(s);
  }

  function dirTo(a, b) {
    const dx = b[0] - a[0], dz = b[2] - a[2];
    const l = Math.sqrt(dx * dx + dz * dz) || 1;
    return [dx / l, dz / l];
  }

  function onHoleBuilt(s) {
    removeViewer(s);
    const course = s.course;
    const cup = course.cupPos();
    // 旗：白いポール + 赤い旗（メッシュ）。失敗したらブロックで代用
    const pole = MeshMgr.create(tag(s, "hole"), "Box", { width: 0.07, height: 2.6, depth: 0.07, diffuseColor: [1, 1, 1], emissiveColor: [0.5, 0.5, 0.5] },
      [cup[0], meshY(cup[1] + 1.3, 2.6), cup[2]]);
    const flag = MeshMgr.create(tag(s, "hole"), "Box", { width: 0.85, height: 0.55, depth: 0.04, diffuseColor: [1, 0.08, 0.08], emissiveColor: [0.75, 0, 0] },
      [cup[0] + 0.46, meshY(cup[1] + 2.28, 0.55), cup[2]]);
    if (pole === null || flag === null) {
      if (pole !== null) MeshMgr.destroy(pole);
      if (flag !== null) MeshMgr.destroy(flag);
      const fx = Math.floor(cup[0]) + 1, fz = Math.floor(cup[2]), fy = Math.floor(cup[1]);
      A.call("setBlock", fx, fy, fz, Blocks.get("poleBlk"));
      A.call("setBlock", fx, fy + 1, fz, Blocks.get("poleBlk"));
      A.call("setBlock", fx, fy + 2, fz, Blocks.get("flagBlk"));
      s.flagBlocks = [[fx, fy, fz], [fx, fy + 1, fz], [fx, fy + 2, fz]];
    }
    for (const pid of s.order) spawnBallMesh(s, pid);
    const tee = course.teePos();
    const dir = dirTo(tee, cup);
    const d = s.holes[s.holeIdx];
    const distY = U.yards(U.hyp2(cup[0] - tee[0], cup[2] - tee[2]));
    const themeName = course.theme.name ? "［" + course.theme.name + "］" : "";
    s.order.forEach((pid, k) => {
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
      UI.big(pid, "HOLE " + (s.holeIdx + 1) + "  PAR " + d.par, CFG.HOLE_INTRO_MS, "#ffffff");
      UI.msg(pid, "⛳ " + themeName + "HOLE " + (s.holeIdx + 1) + "「" + d.name + "」 PAR " + d.par + " / " + distY + "y / 風 " + s.windSpeed + "m/s ― " + (d.desc || ""), "#ffffff");
    });
    if (s.rules.onHoleBuilt) s.rules.onHoleBuilt(s);
    s.phase = "intro"; s.phaseAt = U.nowMs();
    const sid = s.id;
    Timers.after(CFG.HOLE_INTRO_MS + 150, () => {
      if (sessions[s.mode] !== s || s.id !== sid || s.phase !== "intro") return;
      for (const pid of s.order) A.quiet("setClientOption", pid, "gameCamera", { mode: "default", blendInMs: 500 });
      s.phase = "play"; s.phaseAt = U.nowMs();
      s.rules.onPlay(s);
    }, tag(s, "hole"));
  }

  // ---------------- ボール ----------------
  function ballMeshPos(pl) { const p = pl.ball.pos; return [p[0], meshY(p[1], 0.2), p[2]]; }
  function spawnBallMesh(s, pid) {
    const pl = s.P[pid];
    if (!pl) return;
    MeshMgr.destroyTag(tag(s, "ball:" + pid));
    pl.meshId = MeshMgr.create(tag(s, "ball:" + pid), "Box", {
      width: 0.2, height: 0.2, depth: 0.2, diffuseColor: [1, 1, 1], emissiveColor: [1, 1, 1],
    }, ballMeshPos(pl), s.order.length > 1 ? pl.name : "");
  }
  function syncBallMesh(s, pl) { if (pl.meshId !== null) MeshMgr.move(pl.meshId, ballMeshPos(pl)); }

  function distToCup(s, pl) {
    const c = s.course.cupPos();
    return U.hyp2(c[0] - pl.ball.pos[0], c[2] - pl.ball.pos[2]);
  }
  function lieOf(s, pl) {
    const i = s.course.idx(pl.ball.pos[0], pl.ball.pos[2]);
    return s.course.surf(i) || SURF.ROUGH;
  }
  function suggestClub(s, pl) {
    const lie = lieOf(s, pl);
    const d = distToCup(s, pl);
    if (lie === SURF.GREEN) return clubById("putter");
    if (lie === SURF.BUNKER) return clubById("wedge");
    if (d <= 6 && lie === SURF.FAIRWAY) return clubById("putter");
    if (d <= BallPhysics.estimate(clubById("wedge"), 1).total * 1.05) return clubById("wedge");
    if (d <= BallPhysics.estimate(clubById("iron"), 1).total * 1.05 || lie === SURF.ROUGH) return clubById("iron");
    return clubById("driver");
  }

  // ボールの後ろへ移動してカップを向く（ターン制モード用）
  function teleportBehindBall(s, pid) {
    const pl = s.P[pid];
    const cup = s.course.cupPos();
    const dir = dirTo(pl.ball.pos, cup);
    const px = pl.ball.pos[0] - dir[0] * 1.6, pz = pl.ball.pos[2] - dir[1] * 1.6;
    const py = Math.max(s.course.standY(px, pz), pl.ball.pos[1] - CFG.PHYS.BALL_R) + 0.05;
    A.call("setPosition", pid, px, py, pz);
    A.quiet("setCameraDirection", pid, [dir[0], -0.32, dir[1]]);
    const club = suggestClub(s, pl);
    A.quiet("setSelectedInventorySlotI", pid, club.slot);
    pl.selectedSlot = club.slot;
    showCupGuides(s, pid);
  }
  function showCupGuides(s, pid) {
    const pl = s.P[pid];
    const cup = s.course.cupPos();
    A.quiet("setDirectionArrow", pid, "cup", [cup[0], cup[1] + 0.5, cup[2]], "カップ", true, { color: "#ff5555" });
    if (lieOf(s, pl) === SURF.GREEN) A.quiet("setClientOption", pid, "groundArrowPath", { target: [cup[0], cup[1], cup[2]], colour: "#ffffff" });
    else A.quiet("setClientOption", pid, "groundArrowPath", null);
  }

  function currentSlot(pid) {
    const s = A.quiet("getSelectedInventorySlotI", pid);
    if (typeof s === "number") return s;
    const ss = byPlayer[pid];
    return ss && ss.P[pid] ? ss.P[pid].selectedSlot : 0;
  }

  // ---------------- ショット操作（方向 → パワー → ショット） ----------------
  function facingDir(pid) {
    const fi = A.quiet("getPlayerFacingInfo", pid);
    if (fi && fi.dir) {
      const l = U.hyp2(fi.dir[0], fi.dir[2]);
      if (l > 0.05) return [fi.dir[0] / l, fi.dir[2] / l];
    }
    return null;
  }
  function rotate(dir, deg) {
    const a = deg * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a);
    // 右方向 = (dz, -dx)（+z 前方で右が +x の座標系）
    return [dir[0] * c + dir[1] * sn, dir[1] * c - dir[0] * sn];
  }
  const heading = (dir) => Math.atan2(dir[0], dir[1]) * 180 / Math.PI;

  function press(s, pid) {
    const pl = s.P[pid];
    if (!pl || s.phase !== "play") return;
    if (s.rules.onPressItem && s.rules.onPressItem(s, pl)) return; // アイテムスロット選択中ならアイテム使用
    if (pl.ball.moving || pl.holed) return;
    const st = pl.shot.state;
    if (st === "idle") {
      const ok = s.rules.canShoot(s, pl);
      if (ok !== true) { UI.flyingThrottled(pid, ok || "今は打てません"); return; }
      enterAim(s, pl);
    } else if (st === "aim") {
      enterPower(s, pl);
    } else if (st === "power") {
      const g = gaugeValue(pl);
      fire(s, pl, g.value, g.rising);
    }
  }

  function shotClub(pid, pl, s) { return clubBySlot(currentSlot(pid)) || suggestClub(s, pl); }

  function enterAim(s, pl) {
    const pid = pl.pid;
    const club = shotClub(pid, pl, s);
    const dir = facingDir(pid) || dirTo(pl.ball.pos, s.course.cupPos());
    MeshMgr.destroyTag(tag(s, "aim:" + pid));
    const markerOpts = { width: 1.1, height: 0.12, depth: 1.1, diffuseColor: [1, 0.85, 0.1], emissiveColor: [1, 0.8, 0] };
    const marker = MeshMgr.create(tag(s, "aim:" + pid), "Box", markerOpts, pl.ball.pos);
    const restMarker = MeshMgr.create(tag(s, "aim:" + pid), "Box", { width: 0.5, height: 0.1, depth: 0.5, diffuseColor: [1, 0.2, 0.2], emissiveColor: [1, 0.1, 0.1] }, pl.ball.pos);
    pl.shot = { state: "aim", club, dir, rot: 0, yaw: facingDir(pid), pred: null, predAt: 0, dotAt: 0, camAt: 0, camHeading: null, marker, restMarker, dirty: true };
    updatePrediction(s, pl, 1);
    updateMapCamera(s, pl, true);
    Fx.sound(pid, CFG.SFX.turn, 0.4, 1.4);
    UI.msg(pid, "🎯 方向指定：←/→ ボタン（またはマウス）で向き調整・1〜4 でクラブ変更 → もう一度押してパワーへ（X でキャンセル）", "#ffffaa");
  }

  function enterPower(s, pl) {
    const pid = pl.pid;
    const sh = pl.shot;
    const ok = s.rules.canShoot(s, pl); // 方向指定中に離れた・スタンした等
    if (ok !== true) { cancelShot(s, pl, ok || "今は打てません"); return; }
    const club = shotClub(pid, pl, s);
    sh.club = club;
    sh.state = "power";
    sh.start = U.nowMs();
    sh.gaugeMs = club.gaugeMs * (s.rules.gaugeMul ? s.rules.gaugeMul(s, pl) : 1);
    sh.predAt = 0;
    // 打つ方向を後ろから見るカメラ
    const b = pl.ball.pos, d = sh.dir;
    const look = sh.pred ? sh.pred.carry : [b[0] + d[0] * 20, b[1], b[2] + d[1] * 20];
    A.quiet("setClientOption", pid, "gameCamera", {
      mode: "fixed", position: [b[0] - d[0] * 5, b[1] + 2.6, b[2] - d[1] * 5], lookAt: [look[0], look[1], look[2]], blendInMs: 350,
    });
    Fx.sound(pid, CFG.SFX.turn, 0.4, 1.7);
  }

  function cancelShot(s, pl, msg) {
    if (pl.shot.state === "idle") return;
    MeshMgr.destroyTag(tag(s, "aim:" + pl.pid));
    pl.shot = { state: "idle" };
    UI.clearGauge(pl.pid);
    A.quiet("setClientOption", pl.pid, "gameCamera", { mode: "default", blendInMs: 300 });
    if (msg) UI.flying(pl.pid, msg);
  }

  // ゲージ：0→1→0 を往復。at 未指定（決定時）はラグ補正込み
  function gaugeValue(pl, at) {
    const sh = pl.shot;
    const t = Math.max(0, ((at || U.nowMs()) - sh.start - (at ? 0 : CFG.GAUGE.LAG_COMP_MS)) / sh.gaugeMs);
    const u = t % 2;
    return { value: u <= 1 ? u : 2 - u, rising: u <= 1 };
  }

  function lieMul(s, pl, club) {
    const lieDef = s.course.surfDef(lieOf(s, pl)).lie;
    return club.putter ? 1 : (club.id === "wedge" ? lieDef.wedgePower : lieDef.power);
  }

  function shotOptsFor(s, pl, club, gaugeVal) {
    const power = U.clamp(Math.pow(gaugeVal, club.gaugeCurve || 1), 0.02, 1);
    let opts = BallPhysics.shotOpts(club, power, lieMul(s, pl, club), 0);
    if (s.rules.modifyShot) opts = s.rules.modifyShot(s, pl, opts, true) || opts;
    return opts;
  }

  function updatePrediction(s, pl, gaugeVal) {
    const sh = pl.shot;
    const opts = shotOptsFor(s, pl, sh.club, gaugeVal);
    sh.pred = BallPhysics.predict(pl.ball.pos, sh.dir, opts, s.course, s.wind);
    sh.predAt = U.nowMs();
    const c = sh.pred.carry, r = sh.pred.rest;
    MeshMgr.move(sh.marker, [c[0], meshY(c[1] + 0.06, 0.12), c[2]]);
    MeshMgr.move(sh.restMarker, [r[0], meshY(r[1] + 0.05, 0.1), r[2]]);
  }

  function updateMapCamera(s, pl, force) {
    const sh = pl.shot;
    const hd = heading(sh.dir);
    if (!force && sh.camHeading !== null && Math.abs(hd - sh.camHeading) < 2 && U.nowMs() - sh.camAt < 1000) return;
    if (!force && U.nowMs() - sh.camAt < 180) return;
    sh.camAt = U.nowMs(); sh.camHeading = hd;
    const b = pl.ball.pos, cup = s.course.cupPos();
    const targets = [[b[0], b[1], b[2]], [cup[0], cup[1], cup[2]]];
    if (sh.pred) { targets.push(sh.pred.carry.slice()); targets.push(sh.pred.rest.slice()); }
    A.quiet("setClientOption", pl.pid, "gameCamera", {
      mode: "frame", targets, viewElevation: CFG.AIM.MAP_ELEVATION, viewHeading: hd,
      padding: 4, closestDistance: 14, furthestDistance: 160, blendInMs: force ? 350 : 150,
    });
  }

  function aimTick(s, pl, ms) {
    const sh = pl.shot;
    let changed = false;
    if (sh.rot) { sh.dir = rotate(sh.dir, sh.rot * CFG.AIM.ROT_DEG_PER_SEC * ms / 1000); changed = true; }
    if (CFG.AIM.MOUSE_FOLLOW) {
      const f = facingDir(pl.pid);
      if (f && sh.yaw) {
        const delta = (heading(f) - heading(sh.yaw) + 540) % 360 - 180;
        if (Math.abs(delta) > 0.4) { sh.dir = rotate(sh.dir, delta); changed = true; }
      }
      if (f) sh.yaw = f;
    }
    const club = shotClub(pl.pid, pl, s);
    if (club.id !== sh.club.id) { sh.club = club; changed = true; }
    const now = U.nowMs();
    if ((changed || sh.dirty) && now - sh.predAt >= CFG.AIM.PREDICT_INTERVAL_MS) { sh.dirty = false; updatePrediction(s, pl, 1); updateMapCamera(s, pl, false); }
    else if (changed) sh.dirty = true;
    if (sh.pred && now - sh.dotAt >= CFG.AIM.PATH_DOT_INTERVAL_MS) {
      sh.dotAt = now;
      const p = sh.pred.path;
      const step = Math.max(1, Math.ceil(p.length / 14));
      for (let k = 0; k < p.length; k += step) Fx.dot(p[k], [255, 240, 120], 0.45);
    }
  }

  function powerTick(s, pl) {
    const sh = pl.shot;
    const club = shotClub(pl.pid, pl, s);
    if (club.id !== sh.club.id) { // パワー中に持ち替え → 方向指定に戻る
      sh.state = "aim"; sh.club = club; sh.dirty = true; UI.clearGauge(pl.pid); updateMapCamera(s, pl, true);
      UI.flying(pl.pid, "クラブ変更：方向指定に戻ります");
      return;
    }
    const g = gaugeValue(pl, U.nowMs());
    const opts = shotOptsFor(s, pl, club, g.value);
    const est = BallPhysics.estimate(club, Math.pow(g.value, club.gaugeCurve || 1)).total * Math.pow(opts.speed / Math.max(0.01, club.vmax * Math.sqrt(U.clamp(Math.pow(g.value, club.gaugeCurve || 1), 0.02, 1))), 2);
    UI.gauge(pl.pid, g.value, g.rising, club, U.yards(est));
    if (U.nowMs() - sh.predAt >= CFG.AIM.PREDICT_INTERVAL_MS) updatePrediction(s, pl, g.value);
  }

  function fire(s, pl, gaugeVal, rising) {
    const pid = pl.pid;
    const sh = pl.shot;
    const club = sh.club;
    const dir0 = sh.dir;
    MeshMgr.destroyTag(tag(s, "aim:" + pid));
    pl.shot = { state: "idle" };
    UI.clearGauge(pid);
    gaugeVal = U.clamp(gaugeVal, 0, 1);
    const power = U.clamp(Math.pow(gaugeVal, club.gaugeCurve || 1), 0.02, 1);
    const lie = lieOf(s, pl);
    const lieDef = s.course.surfDef(lie).lie;
    let powerMul = lieMul(s, pl, club);
    const G = CFG.GAUGE;
    const just = !club.putter && rising && gaugeVal >= G.JUST_LO && gaugeVal <= G.JUST_HI;
    if (just) powerMul *= G.JUST_BONUS;
    let dir = dir0, angleErr = 0, curve = 0;
    if (club.putter) angleErr = rising ? 0 : U.randn() * 0.035;
    else if (!just) {
      const disp = lieDef.disp * Math.pow(power, 1.3) * (rising ? 1 : G.FALLING_DISP);
      curve = U.randn() * disp * club.curveMax;
      angleErr = U.randn() * disp * 0.035;
    }
    if (angleErr) dir = rotate(dir, angleErr * 180 / Math.PI);
    pl.lastShotPos = pl.ball.pos.slice();
    pl.strokes++;
    let opts = BallPhysics.shotOpts(club, power, powerMul, curve);
    if (s.rules.modifyShot) opts = s.rules.modifyShot(s, pl, opts, false) || opts;
    BallPhysics.launch(pl.ball, dir, opts);
    pl.ball.blasted = false;
    pl.lastShot = { club, power, just, curve, start: pl.lastShotPos.slice(), lie, special: opts.special || null };
    const p = pl.lastShotPos;
    if (lie === SURF.BUNKER) Fx.sandPuff(p); else if (!club.putter) Fx.turfPuff(p);
    Fx.sound(null, club.putter ? CFG.SFX.putt : CFG.SFX.shot, club.putter ? 0.6 : 1, club.putter ? 1.4 : U.rand(0.9, 1.1), p, 50);
    if (just) {
      Fx.niceShot(p);
      Fx.sound(pid, CFG.SFX.nice, 0.8, 1.2);
      for (const id of s.order) UI.big(id, id === pid ? "ナイスショット！" : pl.name + " ナイスショット！", 1400, "#ffd84a");
      A.quiet("shakePlayerCamera", pid, 0.25, 200);
    } else if (!club.putter && Math.abs(curve) > club.curveMax * 0.45) {
      UI.flying(pid, curve > 0 ? "フック！（左へ曲がる）" : "スライス！（右へ曲がる）");
    }
    if (!club.putter && pl.meshId !== null) {
      A.quiet("setClientOption", pid, "gameCamera", {
        mode: "follow", target: pl.meshId, offset: [-dir[0] * 6.5, 2.8, -dir[1] * 6.5], avoidTerrain: true, blendInMs: 250,
      });
    } else A.quiet("setClientOption", pid, "gameCamera", { mode: "default", blendInMs: 300 });
    A.quiet("clearDirectionArrow", pid, "cup");
    A.quiet("setClientOption", pid, "groundArrowPath", null);
    if (s.rules.onShot) s.rules.onShot(s, pl);
  }

  // ---------------- ボール進行 ----------------
  function ballTick(s, pl, ms) {
    const ball = pl.ball;
    ball.magnet = !!(s.rules.ballMagnet && s.rules.ballMagnet(s, pl));
    const evs = BallPhysics.advance(ball, s.course, s.wind, ms);
    syncBallMesh(s, pl);
    if (!ball.onGround && ball.moving) Fx.trail(ball.pos);
    for (const ev of evs) {
      if (ev.type === "land" && ev.first) {
        if (ev.surf === SURF.BUNKER) Fx.sandPuff(ball.pos);
        else if (ev.impact > 6) Fx.turfPuff(ball.pos);
        if (!ball.blasted && pl.lastShot && !pl.lastShot.club.putter && ball.carry !== null && ball.bounces <= 1) UI.flying(pl.pid, "キャリー " + U.yards(ball.carry) + "y", 900);
        if (s.rules.onLand) s.rules.onLand(s, pl, ev);
      } else if (ev.type === "wall") {
        Fx.sound(null, CFG.SFX.land, 0.5, 0.8, ball.pos, 30);
      } else if (ev.type === "leaf") {
        UI.flying(pl.pid, "木に当たった！");
      } else if (ev.type === "lip") {
        for (const id of s.order) UI.flying(id, "カップに蹴られた！");
      } else if (ev.type === "stop" || ev.type === "water" || ev.type === "ob" || ev.type === "cup") {
        if (ball.blasted && ev.type !== "cup") resolveBlast(s, pl, ev);
        else resolveShot(s, pl, ev);
        return;
      }
    }
  }

  // アイテムで飛ばされたボール：池・OB なら罰なしで元の位置へ
  function resolveBlast(s, pl, ev) {
    pl.ball.blasted = false;
    if (ev.type === "water" || ev.type === "ob") {
      if (ev.type === "water") Fx.splash(pl.ball.pos);
      const back = pl.ball.preBlastPos || pl.lastShotPos;
      pl.ball = BallPhysics.create(back);
      syncBallMesh(s, pl);
      UI.flying(pl.pid, "ボールが吹き飛ばされたので元の位置へ戻しました");
    } else {
      UI.flying(pl.pid, "ボールが吹き飛ばされた！");
    }
    if (s.rules.onBallMoved) s.rules.onBallMoved(s, pl);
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

  function resolveShot(s, pl, ev) {
    const pid = pl.pid;
    const sid = s.id;
    const alive = () => sessions[s.mode] === s && s.id === sid;
    Timers.after(900, () => { if (alive() && pl.shot.state === "idle") A.quiet("setClientOption", pid, "gameCamera", { mode: "default", blendInMs: 450 }); }, tag(s, "turn"));
    const par = s.holes[s.holeIdx].par;
    if (ev.type === "water" || ev.type === "ob") {
      if (ev.type === "water") { Fx.splash(pl.ball.pos); Fx.sound(null, CFG.SFX.splash, 0.8, 1, pl.ball.pos, 50); }
      pl.strokes++;
      const label = ev.type === "water" ? s.course.hazardName() + "ポチャ！" : "OB！";
      for (const id of s.order) UI.big(id, (id === pid ? "" : pl.name + " ") + label, 1500, "#66aaff");
      UI.msg(pid, label + " 1 打罰。直前の位置から打ち直し（次は " + (pl.strokes + 1) + " 打目）", "#88bbff");
      const back = pl.lastShotPos;
      s.rules.onShotEnd(s, pl, "penalty-pending");
      Timers.after(700, () => {
        if (!alive()) return;
        pl.ball = BallPhysics.create(back);
        syncBallMesh(s, pl);
        if (!checkGiveUp(s, pl)) s.rules.onShotEnd(s, pl, "penalty");
      }, tag(s, "turn"));
      return;
    }
    if (ev.type === "cup") {
      syncBallMesh(s, pl);
      holeOut(s, pl, pl.strokes, ev.dunk);
      return;
    }
    syncBallMesh(s, pl);
    if (checkGiveUp(s, pl)) return;
    const lie = lieOf(s, pl);
    const left = U.yards(distToCup(s, pl));
    const moved = pl.lastShot ? U.yards(U.hyp2(pl.ball.pos[0] - pl.lastShot.start[0], pl.ball.pos[2] - pl.lastShot.start[2])) : 0;
    UI.msg(pid, "● " + moved + "y 飛んで " + CFG.SURFACES[lie].name + " へ。残り " + left + "y", "#dddddd");
    if (lie === SURF.BUNKER) UI.flying(pid, "バンカー… ウェッジで脱出！");
    s.rules.onShotEnd(s, pl, "stop");
  }

  function holeOut(s, pl, strokes, dunk) {
    const pid = pl.pid;
    const par = s.holes[s.holeIdx].par;
    pl.holed = true;
    pl.lastScore = strokes;
    pl.scores[s.holeIdx] = strokes;
    const lab = scoreLabel(strokes, par);
    const cup = s.course.cupPos();
    Fx.fireworks(cup, strokes <= par - 1 ? 9 : 6);
    Fx.sound(null, CFG.SFX.fanfare, 1, strokes < par ? 1.2 : 1, cup, 80);
    for (const id of s.order) UI.big(id, (id === pid ? "カップイン！ " : pl.name + " ") + lab.t, 2200, lab.c);
    UI.broadcastIn(s.order, "🏆 " + pl.name + " が " + strokes + " 打でカップイン（" + lab.t + "）" + (dunk ? " ダイレクトイン！" : ""), lab.c);
    const coin = CFG.COINS.PER_HOLE + lab.coin;
    Coins.add(pid, coin); pl.coinsEarned += coin;
    UI.flying(pid, "+" + coin + " コイン", 1500);
    cancelShot(s, pl);
    A.quiet("clearDirectionArrow", pid, null);
    const sid = s.id;
    Timers.after(1400, () => { if (s.id === sid && sessions[s.mode] === s) { MeshMgr.destroyTag(tag(s, "ball:" + pid)); pl.meshId = null; } }, tag(s, "turn"));
    s.rules.onShotEnd(s, pl, "cup", { dunk });
  }

  // 打数上限（パー + MAX_OVER_PAR）に達したらホールアウト扱い
  function checkGiveUp(s, pl) {
    const par = s.holes[s.holeIdx].par;
    const cap = par + CFG.MAX_OVER_PAR;
    if (pl.holed || pl.strokes < cap) return false;
    pl.holed = true;
    pl.gaveUp = true;
    pl.lastScore = cap;
    pl.scores[s.holeIdx] = cap;
    UI.broadcastIn(s.order, "😵 " + pl.name + " はギブアップ（" + cap + " 打扱い）", "#bbbbbb");
    Coins.add(pl.pid, CFG.COINS.PER_HOLE); pl.coinsEarned += CFG.COINS.PER_HOLE;
    MeshMgr.destroyTag(tag(s, "ball:" + pl.pid)); pl.meshId = null;
    cancelShot(s, pl);
    s.rules.onShotEnd(s, pl, "giveup");
    return true;
  }

  function totalStrokes(pl) { let t = 0; for (let i = 0; i < pl.scores.length; i++) t += pl.scores[i] || 0; return t; }
  function totalToPar(s, pl) {
    let t = 0;
    for (let i = 0; i < pl.scores.length; i++) if (pl.scores[i]) t += pl.scores[i] - s.holes[i].par;
    return t;
  }

  // 次のホール or リザルト
  function nextHoleOrFinish(s) {
    const sid = s.id;
    Timers.after(CFG.HOLE_END_DELAY_MS, () => {
      if (sessions[s.mode] !== s || s.id !== sid) return;
      if (s.holeIdx + 1 < s.holes.length) startHole(s, s.holeIdx + 1);
      else s.rules.finish(s);
    }, tag(s, "hole"));
  }

  // ---------------- 入力 ----------------
  const lastAlt = {};
  function onAltAction(pid) {
    const now = U.nowMs();
    const prev = lastAlt[pid] || 0;
    lastAlt[pid] = now;
    if (now - prev < CFG.GAUGE.PRESS_GAP_MS) return; // 長押しリピートは無視
    const s = byPlayer[pid];
    if (s) press(s, pid);
  }
  function onButton(pid, id, down) {
    const s = byPlayer[pid];
    if (!s) return;
    const pl = s.P[pid];
    if (!pl) return;
    if (id === "aim_left" || id === "aim_right") {
      const sgn = id === "aim_left" ? -1 : 1;
      if (down) {
        if (pl.shot.state === "aim") { pl.shot.dir = rotate(pl.shot.dir, sgn * CFG.AIM.TAP_DEG); pl.shot.rot = sgn; pl.shot.dirty = true; }
      } else if (pl.shot.state === "aim" && pl.shot.rot === sgn) pl.shot.rot = 0;
      return;
    }
    if (!down) return;
    if (id === "aim_cancel") { cancelShot(s, pl, "ショットをキャンセル"); if (s.rules.onCancel) s.rules.onCancel(s, pl); return; }
    if (id === "retry" && s.rules.onRetry) { s.rules.onRetry(s, pl); return; }
  }
  function onSelectSlot(pid, slot) {
    const s = byPlayer[pid];
    if (!s || !s.P[pid]) return;
    s.P[pid].selectedSlot = slot;
    if (s.rules.onSelectSlot) s.rules.onSelectSlot(s, s.P[pid], slot);
  }

  function leave(pid) {
    delete lastAlt[pid];
    const s = byPlayer[pid];
    if (!s) return;
    delete byPlayer[pid];
    MeshMgr.destroyTag(tag(s, "ball:" + pid));
    MeshMgr.destroyTag(tag(s, "aim:" + pid));
    if (s.rules.onLeave) guard("rules.onLeave", () => s.rules.onLeave(s, pid));
    delete s.P[pid];
    s.order = s.order.filter((p) => p !== pid);
    if (!s.order.length) { end(s, true); return; }
    if (s.rules.afterLeave) s.rules.afterLeave(s, pid);
  }

  // 島から落ちた時の救出位置
  function rescuePos(pid) {
    const s = byPlayer[pid];
    if (!s) return null;
    if (s.phase === "build" && s.viewer) return [s.viewer.x + 0.5, s.viewer.y + 1.1, s.viewer.z + 0.5];
    if (!s.course) return null;
    const pl = s.P[pid];
    const b = pl.holed ? s.course.cupPos() : pl.ball.pos;
    return [b[0] + 0.8, s.course.standY(b[0] + 0.8, b[2]) + 0.1, b[2]];
  }

  // ---------------- tick ----------------
  function tick(ms) {
    // 片付け中のアリーナ（セッションなし）を少しずつ進める
    for (const mode in builders) {
      const b = builders[mode];
      if (b.clearing() && !(sessions[mode] && sessions[mode].phase === "build")) guard("arenaClear " + mode, () => b.step(CFG.BUILD_BUDGET_PER_TICK));
    }
    for (const s of all()) {
      guard("session " + s.mode, () => {
        if (s.phase === "build") buildTick(s);
        else if (s.phase === "play") {
          for (const pid of s.order) {
            const pl = s.P[pid];
            if (!pl) continue;
            if (pl.ball.moving) ballTick(s, pl, ms);
            if (sessions[s.mode] !== s) return;
            if (pl.shot.state === "aim") aimTick(s, pl, ms);
            else if (pl.shot.state === "power") powerTick(s, pl);
          }
        }
        if (sessions[s.mode] === s && s.rules.onTick) s.rules.onTick(s, ms);
      });
    }
  }

  return {
    start, end, tick, press, onAltAction, onButton, onSelectSlot, leave, rescuePos,
    sessionOf, get, all, tag, builderOf, arenaBusy: (mode) => !!builders[mode] && builders[mode].busy(), pname, giveClubs, clearExtraSlots,
    startHole, nextHoleOrFinish, holeOut, checkGiveUp, cancelShot, resetPlayerView,
    teleportBehindBall, showCupGuides, spawnBallMesh, syncBallMesh, dirTo, rotate, heading, facingDir,
    distToCup, lieOf, suggestClub, clubBySlot, clubById, currentSlot, gaugeValue,
    scoreLabel, totalStrokes, totalToPar,
  };
})();

// ----- 07_mode_normal.js -------------------------------------------
// =====================================================================
// 07_mode_normal.js  ―  ① 普通のゴルフ（1 人〜複数人ターン制・5 ホール）
//   ティーはオナー順、以降はカップから遠い人から。自分の番になるとボールの後ろへ自動移動。
// =====================================================================

MODES.normal = (() => {
  const R = { id: "normal", title: "ゴルフ（ノーマル）", short: "ノーマル", color: "#7cff6b" };

  R.holes = () => COURSES_NORMAL.slice();

  R.onStart = (s) => {
    s.data.busy = false;
    s.data.turnAt = 0;
    UI.broadcastIn(s.order, "🏌 ノーマルゴルフ開始！ 参加: " + s.order.map((p) => s.P[p].name).join(", "), "#88ff88");
  };

  R.onPlay = (s) => nextTurn(s);

  function nextTurn(s) {
    if (s.phase !== "play") return;
    const live = s.order.filter((pid) => s.P[pid] && !s.P[pid].holed);
    if (!live.length) return endHole(s);
    let pick = null;
    const onTee = live.filter((pid) => s.P[pid].strokes === 0);
    if (onTee.length) pick = onTee[0]; // オナー順（s.order は前ホールの成績順）
    else {
      let best = -1;
      for (const pid of live) { const d = Core.distToCup(s, s.P[pid]); if (d > best) { best = d; pick = pid; } }
    }
    s.turn = pick; s.data.turnAt = U.nowMs(); s.data.warned = false; s.data.busy = false;
    for (const pid of s.order) if (pid !== pick) { UI.clearGauge(pid); A.quiet("clearDirectionArrow", pid, "cup"); }
    const pl = s.P[pick];
    Core.teleportBehindBall(s, pick);
    Fx.sound(pick, CFG.SFX.turn, 0.7, 1);
    const left = U.yards(Core.distToCup(s, pl));
    const club = Core.suggestClub(s, pl);
    UI.big(pick, s.order.length > 1 ? "あなたの番！" : (pl.strokes + 1) + " 打目", 1300, "#ffff66");
    UI.msg(pick, "▶ " + (pl.strokes + 1) + " 打目 ・ 残り " + left + "y ・ " + CFG.SURFACES[Core.lieOf(s, pl)].name + " ・ おすすめ: " + club.name, "#ffff99");
    for (const pid of s.order) if (pid !== pick) UI.msg(pid, "⏳ " + pl.name + " の番（" + (pl.strokes + 1) + " 打目・残り " + left + "y）", "#cccccc");
  }

  function scheduleNext(s) {
    s.data.busy = true;
    const sid = s.id;
    Timers.cancelGroup(Core.tag(s, "next"));
    Timers.after(CFG.TURN_DELAY_MS, () => {
      if (Core.get("normal") !== s || s.id !== sid || s.phase !== "play") return;
      nextTurn(s);
    }, Core.tag(s, "next"));
  }

  R.canShoot = (s, pl) => {
    if (s.data.busy || !s.turn) return "少し待ってね";
    if (s.turn !== pl.pid) return "今は " + (s.P[s.turn] ? s.P[s.turn].name : "-") + " の番です";
    return true;
  };
  R.onShot = (s) => { s.data.busy = true; };
  R.onShotEnd = (s, pl, kind) => {
    if (kind === "penalty-pending") return;
    scheduleNext(s);
  };
  R.onClearHole = (s) => Timers.cancelGroup(Core.tag(s, "next"));

  function endHole(s) {
    if (s.phase === "holeEnd") return;
    s.phase = "holeEnd"; s.phaseAt = U.nowMs(); s.turn = null;
    const d = s.holes[s.holeIdx];
    const lines = ["―― HOLE " + (s.holeIdx + 1) + " 結果（PAR " + d.par + "）――"];
    const ranked = s.order.slice().sort((a, b) => s.P[a].lastScore - s.P[b].lastScore);
    for (const pid of ranked) {
      const pl = s.P[pid];
      lines.push(pl.name + "：" + pl.lastScore + " 打（" + Core.scoreLabel(pl.lastScore, d.par).t + "） 通算 " + U.toPar(Core.totalToPar(s, pl)));
    }
    UI.broadcastIn(s.order, lines.join("\n"), "#ffffff");
    // 次ホールのオナー：今ホールのスコア順（同点は前の順番を維持）
    s.order = s.order.map((p, k) => [p, k]).sort((a, b) => (s.P[a[0]].lastScore - s.P[b[0]].lastScore) || (a[1] - b[1])).map((x) => x[0]);
    Core.nextHoleOrFinish(s);
  }

  R.finish = (s) => {
    s.phase = "final"; s.phaseAt = U.nowMs(); s.turn = null;
    const ranked = s.order.slice().sort((a, b) => Core.totalStrokes(s.P[a]) - Core.totalStrokes(s.P[b]));
    let par = 0; for (const h of s.holes) par += h.par;
    const lines = ["=========== 🏁 最終リザルト（PAR " + par + "）==========="];
    let rank = 0, prev = null;
    ranked.forEach((pid, k) => {
      const pl = s.P[pid];
      const tot = Core.totalStrokes(pl);
      if (tot !== prev) rank = k + 1;
      prev = tot;
      let bonus = CFG.COINS.ROUND_FINISH;
      if (rank === 1 && ranked.length > 1) bonus += CFG.COINS.WINNER;
      if (Core.totalToPar(s, pl) < 0) bonus += CFG.COINS.UNDER_PAR_ROUND;
      Coins.add(pid, bonus); pl.coinsEarned += bonus;
      lines.push(rank + "位 " + pl.name + "  " + tot + " 打（" + U.toPar(Core.totalToPar(s, pl)) + "）  [" + pl.scores.join("-") + "]  +" + pl.coinsEarned + " コイン");
    });
    UI.broadcastIn(s.order, lines.join("\n"), "#ffff88");
    for (const pid of s.order) {
      const pl = s.P[pid];
      const me = ranked.indexOf(pid);
      UI.big(pid, ranked.length > 1 ? (me === 0 ? "🏆 優勝！" : (me + 1) + " 位") : "ラウンド終了！ " + Core.totalStrokes(pl) + " 打（" + U.toPar(Core.totalToPar(s, pl)) + "）", 5000, "#ffd84a");
      const p = A.quiet("getPosition", pid);
      if (p) Fx.fireworks([p[0], p[1], p[2]], 5);
    }
    s.result = { at: U.nowMs(), lines };
    const sid = s.id;
    Timers.after(CFG.FINAL_DELAY_MS, () => { if (Core.get("normal") === s && s.id === sid) Core.end(s, false); }, Core.tag(s, "hole"));
  };

  R.afterLeave = (s, pid) => {
    if (s.phase === "play" && (s.turn === pid || !s.turn)) { s.turn = null; scheduleNext(s); }
  };

  // 無操作タイムアウト（複数人時のみ）
  R.onTick = (s) => {
    if (s.phase !== "play" || !s.turn || s.data.busy || s.order.length < 2) return;
    const pl = s.P[s.turn];
    if (!pl || pl.ball.moving || pl.shot.state === "power") return;
    const idle = U.nowMs() - s.data.turnAt;
    if (!s.data.warned && idle > CFG.TURN_TIMEOUT_MS - 10000) { s.data.warned = true; UI.big(s.turn, "あと 10 秒で空振り扱い！", 1500, "#ff8888"); }
    if (idle > CFG.TURN_TIMEOUT_MS) {
      Core.cancelShot(s, pl);
      pl.strokes++;
      UI.broadcastIn(s.order, "⌛ " + pl.name + " は時間切れ（空振り扱い +1）", "#ff9999");
      if (!Core.checkGiveUp(s, pl)) scheduleNext(s);
    }
  };

  R.hudStatus = (s, q) => (q.holed ? "IN " + q.lastScore : (q.strokes + "打 残" + U.yards(Core.distToCup(s, q)) + "y"));

  return R;
})();

// ----- 08_mode_score.js --------------------------------------------
// =====================================================================
// 08_mode_score.js  ―  ③ スコアアタック（1 人用）
//   ・いつでも 1 人で 5 ホールに挑戦。ホールごとの最少打数とホールインワン記録を DB に永続保存
//   ・ホットバー 9 番（時計）を選ぶ / R キー / !retry で今のホールを即リトライ（生成し直さない）
//   ・!restart で 1 番ホールからやり直し
// DB キー（setPlayerDbValue）：sa_best_<holeId> / sa_best_total / sa_hio_<holeId> / sa_hio_total / sa_plays
// =====================================================================

MODES.score = (() => {
  const R = { id: "score", title: "スコアアタック", short: "スコアアタック", color: "#66ccff" };
  const K = (k) => CFG.SCORE.DB + k;
  const NEXT_MS = 3800;

  R.holes = () => COURSES_NORMAL.slice();

  function giveRetryItem(pid) {
    A.call("setItemSlot", pid, CFG.SCORE.RETRY_SLOT, Items.pick(CFG.SCORE.RETRY_ITEMS), 1, {
      customDisplayName: (CFG.SCORE.RETRY_SLOT + 1) + ". 即リトライ", customDescription: "選ぶと今のホールを 1 打目からやり直し（R キーでも可）",
    });
  }

  function loadRecords(s, pid) {
    const rec = { best: {}, hio: {}, bestTotal: Db.getNum(pid, K("best_total")), hioTotal: Db.getNum(pid, K("hio_total")) || 0 };
    for (const h of s.holes) {
      rec.best[h.id] = Db.getNum(pid, K("best_" + h.id));
      rec.hio[h.id] = Db.getNum(pid, K("hio_" + h.id)) || 0;
    }
    return rec;
  }

  R.onStart = (s) => {
    const pid = s.order[0];
    s.data.rec = loadRecords(s, pid);
    s.data.retries = 0;
    s.data.locked = false;
    Db.set(pid, K("plays"), (Db.getNum(pid, K("plays")) || 0) + 1);
    giveRetryItem(pid);
    const r = s.data.rec;
    UI.msg(pid, "⏱ スコアアタック開始！ ベスト合計: " + (r.bestTotal !== null ? r.bestTotal + " 打" : "まだなし") + " ・ ホールインワン通算 " + r.hioTotal + " 回", "#66ccff");
    UI.msg(pid, "R キー / ホットバー 9 番 / !retry で即リトライ・!restart で最初から", "#aaddff");
  };

  function beginAttempt(s) {
    const pid = s.order[0];
    const pl = s.P[pid];
    s.data.locked = false;
    Core.teleportBehindBall(s, pid);
    const h = s.holes[s.holeIdx];
    const best = s.data.rec.best[h.id];
    UI.msg(pid, "▶ HOLE " + (s.holeIdx + 1) + " PAR " + h.par + " ・ このホールのベスト: " + (best !== null ? best + " 打" : "—") + " ・ " + (pl.strokes + 1) + " 打目", "#ffff99");
  }

  R.onPlay = (s) => beginAttempt(s);

  R.canShoot = (s) => (s.data.locked ? "ホール終了処理中…（R でリトライ）" : true);

  R.onShotEnd = (s, pl, kind) => {
    if (kind === "penalty-pending") return;
    const sid = s.id;
    const alive = () => Core.get("score") === s && s.id === sid;
    if (kind === "stop" || kind === "penalty") {
      Timers.after(700, () => { if (alive() && s.phase === "play" && !pl.holed && !pl.ball.moving) Core.teleportBehindBall(s, pl.pid); }, Core.tag(s, "turn"));
      return;
    }
    // cup / giveup → 記録して次のホールへ（その間も R でリトライ可）
    s.data.locked = true;
    if (kind === "cup") record(s, pl);
    else UI.msg(pl.pid, "R キーでリトライできます", "#aaddff");
    Timers.after(NEXT_MS, () => {
      if (!alive() || !s.data.locked) return;
      if (s.holeIdx + 1 < s.holes.length) Core.startHole(s, s.holeIdx + 1);
      else R.finish(s);
    }, Core.tag(s, "hole"));
  };

  function record(s, pl) {
    const pid = pl.pid;
    const h = s.holes[s.holeIdx];
    const rec = s.data.rec;
    const n = pl.lastScore;
    const prev = rec.best[h.id];
    if (prev === null || n < prev) {
      rec.best[h.id] = n;
      Db.set(pid, K("best_" + h.id), n);
      Coins.add(pid, CFG.COINS.SA_NEW_BEST); pl.coinsEarned += CFG.COINS.SA_NEW_BEST;
      UI.big(pid, "🎉 NEW RECORD！ " + n + " 打", 2400, "#66ffff");
      UI.msg(pid, "🎉 HOLE " + (s.holeIdx + 1) + " 自己ベスト更新！ " + (prev === null ? "" : prev + " → ") + n + " 打（+" + CFG.COINS.SA_NEW_BEST + " コイン）", "#66ffff");
    } else {
      UI.msg(pid, "HOLE " + (s.holeIdx + 1) + "：" + n + " 打（ベスト " + prev + " 打）。R キーでもう一度挑戦！", "#dddddd");
    }
    if (n === 1) {
      rec.hio[h.id] = (rec.hio[h.id] || 0) + 1;
      rec.hioTotal++;
      Db.set(pid, K("hio_" + h.id), rec.hio[h.id]);
      Db.set(pid, K("hio_total"), rec.hioTotal);
      UI.msg(pid, "⭐ ホールインワン記録！ このホール " + rec.hio[h.id] + " 回目 / 通算 " + rec.hioTotal + " 回", "#ff99ff");
    }
  }

  // 即リトライ：ホールは生成し直さず、ボールと打数だけ戻す
  R.onRetry = (s, pl) => {
    if (s.phase !== "play") { UI.flying(pl.pid, "ホール開始後にリトライできます"); return; }
    Timers.cancelGroup(Core.tag(s, "turn"));
    Timers.cancelGroup(Core.tag(s, "hole"));
    Core.cancelShot(s, pl);
    const tee = s.course.teePos();
    pl.strokes = 0; pl.holed = false; pl.gaveUp = false;
    pl.scores[s.holeIdx] = undefined;
    pl.scores.length = Math.min(pl.scores.length, s.holeIdx);
    pl.ball = BallPhysics.create([tee[0], tee[1] + CFG.PHYS.BALL_R, tee[2]]);
    pl.lastShotPos = pl.ball.pos.slice();
    Core.spawnBallMesh(s, pl.pid);
    s.data.retries++;
    A.quiet("setClientOption", pl.pid, "gameCamera", { mode: "default" });
    UI.big(pl.pid, "リトライ！", 900, "#66ccff");
    Fx.sound(pl.pid, CFG.SFX.turn, 0.7, 0.8);
    beginAttempt(s);
  };

  R.onSelectSlot = (s, pl, slot) => {
    if (slot !== CFG.SCORE.RETRY_SLOT) return;
    R.onRetry(s, pl);
    const club = s.course && !pl.holed ? Core.suggestClub(s, pl) : Core.clubById("driver");
    A.quiet("setSelectedInventorySlotI", pl.pid, club.slot);
    pl.selectedSlot = club.slot;
  };

  R.restart = (s) => {
    for (const pid of s.order) { s.P[pid].scores = []; s.P[pid].coinsEarned = 0; }
    s.data.retries = 0;
    Core.startHole(s, 0);
  };

  R.finish = (s) => {
    s.phase = "final"; s.phaseAt = U.nowMs();
    const pid = s.order[0];
    const pl = s.P[pid];
    const rec = s.data.rec;
    const tot = Core.totalStrokes(pl);
    let par = 0; for (const h of s.holes) par += h.par;
    const lines = ["=========== ⏱ スコアアタック結果（PAR " + par + "）===========",
      "合計 " + tot + " 打（" + U.toPar(Core.totalToPar(s, pl)) + "） [" + pl.scores.join("-") + "] ・ リトライ " + s.data.retries + " 回"];
    let bonus = CFG.COINS.ROUND_FINISH;
    if (rec.bestTotal === null || tot < rec.bestTotal) {
      lines.push("🎉 合計スコア自己ベスト更新！ " + (rec.bestTotal === null ? "" : rec.bestTotal + " → ") + tot + " 打");
      rec.bestTotal = tot;
      Db.set(pid, K("best_total"), tot);
      bonus += CFG.COINS.SA_NEW_BEST_TOTAL;
      UI.big(pid, "🏆 NEW BEST " + tot + " 打！", 5000, "#66ffff");
    } else {
      lines.push("ベスト合計 " + rec.bestTotal + " 打");
      UI.big(pid, "ラウンド終了！ " + tot + " 打", 5000, "#ffd84a");
    }
    lines.push("ホール別ベスト: " + s.holes.map((h) => (rec.best[h.id] !== null ? rec.best[h.id] : "-")).join(" ") + " ・ ホールインワン通算 " + rec.hioTotal + " 回");
    Coins.add(pid, bonus); pl.coinsEarned += bonus;
    lines.push("獲得コイン +" + pl.coinsEarned);
    UI.msg(pid, lines.join("\n"), "#ffff88");
    const p = A.quiet("getPosition", pid);
    if (p) Fx.fireworks([p[0], p[1], p[2]], 5);
    const sid = s.id;
    Timers.after(CFG.FINAL_DELAY_MS, () => { if (Core.get("score") === s && s.id === sid) Core.end(s, false); }, Core.tag(s, "hole"));
  };

  R.hudStatus = (s, q) => (q.holed ? "IN " + q.lastScore : (q.strokes + "打 残" + U.yards(Core.distToCup(s, q)) + "y"));

  return R;
})();

// ----- 09_mode_battle.js -------------------------------------------
// =====================================================================
// 09_mode_battle.js  ―  ② バトルゴルフ（走って妨害しあうスピードゴルフ）
//   ・全員同時スタート・打順なし。自分のボールまで実際に走って行って打つ（REACH 以内）
//   ・コース上のアイテムボックスに触れるとアイテム（ホットバー 6〜9 番・最大 4 個）
//   ・カップインした順にポイント。誰かが入れたら残り AFTER_FIRST_MS で締め切り
//   ・ステージ（BATTLE_STAGES）× 5 ホール。合計ポイントで順位
// =====================================================================

MODES.battle = (() => {
  const R = { id: "battle", title: "バトルゴルフ", short: "バトル", color: "#ff7766" };
  const B = CFG.BATTLE;

  R.holes = (opts) => {
    const st = BattleCourses.stage(opts.stage || B.DEFAULT_STAGE);
    return st ? st.holes.slice() : [];
  };

  R.onStart = (s) => {
    const st = BattleCourses.stage(s.opts.stage || B.DEFAULT_STAGE);
    s.data.stage = st;
    for (const pid of s.order) { s.P[pid].points = 0; s.P[pid].items = [null, null, null, null]; s.P[pid].fx = {}; }
    BItems.initSession(s);
    UI.broadcastIn(s.order, "⚔ バトルゴルフ開始！ STAGE " + st.no + "「" + st.name + "」（" + st.theme + "） 参加: " + s.order.map((p) => s.P[p].name).join(", "), "#ff9988");
    UI.broadcastIn(s.order, "自分のボールまで走って右クリック！ アイテムボックス（光る箱）に触れるとアイテム。6〜9 番を持って右クリックで使用", "#ffccaa");
  };

  R.onHoleBuilt = (s) => {
    s.data.holeStart = 0;
    for (const pid of s.order) { const pl = s.P[pid]; pl.finishOrder = 0; pl.gaveUp = false; }
    s.data.finished = 0;
    BItems.spawnBoxes(s);
  };
  R.onClearHole = (s) => BItems.clearHole(s);

  function ballArrow(s, pl) {
    if (pl.holed) { A.quiet("clearDirectionArrow", pl.pid, "ball"); return; }
    const b = pl.ball.pos;
    A.quiet("setDirectionArrow", pl.pid, "ball", [b[0], b[1] + 0.3, b[2]], "ボール", true, { color: "#ffffff" });
  }
  function cupArrow(s, pl) {
    const c = s.course.cupPos();
    A.quiet("setDirectionArrow", pl.pid, "cup", [c[0], c[1] + 0.5, c[2]], "カップ", true, { color: "#ff5555" });
  }

  R.onPlay = (s) => {
    s.data.holeStart = U.nowMs();
    s.data.deadline = U.nowMs() + B.HOLE_TIME_MS;
    s.data.firstIn = 0;
    for (const pid of s.order) {
      const pl = s.P[pid];
      ballArrow(s, pl); cupArrow(s, pl);
      A.quiet("setSelectedInventorySlotI", pid, 0);
      pl.selectedSlot = 0;
      UI.big(pid, "GO!!", 1200, "#ff6644");
    }
    Fx.sound(null, CFG.SFX.nice, 1, 1.3, s.course.teePos(), 60);
  };

  function playerPos(pid) { return A.quiet("getPosition", pid); }
  function distPlayerBall(pl) {
    const p = playerPos(pl.pid);
    if (!p) return 999;
    const b = pl.ball.pos;
    return Math.sqrt((p[0] - b[0]) ** 2 + ((p[1] + 0.3) - b[1]) ** 2 * 0.5 + (p[2] - b[2]) ** 2);
  }

  R.canShoot = (s, pl) => {
    const blk = BItems.blocked(s, pl);
    if (blk) return blk;
    const d = distPlayerBall(pl);
    if (d > B.REACH) return "ボールまで走って！（あと " + Math.round(d) + " ブロック）";
    return true;
  };
  R.gaugeMul = (s, pl) => B.GAUGE_MUL * BItems.gaugeMul(s, pl);
  R.modifyShot = (s, pl, opts, preview) => BItems.modifyShot(s, pl, opts, preview);
  R.onShot = (s, pl) => { A.quiet("clearDirectionArrow", pl.pid, "ball"); BItems.onShot(s, pl); };
  R.onLand = (s, pl, ev) => BItems.onLand(s, pl, ev);
  R.ballMagnet = (s, pl) => BItems.magnet(s, pl);
  R.onBallMoved = (s, pl) => ballArrow(s, pl);
  R.onPressItem = (s, pl) => BItems.tryUse(s, pl);
  R.onSelectSlot = (s, pl, slot) => BItems.onSelectSlot(s, pl, slot);
  R.onCancel = () => {};

  R.onShotEnd = (s, pl, kind) => {
    if (kind === "penalty-pending") return;
    if (kind === "stop" || kind === "penalty") { ballArrow(s, pl); return; }
    // cup / giveup
    s.data.finished = (s.data.finished || 0) + 1;
    pl.finishOrder = kind === "cup" ? s.data.finished : 99;
    A.quiet("clearDirectionArrow", pl.pid, "ball");
    A.quiet("clearDirectionArrow", pl.pid, "cup");
    if (kind === "cup" && !s.data.firstIn) {
      s.data.firstIn = U.nowMs();
      const dl = U.nowMs() + B.AFTER_FIRST_MS;
      if (dl < s.data.deadline) {
        s.data.deadline = dl;
        if (s.order.length > 1) UI.broadcastIn(s.order, "⏰ " + pl.name + " が 1 着！ 残り " + Math.round(B.AFTER_FIRST_MS / 1000) + " 秒で締め切り！", "#ffcc44");
      }
    }
    checkAllDone(s);
  };

  function checkAllDone(s) {
    if (s.phase !== "play") return;
    for (const pid of s.order) if (!s.P[pid].holed) return;
    const sid = s.id;
    Timers.after(1200, () => { if (Core.get("battle") === s && s.id === sid) endHole(s); }, Core.tag(s, "turn"));
  }

  // 順位：カップイン済み（着順）→ 未カップイン（カップまでの距離が近い順）
  function ranking(s) {
    return s.order.slice().sort((a, b) => {
      const A1 = s.P[a], B1 = s.P[b];
      const fa = A1.holed && !A1.gaveUp ? A1.finishOrder : 1000, fb = B1.holed && !B1.gaveUp ? B1.finishOrder : 1000;
      if (fa !== fb) return fa - fb;
      const ga = A1.gaveUp ? 1 : 0, gb = B1.gaveUp ? 1 : 0;
      if (ga !== gb) return ga - gb;
      return Core.distToCup(s, A1) - Core.distToCup(s, B1);
    });
  }
  // r = 0（1 位）〜 1（最下位）
  function rankRatio(s, pid) {
    const r = ranking(s);
    if (r.length <= 1) return 0.5;
    return r.indexOf(pid) / (r.length - 1);
  }
  R.ranking = ranking;
  R.rankRatio = rankRatio;

  function endHole(s) {
    if (s.phase !== "play") return;
    s.phase = "holeEnd"; s.phaseAt = U.nowMs();
    const d = s.holes[s.holeIdx];
    const cap = d.par + CFG.MAX_OVER_PAR;
    const ranked = ranking(s);
    const lines = ["―― HOLE " + (s.holeIdx + 1) + " 結果 ――"];
    ranked.forEach((pid, k) => {
      const pl = s.P[pid];
      if (!pl.holed) { pl.scores[s.holeIdx] = cap; pl.lastScore = cap; }
      const pts = pl.holed && !pl.gaveUp ? (B.POINTS[k] !== undefined ? B.POINTS[k] : 1) : 0;
      pl.points += pts;
      const coin = pts * CFG.COINS.BATTLE_PER_POINT;
      if (coin) { Coins.add(pid, coin); pl.coinsEarned += coin; }
      const st = pl.holed && !pl.gaveUp ? pl.lastScore + " 打でカップイン" : "未カップイン（残り " + U.yards(Core.distToCup(s, pl)) + "y）";
      lines.push((k + 1) + "着 " + pl.name + "：" + st + "  +" + pts + "pt（計 " + pl.points + "pt）");
    });
    UI.broadcastIn(s.order, lines.join("\n"), "#ffffff");
    for (const pid of s.order) { Core.cancelShot(s, s.P[pid]); A.quiet("clearDirectionArrow", pid, null); }
    BItems.resetAllFx(s);
    Core.nextHoleOrFinish(s);
  }

  R.onTick = (s, ms) => {
    if (s.phase !== "play") return;
    BItems.tick(s, ms);
    if (Core.get("battle") !== s || s.phase !== "play") return;
    const left = s.data.deadline - U.nowMs();
    if (left <= 0) {
      UI.broadcastIn(s.order, "⏰ タイムアップ！", "#ffcc44");
      endHole(s);
      return;
    }
    if (left < 10500 && !s.data.warn10) { s.data.warn10 = true; for (const pid of s.order) UI.big(pid, "残り 10 秒！", 1200, "#ff8844"); }
    if (left > 10500) s.data.warn10 = false;
  };

  R.finish = (s) => {
    s.phase = "final"; s.phaseAt = U.nowMs();
    BItems.resetAllFx(s);
    const ranked = s.order.slice().sort((a, b) => (s.P[b].points - s.P[a].points) || (Core.totalStrokes(s.P[a]) - Core.totalStrokes(s.P[b])));
    const lines = ["=========== ⚔ バトルゴルフ 最終結果（STAGE " + s.data.stage.no + "）==========="];
    ranked.forEach((pid, k) => {
      const pl = s.P[pid];
      let bonus = CFG.COINS.ROUND_FINISH;
      if (k === 0 && ranked.length > 1) bonus += CFG.COINS.WINNER;
      Coins.add(pid, bonus); pl.coinsEarned += bonus;
      lines.push((k + 1) + "位 " + pl.name + "  " + pl.points + "pt  [" + pl.scores.join("-") + "]  +" + pl.coinsEarned + " コイン");
      UI.big(pid, ranked.length > 1 ? (k === 0 ? "🏆 優勝！ " + pl.points + "pt" : (k + 1) + " 位 " + pl.points + "pt") : "STAGE クリア！ " + pl.points + "pt", 5000, "#ffd84a");
      const p = A.quiet("getPosition", pid);
      if (p) Fx.fireworks([p[0], p[1], p[2]], 4);
    });
    UI.broadcastIn(s.order, lines.join("\n"), "#ffff88");
    const sid = s.id;
    Timers.after(CFG.FINAL_DELAY_MS, () => { if (Core.get("battle") === s && s.id === sid) Core.end(s, false); }, Core.tag(s, "hole"));
  };

  R.onEnd = (s) => BItems.endSession(s);
  R.onLeave = (s, pid) => BItems.onLeave(s, pid);
  R.afterLeave = (s) => checkAllDone(s);

  R.hudStatus = (s, q) => {
    const st = q.holed ? (q.gaveUp ? "リタイア" : q.finishOrder + "着") : (q.strokes + "打 残" + U.yards(Core.distToCup(s, q)) + "y");
    return q.points + "pt ・ " + st;
  };

  return R;
})();

// ----- 10_items.js -------------------------------------------------
// =====================================================================
// 10_items.js  ―  バトルゴルフの全 15 種アイテム（BItems）
//
//  ・アイテムボックス：コース上に浮かぶ回転する光る箱（メッシュ）。触れるとランダムでアイテム 1 個
//    順位が低い（カップまで遠い）ほど強いアイテムが出やすい重み付き抽選（CFG.ITEM_TIER_WEIGHT）
//  ・所持：最大 4 個。ホットバー 6〜9 番（CFG.BATTLE.ITEM_SLOTS）に実在アイテムとして表示
//    そのスロットを選んで右クリック（F / タップ）で使用
//  ・爆発・レーザー・氷・竜巻・弾などの演出メッシュはすべて MeshMgr.createTemp（寿命付き）経由。
//    ホール終了時は Core が "s<id>:fx" プレフィックスで一括 deleteEntity する。
//  ・ゴーストマント中は全妨害（ノックバック・スタン・凍結・ボール吹き飛ばし・スワップ）を無効化
// =====================================================================

const BItems = (() => {
  const F = CFG.ITEM_FX;
  const now = () => U.nowMs();
  const DEF = {};
  for (const d of CFG.ITEMS) DEF[d.id] = d;

  function st(s) {
    if (!s.data.it) s.data.it = { proj: [], mines: [], tornados: [], lasers: [], walls: [], boxes: [], ramCd: {}, accBox: 0, accFx: 0 };
    return s.data.it;
  }
  const fxTag = (s) => Core.tag(s, "fx");
  function fxOf(pl) { if (!pl.fx) pl.fx = {}; return pl.fx; }
  function immune(pl) { return (fxOf(pl).ghostUntil || 0) > now(); }
  function frozen(pl) { return (fxOf(pl).freezeUntil || 0) > now(); }
  function stunned(pl) { return (fxOf(pl).stunUntil || 0) > now(); }
  function posOf(pid) { const p = A.quiet("getPosition", pid); return p ? [p[0], p[1], p[2]] : null; }
  function hdist(a, b) { return Math.sqrt((a[0] - b[0]) ** 2 + (a[2] - b[2]) ** 2); }
  function dist3(a, b) { return Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2); }
  function meshY(cy, h) { return CFG.MESH_ORIGIN_CENTER ? cy : cy - h / 2; }

  function eyeAndDir(pid) {
    const fi = A.quiet("getPlayerFacingInfo", pid);
    const p = posOf(pid) || [0, 0, 0];
    let dir = fi && fi.dir ? fi.dir.slice() : [0, 0, 1];
    const l = Math.sqrt(dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]) || 1;
    dir = [dir[0] / l, dir[1] / l, dir[2] / l];
    const eye = fi && fi.camPos ? fi.camPos.slice() : [p[0], p[1] + 1.6, p[2]];
    return { eye, dir, pos: p };
  }

  // ---------------- セッション / ホール ----------------
  function initSession(s) { st(s); }

  function clearHole(s) {
    const t = st(s);
    removeAllWalls(s);
    t.proj = []; t.mines = []; t.tornados = []; t.lasers = []; t.boxes = []; // メッシュは Core が prefix で削除
  }

  function endSession(s) {
    removeAllWalls(s);
    resetAllFx(s);
  }

  function resetFx(s, pl) {
    const f = fxOf(pl);
    if (f.ghostOn) A.quiet("setPlayerOpacity", pl.pid, 1);
    pl.fx = {};
    applyMove(pl, true);
  }
  function resetAllFx(s) { for (const pid of s.order) if (s.P[pid]) resetFx(s, s.P[pid]); }

  function onLeave(s, pid) { if (s.P[pid]) resetFx(s, s.P[pid]); /* 設置物は寿命で消える */ }

  // ---------------- アイテムボックス ----------------
  function spawnBoxes(s) {
    const t = st(s);
    t.boxes = [];
    for (const c of s.grid.items || []) {
      const p = s.course.cellCenter(c[0], c[1]);
      const box = { pos: [p[0], p[1] + 1.3, p[2]], mesh: null, respawnAt: 0 };
      makeBoxMesh(s, box);
      t.boxes.push(box);
    }
  }
  function makeBoxMesh(s, box) {
    box.mesh = MeshMgr.create(Core.tag(s, "fxbox"), "Box", {
      width: 0.8, height: 0.8, depth: 0.8, diffuseColor: [1, 0.75, 0.1], emissiveColor: [1, 0.65, 0.05], autoRotate: true,
    }, [box.pos[0], meshY(box.pos[1], 0.8), box.pos[2]], "?");
  }

  function freeSlot(pl) { for (let k = 0; k < 4; k++) if (!pl.items[k]) return k; return -1; }

  function setSlotItem(pl, k) {
    const slot = CFG.BATTLE.ITEM_SLOTS[k];
    const id = pl.items[k];
    if (!id) { A.quiet("setItemSlot", pl.pid, slot, "Air"); return; }
    const d = DEF[id];
    A.call("setItemSlot", pl.pid, slot, Items.pick(d.items), 1, {
      customDisplayName: (slot + 1) + ". ★" + d.name, customDescription: d.desc + "（選んで右クリックで使用）",
    });
  }

  // 順位連動の重み付き抽選
  function draw(s, pl) {
    const r = MODES.battle.rankRatio(s, pl.pid);
    let tot = 0;
    const w = CFG.ITEMS.map((d) => { const v = Math.max(0.02, CFG.ITEM_TIER_WEIGHT[d.tier](r)); tot += v; return v; });
    let x = Math.random() * tot;
    for (let i = 0; i < w.length; i++) { x -= w[i]; if (x <= 0) return CFG.ITEMS[i].id; }
    return CFG.ITEMS[CFG.ITEMS.length - 1].id;
  }

  function give(s, pl, id) {
    const k = freeSlot(pl);
    if (k < 0) return false;
    pl.items[k] = id;
    setSlotItem(pl, k);
    return true;
  }

  function boxTick(s) {
    const t = st(s);
    const T = now();
    for (const box of t.boxes) {
      if (box.mesh === null) {
        if (box.respawnAt && T >= box.respawnAt) { box.respawnAt = 0; makeBoxMesh(s, box); }
        continue;
      }
      for (const pid of s.order) {
        const pl = s.P[pid];
        const p = posOf(pid);
        if (!p) continue;
        if (hdist(p, box.pos) > CFG.BATTLE.BOX_TOUCH_R || Math.abs(p[1] + 0.9 - box.pos[1]) > 2) continue;
        if (freeSlot(pl) < 0) { UI.flyingThrottled(pid, "アイテムがいっぱい（最大 4 個）"); continue; }
        const id = draw(s, pl);
        give(s, pl, id);
        MeshMgr.destroy(box.mesh);
        box.mesh = null;
        box.respawnAt = T + CFG.BATTLE.BOX_RESPAWN_MS;
        Fx.burst(box.pos, [255, 210, 60], 25, 4);
        Fx.sound(pid, CFG.SFX.item, 0.8, 1.3);
        const slot = CFG.BATTLE.ITEM_SLOTS[pl.items.indexOf(id)];
        UI.big(pid, "★ " + DEF[id].name + "！", 1400, "#ffd84a");
        UI.msg(pid, "★ " + DEF[id].name + " を入手（" + (slot + 1) + " 番）― " + DEF[id].desc, "#ffd84a");
        break;
      }
    }
  }

  // ---------------- 使用 ----------------
  function onSelectSlot(s, pl, slot) {
    const k = CFG.BATTLE.ITEM_SLOTS.indexOf(slot);
    if (k < 0 || !pl.items[k]) return;
    UI.flying(pl.pid, "★ " + DEF[pl.items[k]].name + "：右クリックで使用", 1100);
  }

  function blocked(s, pl) {
    if (frozen(pl)) return "凍っていて動けない！";
    if (stunned(pl)) return "スタン中…";
    if ((fxOf(pl).jamUntil || 0) > now()) return "エアホーンで集中できない！";
    return null;
  }

  function tryUse(s, pl) {
    const slot = Core.currentSlot(pl.pid);
    const k = CFG.BATTLE.ITEM_SLOTS.indexOf(slot);
    if (k < 0 || !pl.items[k]) return false;
    if (s.phase !== "play") return true;
    if (frozen(pl) || stunned(pl)) { UI.flyingThrottled(pl.pid, "今は使えない！"); return true; }
    const id = pl.items[k];
    if (pl.shot.state !== "idle") Core.cancelShot(s, pl);
    let ok = true;
    guard("item " + id, () => { ok = USE[id](s, pl) !== false; });
    if (ok) {
      pl.items[k] = null;
      setSlotItem(pl, k);
      Fx.sound(null, CFG.SFX.item, 0.6, 0.9, posOf(pl.pid) || undefined, 40);
      for (const pid of s.order) if (pid !== pl.pid) UI.flyingThrottled(pid, pl.name + " が " + DEF[id].name + " を使った！");
    }
    return true;
  }

  // ---------------- 共通効果 ----------------
  function knock(s, pl, from, h, up) {
    if (immune(pl)) return false;
    const p = posOf(pl.pid);
    if (!p) return false;
    let dx = p[0] - from[0], dz = p[2] - from[2];
    const l = Math.sqrt(dx * dx + dz * dz);
    if (l < 0.05) { const a = Math.random() * Math.PI * 2; dx = Math.cos(a); dz = Math.sin(a); } else { dx /= l; dz /= l; }
    A.quiet("applyImpulse", pl.pid, dx * h, up, dz * h);
    if (pl.shot.state !== "idle") Core.cancelShot(s, pl, "妨害された！");
    return true;
  }
  function stun(s, pl, ms) {
    if (immune(pl)) return false;
    const f = fxOf(pl);
    f.stunUntil = Math.max(f.stunUntil || 0, now() + ms);
    if (pl.shot.state !== "idle") Core.cancelShot(s, pl, "スタン！");
    UI.big(pl.pid, "💫 スタン！", Math.min(ms, 1500), "#ffee66");
    return true;
  }
  function freeze(s, pl) {
    if (immune(pl)) return false;
    const f = fxOf(pl);
    f.freezeUntil = now() + F.FREEZE_MS;
    A.quiet("setVelocity", pl.pid, 0, 0, 0);
    if (pl.shot.state !== "idle") Core.cancelShot(s, pl, "凍った！");
    const p = posOf(pl.pid);
    if (p) MeshMgr.createTemp(fxTag(s), "Box", { width: 1.3, height: 2.2, depth: 1.3, diffuseColor: [0.6, 0.85, 1], emissiveColor: [0.3, 0.55, 0.8] },
      [p[0], meshY(p[1] + 1.0, 2.2), p[2]], F.FREEZE_MS);
    UI.big(pl.pid, "❄ 凍った！", 1500, "#99ddff");
    return true;
  }
  // ボールを吹き飛ばす（罰なし。池・OB に落ちたら元の位置に戻る）
  function pushBall(s, pl, v) {
    if (pl.holed || immune(pl)) return false;
    const ball = pl.ball;
    if (!ball.moving) ball.preBlastPos = ball.pos.slice();
    else if (!ball.blasted) ball.preBlastPos = (pl.lastShotPos || ball.pos).slice();
    ball.blasted = true;
    BallPhysics.push(ball, v);
    if (pl.shot.state !== "idle") Core.cancelShot(s, pl, "ボールが飛ばされた！");
    return true;
  }
  function blastBalls(s, center, r, power, ownerPid) {
    for (const pid of s.order) {
      if (pid === ownerPid) continue;
      const pl = s.P[pid];
      const d = dist3(pl.ball.pos, center);
      if (d > r) continue;
      let dx = pl.ball.pos[0] - center[0], dz = pl.ball.pos[2] - center[2];
      const l = Math.sqrt(dx * dx + dz * dz) || 1; dx /= l; dz /= l;
      const k = 1 - d / (r + 0.5);
      pushBall(s, pl, [dx * (3 + power * k), 4 + power * 0.6 * k, dz * (3 + power * k)]);
    }
  }
  function explodeAt(s, p, r, ownerPid, power) {
    Fx.explosion(p, r, fxTag(s));
    A.quiet("shakePlayerCamera", ownerPid, 0.2, 200);
    for (const pid of s.order) {
      if (pid === ownerPid) continue;
      const pl = s.P[pid];
      const q = posOf(pid);
      if (!q) continue;
      const d = dist3([q[0], q[1] + 0.9, q[2]], p);
      if (d > r) continue;
      const k = 1 - d / (r + 0.5);
      if (knock(s, pl, p, 6 + power * k, 6 + power * 0.5 * k)) A.quiet("shakePlayerCamera", pid, 0.5, 400);
    }
    blastBalls(s, p, r, power, ownerPid);
  }

  // 狙っている敵（照準の近く）を探す。いなければ null
  function aimedEnemy(s, pl, maxDeg, range) {
    const e = eyeAndDir(pl.pid);
    let best = null, bestScore = 1e9;
    for (const pid of s.order) {
      if (pid === pl.pid) continue;
      const q = posOf(pid);
      if (!q) continue;
      const v = [q[0] - e.eye[0], q[1] + 1 - e.eye[1], q[2] - e.eye[2]];
      const d = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
      if (d < 0.5 || d > range) continue;
      const cos = (v[0] * e.dir[0] + v[1] * e.dir[1] + v[2] * e.dir[2]) / d;
      const ang = Math.acos(U.clamp(cos, -1, 1)) * 180 / Math.PI;
      if (ang > maxDeg) continue;
      const sc = ang * 3 + d * 0.1;
      if (sc < bestScore) { bestScore = sc; best = s.P[pid]; }
    }
    return best;
  }
  function leaderOtherThan(s, pid, needNotHoled) {
    const r = MODES.battle.ranking(s);
    for (const p of r) if (p !== pid && (!needNotHoled || !s.P[p].holed)) return s.P[p];
    return null;
  }

  // ---------------- 投射物 ----------------
  function launchProj(s, pl, kind, speed, up, gravity, color, size, range) {
    const e = eyeAndDir(pl.pid);
    let d = e.dir;
    if (up) { const h = Math.sqrt(d[0] * d[0] + d[2] * d[2]) || 1; d = [d[0] / h, Math.max(d[1], 0) + up, d[2] / h]; const l = Math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]); d = [d[0] / l, d[1] / l, d[2] / l]; }
    const p = [e.eye[0] + d[0] * 1.0, e.eye[1] + d[1] * 1.0 - 0.2, e.eye[2] + d[2] * 1.0];
    const ttl = Math.round((range / speed) * 1000) + 3000;
    const mesh = MeshMgr.createTemp(fxTag(s), "Box", { width: size, height: size, depth: size, diffuseColor: color, emissiveColor: color }, p, ttl);
    st(s).proj.push({ kind, owner: pl.pid, pos: p, vel: [d[0] * speed, d[1] * speed, d[2] * speed], gravity, mesh, traveled: 0, range });
  }

  function projTick(s, ms) {
    const t = st(s);
    const dt = ms / 1000;
    const keep = [];
    for (const pr of t.proj) {
      let hit = null;
      const n = Math.max(1, Math.ceil(Math.sqrt(pr.vel[0] ** 2 + pr.vel[1] ** 2 + pr.vel[2] ** 2) * dt / 0.5));
      const h = dt / n;
      for (let k = 0; k < n && !hit; k++) {
        pr.vel[1] -= pr.gravity * h;
        const np = [pr.pos[0] + pr.vel[0] * h, pr.pos[1] + pr.vel[1] * h, pr.pos[2] + pr.vel[2] * h];
        pr.traveled += dist3(np, pr.pos);
        pr.pos = np;
        const i = s.course.idx(np[0], np[2]);
        if (i >= 0 && np[1] <= s.course.standY(np[0], np[2])) { hit = "ground"; pr.pos[1] = s.course.standY(np[0], np[2]) + 0.1; break; }
        if (np[1] < CFG.BASE_Y - 6) { hit = "void"; break; }
        if (pr.kind === "rocket") {
          for (const pid of s.order) {
            if (pid === pr.owner) continue;
            const q = posOf(pid);
            if (q && dist3([q[0], q[1] + 0.9, q[2]], np) < 1.3) { hit = "player"; break; }
          }
        }
      }
      if (!hit && pr.traveled > pr.range) hit = pr.kind === "rocket" ? "air" : "ground";
      MeshMgr.move(pr.mesh, pr.pos);
      if (pr.kind === "rocket") Fx.trail(pr.pos);
      if (!hit) { keep.push(pr); continue; }
      MeshMgr.destroy(pr.mesh);
      if (hit === "void") continue;
      if (pr.kind === "rocket") explodeAt(s, pr.pos, F.BLAST_R, pr.owner, 14);
      else if (pr.kind === "freeze") freezeAt(s, pr.pos, pr.owner);
      else if (pr.kind === "tornado") spawnTornado(s, pr.pos, pr.owner);
    }
    t.proj = keep;
  }

  function freezeAt(s, p, owner) {
    Fx.ring(p, [150, 220, 255], F.BLAST_R * 0.6);
    Fx.ring(p, [200, 240, 255], F.BLAST_R);
    Fx.particles({ texture: "snowflake", pos1: [p[0] - F.BLAST_R, p[1], p[2] - F.BLAST_R], pos2: [p[0] + F.BLAST_R, p[1] + 2, p[2] + F.BLAST_R],
      life0: 0.8, life1: 1.5, pow0: 0.5, pow1: 1.5, size0: 0.2, size1: 0.35, gravity: [0, -1, 0], count: 60,
      colors: [{ timeFraction: 0, minColor: [200, 240, 255, 1], maxColor: [255, 255, 255, 1] }] });
    MeshMgr.createTemp(fxTag(s), "Box", { width: F.BLAST_R * 1.6, height: 0.15, depth: F.BLAST_R * 1.6, diffuseColor: [0.7, 0.9, 1], emissiveColor: [0.4, 0.7, 1] },
      [p[0], meshY(p[1] + 0.08, 0.15), p[2]], F.FREEZE_MS);
    Fx.sound(null, CFG.SFX.freeze, 1, 0.8, p, 50);
    for (const pid of s.order) {
      if (pid === owner) continue;
      const q = posOf(pid);
      if (q && dist3([q[0], q[1] + 0.9, q[2]], p) <= F.BLAST_R + 0.5) freeze(s, s.P[pid]);
    }
    // 範囲内の転がっているボールも止める
    for (const pid of s.order) {
      if (pid === owner) continue;
      const b = s.P[pid].ball;
      if (b.moving && !immune(s.P[pid]) && dist3(b.pos, p) <= F.BLAST_R) { b.vel = [0, Math.min(0, b.vel[1]), 0]; }
    }
  }

  // ---------------- 竜巻 ----------------
  function spawnTornado(s, p, owner) {
    const mesh = MeshMgr.createTemp(fxTag(s), "Box", { width: 1.6, height: 9, depth: 1.6, diffuseColor: [0.75, 0.75, 0.8], emissiveColor: [0.35, 0.35, 0.4], autoRotate: true },
      [p[0], meshY(p[1] + 4.5, 9), p[2]], F.TORNADO_MS);
    st(s).tornados.push({ pos: p.slice(), owner, until: now() + F.TORNADO_MS, mesh, hitAt: {}, ballAt: {} });
    Fx.sound(null, CFG.SFX.horn, 0.8, 0.6, p, 50);
  }
  function tornadoTick(s) {
    const t = st(s);
    const T = now();
    t.tornados = t.tornados.filter((tn) => {
      if (T >= tn.until) { MeshMgr.destroy(tn.mesh); return false; }
      const p = tn.pos;
      if ((t.accFx | 0) === 0) {
        for (let k = 0; k < 3; k++) {
          const a = Math.random() * Math.PI * 2, r = U.rand(0.5, F.TORNADO_R * 0.6), y = U.rand(0, 7);
          Fx.particles({ texture: "pixel_puff_6", pos1: [p[0] + Math.cos(a) * r, p[1] + y, p[2] + Math.sin(a) * r], pos2: [p[0] + Math.cos(a) * r, p[1] + y, p[2] + Math.sin(a) * r],
            life0: 0.4, life1: 0.8, pow0: 1, pow1: 2, size0: 0.4, size1: 0.8, gravity: [0, 3, 0], count: 3,
            colors: [{ timeFraction: 0, minColor: [180, 180, 190, 0.9], maxColor: [230, 230, 240, 0.9] }] });
        }
      }
      for (const pid of s.order) {
        if (pid === tn.owner) continue;
        const pl = s.P[pid];
        const q = posOf(pid);
        if (q && hdist(q, p) <= F.TORNADO_R && T - (tn.hitAt[pid] || 0) > 450 && !immune(pl)) {
          tn.hitAt[pid] = T;
          let dx = q[0] - p[0], dz = q[2] - p[2];
          const l = Math.sqrt(dx * dx + dz * dz) || 1; dx /= l; dz /= l;
          A.quiet("applyImpulse", pid, -dz * 7 + dx * 3, 9, dx * 7 + dz * 3); // 回転しながら上へ
          if (pl.shot.state !== "idle") Core.cancelShot(s, pl, "竜巻に巻き込まれた！");
        }
        const b = pl.ball;
        if (!pl.holed && hdist(b.pos, p) <= F.TORNADO_R && T - (tn.ballAt[pid] || 0) > 900) {
          tn.ballAt[pid] = T;
          let dx = b.pos[0] - p[0], dz = b.pos[2] - p[2];
          const l = Math.sqrt(dx * dx + dz * dz) || 1; dx /= l; dz /= l;
          pushBall(s, pl, [-dz * 6 + dx * 5, 10, dx * 6 + dz * 5]);
        }
      }
      return true;
    });
  }

  // ---------------- 地雷 ----------------
  function mineTick(s) {
    const t = st(s);
    const T = now();
    t.mines = t.mines.filter((m) => {
      if (!MeshMgr.exists(m.mesh) && m.mesh !== null) return false;
      if (m.mesh === null && T > m.expire) return false;
      if (T < m.armAt) return true;
      for (const pid of s.order) {
        if (pid === m.owner) continue;
        const pl = s.P[pid];
        const q = posOf(pid);
        if (!q || immune(pl)) continue;
        if (hdist(q, m.pos) <= F.MINE_R && Math.abs(q[1] - m.pos[1]) < 1.8) {
          MeshMgr.destroy(m.mesh);
          Fx.explosion([m.pos[0], m.pos[1] + 0.3, m.pos[2]], 2.5, fxTag(s));
          A.quiet("setVelocity", pid, U.rand(-2, 2), 26, U.rand(-2, 2));
          A.quiet("shakePlayerCamera", pid, 0.6, 500);
          if (pl.shot.state !== "idle") Core.cancelShot(s, pl, "地雷を踏んだ！");
          UI.big(pid, "💥 地雷！", 1200, "#ff6644");
          blastBalls(s, m.pos, 2.5, 8, m.owner);
          return false;
        }
      }
      return true;
    });
  }

  // ---------------- 軌道レーザー ----------------
  function laserTick(s) {
    const t = st(s);
    const T = now();
    t.lasers = t.lasers.filter((lz) => {
      const tgt = s.P[lz.target];
      if (tgt && T < lz.at - 400) { // 着弾 0.4 秒前まで標的を追尾
        const q = posOf(lz.target);
        if (q) { lz.pos = [q[0], q[1], q[2]]; MeshMgr.move(lz.warn, [q[0], meshY(q[1] + 15, 30), q[2]]); }
      }
      if (T < lz.at) {
        Fx.ring(lz.pos, [255, 60, 60], F.LASER_R);
        return true;
      }
      MeshMgr.destroy(lz.warn);
      const p = lz.pos;
      MeshMgr.createTemp(fxTag(s), "Box", { width: F.LASER_R * 2, height: 40, depth: F.LASER_R * 2, diffuseColor: [1, 0.2, 0.9], emissiveColor: [1, 0.3, 1] },
        [p[0], meshY(p[1] + 20, 40), p[2]], 550);
      MeshMgr.createTemp(fxTag(s), "Box", { width: F.LASER_R * 0.8, height: 40.5, depth: F.LASER_R * 0.8, diffuseColor: [1, 1, 1], emissiveColor: [1, 1, 1] },
        [p[0], meshY(p[1] + 20, 40.5), p[2]], 550);
      Fx.burst([p[0], p[1] + 0.5, p[2]], [255, 80, 255], 70, 9);
      Fx.sound(null, CFG.SFX.laser, 1, 0.8, p, 70);
      Fx.sound(null, CFG.SFX.boom, 1, 0.7, p, 70);
      for (const pid of s.order) {
        if (pid === lz.owner) continue;
        const pl = s.P[pid];
        const q = posOf(pid);
        if (!q || hdist(q, p) > F.LASER_R + 0.6) continue;
        if (stun(s, pl, F.STUN_LASER_MS)) knock(s, pl, p, 10, 12);
      }
      blastBalls(s, [p[0], p[1], p[2]], F.LASER_R + 0.5, 12, lz.owner);
      return false;
    });
  }

  // ---------------- 移動系（速度・ジャンプ）の反映 ----------------
  function applyMove(pl, force) {
    const f = fxOf(pl), T = now();
    let speed = 1, jump = 8;
    if ((f.freezeUntil || 0) > T || (f.stunUntil || 0) > T) { speed = 0.02; jump = 0; }
    else {
      if ((f.cartUntil || 0) > T) speed = F.CART_SPEED;
      else if ((f.coffeeUntil || 0) > T) speed = F.COFFEE_SPEED;
      if ((f.bootsUntil || 0) > T) jump = F.BOOTS_JUMP;
    }
    const key = speed + "/" + jump;
    if (!force && f.moveKey === key) return;
    f.moveKey = key;
    A.quiet("setClientOptions", pl.pid, { speedMultiplier: speed, jumpAmount: jump });
  }

  function playerFxTick(s) {
    const t = st(s);
    const T = now();
    for (const pid of s.order) {
      const pl = s.P[pid];
      const f = fxOf(pl);
      applyMove(pl, false);
      if (f.ghostOn && (f.ghostUntil || 0) <= T) { f.ghostOn = false; A.quiet("setPlayerOpacity", pid, 1); UI.flying(pid, "ゴーストマントが切れた"); }
      // カート：メッシュを追従させ、近くの敵に体当たり
      if ((f.cartUntil || 0) > T) {
        const p = posOf(pid);
        if (p) {
          if (MeshMgr.exists(f.cartMesh)) MeshMgr.move(f.cartMesh, [p[0], meshY(p[1] + 0.35, 0.7), p[2]]);
          for (const qid of s.order) {
            if (qid === pid) continue;
            const q = posOf(qid);
            const key = pid + ">" + qid;
            if (q && hdist(p, q) < 1.7 && Math.abs(p[1] - q[1]) < 1.5 && T - (t.ramCd[key] || 0) > 900) {
              t.ramCd[key] = T;
              if (knock(s, s.P[qid], p, 16, 8)) { Fx.burst([q[0], q[1] + 1, q[2]], [255, 255, 255], 20, 5); Fx.sound(null, CFG.SFX.land, 1, 0.6, q, 30); }
            }
          }
        }
      } else if (f.cartMesh !== undefined && f.cartMesh !== null) { MeshMgr.destroy(f.cartMesh); f.cartMesh = null; }
      if ((t.accFx | 0) === 0) {
        const p = (stunned(pl) || (f.coffeeUntil || 0) > T || immune(pl)) ? posOf(pid) : null;
        if (p && stunned(pl)) Fx.ring([p[0], p[1] + 1.8, p[2]], [255, 240, 80], 0.5);
        if (p && (f.coffeeUntil || 0) > T && !stunned(pl)) Fx.dot([p[0], p[1] + 0.2, p[2]], [150, 90, 40], 0.5);
      }
    }
  }

  // ---------------- tick ----------------
  function tick(s, ms) {
    const t = st(s);
    t.accFx = ((t.accFx | 0) + 1) % 6;
    projTick(s, ms);
    mineTick(s);
    tornadoTick(s);
    laserTick(s);
    wallTick(s);
    playerFxTick(s);
    t.accBox += ms;
    if (t.accBox >= 100) { t.accBox = 0; boxTick(s); }
  }

  // ---------------- バリアウォール（ブロック + 物理格子の動的障害物） ----------------
  function placeWall(s, pl) {
    const e = eyeAndDir(pl.pid);
    const p = e.pos;
    let fx = e.dir[0], fz = e.dir[2];
    const l = Math.sqrt(fx * fx + fz * fz) || 1; fx /= l; fz /= l;
    const cx = p[0] - fx * 2.2, cz = p[2] - fz * 2.2;
    const blk = Blocks.get("barrier");
    const placed = [], cells = [];
    for (let k = -1; k <= 1; k++) {
      const x = Math.floor(cx + fz * k), z = Math.floor(cz - fx * k);
      const i = s.course.idx(x + 0.5, z + 0.5);
      const y0 = Math.floor(i >= 0 ? s.course.standY(x + 0.5, z + 0.5) : p[1]);
      for (let y = y0; y < y0 + 3; y++) {
        const b = A.quiet("getBlock", x, y, z);
        if (b !== "Air") continue;
        A.call("setBlock", x, y, z, blk);
        placed.push([x, y, z]);
      }
      if (i >= 0) { s.course.setDyn(i, y0 + 3); cells.push(i); }
    }
    if (!placed.length) return false;
    st(s).walls.push({ placed, cells, until: now() + F.WALL_MS, blk });
    Fx.burst([cx, p[1] + 1.5, cz], [180, 220, 255], 25, 3);
    return true;
  }
  function removeWall(s, w) {
    for (const c of w.placed) if (A.quiet("getBlock", c[0], c[1], c[2]) === w.blk) A.quiet("setBlock", c[0], c[1], c[2], "Air");
    if (s.course) for (const i of w.cells) s.course.clearDyn(i);
  }
  function wallTick(s) {
    const t = st(s);
    const T = now();
    t.walls = t.walls.filter((w) => { if (T < w.until) return true; removeWall(s, w); return false; });
  }
  function removeAllWalls(s) {
    const t = st(s);
    for (const w of t.walls) removeWall(s, w);
    t.walls = [];
  }

  // ---------------- 全 15 種の効果 ----------------
  const USE = {
    // 1. ロケットランチャー：向いた方向へ直進、敵 or 地面に当たると爆発
    rocket(s, pl) {
      launchProj(s, pl, "rocket", F.ROCKET_SPEED, 0, 0, [1, 0.25, 0.1], 0.45, F.ROCKET_RANGE);
      Fx.sound(null, CFG.SFX.boom, 0.5, 1.6, posOf(pl.pid) || undefined, 40);
    },
    // 2. エアホーン：周囲の敵のショットを妨害（一定時間打てない）＋ノックバック
    airhorn(s, pl) {
      const p = posOf(pl.pid);
      Fx.ring(p, [255, 255, 255], 2); Fx.ring(p, [255, 220, 120], F.AIRHORN_R * 0.6); Fx.ring(p, [255, 180, 80], F.AIRHORN_R);
      Fx.sound(null, CFG.SFX.horn, 1, 1, p, 60);
      for (const pid of s.order) {
        if (pid === pl.pid) continue;
        const q = posOf(pid);
        const o = s.P[pid];
        if (!q || dist3(p, q) > F.AIRHORN_R || immune(o)) continue;
        fxOf(o).jamUntil = now() + F.JAM_MS;
        knock(s, o, p, 11, 5);
        UI.big(pid, "📯 エアホーン！ 集中できない…", 1300, "#ffcc66");
      }
    },
    // 3. 地雷：足元に設置。起動後に踏んだ敵を空へ打ち上げる
    mine(s, pl) {
      const p = posOf(pl.pid);
      const mesh = MeshMgr.createTemp(fxTag(s), "Box", { width: 0.7, height: 0.14, depth: 0.7, diffuseColor: [0.6, 0.1, 0.1], emissiveColor: [0.5, 0.05, 0.05] },
        [p[0], meshY(p[1] + 0.08, 0.14), p[2]], F.MINE_TTL_MS);
      st(s).mines.push({ owner: pl.pid, pos: p, armAt: now() + F.MINE_ARM_MS, mesh, expire: now() + F.MINE_TTL_MS });
      UI.flying(pl.pid, "地雷を設置（" + (F.MINE_ARM_MS / 1000) + " 秒後に起動）");
    },
    // 4. ゴルフカート：高速移動＋体当たりで吹き飛ばし
    cart(s, pl) {
      const f = fxOf(pl);
      f.cartUntil = now() + F.CART_MS;
      const p = posOf(pl.pid);
      if (f.cartMesh) MeshMgr.destroy(f.cartMesh);
      f.cartMesh = MeshMgr.createTemp(fxTag(s), "Box", { width: 1.3, height: 0.7, depth: 1.8, diffuseColor: [1, 1, 1], emissiveColor: [0.3, 0.6, 0.3] },
        [p[0], meshY(p[1] + 0.35, 0.7), p[2]], F.CART_MS);
      applyMove(pl, true);
      UI.big(pl.pid, "🚗 ゴルフカート！ 体当たりで吹き飛ばせ", 1500, "#aaffaa");
    },
    // 5. 軌道レーザー：狙った敵（いなければ先頭）の頭上から極太レーザー
    laser(s, pl) {
      const tgt = aimedEnemy(s, pl, 14, 140) || leaderOtherThan(s, pl.pid, false);
      if (!tgt) { UI.flying(pl.pid, "標的がいない…"); return false; }
      const q = posOf(tgt.pid) || tgt.ball.pos;
      const warn = MeshMgr.createTemp(fxTag(s), "Box", { width: 0.25, height: 30, depth: 0.25, diffuseColor: [1, 0.1, 0.1], emissiveColor: [1, 0, 0] },
        [q[0], meshY(q[1] + 15, 30), q[2]], F.LASER_WARN_MS + 800);
      st(s).lasers.push({ owner: pl.pid, target: tgt.pid, pos: q.slice(), at: now() + F.LASER_WARN_MS, warn });
      UI.big(tgt.pid, "⚠ 軌道レーザーに狙われている！ 逃げろ！", F.LASER_WARN_MS, "#ff4444");
      UI.flying(pl.pid, tgt.name + " を軌道レーザーで狙った！");
      Fx.sound(null, CFG.SFX.laser, 0.8, 1.4, q, 60);
    },
    // 6. スプリングブーツ：ハイジャンプ
    boots(s, pl) { fxOf(pl).bootsUntil = now() + F.BOOTS_MS; applyMove(pl, true); UI.big(pl.pid, "🦘 スーパージャンプ！", 1200, "#aaffaa"); },
    // 7. 決闘ピストル：照準先の敵をスタン＋ノックバック（遠距離）
    pistol(s, pl) {
      const e = eyeAndDir(pl.pid);
      const tgt = aimedEnemy(s, pl, 9, F.PISTOL_RANGE);
      Fx.sound(null, CFG.SFX.shot, 1, 1.8, e.pos, 60);
      if (!tgt) {
        Fx.line(e.eye, [e.eye[0] + e.dir[0] * 20, e.eye[1] + e.dir[1] * 20, e.eye[2] + e.dir[2] * 20], [255, 255, 150], 12);
        UI.flying(pl.pid, "外れた！（敵に照準を合わせて撃とう）");
        return;
      }
      const q = posOf(tgt.pid);
      Fx.line(e.eye, [q[0], q[1] + 1.2, q[2]], [255, 255, 150], 14);
      if (stun(s, tgt, F.STUN_PISTOL_MS)) { knock(s, tgt, e.pos, 14, 6); Fx.burst([q[0], q[1] + 1.2, q[2]], [255, 255, 120], 20, 4); UI.flying(pl.pid, "命中！ " + tgt.name + " をスタン"); }
      else UI.flying(pl.pid, tgt.name + " には効かない（ゴースト中）");
    },
    // 8. コーヒー：移動速度＆パワー溜め速度 UP
    coffee(s, pl) { fxOf(pl).coffeeUntil = now() + F.COFFEE_MS; applyMove(pl, true); UI.big(pl.pid, "☕ カフェイン全開！", 1200, "#ffcc88"); },
    // 9. フリーズボム：投げて着弾範囲の敵を凍らせる
    freeze(s, pl) { launchProj(s, pl, "freeze", F.THROW_SPEED, F.THROW_UP, F.THROW_GRAVITY, [0.6, 0.9, 1], 0.4, 80); },
    // 10. ロケットドライバー：次の 1 打が超飛距離＋着弾爆発
    rdriver(s, pl) { fxOf(pl).rdriver = true; UI.big(pl.pid, "🚀 次のショットが超強化！", 1500, "#ffaa44"); },
    // 11. トルネードボム：着弾地点に竜巻。敵とボールを巻き上げる
    tornado(s, pl) { launchProj(s, pl, "tornado", F.THROW_SPEED, F.THROW_UP, F.THROW_GRAVITY, [0.8, 0.8, 0.85], 0.4, 80); },
    // 12. カップマグネット：10 秒間、カップ 3 ブロック以内のボールを吸い込む
    magnet(s, pl) {
      fxOf(pl).magnetUntil = now() + F.MAGNET_MS;
      Fx.ring(s.course.cupPos(), [255, 80, 80], F.MAGNET_R);
      UI.big(pl.pid, "🧲 カップマグネット ON（" + (F.MAGNET_MS / 1000) + " 秒）", 1500, "#ff8888");
    },
    // 13. バリアウォール：背後に 3×3 の壁を一時的に出す
    wall(s, pl) {
      if (!placeWall(s, pl)) { UI.flying(pl.pid, "ここには壁を置けない"); return false; }
      UI.flying(pl.pid, "背後にバリアウォール！（" + (F.WALL_MS / 1000) + " 秒）");
    },
    // 14. スワップオーブ：1 位のプレイヤーと位置（ボールごと）を入れ替える
    swap(s, pl) {
      const tgt = leaderOtherThan(s, pl.pid, true);
      if (!tgt || pl.holed) { UI.flying(pl.pid, "入れ替える相手がいない"); return false; }
      const r = MODES.battle.ranking(s);
      if (r.indexOf(pl.pid) < r.indexOf(tgt.pid)) { UI.flying(pl.pid, "あなたがトップです！（使用せず保持）"); return false; }
      if (immune(tgt)) { UI.flying(pl.pid, tgt.name + " はゴースト中で入れ替えられない"); return false; }
      const a = posOf(pl.pid), b = posOf(tgt.pid);
      Core.cancelShot(s, tgt, "スワップされた！");
      const tb = pl.ball; pl.ball = tgt.ball; tgt.ball = tb;
      const tl = pl.lastShotPos; pl.lastShotPos = tgt.lastShotPos; tgt.lastShotPos = tl;
      Core.syncBallMesh(s, pl); Core.syncBallMesh(s, tgt);
      if (a && b) { A.call("setPosition", pl.pid, b[0], b[1], b[2]); A.call("setPosition", tgt.pid, a[0], a[1], a[2]); }
      for (const q of [a, b]) if (q) Fx.burst([q[0], q[1] + 1, q[2]], [190, 80, 255], 40, 5);
      MODES.battle.onBallMoved(s, pl); MODES.battle.onBallMoved(s, tgt);
      UI.big(pl.pid, "🔄 " + tgt.name + " と入れ替わった！", 1500, "#cc88ff");
      UI.big(tgt.pid, "🔄 " + pl.name + " にスワップされた！", 1500, "#cc88ff");
    },
    // 15. ゴーストマント：透明化＋全妨害無効
    ghost(s, pl) {
      const f = fxOf(pl);
      f.ghostUntil = now() + F.GHOST_MS; f.ghostOn = true;
      A.quiet("setPlayerOpacity", pl.pid, 0.15);
      UI.big(pl.pid, "👻 ゴーストマント（" + (F.GHOST_MS / 1000) + " 秒 無敵）", 1500, "#ddddff");
    },
  };

  // ---------------- ショットへの影響 ----------------
  function gaugeMul(s, pl) { return (fxOf(pl).coffeeUntil || 0) > now() ? F.COFFEE_GAUGE : 1; }
  function modifyShot(s, pl, opts, preview) {
    const f = fxOf(pl);
    if (!f.rdriver || opts.putter) return opts;
    if (!preview) f.rdriver = false;
    return Object.assign({}, opts, { speed: opts.speed * F.RDRIVER_SPEED, special: "rdriver" });
  }
  function onShot(s, pl) {
    if (pl.lastShot && pl.lastShot.special === "rdriver") {
      Fx.explosion(pl.lastShot.start, 2, fxTag(s));
      UI.big(pl.pid, "🚀 ロケットドライバー！", 1200, "#ffaa44");
    }
  }
  function onLand(s, pl) {
    if (!pl.lastShot || pl.lastShot.special !== "rdriver" || pl.ball.blasted) return;
    pl.lastShot.special = null;
    explodeAt(s, pl.ball.pos.slice(), F.BLAST_R + 1, pl.pid, 12);
  }
  function magnet(s, pl) { return (fxOf(pl).magnetUntil || 0) > now(); }

  function hudLines(s, pl) {
    const out = [];
    const T = now();
    const f = fxOf(pl);
    const items = pl.items || [];
    for (let k = 0; k < 4; k++) out.push([(CFG.BATTLE.ITEM_SLOTS[k] + 1) + ". ", items[k] ? "★" + DEF[items[k]].name : "―", items[k] ? "#ffd84a" : "#666666"]);
    const eff = [];
    const add = (until, label) => { if ((until || 0) > T) eff.push(label + Math.ceil((until - T) / 1000) + "s"); };
    add(f.cartUntil, "🚗"); add(f.bootsUntil, "🦘"); add(f.coffeeUntil, "☕"); add(f.magnetUntil, "🧲"); add(f.ghostUntil, "👻");
    add(f.freezeUntil, "❄"); add(f.stunUntil, "💫"); add(f.jamUntil, "📯");
    if (f.rdriver) eff.push("🚀次打");
    if (eff.length) out.push(["効果 ", eff.join(" "), "#aaffff"]);
    return out;
  }

  return {
    initSession, clearHole, endSession, resetAllFx, onLeave, spawnBoxes, tick, tryUse, onSelectSlot, blocked,
    gaugeMul, modifyShot, onShot, onLand, magnet, hudLines, give, draw, DEF, USE,
  };
})();

// ----- 11_hub.js ---------------------------------------------------
// =====================================================================
// 11_hub.js  ―  ホーム（ハブ）と 3 つの待機部屋
//
//  ホーム：「バトルゴルフ」「ゴルフ」「スコアアタック」の 3 つの端末（回転するブロックのメッシュ）。
//          端末を右クリック（E / タップ）するか、端末前の色付きパッドに乗ると各待機部屋へテレポート。
//  待機部屋：金色のスタートパッドでエントリー（ノーマル/バトルはカウントダウン、スコアアタックは即開始）
//            白いパッドでホームへ戻る。チャット !home でも戻れる。
// =====================================================================

const Hub = (() => {
  const MODE_ORDER = ["battle", "normal", "score"]; // ホームでの並び（左から）
  const TERM_BLOCK = { normal: "termNormal", score: "termScore", battle: "termBattle" };
  const built = {};          // "hub" / "normal" / "score" / "battle" -> true
  const where = {};          // pid -> "hub" | mode
  const pending = {};        // pid -> 建設待ちの行き先
  const terminals = {};      // eId -> mode
  const termPads = {};       // mode -> [x,y,z] パッド中心（ホーム）
  const rooms = {
    normal: { entrants: [], countdownEnd: 0 },
    score: { queue: [] },
    battle: { entrants: [], countdownEnd: 0, stage: CFG.BATTLE.DEFAULT_STAGE },
  };

  const HC = () => CFG.HUB.center;
  const RC = (mode) => CFG.ROOMS[mode].center;
  const TERM_DX = 6, TERM_DZ = 9;        // ホームの端末位置（中心からの相対）
  function termPos(k) { const c = HC(); return [c[0] + (k - 1) * TERM_DX, c[1], c[2] + TERM_DZ]; }
  function hubSpawn() { const c = HC(); return [c[0] + 0.5, c[1] + 1.1, c[2] - 9.5]; }
  function roomSpawn(mode) { const c = RC(mode); return [c[0] + 0.5, c[1] + 1.1, c[2] - 2.5]; }
  function startPad(mode) { const c = RC(mode); return [c[0], c[1], c[2] + 4]; }
  function homePad(mode) { const c = RC(mode); return [c[0], c[1], c[2] - 6]; }
  // バトル待機部屋のステージ選択パッド（左右 3 つずつ）
  const STAGE_PAD_BLOCK = {
    meadow: ["Lime Concrete", "Grass Block"], desert: ["Sandstone", "Sand"], ice: ["Light Blue Concrete", "Ice"],
    lava: ["Magma", "Orange Concrete", "Red Concrete"], sky: ["White Concrete", "White Wool"], neon: ["Magenta Concrete", "Pink Concrete"],
  };
  function stagePadPos(k) { const c = RC("battle"); return [c[0] + (k < 3 ? -6 : 6), c[1], c[2] - 3 + (k % 3) * 3]; }

  // ---------------- 建設（チャンクがロードされてから） ----------------
  function loaded(c) {
    const b = A.quiet("getBlock", c[0], c[1], c[2]);
    return !(b === "Unloaded" || b === undefined || b === null);
  }
  const B = (k) => Blocks.get(k);
  function pickValid(list) { for (const n of list) if (Blocks.isValidName(n)) return n; return B("hubFloorA"); }
  function set(x, y, z, blk) { api.setBlock(x, y, z, blk); }
  function column(x, y1, z, y2, blk) { if (y2 >= y1) api.setBlockRect([x, y1, z], [x, y2, z], blk); }

  // 浮島の土台 + 床（floorFn(dx,dz,d) がブロック名を返す） + 金の縁 + 見えない壁
  function island(c, r, floorFn) {
    const y = c[1], H = CFG.WALL_HEIGHT;
    const base = B("hubBase"), edge = B("goldTrim"), wall = B("invisWall");
    for (let dx = -r - 2; dx <= r + 2; dx++) for (let dz = -r - 2; dz <= r + 2; dz++) {
      const d = Math.sqrt(dx * dx + dz * dz);
      const x = c[0] + dx, z = c[2] + dz;
      if (d <= r + 0.5) {
        // 下に行くほど細くなる浮島の土台
        const depth = d < r * 0.45 ? 4 : d < r * 0.75 ? 3 : 2;
        column(x, y - depth, z, y - 1, base);
        set(x, y, z, d > r - 0.7 ? edge : floorFn(dx, dz, d));
        column(x, y + 1, z, y + H + 2, "Air");
      } else if (d <= r + 1.6) {
        // 見えない壁：床の外周を囲んで落ちないようにする
        set(x, y, z, base);
        column(x, y + 1, z, y + H, wall);
      }
    }
  }
  function pad(p, blk) { for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) set(p[0] + dx, p[1], p[2] + dz, blk); }
  // 柱 + てっぺんのランプ
  function pillar(x, y, z, h, blk) { column(x, y + 1, z, y + h, blk || B("pillar")); set(x, y + h + 1, z, B("lamp")); }
  // アーチ（2 本の柱 + まぐさ）
  function arch(cx, y, z, half, h, pillarBlk, topBlk) {
    column(cx - half, y + 1, z, y + h, pillarBlk);
    column(cx + half, y + 1, z, y + h, pillarBlk);
    for (let x = cx - half; x <= cx + half; x++) set(x, y + h + 1, z, topBlk);
    set(cx, y + h + 2, z, B("lamp"));
  }
  // 花壇（外周に沿って）
  function planters(c, r, step, offset, skip) {
    for (let a = offset; a < 360 + offset; a += step) {
      const rad = a * Math.PI / 180;
      const dx = Math.round(Math.sin(rad) * (r - 1.6)), dz = Math.round(Math.cos(rad) * (r - 1.6));
      if (skip && skip(dx, dz)) continue;
      set(c[0] + dx, c[1], c[2] + dz, B("planter"));
      set(c[0] + dx, c[1] + 1, c[2] + dz, (a / step) % 2 ? B("flowerA") : B("flowerB"));
    }
  }
  function perimeterPillars(c, r, step, offset, skip) {
    for (let a = offset; a < 360 + offset; a += step) {
      const rad = a * Math.PI / 180;
      const dx = Math.round(Math.sin(rad) * (r - 1.6)), dz = Math.round(Math.cos(rad) * (r - 1.6));
      if (skip && skip(dx, dz)) continue;
      pillar(c[0] + dx, c[1], c[2] + dz, 4);
    }
  }
  // 浮かぶ名札（見えないブロックのメッシュ + 名前）
  function label(pos, text) {
    return MeshMgr.create("hub", "BloxdBlock", { blockName: B("label"), size: 0.2 }, pos, text);
  }

  const sparkles = []; // [pos, rgb] 定期的にキラキラさせる場所

  function buildHub() {
    const c = HC(), r = CFG.HUB.radius, y = c[1];
    const fa = B("hubFloorA"), fb = B("hubFloorB"), path = B("path"), green = B("putting");
    island(c, r, (dx, dz, d) => {
      if (d <= 3.6) return green;                                  // 中央のパッティンググリーン
      if (Math.abs(dx) <= 1 && dz < -3) return path;               // 入口 → 中央のレッドカーペット
      if (dz === 4 && Math.abs(dx) <= TERM_DX + 1) return path;     // 端末前の通路
      return (dx + dz) % 2 === 0 ? fa : fb;                        // 市松模様
    });
    // 中央のモニュメント：巨大な旗とゴルフボール
    column(c[0], y + 1, c[2], y + 7, B("pillar"));
    for (let k = 1; k <= 3; k++) for (let h = 5; h <= 7; h++) set(c[0] + k, y + h, c[2], B("flagBlk"));
    set(c[0], y + 8, c[2], B("goldTrim"));
    MeshMgr.create("hub", "Box", { width: 1.2, height: 1.2, depth: 1.2, diffuseColor: [1, 1, 1], emissiveColor: [0.55, 0.55, 0.55] },
      [c[0] - 1.5, y + (CFG.MESH_ORIGIN_CENTER ? 1.6 : 1), c[2] + 1.5], "");
    label([c[0] + 0.5, y + 10, c[2] + 0.5], "⛳ " + CFG.TITLE + " ⛳");
    label([c[0] + 0.5, y + 2.5, c[2] - 6.5], "↓ 奥の 3 つの端末を右クリック（E / タップ）でモード選択 ↓");
    sparkles.push([[c[0] + 0.5, y + 9, c[2] + 0.5], [255, 216, 74]]);
    // 端末：アーチ + 台座 + 回転ブロック + パッド
    MODE_ORDER.forEach((mode, k) => {
      const t = termPos(k);
      const blk = B(TERM_BLOCK[mode]);
      arch(t[0], y, t[2], 2, 4, B(CFG.ROOMS[mode].trim), B("goldTrim"));
      set(t[0], y + 1, t[2], blk);                         // 台座
      pad([t[0], y, t[2] - 3], blk);                       // 乗っても移動できるパッド
      termPads[mode] = [t[0], y, t[2] - 3];
      const id = MeshMgr.create("hub", "BloxdBlock", { blockName: blk, size: 1.3, autoRotate: true },
        [t[0] + 0.5, y + 3, t[2] + 0.5], CFG.ROOMS[mode].title);
      if (id !== null) {
        terminals[id] = mode;
        A.quiet("setTargetedPlayerSettingForEveryone", id, "interactable", true, true);
        A.quiet("setTargetedPlayerSettingForEveryone", id, "interactionPrompt", CFG.ROOMS[mode].title + " の待機部屋へ", true);
      }
      sparkles.push([[t[0] + 0.5, y + 3, t[2] + 0.5], CFG.ROOMS[mode].rgb]);
    });
    // 外周：柱（ランプ付き）と花壇。入口と端末の前は空ける
    const skip = (dx, dz) => (dz > 2 && Math.abs(dx) <= TERM_DX + 3) || (dz < -3 && Math.abs(dx) <= 2);
    perimeterPillars(c, r, 30, 15, skip);
    planters(c, r, 30, 0, skip);
  }

  function buildRoom(mode) {
    const R = CFG.ROOMS[mode], c = R.center, r = R.radius, y = c[1];
    const floor = B(R.floor), fb = B("hubFloorB"), trim = B(R.trim);
    island(c, r, (dx, dz, d) => {
      if (d > r - 1.7) return trim;
      if (Math.abs(dx) <= 1 && dz < 3 && dz > -5) return B("hubFloorA"); // 白い大理石の通路
      return (dx + dz) % 2 === 0 ? floor : fb;
    });
    // スタート（金）とホーム（白）のパッド + アーチ
    pad(startPad(mode), B("startPad"));
    arch(c[0], y, c[2] + 6, 2, 3, B("goldTrim"), B("goldTrim"));
    pad(homePad(mode), B("homePad"));
    label([c[0] + 0.5, y + 2.2, c[2] + 4.5], mode === "score" ? "▶ START（乗るとすぐ開始）" : "▶ ENTRY（乗るとエントリー）");
    label([c[0] + 0.5, y + 2.2, c[2] - 5.5], "🏠 HOME（ホームへ戻る）");
    label([c[0] + 0.5, y + 7, c[2] + 0.5], "⛳ " + R.title + " 待機部屋");
    sparkles.push([[startPad(mode)[0] + 0.5, y + 1.5, startPad(mode)[2] + 0.5], [255, 216, 74]]);
    // ステージ選択（バトルのみ）
    let skip = (dx, dz) => Math.abs(dx) <= 3 && (dz > 2 || dz < -4);
    if (mode === "battle") {
      BattleCourses.all().forEach((st, k) => {
        const p = stagePadPos(k);
        set(p[0], y, p[2], pickValid(STAGE_PAD_BLOCK[st.themeId] || ["White Concrete"]));
        label([p[0] + 0.5, y + 1.8, p[2] + 0.5], "STAGE " + st.no + " " + st.theme + "（" + st.holes.length + "H）");
      });
      const sk0 = skip;
      skip = (dx, dz) => sk0(dx, dz) || (Math.abs(Math.abs(dx) - 6) <= 1 && dz >= -4 && dz <= 4);
    }
    perimeterPillars(c, r, 90, 45, skip);   // 四隅（斜め）にランプ付きの柱
    planters(c, r, 45, 22.5, skip);
  }

  // ステップ 1 の旧ロビー（[1036,70,960]）が残っていたら片付ける
  let legacyDone = false;
  function cleanLegacy() {
    const L = CFG.LEGACY_LOBBY;
    if (legacyDone || !L || !loaded(L.center)) return;
    legacyDone = true;
    const padBlk = A.quiet("getBlock", L.pad[0], L.pad[1], L.pad[2]);
    if (padBlk !== B("startPad") && padBlk !== "Block of Gold") return; // 旧ロビーではない
    const c = L.center, r = L.radius + 1;
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) column(c[0] + dx, c[1] - 1, c[2] + dz, c[1] + 7, "Air");
    Log.info("legacy lobby removed");
  }

  function tryBuild() {
    if (!built.hub && loaded(HC())) guard("buildHub", () => { buildHub(); built.hub = true; Log.info("hub built"); });
    for (const mode of MODE_ORDER) {
      if (!built[mode] && loaded(RC(mode))) guard("buildRoom " + mode, () => { buildRoom(mode); built[mode] = true; });
    }
    guard("cleanLegacy", cleanLegacy);
    // 建設待ちだったプレイヤーを床の上へ置き直す
    for (const pid of Object.keys(pending)) {
      const dest = pending[pid];
      if (built[dest]) { delete pending[pid]; teleport(pid, dest); }
    }
  }

  let sparkAcc = 0;
  function sparkleTick(ms) {
    sparkAcc += ms;
    if (sparkAcc < 900) return;
    sparkAcc = 0;
    for (const sp of sparkles) {
      const p = sp[0], c = sp[1];
      Fx.particles({ texture: "glint", pos1: [p[0] - 0.8, p[1] - 0.5, p[2] - 0.8], pos2: [p[0] + 0.8, p[1] + 0.8, p[2] + 0.8],
        life0: 0.6, life1: 1.2, pow0: 0.2, pow1: 0.6, size0: 0.15, size1: 0.3, gravity: [0, 0.6, 0], count: 6, blend: 0, hideDist: 60,
        colors: [{ timeFraction: 0, minColor: [c[0], c[1], c[2], 1], maxColor: [255, 255, 255, 1] }, { timeFraction: 1, minColor: [c[0], c[1], c[2], 0], maxColor: [255, 255, 255, 0] }] });
    }
  }

  // 管理外メッシュの掃除範囲（ホーム・待機部屋・旧ロビー）
  function regions() {
    const out = [];
    const box = (c, r) => [[c[0] - r - 3, c[1] - 8, c[2] - r - 3], [c[0] + r + 3, c[1] + 16, c[2] + r + 3]];
    out.push(box(HC(), CFG.HUB.radius));
    for (const m in CFG.ROOMS) out.push(box(RC(m), CFG.ROOMS[m].radius));
    if (CFG.LEGACY_LOBBY) out.push(box(CFG.LEGACY_LOBBY.center, CFG.LEGACY_LOBBY.radius));
    return out;
  }

  // ---------------- 移動 ----------------
  function teleport(pid, dest) {
    const p = dest === "hub" ? hubSpawn() : roomSpawn(dest);
    A.call("setPosition", pid, p[0], p[1], p[2]);
    A.quiet("setCameraDirection", pid, [0, -0.1, 1]);
    if (!built[dest]) pending[pid] = dest;
  }
  function leaveRoomLists(pid) {
    for (const m of ["normal", "battle"]) { const e = rooms[m].entrants; const i = e.indexOf(pid); if (i >= 0) e.splice(i, 1); }
    const q = rooms.score.queue; const i = q.indexOf(pid); if (i >= 0) q.splice(i, 1);
  }
  function sendHome(pid) {
    if (Core.sessionOf(pid)) return;
    leaveRoomLists(pid);
    where[pid] = "hub";
    Core.resetPlayerView(pid);
    teleport(pid, "hub");
  }
  function sendToRoom(pid, mode) {
    if (Core.sessionOf(pid)) return;
    if (where[pid] !== mode) leaveRoomLists(pid);
    where[pid] = mode;
    Core.resetPlayerView(pid);
    teleport(pid, mode);
  }
  function goRoom(pid, mode) {
    if (Core.sessionOf(pid)) { UI.msg(pid, "ラウンド中は移動できません（!quit で抜ける）", "#ffcc66"); return; }
    sendToRoom(pid, mode);
    Fx.sound(pid, CFG.SFX.turn, 0.7, 1.2);
    UI.big(pid, CFG.ROOMS[mode].title + " 待機部屋", 1600, CFG.ROOMS[mode].color);
    const s = Core.get(mode);
    if (mode === "score") UI.msg(pid, "⏱ 金色のパッドに乗るとすぐスタート（!start でも可）。白いパッド / !home でホームへ", "#66ccff");
    else UI.msg(pid, "⛳ 金色のパッドに乗ってエントリー → " + Math.round(CFG.LOBBY_COUNTDOWN_MS / 1000) + " 秒後に開始（!start ですぐ開始）。白いパッド / !home でホームへ", CFG.ROOMS[mode].color);
    if (mode === "battle") UI.msg(pid, "ステージ選択: !stage 1〜" + BattleCourses.count() + "（現在 STAGE " + rooms.battle.stage + "「" + BattleCourses.stage(rooms.battle.stage).name + "」）", "#ffaa88");
    if (s) UI.msg(pid, "現在ラウンド進行中（HOLE " + (s.holeIdx + 1) + "/" + s.holes.length + "）。終わったら参加できます", "#ffcc66");
  }

  // ---------------- エントリー ----------------
  function entry(pid, mode, startNow) {
    if (Core.sessionOf(pid)) return;
    if (where[pid] !== mode) { goRoom(pid, mode); }
    if (mode === "score") {
      if (Core.get("score")) {
        const q = rooms.score.queue;
        if (q.indexOf(pid) < 0) q.push(pid);
        UI.msg(pid, "スコアアタックのコースは使用中です。空いたら自動で開始します（待ち " + q.indexOf(pid) + " 人目）", "#ffcc66");
        return;
      }
      Core.start("score", [pid], {});
      return;
    }
    const room = rooms[mode];
    if (Core.get(mode)) { UI.msg(pid, "現在ラウンド進行中です。終わったら参加できます！", "#ffcc66"); return; }
    if (room.entrants.indexOf(pid) < 0) {
      if (room.entrants.length >= CFG.MAX_PLAYERS) { UI.msg(pid, "満員です（最大 " + CFG.MAX_PLAYERS + " 人）", "#ff6666"); return; }
      room.entrants.push(pid);
      UI.broadcastIn(roomPlayers(mode), "⛳ " + Core.pname(pid) + " がエントリー！（" + room.entrants.length + " 人）", "#aaffaa");
      Fx.sound(pid, CFG.SFX.turn, 0.6, 1.2);
    }
    if (!room.countdownEnd) {
      room.countdownEnd = U.nowMs() + CFG.LOBBY_COUNTDOWN_MS;
      UI.broadcastIn(roomPlayers(mode), CFG.ROOMS[mode].title + " を " + Math.round(CFG.LOBBY_COUNTDOWN_MS / 1000) + " 秒後に開始！ 金色のパッドで参加", "#ffff88");
    }
    if (startNow) room.countdownEnd = U.nowMs();
  }

  function roomPlayers(mode) {
    const ids = A.quiet("getPlayerIds") || [];
    return ids.filter((p) => where[p] === mode && !Core.sessionOf(p));
  }

  function roomTick() {
    const ids = A.quiet("getPlayerIds") || [];
    for (const mode of ["normal", "battle"]) {
      const room = rooms[mode];
      room.entrants = room.entrants.filter((p) => ids.indexOf(p) >= 0 && where[p] === mode && !Core.sessionOf(p));
      if (!room.countdownEnd) continue;
      if (!room.entrants.length) { room.countdownEnd = 0; continue; }
      if (Core.get(mode)) continue;
      if (U.nowMs() >= room.countdownEnd) {
        const list = room.entrants.slice();
        room.entrants = []; room.countdownEnd = 0;
        Core.start(mode, list, mode === "battle" ? { stage: room.stage } : {});
      }
    }
    const q = rooms.score.queue;
    rooms.score.queue = q.filter((p) => ids.indexOf(p) >= 0 && where[p] === "score" && !Core.sessionOf(p));
    if (rooms.score.queue.length && !Core.get("score")) {
      const pid = rooms.score.queue.shift();
      UI.msg(pid, "お待たせしました！ スコアアタック開始", "#66ccff");
      Core.start("score", [pid], {});
    }
  }

  // ---------------- 入力 ----------------
  // 端末の右クリック：true を返したらゴルフ側の処理はしない
  function onAltAction(pid, x, y, z, targetEId) {
    if (Core.sessionOf(pid)) return false;
    if (targetEId !== null && targetEId !== undefined && terminals[targetEId]) { goRoom(pid, terminals[targetEId]); return true; }
    // 台座ブロックを右クリックした場合
    if (typeof x === "number") {
      const c = HC();
      for (let k = 0; k < MODE_ORDER.length; k++) {
        const tx = c[0] + (k - 1) * 6, tz = c[2] + 4;
        if (Math.floor(x) === tx && Math.floor(z) === tz && Math.abs(Math.floor(y) - (c[1] + 1)) <= 1) { goRoom(pid, MODE_ORDER[k]); return true; }
      }
    }
    return false;
  }

  function near(p, x, y, z) { return Math.abs(x - p[0]) <= 1 && Math.abs(z - p[2]) <= 1 && Math.abs(y - p[1]) <= 1; }
  function onStandStart(pid, x, y, z) {
    if (Core.sessionOf(pid)) return;
    for (const mode of MODE_ORDER) {
      if (termPads[mode] && near(termPads[mode], x, y, z)) { goRoom(pid, mode); return; }
      if (built[mode] && near(startPad(mode), x, y, z)) { entry(pid, mode, false); return; }
      if (built[mode] && near(homePad(mode), x, y, z)) { sendHome(pid); UI.msg(pid, "ホームに戻りました", "#aaddff"); return; }
    }
    if (built.battle) {
      for (let k = 0; k < BattleCourses.count(); k++) {
        const p = stagePadPos(k);
        if (Math.floor(x) === p[0] && Math.floor(z) === p[2] && Math.abs(y - p[1]) <= 1) {
          if (rooms.battle.stage !== k + 1) { setStage(pid, k + 1); Fx.sound(pid, CFG.SFX.turn, 0.7, 1.4); }
          return;
        }
      }
    }
  }

  function setStage(pid, n) {
    const k = parseInt(n, 10);
    if (!(k >= 1 && k <= BattleCourses.count())) { UI.msg(pid, "!stage 1〜" + BattleCourses.count() + " で指定してください", "#ff9999"); return; }
    rooms.battle.stage = k;
    const st = BattleCourses.stage(k);
    UI.broadcastIn(roomPlayers("battle").concat(where[pid] === "battle" ? [] : [pid]),
      "⚔ ステージ変更：STAGE " + k + "「" + st.name + "」（" + st.theme + "・" + st.holes.length + " ホール）", "#ffaa88");
  }

  function known(pid) { return where[pid] !== undefined; }
  function onJoin(pid) {
    where[pid] = "hub";
    teleport(pid, "hub");
  }
  function onLeave(pid) {
    leaveRoomLists(pid);
    delete where[pid];
    delete pending[pid];
  }

  // 島から落ちた・建設前のプレイヤーを戻す
  function rescue() {
    const ids = A.quiet("getPlayerIds") || [];
    for (const pid of ids) {
      const p = A.quiet("getPosition", pid);
      if (!p) continue;
      const inS = !!Core.sessionOf(pid);
      if (p[1] > CFG.RESCUE_FALL_Y && !(pending[pid] && !inS)) continue;
      if (inS) {
        const r = Core.rescuePos(pid);
        if (r && p[1] <= CFG.RESCUE_FALL_Y) A.call("setPosition", pid, r[0], r[1], r[2]);
      } else teleport(pid, where[pid] || "hub");
    }
  }

  function tick(ms) {
    tryBuild();
    roomTick();
    sparkleTick(ms || 50);
  }

  // コース・ホーム・待機部屋のブロックを保護
  function isProtected(x, y, z) {
    for (const k in CFG.ARENAS) {
      const a = CFG.ARENAS[k];
      if (x >= a.x - 2 && x <= a.x + CFG.MAX_HOLE_W + 2 && z >= a.z - 2 && z <= a.z + CFG.MAX_HOLE_L + 2 &&
          y >= BuilderStatic.floorY() - 1 && y <= BuilderStatic.clearTop() + 6) return true;
    }
    const inDisc = (c, r) => Math.abs(x - c[0]) <= r + 2 && Math.abs(z - c[2]) <= r + 2 && y >= c[1] - 5 && y <= c[1] + CFG.WALL_HEIGHT + 3;
    if (inDisc(HC(), CFG.HUB.radius)) return true;
    for (const m in CFG.ROOMS) if (inDisc(RC(m), CFG.ROOMS[m].radius)) return true;
    return false;
  }

  function info(pid) {
    const w = where[pid] || "hub";
    const r = rooms[w];
    return { where: w, room: r, built: !!built[w], stage: rooms.battle.stage };
  }

  return {
    tick, rescue, onJoin, onLeave, onAltAction, onStandStart, entry, goRoom, sendHome, sendToRoom, setStage,
    isProtected, info, known, hubSpawn, roomSpawn, regions, where, rooms, MODE_ORDER,
  };
})();

// ----- 12_ui.js ----------------------------------------------------
// =====================================================================
// 12_ui.js  ―  HUD（RightInfoText）・パワーゲージ / 方向指定ガイド（middleTextLower）・メッセージ類
// =====================================================================

const UI = (() => {
  const st = (str, color) => ({ str: String(str), style: color ? { color } : {} });

  function msg(pid, text, color) { A.call("sendMessage", pid, text, color ? { color } : undefined); }
  function broadcast(text, color) { A.call("broadcastMessage", text, color ? { color } : undefined); }
  function broadcastIn(pids, text, color) { for (const p of pids) msg(p, text, color); }
  function big(pid, text, ms, color) { A.quiet("queueMiddleTextUpper", pid, [st(text, color || "#ffffff")], ms || 1500); }
  function flying(pid, text, ms) { A.quiet("sendFlyingMiddleMessage", pid, [text], 30, ms || 1200); }
  const flyAt = {};
  function flyingThrottled(pid, text, ms) {
    const k = pid + "|" + text;
    if (flyAt[k] && U.nowMs() - flyAt[k] < 1600) return;
    flyAt[k] = U.nowMs();
    flying(pid, text, ms);
  }

  // ---------------- middleTextLower（ゲージ / ガイド） ----------------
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
    const head = st("② パワー  " + club.name + "  ", "#ffffff");
    const tail = st("  " + (rising ? "▲" : "▼") + " " + pct + "%  ~" + estY + "y" + (inJust ? "  JUST!" : "") + "  ← もう一度押して打つ", inJust ? "#ffd84a" : "#ffffff");
    setLower(pid, [head].concat(segs, [tail]), "g" + pct + (rising ? "u" : "d") + club.id);
  }

  function clearGauge(pid) { setLower(pid, "", ""); }

  // ゲージ以外の時のガイド表示
  function lowerGuide(s, pid) {
    const pl = s.P[pid];
    if (!pl || s.phase !== "play") { setLower(pid, "", "none"); return; }
    if (pl.shot.state === "power") return; // ゲージは Core が描く
    if (pl.holed) { setLower(pid, [st("ホールアウト！ 他のプレイヤーを待っています", "#88ff88")], "holed"); return; }
    if (pl.ball.moving) { setLower(pid, "", "moving"); return; }
    if (pl.shot.state === "aim") {
      const sh = pl.shot;
      const carry = sh.pred ? U.yards(U.hyp2(sh.pred.carry[0] - pl.ball.pos[0], sh.pred.carry[2] - pl.ball.pos[2])) : 0;
      const rest = sh.pred ? U.yards(U.hyp2(sh.pred.rest[0] - pl.ball.pos[0], sh.pred.rest[2] - pl.ball.pos[2])) : 0;
      const end = sh.pred && sh.pred.end !== "stop" ? (sh.pred.end === "water" ? " ⚠" + s.course.hazardName() : sh.pred.end === "ob" ? " ⚠OB" : " ⛳カップ!") : "";
      setLower(pid, [st("① 方向指定  " + sh.club.name + "  ", "#ffffff"), st("落下 " + carry + "y → 停止 " + rest + "y" + end, end ? "#ff9966" : "#ffd84a"),
        st("   ←/→ で調整・もう一度押してパワーへ・X でキャンセル", "#cccccc")], "aim" + carry + "/" + rest + end + sh.club.id);
      return;
    }
    const ok = s.rules.canShoot(s, pl);
    if (ok !== true) { setLower(pid, [st(ok, "#cccccc")], "w" + ok); return; }
    const club = Core.clubBySlot(Core.currentSlot(pid));
    const t = club ? "▶ " + club.name + "：右クリック（F / タップ）で方向指定 → パワー → ショット"
      : (s.mode === "battle" ? "▶ アイテム選択中：右クリックで使用（1〜4 番でクラブ）" : "▶ 1〜4 番でクラブを選んで右クリック");
    setLower(pid, [st(t, "#ffffaa")], "h" + (club ? club.id : "x"));
  }

  // ---------------- 風の表示（ボール→カップ方向を基準にした相対矢印） ----------------
  function windText(s, from, to) {
    const ws = s.windSpeed;
    if (ws < 0.3) return { arrow: "・", text: "無風" };
    const dx = to[0] - from[0], dz = to[2] - from[2];
    const l = Math.sqrt(dx * dx + dz * dz) || 1;
    const fx = dx / l, fz = dz / l;
    const fwd = s.wind[0] * fx + s.wind[1] * fz;
    const right = s.wind[0] * fz - s.wind[1] * fx; // 右方向 = (fz, -fx)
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
      const s = Core.sessionOf(pid);
      if (s) lowerGuide(s, pid);
      else if (lowerState[pid] && lowerState[pid] !== "") clearGauge(pid);
      const content = s ? sessionHud(s, pid) : lobbyHud(pid);
      const key = JSON.stringify(content);
      if (hudCache[pid] === key) continue; // 変化がなければ送らない
      hudCache[pid] = key;
      A.quiet("setClientOption", pid, "RightInfoText", content);
    }
  }
  function forget(pid) {
    delete hudCache[pid]; delete lowerState[pid];
    for (const k of Object.keys(flyAt)) if (k.indexOf(pid + "|") === 0) delete flyAt[k];
  }

  function line(arr, label, value, color) { arr.push(st(label, "#aaaaaa"), st(value + "\n", color || "#ffffff")); }
  const SEP = () => st("━━━━━━━━━━━━━━\n", "#555555");

  function sessionHud(s, pid) {
    const R = s.rules;
    const out = [st("⛳ " + CFG.TITLE + "  " + R.title + "\n", R.color)];
    if (s.mode === "battle" && s.data.stage) out.push(st("STAGE " + s.data.stage.no + "「" + s.data.stage.name + "」\n", "#ffaa88"));
    const hole = s.holes[s.holeIdx];
    if (!hole) return out;
    if (s.phase === "build") {
      out.push(st("HOLE " + (s.holeIdx + 1) + "/" + s.holes.length + "  PAR " + hole.par + "\n", "#ffffff"));
      out.push(st("コース生成中… " + Math.round((s.buildProgress || 0) * 100) + "%\n", "#ffff88"));
      return out;
    }
    if (s.phase === "final") {
      out.push(st("🏁 ラウンド終了\n", "#ffd84a"));
      const ranked = s.mode === "battle"
        ? s.order.slice().sort((a, b) => s.P[b].points - s.P[a].points)
        : s.order.slice().sort((a, b) => Core.totalStrokes(s.P[a]) - Core.totalStrokes(s.P[b]));
      ranked.forEach((p, k) => out.push(st((k + 1) + ". " + s.P[p].name + "  " + (s.mode === "battle" ? s.P[p].points + "pt" : Core.totalStrokes(s.P[p]) + " (" + U.toPar(Core.totalToPar(s, s.P[p])) + ")") + "\n", p === pid ? "#ffff66" : "#ffffff")));
      out.push(st("まもなく待機部屋へ戻ります\n", "#aaaaaa"));
      return out;
    }
    const pl = s.P[pid];
    const cup = s.course ? s.course.cupPos() : null;
    const tee = s.course ? s.course.teePos() : null;
    const len = cup && tee ? U.yards(U.hyp2(cup[0] - tee[0], cup[2] - tee[2])) : 0;
    out.push(st("HOLE " + (s.holeIdx + 1) + "/" + s.holes.length + "  PAR " + hole.par + "  " + len + "y\n", "#ffffff"));
    out.push(st(hole.name + "\n", "#bbbbbb"));
    if (s.mode === "battle" && s.phase === "play" && s.data.deadline) {
      const sec = Math.max(0, Math.ceil((s.data.deadline - U.nowMs()) / 1000));
      out.push(st("⏱ 残り " + Math.floor(sec / 60) + ":" + U.pad(sec % 60, 2) + "\n", sec <= 10 ? "#ff6644" : "#ffcc66"));
    }
    out.push(SEP());
    if (pl && s.course) {
      const toPar = Core.totalToPar(s, pl);
      line(out, "打数   ", pl.holed ? "ホールアウト（" + pl.lastScore + "）" : (pl.strokes + 1) + " 打目", pl.holed ? "#88ff88" : "#ffffff");
      if (s.mode === "battle") line(out, "ポイント ", pl.points + "pt", "#ffd84a");
      else line(out, "通算   ", U.toPar(toPar), toPar < 0 ? "#55ddff" : toPar > 0 ? "#ffaaaa" : "#ffffff");
      if (s.mode === "score" && s.data.rec) {
        const b = s.data.rec.best[hole.id];
        line(out, "ベスト ", (b !== null && b !== undefined ? b + " 打" : "—") + (s.data.rec.hio[hole.id] ? "  HIO×" + s.data.rec.hio[hole.id] : ""), "#66ffff");
      }
      if (!pl.holed) {
        const lie = Core.lieOf(s, pl);
        line(out, "残り   ", U.yards(Core.distToCup(s, pl)) + "y  (" + CFG.SURFACES[lie].name + ")", lie === SURF.BUNKER ? "#ffdd88" : "#ffffff");
        const w = windText(s, pl.ball.pos, cup);
        line(out, "風     ", w.arrow + " " + w.text, "#aaddff");
        const club = Core.clubBySlot(Core.currentSlot(pid));
        if (club) line(out, "クラブ ", club.name + "（最大 " + U.yards(BallPhysics.estimate(club, 1).total) + "y）", "#ffff88");
        else line(out, "クラブ ", "1〜4 番で選択", "#ff9999");
      }
      if (s.mode === "battle") {
        out.push(SEP());
        for (const l of BItems.hudLines(s, pl)) line(out, l[0], l[1], l[2]);
      }
    }
    out.push(SEP());
    const order = s.mode === "battle" ? MODES.battle.ranking(s) : s.order;
    for (const p of order) {
      const q = s.P[p];
      if (!q) continue;
      const isTurn = s.turn === p;
      out.push(st((isTurn ? "▶ " : "   ") + q.name + "  " + R.hudStatus(s, q) + "\n", isTurn ? "#ffff66" : p === pid ? "#ffffaa" : q.holed ? "#88ff88" : "#dddddd"));
    }
    out.push(st("コイン " + Coins.get(pid) + "\n", "#ffd84a"));
    return out;
  }

  function lobbyHud(pid) {
    const inf = Hub.info(pid);
    const out = [st("⛳ " + CFG.TITLE + "\n", "#7cff6b")];
    if (inf.where === "hub") {
      out.push(st("ホーム\n", "#ffffff"));
      out.push(st("端末を右クリック（E / タップ）\nまたは端末前のパッドに乗って\n各モードの待機部屋へ\n", "#ffff88"));
      out.push(SEP());
      for (const m of Hub.MODE_ORDER) {
        const s = Core.get(m);
        out.push(st(CFG.ROOMS[m].title + "：" + (s ? "プレイ中 " + s.order.length + "人（H" + (s.holeIdx + 1) + "/" + s.holes.length + "）" : "空き") + "\n", CFG.ROOMS[m].color));
      }
      out.push(st("チャット: !golf !score !battle\n", "#aaaaaa"));
    } else {
      const m = inf.where;
      out.push(st(CFG.ROOMS[m].title + " 待機部屋\n", CFG.ROOMS[m].color));
      const s = Core.get(m);
      if (m === "battle") {
        const stg = BattleCourses.stage(inf.stage);
        out.push(st("STAGE " + inf.stage + "「" + stg.name + "」" + stg.theme + "\n", "#ffaa88"));
        out.push(st("!stage 1〜" + BattleCourses.count() + " で変更\n", "#aaaaaa"));
      }
      if (s) out.push(st("ラウンド進行中（HOLE " + (s.holeIdx + 1) + "/" + s.holes.length + "）\n", "#ffcc66"));
      if (m === "score") {
        const q = inf.room.queue;
        out.push(st("金色のパッド / !start ですぐ開始\n", "#ffff88"));
        if (q.length) out.push(st("待ち " + q.length + " 人" + (q.indexOf(pid) >= 0 ? "（あなたは " + (q.indexOf(pid) + 1) + " 番目）" : "") + "\n", "#ffcc66"));
        const bt = Db.getNum(pid, CFG.SCORE.DB + "best_total");
        const hio = Db.getNum(pid, CFG.SCORE.DB + "hio_total");
        out.push(st("ベスト合計: " + (bt !== null ? bt + " 打" : "—") + "\nホールインワン通算: " + (hio || 0) + " 回\n", "#66ffff"));
      } else {
        out.push(st("金色のパッド / !join でエントリー\n", "#ffff88"));
        if (inf.room.countdownEnd) {
          const sec = Math.max(0, Math.ceil((inf.room.countdownEnd - U.nowMs()) / 1000));
          out.push(st("エントリー " + inf.room.entrants.length + " 人 ・ 開始まで " + sec + " 秒\n", "#88ff88"));
          out.push(st("!start ですぐ開始\n", "#aaaaaa"));
        }
      }
      out.push(st("白いパッド / !home でホームへ\n", "#aaaaaa"));
    }
    out.push(SEP());
    out.push(st("ショット: 右クリック×3\n①方向（マップ）②パワー開始③決定\n←/→: 方向調整  X: キャンセル\n", "#dddddd"));
    out.push(st("コイン " + Coins.get(pid) + "\n", "#ffd84a"));
    return out;
  }

  function help(pid) {
    const lines = [
      "―― " + CFG.TITLE + " 操作説明 ――",
      "・ホーム：3 つの端末（バトルゴルフ / ゴルフ / スコアアタック）を右クリックかパッドに乗って待機部屋へ",
      "・ホットバー 1:ドライバー 2:アイアン 3:ウェッジ 4:パター（バトルは 6〜9 番がアイテム）",
      "・ショットは 3 ステップ：",
      "   ① 右クリック（F / タップ）→ マップ視点で方向指定。黄色い板 = 落下点、赤い板 = 止まる位置",
      "      ←/→ キー（またはマウス）で向きを調整、1〜4 でクラブを替えると予測も変わる",
      "   ② もう一度押す → 方向決定・パワーゲージ開始（落下予測がゲージに合わせて動く）",
      "   ③ もう一度押す → ショット！ 上昇中の金色ゾーンで止めるとナイスショット",
      "・X キーでショットをキャンセル。ラフ=飛距離減 / バンカー=減速 / 池・OB=1 打罰",
      "・スコアアタック：R キー / 9 番（時計）/ !retry で即リトライ、!restart で最初から",
      "・バトル：自分のボールまで走って打つ。光る箱でアイテム、6〜9 番を選んで右クリックで使用",
      "・コマンド: !home !golf !score !battle !join !start !stage N !retry !restart !score !quit",
    ];
    msg(pid, lines.join("\n"), "#aaffaa");
  }

  function scorecard(pid) {
    const s = Core.sessionOf(pid);
    if (!s) { msg(pid, "ラウンド中ではありません", "#cccccc"); return; }
    const lines = ["―― スコアカード ――", "PAR: " + s.holes.map((h) => h.par).join(" ")];
    for (const p of s.order) {
      const q = s.P[p];
      lines.push(q.name + ": " + s.holes.map((h, i) => (q.scores[i] ? q.scores[i] : "-")).join(" ") + "  (" + U.toPar(Core.totalToPar(s, q)) + ")" + (s.mode === "battle" ? "  " + q.points + "pt" : ""));
    }
    msg(pid, lines.join("\n"), "#ffffff");
  }

  return { forget, msg, broadcast, broadcastIn, big, flying, flyingThrottled, gauge, clearGauge, refreshAll, help, scorecard, windText };
})();

// ----- 13_main.js --------------------------------------------------
// =====================================================================
// 13_main.js  ―  Bloxd.io コールバック登録（エントリポイント）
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

const Main = (() => {
  let hudAcc = 0, slowAcc = 0, orphanAcc = CFG.ORPHAN_SWEEP_MS; // 起動直後に 1 回掃除する
  const joined = {};

  // 管理外メッシュの掃除範囲：3 つのアリーナ全体（レーザー等の高さ込み）+ ホーム・待機部屋
  function sweepRects() {
    const out = Hub.regions();
    for (const k in CFG.ARENAS) {
      const a = CFG.ARENAS[k];
      out.push([[a.x - 4, BuilderStatic.floorY() - 4, a.z - 4], [a.x + CFG.MAX_HOLE_W + 4, BuilderStatic.clearTop() + 45, a.z + CFG.MAX_HOLE_L + 4]]);
    }
    return out;
  }

  function tick(ms) {
    golfBoot();
    Timers.run();
    MeshMgr.sweep();          // 寿命切れの演出メッシュを必ず削除
    Hub.tick(ms);
    Core.tick(ms);
    hudAcc += ms; slowAcc += ms; orphanAcc += ms;
    if (hudAcc >= CFG.HUD_INTERVAL_MS) { hudAcc = 0; guard("hud", () => UI.refreshAll()); }
    if (slowAcc >= 1000) {
      slowAcc = 0;
      // ワールドコードの再起動直後など、onPlayerJoin が来ないまま居るプレイヤーも迎え入れる
      for (const pid of A.quiet("getPlayerIds") || []) if (!joined[pid]) guard("lateJoin", () => onJoin(pid));
      guard("rescue", () => Hub.rescue());
    }
    // 再起動前に作られた旗・ボール・端末など、記録に無いメッシュを消す
    if (orphanAcc >= CFG.ORPHAN_SWEEP_MS) { orphanAcc = 0; guard("orphans", () => MeshMgr.sweepOrphans(sweepRects())); }
  }

  const BUTTONS = [
    { id: "golf_shot", icon: "flag", keycode: "KeyF", description: "ショット（右クリックと同じ）" },
    { id: "aim_left", icon: "arrow-left", keycode: "ArrowLeft", description: "方向を左へ" },
    { id: "aim_right", icon: "arrow-right", keycode: "ArrowRight", description: "方向を右へ" },
    { id: "aim_cancel", icon: "xmark", keycode: "KeyX", description: "ショットをキャンセル" },
    { id: "retry", icon: "rotate-left", keycode: "KeyR", description: "スコアアタック：即リトライ" },
  ];

  function onJoin(pid) {
    if (joined[pid]) return;
    joined[pid] = true;
    golfBoot();
    A.quiet("setClientOptions", pid, { invincible: true, fallDamage: false, customButtons: BUTTONS });
    Core.giveClubs(pid);
    Core.clearExtraSlots(pid);
    Coins.init(pid);
    Hub.onJoin(pid);
    UI.msg(pid, "⛳ " + CFG.TITLE + " へようこそ！ ホームの端末（バトルゴルフ / ゴルフ / スコアアタック）を右クリックして待機部屋へ（!help で操作説明）", "#aaffaa");
  }

  function onLeave(pid) {
    delete joined[pid];
    Core.leave(pid);
    Hub.onLeave(pid);
    UI.forget(pid);
  }

  function onChat(pid, raw) {
    const m = String(raw || "").trim().toLowerCase();
    const s = Core.sessionOf(pid);
    const parts = m.split(/\s+/);
    switch (parts[0]) {
      case "!help": UI.help(pid); return false;
      case "!score":
      case "!card": if (s) { UI.scorecard(pid); return false; } if (parts[0] === "!score") { Hub.goRoom(pid, "score"); } return false;
      case "!home": case "!lobby": if (!s) Hub.sendHome(pid); else UI.msg(pid, "ラウンド中です（!quit で抜ける）", "#ffcc66"); return false;
      case "!golf": case "!normal": if (!s) Hub.goRoom(pid, "normal"); return false;
      case "!battle": if (!s) Hub.goRoom(pid, "battle"); return false;
      case "!sa": case "!scoreattack": if (!s) Hub.goRoom(pid, "score"); return false;
      case "!join": case "!start": case "!solo": {
        if (s) return false;
        const w = Hub.info(pid).where;
        if (w === "hub") { UI.msg(pid, "先に端末から待機部屋へ移動してください（!golf / !score / !battle）", "#ffcc66"); return false; }
        Hub.entry(pid, w, parts[0] !== "!join");
        return false;
      }
      case "!stage": Hub.setStage(pid, parts[1]); return false;
      case "!retry": if (s && s.rules.onRetry) s.rules.onRetry(s, s.P[pid]); return false;
      case "!restart": if (s && s.rules.restart) s.rules.restart(s); return false;
      case "!end": case "!quit":
        if (s) {
          if (s.order.length <= 1) { Core.end(s, false); }
          else { UI.broadcastIn(s.order, Core.pname(pid) + " がラウンドを抜けました", "#ffaaaa"); Core.leave(pid); Core.clearExtraSlots(pid); Hub.sendToRoom(pid, s.mode); }
        }
        return false;
      default: return undefined;
    }
  }

  return { tick, onJoin, onLeave, onChat };
})();

tick = (ms) => { guard("tick", () => Main.tick(ms || 50)); };

onPlayerJoin = (playerId) => { guard("onPlayerJoin", () => Main.onJoin(playerId)); };

onPlayerLeave = (playerId) => { guard("onPlayerLeave", () => Main.onLeave(playerId)); };

// 右クリック / E / タップ：長押し中は 50〜150ms ごとに繰り返し呼ばれるので Core 側で押下判定する
onPlayerAltAction = (playerId, x, y, z, block, targetEId) => {
  guard("onPlayerAltAction", () => {
    if (Hub.onAltAction(playerId, x, y, z, targetEId)) return;
    Core.onAltAction(playerId);
  });
};

// 予備：右クリックが onPlayerClick 側にだけ届く環境向け（AltAction と同時に来ても押下判定で 1 回にまとまる）
// ※ onPlayerAttemptAltAction で "preventAction" を返すと onPlayerAltAction 自体が止まる恐れがあるので使わない
onPlayerClick = (playerId, wasAltClick) => {
  if (!wasAltClick) return;
  guard("onPlayerClick", () => Core.onAltAction(playerId));
};

onPlayerPressedButton = (playerId, buttonId) => {
  guard("onPlayerPressedButton", () => {
    if (buttonId === "golf_shot") Core.onAltAction(playerId);
    else Core.onButton(playerId, buttonId, true);
  });
};

onPlayerReleasedButton = (playerId, buttonId) => {
  guard("onPlayerReleasedButton", () => Core.onButton(playerId, buttonId, false));
};

onPlayerSelectInventorySlot = (playerId, slotIndex) => {
  guard("onPlayerSelectInventorySlot", () => Core.onSelectSlot(playerId, slotIndex));
};

onPlayerChat = (playerId, chatMessage) => {
  let r;
  guard("onPlayerChat", () => { r = Main.onChat(playerId, chatMessage); });
  return r;
};

onBlockStandStart = (playerId, x, y, z, blockName) => {
  guard("onBlockStandStart", () => Hub.onStandStart(playerId, x, y, z, blockName));
};

// コース・ホーム・待機部屋のブロックは壊させない（それ以外の場所はワールド主が自由に編集できる）
onPlayerAttemptChangeBlock = (playerId, x, y, z) => {
  let r;
  guard("onPlayerAttemptChangeBlock", () => { if (Core.sessionOf(playerId) || Hub.isProtected(x, y, z)) r = "preventChange"; });
  return r;
};

// クラブ・アイテムは捨てられない
onPlayerDropItem = (playerId) => "preventDrop";

onRespawnRequest = (playerId) => {
  let pos;
  guard("onRespawnRequest", () => { pos = Core.rescuePos(playerId) || Hub.hubSpawn(); });
  return pos;
};

// ----- courses_battle/00_index.js ----------------------------------
// =====================================================================
// courses_battle/00_index.js  ―  バトルゴルフのステージ登録（6 ステージ × 5 ホール = 30 ホール）
//
//  各ステージファイル（01_meadow.js 〜 06_neon.js）は純粋なデータ（設計図）だけを持つ。
//  形式は 03_courses_normal.js と同じ + 以下：
//    theme : CFG.THEMES のキー（ブロック・地面挙動の上書き）
//    items : [[x, z], ...]  アイテムボックスの位置（void / 水の上は自動で除外）
//  ステージ定義： { no, id, name, theme(表示名), themeId, planned(予定ホール数), holes:[設計図...] }
//  まだ 5 ホール揃っていないステージは planned との差を「予定」として表示する（遊べるのは収録分だけ）。
// =====================================================================

const BattleCourses = (() => {
  let cache = null;
  function list() {
    if (cache) return cache;
    const raw = [STAGE_MEADOW, STAGE_DESERT, STAGE_ICE, STAGE_LAVA, STAGE_SKY, STAGE_NEON];
    cache = raw.map((st, k) => {
      const holes = st.holes.map((h, i) => Object.assign({ theme: st.themeId, id: "B" + (k + 1) + "-" + (i + 1) }, h));
      return Object.assign({}, st, { no: k + 1, holes });
    });
    return cache;
  }
  function stage(n) { const l = list(); return l[(n | 0) - 1] || l[0]; }
  function count() { return list().length; }
  function all() { return list(); }
  return { stage, count, all };
})();

// ----- courses_battle/01_meadow.js ---------------------------------
// =====================================================================
// courses_battle/01_meadow.js  ―  STAGE 1「草原」：広いフェアウェイで走りやすい入門ステージ（5 ホール収録）
// =====================================================================

const STAGE_MEADOW = {
  id: "meadow", name: "グリーンメドウ", theme: "草原", themeId: "meadow", planned: 5,
  holes: [
    {
      name: "ひろびろスタート", par: 3, desc: "まっすぐ広い。走ってボールを追いかけろ！",
      size: [50, 96], wind: [0, 3], tee: [25, 6], cup: [25, 76],
      hills: [{ x: 10, z: 40, r: 9, h: 2 }, { x: 40, z: 52, r: 8, h: 1 }],
      paint: [
        { s: "fairway", path: [[25, 10], [25, 70]], w: 16 },
        { s: "green", circle: [25, 76, 7] },
        { s: "bunker", circle: [16, 70, 3] },
        { s: "bunker", circle: [34, 82, 3] },
      ],
      trees: [[6, 22], [44, 26], [8, 62], [42, 68]],
      items: [[18, 30], [32, 30], [25, 48], [14, 58], [36, 58]],
    },
    {
      name: "ツインフェアウェイ", par: 4, desc: "左右 2 本のルート。真ん中は池",
      size: [64, 140], wind: [1, 4], tee: [32, 6], cup: [32, 122],
      hills: [{ x: 32, z: 100, r: 10, h: 2 }],
      paint: [
        { s: "fairway", path: [[32, 10], [18, 50], [22, 112]], w: 12 },
        { s: "fairway", path: [[32, 10], [46, 50], [42, 112]], w: 12 },
        { s: "water", ellipse: [32, 66, 7, 16] },
        { s: "green", circle: [32, 121, 8] },
        { s: "bunker", circle: [22, 116, 3] },
        { s: "bunker", circle: [42, 128, 3] },
      ],
      trees: [[8, 30], [56, 34], [32, 34], [8, 90], [56, 92]],
      items: [[18, 40], [46, 40], [22, 80], [42, 80], [32, 96], [32, 22]],
    },
    {
      name: "ドッグレッグの丘", par: 4, desc: "右に大きく曲がる。木を越えてショートカット！",
      size: [80, 150], wind: [1, 5], tee: [14, 8], cup: [64, 130],
      hills: [{ x: 44, z: 60, r: 16, h: 3 }, { x: 70, z: 40, r: 10, h: 2 }],
      paint: [
        { s: "fairway", path: [[14, 12], [16, 70], [40, 102], [62, 124]], w: 14 },
        { s: "green", circle: [64, 129, 7] },
        { s: "bunker", circle: [26, 80, 3.5] },
        { s: "bunker", circle: [56, 120, 3] },
      ],
      trees: [[30, 50], [34, 60], [38, 70], [44, 78], [26, 40], [8, 100], [70, 104]],
      items: [[16, 40], [18, 70], [38, 96], [52, 110], [50, 70]],
    },
    {
      name: "池越えショート", par: 3, desc: "池を越えて一直線。人は池の横を走って回り込め",
      size: [56, 100], wind: [2, 5], tee: [28, 6], cup: [28, 80], teeRaise: 1,
      paint: [
        { s: "fairway", rect: [20, 60, 36, 72] },
        { s: "water", ellipse: [28, 44, 19, 11] },
        { s: "green", circle: [28, 79, 7] },
        { s: "bunker", circle: [20, 86, 3] },
      ],
      trees: [[5, 70], [50, 72]],
      items: [[5, 44], [51, 44], [28, 64], [12, 24], [44, 24]],
    },
    {
      name: "グランドフィナーレ", par: 5, desc: "小川越えのロングホール。アイテムで逆転を狙え！",
      size: [84, 210], wind: [1, 6], tee: [42, 6], cup: [42, 190], greenRaise: 1,
      hills: [{ x: 20, z: 60, r: 12, h: 2 }, { x: 64, z: 150, r: 12, h: 2 }],
      paint: [
        { s: "fairway", path: [[42, 10], [30, 60], [52, 110], [42, 180]], w: 16 },
        { s: "water", rect: [6, 118, 77, 121] },
        { s: "green", circle: [42, 189, 8] },
        { s: "bunker", circle: [30, 176, 3.5] },
        { s: "bunker", circle: [55, 196, 3] },
        { s: "bunker", circle: [44, 84, 4] },
      ],
      trees: [[10, 30], [72, 36], [14, 100], [70, 96], [20, 150], [74, 170]],
      items: [[30, 40], [54, 40], [42, 70], [24, 104], [60, 104], [42, 136], [30, 160], [56, 160]],
    },
  ],
};

// ----- courses_battle/02_desert.js ---------------------------------
// =====================================================================
// courses_battle/02_desert.js  ―  STAGE 2「砂漠」：バンカーだらけ・サボテン（1 ホール収録 / 5 予定）
// =====================================================================

const STAGE_DESERT = {
  id: "desert", name: "サンドストーム砂漠", theme: "砂漠", themeId: "desert", planned: 5,
  holes: [
    {
      name: "サボテン街道", par: 4, desc: "フェアウェイ以外は砂だらけ。サボテンに注意",
      size: [60, 130], wind: [3, 7], tee: [30, 6], cup: [30, 112],
      hills: [{ x: 12, z: 50, r: 12, h: 3 }, { x: 48, z: 80, r: 12, h: 3 }],
      paint: [
        { s: "bunker", rect: [3, 14, 56, 104] },
        { s: "fairway", path: [[30, 10], [22, 50], [38, 90], [30, 104]], w: 9 },
        { s: "bunker", circle: [30, 64, 4] },
        { s: "green", circle: [30, 111, 7] },
      ],
      trees: [[12, 30, 3], [46, 36, 3], [10, 70, 3], [50, 60, 3], [20, 96, 3], [42, 100, 3]],
      items: [[22, 40], [38, 40], [30, 76], [20, 86], [40, 92]],
    },
  ],
};

// ----- courses_battle/03_ice.js ------------------------------------
// =====================================================================
// courses_battle/03_ice.js  ―  STAGE 3「氷雪」：ツルツル滑るフェアウェイ（1 ホール収録 / 5 予定）
// =====================================================================

const STAGE_ICE = {
  id: "ice", name: "フローズンピーク", theme: "氷雪", themeId: "ice", planned: 5,
  holes: [
    {
      name: "アイスリンク", par: 3, desc: "フェアウェイは氷。転がりすぎに注意！",
      size: [52, 110], wind: [2, 6], tee: [26, 6], cup: [26, 90],
      tilt: [0, 0.02],
      paint: [
        { s: "fairway", path: [[26, 10], [26, 82]], w: 14 },
        { s: "water", ellipse: [12, 64, 5, 8] },
        { s: "water", ellipse: [40, 50, 5, 8] },
        { s: "green", circle: [26, 89, 7] },
        { s: "bunker", circle: [26, 99, 3] },
      ],
      trees: [[6, 30], [46, 30], [6, 84], [46, 84]],
      items: [[20, 34], [32, 34], [26, 60], [18, 76], [34, 76]],
    },
  ],
};

// ----- courses_battle/04_lava.js -----------------------------------
// =====================================================================
// courses_battle/04_lava.js  ―  STAGE 4「溶岩」：溶岩の川と黒曜石の壁（1 ホール収録 / 5 予定）
// =====================================================================

const STAGE_LAVA = {
  id: "lava", name: "ボルケーノ回廊", theme: "溶岩", themeId: "lava", planned: 5,
  holes: [
    {
      name: "溶岩回廊", par: 4, desc: "溶岩の川を 2 本越える。落ちたら 1 打罰",
      size: [64, 140], wind: [0, 4], tee: [32, 6], cup: [32, 122],
      hills: [{ x: 32, z: 100, r: 12, h: 2 }],
      paint: [
        { s: "fairway", path: [[32, 10], [32, 116]], w: 14 },
        { s: "water", rect: [5, 40, 46, 44] },
        { s: "water", rect: [18, 84, 58, 88] },
        { s: "green", circle: [32, 121, 7] },
        { s: "bunker", circle: [24, 114, 3] },
      ],
      walls: [{ rect: [12, 60, 14, 68], h: 3 }, { rect: [48, 60, 50, 68], h: 3 }, { rect: [30, 70, 34, 71], h: 2 }],
      trees: [[8, 100, 3], [56, 30, 3]],
      items: [[52, 42], [10, 86], [32, 62], [20, 100], [44, 100]],
    },
  ],
};

// ----- courses_battle/05_sky.js ------------------------------------
// =====================================================================
// courses_battle/05_sky.js  ―  STAGE 5「空中島」：浮島を細い橋でつなぐ。島の外は奈落（OB）
//   （1 ホール収録 / 5 予定）  ※ void で全面を空にしてから島を塗る。obBorder: 0
// =====================================================================

const STAGE_SKY = {
  id: "sky", name: "スカイアイランズ", theme: "空中島", themeId: "sky", planned: 5,
  holes: [
    {
      name: "浮島めぐり", par: 4, desc: "島から島へ。橋から落ちないように走れ！",
      size: [70, 130], wind: [3, 8], tee: [20, 10], cup: [50, 116], obBorder: 0,
      paint: [
        { s: "void", rect: [0, 0, 69, 129] },
        { s: "rough", circle: [20, 12, 9] },
        { s: "fairway", circle: [20, 12, 6] },
        { s: "rough", path: [[20, 18], [26, 44]], w: 3 },
        { s: "rough", circle: [28, 52, 11] },
        { s: "fairway", circle: [28, 52, 8] },
        { s: "rough", path: [[34, 60], [46, 84]], w: 3 },
        { s: "rough", circle: [48, 90, 9] },
        { s: "fairway", circle: [48, 90, 6] },
        { s: "rough", path: [[48, 98], [50, 108]], w: 3 },
        { s: "rough", circle: [50, 116, 9] },
        { s: "green", circle: [50, 116, 6] },
        { s: "bunker", circle: [28, 60, 2.5] },
      ],
      trees: [[14, 48], [56, 86]],
      items: [[24, 16], [24, 30], [30, 52], [40, 72], [48, 90], [46, 112]],
    },
  ],
};

// ----- courses_battle/06_neon.js -----------------------------------
// =====================================================================
// courses_battle/06_neon.js  ―  STAGE 6「ネオン立体」：段差と壁が入り組む立体コース（1 ホール収録 / 5 予定）
// =====================================================================

const STAGE_NEON = {
  id: "neon", name: "ネオンシティ", theme: "ネオン立体", themeId: "neon", planned: 5,
  holes: [
    {
      name: "ネオンタワー", par: 4, desc: "段々のフェアウェイと光る壁。高低差を読め！",
      size: [60, 140], wind: [0, 3], tee: [30, 6], cup: [30, 124], greenRaise: 3,
      tilt: [0, 0.025],
      hills: [{ x: 14, z: 70, r: 10, h: 3 }, { x: 46, z: 70, r: 10, h: 3 }],
      paint: [
        { s: "fairway", path: [[30, 10], [30, 116]], w: 16 },
        { s: "green", circle: [30, 123, 7] },
        { s: "bunker", circle: [30, 96, 3] },
      ],
      walls: [
        { rect: [16, 36, 24, 37], h: 2 }, { rect: [36, 36, 44, 37], h: 2 },
        { rect: [26, 56, 34, 57], h: 3 },
        { rect: [12, 84, 20, 85], h: 2 }, { rect: [40, 84, 48, 85], h: 2 },
        { rect: [22, 110, 23, 116], h: 3 }, { rect: [37, 110, 38, 116], h: 3 },
      ],
      items: [[30, 30], [16, 50], [44, 50], [30, 74], [20, 100], [40, 100]],
    },
  ],
};

