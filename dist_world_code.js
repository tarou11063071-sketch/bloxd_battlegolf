// =====================================================================
// Bloxd Golf  World Code  (version 0.5.0)
// 自動生成ファイル：直接編集せず src/ を編集して `node build.js` を実行してください。
// 使い方：Bloxd.io のワールドで F8 → World Code にこのファイルの中身を全部貼り付けて保存。
// files: 00_util.js, 01_config.js, 02_course_gen.js, 03_courses_normal.js, 04_ball_physics.js, 05_mesh_fx.js, 06_session.js, 07_mode_normal.js, 08_mode_score.js, 09_mode_battle.js, 10_items.js, 10b_cpu.js, 11_hub.js, 12_ui.js, 13_main.js, courses_battle/00_index.js, courses_battle/01_meadow.js, courses_battle/02_desert.js, courses_battle/03_ice.js, courses_battle/04_lava.js, courses_battle/05_sky.js, courses_battle/06_neon.js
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

// ---------------------------------------------------------------------
// 仮想プレイヤー（CPU ライバル）。id は "cpu:" で始まる文字列。
// A.call / A.quiet の第 1 引数が仮想プレイヤーなら api を呼ばずに handler（Cpu モジュール）へ回す
// → ゲームロジック側はプレイヤーと CPU を区別せずに getPosition / applyImpulse などを呼べる
// ---------------------------------------------------------------------
const Virt = (() => {
  const ents = {};
  let handler = null;
  function has(id) { return typeof id === "string" && id.indexOf("cpu:") === 0 && !!ents[id]; }
  function add(id) { ents[id] = true; }
  function remove(id) { delete ents[id]; }
  function setHandler(fn) { handler = fn; }
  function handle(name, args) { return handler ? handler(name, args) : undefined; }
  return { has, add, remove, setHandler, handle };
})();

// api.xxx を「存在すれば・例外を握りつぶして」呼ぶ
const A = (() => {
  function has(name) {
    try { return typeof api !== "undefined" && typeof api[name] === "function"; } catch (e) { return false; }
  }
  function call(name, ...args) {
    if (Virt.has(args[0])) { try { return Virt.handle(name, args); } catch (e) { Log.err("virt." + name, e); return undefined; } }
    if (!has(name)) return undefined;
    try { return api[name](...args); } catch (e) { Log.err("api." + name, e); return undefined; }
  }
  // 失敗を静かに無視する版（効果音など、無くても困らないもの）
  function quiet(name, ...args) {
    if (Virt.has(args[0])) { try { return Virt.handle(name, args); } catch (e) { return undefined; } }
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
  VERSION: "0.5.0",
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
  FLOOR_DEPTH: 3,        // 一番低い地面（H_MIN）の下に敷く土の層数（土の下端の下限）
  SOIL_SKIN: 3,          // 地表の下に敷く土の段数（崖の側面は隣の低い地表まで自動で埋める）
  H_MIN: -4,             // 設計図の高さの範囲（BASE_Y からの相対・整数）。塔・高台・谷を作れる
  H_MAX: 18,
  CLEAR_HEIGHT: 28,      // BASE_Y から上をこの高さまで Air で掃除する（前ホールの残骸・木・橋を消す）
  MAX_HOLE_W: 90,        // 設計図の最大サイズ（アリーナ間隔 200 未満に収める）
  MAX_HOLE_L: 330,
  // コースの周りの景色（テーマ別の山・木・メサ・雪山・火山岩・雲・ビル街）。コースの外側 MARGIN 列に生成し、片付けも一緒に行う
  //   ワールド座標基準のノイズなので、同じテーマのホールが続けば景色はほぼ変わらず差分書き込みもごくわずか
  SCENERY: { ON: true, MARGIN: 14 },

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

  // バトルの自動の地形・構造物（ラフに丘・塔・家・アーチ・柱。ホールごとに決まった形）
  AUTO_DECOR: {
    ON: true, MAX: 5, PER_LEN: 70, LINE_CLEAR: 12, GAP: 6,
    DEFAULT: { mound: 4, kinds: ["tower", "house", "arch"], towerH: [5, 9] },
  },
  MINIGAME: { ON: true, PLATFORM_R: 5, MAX_STARS: 6, WIN_COINS: 5 }, // 生成待ちのミニゲーム（見学台の半径・スターの数・勝者のコイン）
  MINIMAP: { ON: true, W: 12, H: 16 },   // 右 HUD のミニマップ（■ の数：横 W・縦 H まで。ホールの形に合わせて縮尺）
  STRIPES: true,           // フェアウェイ・グリーンに芝刈りの縞模様をつける（ブロック候補 fairway2 / green2）

  // ---- 生成エンジン -------------------------------------------------
  RECT_MAX: 360,                 // setBlockRect 1 回の上限（実機の ApiError より）
  BUILD_BUDGET_PER_TICK: 30000,  // 1tick あたりに設置する最大ブロック数（setBlock は大量設置向けに最適化済み）
  BUILD_MS_PER_TICK: 22,         // 1tick あたりに生成へ使う最大時間（ms）。重いサーバーでも tick を止めない
  BUILD_BG_BUDGET_PER_TICK: 6000, // プレイ中に裏で景色を作る時の 1tick の量（プレイを重くしない）
  BUILD_RETRY_MS: 900,           // 未ロードチャンクを待つ最大時間（以後は視点移動して再試行）
  BUILD_GIVEUP_MS: 3500,         // それでも無理なら強制設置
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
    BUMPER_E: 1.3,       // バンパー壁の反発（1 超 = 当たると加速して跳ね返る）
    BUMPER_MIN: 7,        // バンパーで跳ね返った後の最低速度
    BUMPER_MAX: 26,
    SLOPE_ACCEL: 6.5,     // 斜面を転がる時の加速（傾き 1 = 45°あたり）
    PAD_CD: 0.35,         // ジャンプ台の再発動までの秒数
    BOOST_LAT_DAMP: 2.5,  // ダッシュパネル：進行方向と直交する速度の減衰（1 秒あたり）
  },

  // ---- 地形ギミック（プレイヤー側の効果） ----
  GIMMICK: {
    PLAYER_PAD_H: 0.9,    // ジャンプ台の速度 → プレイヤーへ与える速度の倍率（横）
    PLAYER_PAD_V: 1.35,   //                                          （縦）
    PLAYER_PAD_CD_MS: 700,
    BOOST_PLAYER: 9,      // ダッシュパネルに乗ったプレイヤーへの水平インパルス
    BOOST_CD_MS: 450,
    WARP_CD_MS: 1500,     // ワープ（人）の再発動までの時間
    ICE_FRICTION: 0.12,   // 氷床の上の groundFrictionScale（1 = 通常）
    BUMPER_KNOCK: 11,     // バンパー・回転バーに触れたプレイヤーへのノックバック
    BUMPER_CD_MS: 650,
    TICK_MS: 100,         // プレイヤーの地形判定の間隔
  },

  // ---- 弾道（T キーで切替。全モード共通・パター以外） ----
  TRAJ: [
    { id: "mid",  name: "標準",   loftAdd: 0,   loftMul: 1,    speedMul: 1,    keepMul: 1,    bounceMul: 1 },
    { id: "high", name: "高弾道", loftAdd: 16,  loftMul: 1,    speedMul: 0.95, keepMul: 0.55, bounceMul: 0.7 },
    { id: "low",  name: "低弾道", loftAdd: 0,   loftMul: 0.45, speedMul: 0.97, keepMul: 1.25, bounceMul: 1.15 },
  ],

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
    8: { key: "ice",     name: "氷床",       e: 0.28, keep: 0.97, roll: 0.45, lin: 0.04, lie: { power: 0.95, disp: 1.25, wedgePower: 0.95 } },
    9: { key: "jump",    name: "ジャンプ台", e: 0.3,  keep: 0.9,  roll: 4,    lin: 0.3, lie: { power: 1.0, disp: 1.0, wedgePower: 1.0 } },
    10: { key: "lava",   name: "溶岩",       e: 0,    keep: 0,    roll: 99,   lin: 9,   lie: { power: 1, disp: 1, wedgePower: 1 } },
    11: { key: "boost",  name: "ダッシュパネル", e: 0.3, keep: 0.9, roll: 3,    lin: 0.2, lie: { power: 1.0, disp: 1.0, wedgePower: 1.0 } },
    12: { key: "warp",   name: "ワープ",     e: 0.3,  keep: 0.9,  roll: 4,    lin: 0.3, lie: { power: 1.0, disp: 1.0, wedgePower: 1.0 } },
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
  // ---- 打ちやすさの補助（難しければ数字を上げる / 下げる） ----
  ASSIST: {
    GAUGE_SLOW: 1.6,   // ゲージの速さを 1/1.6 に（ゆっくり）
    DISP: 0.35,        // ジャスト以外の曲がり（フック/スライス）を 35% に
    FALLING_DISP: 1.25,// 下降中に止めた時の曲がり倍率（元 1.9）
    PIN_SNAP: 0.07,    // ゲージの ⛳（カップまでの強さ）にこれ以内で止めたら ⛳ ぴったりに吸い付く
    AUTO_CLUB: true,   // 構えた時におすすめクラブに自動で持ち替える（1〜4 で変更可）
  },

  GAUGE: {
    JUST_LO: 0.80,         // ジャストゾーン（上昇中にここで止めるとナイスショット）
    JUST_HI: 0.97,
    JUST_BONUS: 1.05,      // ナイスショット時の飛距離ボーナス
    FALLING_DISP: 1.9,     // 下降中に止めた時の曲がり倍率
    BAR_SEGMENTS: 24,
    PRESS_GAP_MS: 190,     // AltAction 長押しリピートを1回の押下として扱う間隔
    LAG_COMP_MS: 90,       // 通信遅延の補正（決定クリックの瞬間より少し前のゲージ値を採用）
  },

  // ---- 方向指定（エイム）：1 回目の押下でマップ視点 + 落下予測を表示 ----
  // ---- カメラ：構え〜打った瞬間だけ三人称（ボールの後ろ）、それ以外は一人称 ----
  CAM: {
    AIM_BACK: 5.5,            // 構えのカメラ：ボールの何ブロック後ろか（遠くを狙うほど少し下がる）
    AIM_UP: 2.6,              //                ボールの何ブロック上か
    AFTER_SHOT_MS: 650,       // 打ってからこの時間だけ打ち出しを見せて一人称へ戻す
    AFTER_PUTT_MS: 350,
    FORCE_FIRST_PERSON: true, // ラウンド中は三人称へのズームを禁止（maxPlayerZoom 0）。終われば戻す
  },

  AIM: {
    ROT_DEG_PER_SEC: 70,   // ←/→ ボタン長押しの回転速度
    TAP_DEG: 1.5,          // ←/→ を 1 回押した時の回転
    SNAP_DEG: 60,          // 構えた時、カップとの角度がこれ以内ならカップへぴったり向ける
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
    REACH: 4,                   // 自分のボールからこの距離以内なら打てる（走って近づく）
    HOLE_TIME_MS: 170000,       // 1 ホールの制限時間（最低）。長いホールは下の式で延びる
    HOLE_TIME_BASE_MS: 40000,   //   制限時間 = BASE + PAR × PER_PAR + ティー〜カップの距離 × PER_BLOCK
    HOLE_TIME_PER_PAR_MS: 25000,
    HOLE_TIME_PER_BLOCK_MS: 300,
    TEE_HALF_W: 10,             // バトルのティーの半幅（全員が横一列に並んでスタート）
    TEE_SPACING: 3,             // 横一列の間隔（ブロック）
    OVERTIME_MS: 45000,         // 1 着が出たら残りはこの時間（オーバータイム）で締め切り（ホールが長いので 45 秒）
    POINTS: [10, 8, 6, 5, 4, 3, 2, 1], // ゴール順位ポイント
    STROKE_BONUS_BASE: 3,       // 打数ボーナス = max(0, PAR + この値 - 打数)
    KO_POINT: 2,                // 相手をスタンさせた 1 回あたり
    KO_CAP: 6,                  // 1 ホールの KO ポイント上限
    ITEM_SLOTS: [5, 6, 7],      // ホットバー 6〜8 番にアイテム（最大 3 個）
    BOX_TOUCH_R: 1.5,
    BOX_RESPAWN_MS: 8000,
    GAUGE_MUL: 1,               // バトルのゲージ速度倍率
    DEFAULT_STAGE: 1,
    CP_R: 2.6,                  // チェックポイント通過判定の半径
    CLUB_STUN_MS: 1300,         // クラブ殴り：相手のスタン時間
    CLUB_BOOST_MS: 2600,        //            自分のスピードブースト
    CLUB_BOOST: 1.55,
    CLUB_CD_MS: 1500,
    DIVE_CD_MS: 3200,           // ダイブ（V キー）
    DIVE_IFRAME_MS: 650,        // ダイブ中は飛び道具を避けられる
    DIVE_SPEED: 15, DIVE_UP: 3.5,
    VOID_Y: -7,                 // BASE_Y からこれより下に落ちたプレイヤーはチェックポイントへ
    CPU: true,                  // CPU ライバルを使う
    CPU_DEFAULT: 1,             // 待機部屋の CPU 人数の初期値（!cpu N / CPU パッドで 0〜CPU_MAX。合計 MAX_PLAYERS 人まで）
    CPU_MAX: 7,
    CPU_LEVEL_DEFAULT: "normal",
    CPU_LEVEL_ORDER: ["easy", "normal", "hard", "mix"],
    CPU_SPEED: 5.2,             // CPU の走る速さ（ブロック/秒）。強さ・性格の speed を掛ける
    CPU_THINK_MS: 1300,         // ショットを考える時間（最低）。強さの think を掛ける
    CPU_EVAL_PER_TICK: 110,     // 全 CPU 合計で 1 tick に評価するショット候補数（重さの上限）
    CPU_GRAVITY: 26,            // CPU の体の重力（ジャンプ台・ノックバック）
    CPU_JUMP_V: 8.6,            // 1 段の段差を跳び上がる初速
    CPU_CHAT: true,             // CPU のひとこと（チャット）
    CPU_CHAT_GAP_MS: 3500,      // 全 CPU 共通のひとことの最短間隔
    // 強さ：aim 方向のブレ(度) / power パワーのブレ / disp 曲がり（フック・スライス）の大きさ / mishit ミスショット率 / speed 走る速さ / think 考える時間 /
    //       react 反応の遅さ / item アイテムを使う積極性 / punch 殴る積極性 / dodge 飛び道具をダイブで避ける率 / mine 地雷を解除する率
    CPU_LEVELS: {
      easy:   { name: "よわい", stars: "★",   aim: 5.0, power: 0.11,  disp: 0.75, mishit: 0.12,  speed: 0.82, think: 1.5,  react: 1.7, item: 0.45, punch: 0.25, dodge: 0.1,  mine: 0.1 },
      normal: { name: "ふつう", stars: "★★",  aim: 2.3, power: 0.055, disp: 0.4,  mishit: 0.05,  speed: 1.0,  think: 1.0,  react: 1.0, item: 0.75, punch: 0.5,  dodge: 0.35, mine: 0.5 },
      hard:   { name: "つよい", stars: "★★★", aim: 0.9, power: 0.022, disp: 0.15, mishit: 0.015, speed: 1.12, think: 0.75, react: 0.6, item: 1.0,  punch: 0.75, dodge: 0.7,  mine: 0.9 },
    },
    // CPU のキャラクター（順番に参戦）。skin = NPC スキン（head テクスチャ）/ 性格の倍率 / ひとこと
    //   aim・power はブレの倍率（小さいほど正確）、box はアイテムを拾いに寄り道する距離
    CPU_ROSTER: [
      { name: "ボギー教授", skin: "wizard", style: "精密", speed: 0.92, aim: 0.7, power: 0.8, item: 0.8, punch: 0.4, box: 5,
        lines: { start: ["ふぉっふぉ、物理の授業を始めようかの", "風を読むのじゃ"], nice: ["計算どおりじゃ", "美しい放物線じゃろ？"], bad: ["むぅ…風の計算を誤ったか", "これも研究じゃ"],
          cup: ["証明終了じゃ！", "QED！"], hit: ["老体になにをする！"], attack: ["失礼するぞ", "実験台になってもらおう"], item: ["これは便利な発明品じゃ"] } },
      { name: "ダッシュ健太", skin: "trader_blue", style: "俊足", speed: 1.22, aim: 1.25, power: 1.2, item: 1, punch: 0.6, box: 9,
        lines: { start: ["よーいドン！ 走りなら負けない！", "全力ダッシュでいくぜ！"], nice: ["よっしゃ！", "いい感じ！"], bad: ["うわっ、焦りすぎた！", "やべっ"],
          cup: ["一番乗りー！", "スピードが命！"], hit: ["いってぇ！", "ちょっ、待って！"], attack: ["お先にっ！", "どいてどいてー！"], item: ["これで加速だ！"] } },
      { name: "狩人ロレンツォ", skin: "monster_hunter_lorenzo", style: "乱暴", speed: 1.05, aim: 1.1, power: 1, item: 1.3, punch: 1.6, box: 8,
        lines: { start: ["獲物はどこだ…", "全員まとめて狩ってやる"], nice: ["ふん、当然だ"], bad: ["チッ…"],
          cup: ["狩り完了だ", "次の獲物は誰だ？"], hit: ["やるじゃねえか…覚えてろ", "ぐっ…！"], attack: ["逃がさねえぞ！", "そこだっ！"], item: ["くらえ！", "ロックオン！"] } },
      { name: "農家のミノル", skin: "farmer", style: "堅実", speed: 0.95, aim: 0.85, power: 0.85, item: 0.6, punch: 0.3, box: 4,
        lines: { start: ["のんびりいくべ〜", "今日はいい天気だなや"], nice: ["おお、よう飛んだ！", "いい土だべ"], bad: ["あれま〜", "畑に落ちたべか？"],
          cup: ["ぽとっと入ったべ", "収穫だべ！"], hit: ["痛てて…なにすんだべ", "おっとっと"], attack: ["ちょいと失礼"], item: ["これ使ってみるべ"] } },
      { name: "シェフ・ピエール", skin: "chef", style: "強気", speed: 1.0, aim: 1.15, power: 1.1, item: 1, punch: 0.8, box: 7,
        lines: { start: ["今日のメインディッシュはバーディーです", "ボナペティ！"], nice: ["トレビアン！", "最高の焼き加減！"], bad: ["マンマミーア…", "焦がしてしまった"],
          cup: ["一皿完成！", "セ・ボン！"], hit: ["厨房で暴れないで！"], attack: ["スパイスを効かせますよ"], item: ["特製レシピです！"] } },
      { name: "画伯スペンサー", skin: "painter_spencer", style: "トリッキー", speed: 1.0, aim: 1.05, power: 1, item: 1.6, punch: 0.7, box: 12,
        lines: { start: ["キャンバスはこのコースさ", "芸術的なゴルフを見せよう"], nice: ["傑作だ！", "いい色が出た！"], bad: ["抽象画になっちゃった", "これも味だね"],
          cup: ["サインを入れておこう", "完成！"], hit: ["絵の具がこぼれた！"], attack: ["ひと筆いれちゃう"], item: ["アートは爆発だ！", "仕掛けを描いたよ"] } },
      { name: "将軍", skin: "general", style: "狙撃", speed: 1.0, aim: 0.6, power: 0.75, item: 1.2, punch: 0.9, box: 6,
        lines: { start: ["全軍、前進！", "作戦開始だ"], nice: ["命中！", "見事な着弾だ"], bad: ["撤退だ…", "作戦失敗か"],
          cup: ["任務完了！", "勝利は我が軍に！"], hit: ["奇襲だと!?", "ぬう…！"], attack: ["突撃ー！", "前線を押し上げろ！"], item: ["砲撃用意！", "撃てーっ！"] } },
      { name: "商人マルコ", skin: "trader", style: "集め屋", speed: 1.05, aim: 1.0, power: 1, item: 1.1, punch: 0.5, box: 15,
        lines: { start: ["今日もいい商売になりそうだ", "アイテムはみんないただくよ"], nice: ["儲かった！", "いい取引だ"], bad: ["大損だ…", "こりゃ赤字だな"],
          cup: ["毎度ありっ！", "決済完了！"], hit: ["商品に傷がつく！"], attack: ["お代は結構！"], item: ["新商品のお試しだ！", "特売品だよ！"] } },
    ],
  },

  // ---- 全 17 種アイテム（バトルゴルフ） ----
  // tier: weak / mid / strong / rare（後ろの順位ほど strong / rare が出やすい重み付け抽選）
  // items: インベントリに表示する実在アイテム名の候補（右クリックしても何も起きない素材アイテム。最後は確実に存在する名前）
  // uses: 使用回数（地雷 3 個・エレファントガン 2 発）
  ITEMS: [
    { id: "rocket",   name: "ロケットランチャー", tier: "mid",    items: ["Siege Core", "Iron Bar"], desc: "敵をロックオンして追尾ミサイル。着弾でスタン" },
    { id: "airhorn",  name: "エアホーン",         tier: "weak",   items: ["Choir Bell", "Iron Bar"], desc: "構えている敵のパワーを暴走させて打ちすぎさせる" },
    { id: "mine",     name: "地雷×3",             tier: "mid",    items: ["Molten Cog", "Iron Bar"], uses: 3, desc: "足元に設置（最大 3 個）。踏んだ敵を吹き飛ばしてスタン。しゃがみ歩きで解除できる" },
    { id: "cart",     name: "ゴルフカート",       tier: "strong", items: ["Flywheel", "Iron Bar"], desc: "8 秒間 超高速の突進。体当たりした敵をスタン" },
    { id: "laser",    name: "軌道レーザー",       tier: "rare",   items: ["Radiant Spark", "Iron Bar"], desc: "見ている地点に上空から極太レーザー爆撃（超レア）" },
    { id: "boots",    name: "スプリングブーツ",   tier: "weak",   items: ["Leather", "Iron Bar"], desc: "前方へ大ジャンプ。崖や障害物を飛び越える" },
    { id: "pistol",   name: "決闘ピストル",       tier: "mid",    items: ["Ammo", "Iron Bar"], desc: "単発の高速弾。照準の先の敵をスタン" },
    { id: "coffee",   name: "コーヒー",           tier: "weak",   items: ["Coal", "Iron Bar"], desc: "10 秒間 移動速度＆パワー溜め速度 UP" },
    { id: "egun",     name: "エレファントガン×2", tier: "mid",    items: ["Bone", "Iron Bar"], uses: 2, desc: "強烈な一撃＋自分に大反動。下を向いてジャンプ中に撃つと前方へ吹っ飛ぶ移動技" },
    { id: "shield",   name: "電磁シールド",       tier: "weak",   items: ["Astral Shard", "Iron Bar"], desc: "6 秒間 飛び道具・アイテム攻撃を完全ブロック" },
    { id: "freeze",   name: "フリーズボム",       tier: "mid",    items: ["Frost Shard", "Iron Bar"], desc: "投げて着弾範囲の敵を氷漬けに" },
    { id: "rdriver",  name: "ロケットドライバー", tier: "strong", items: ["Gold Sword", "Diamond Sword"], desc: "次の 1 打が超飛距離＋着弾地点の敵を吹き飛ばす" },
    { id: "tornado",  name: "トルネードボム",     tier: "strong", items: ["Cotton", "Iron Bar"], desc: "着弾点に竜巻。敵とボールをランダムに吹き飛ばす" },
    { id: "magnet",   name: "カップマグネット",   tier: "strong", items: ["Iron Fragment", "Iron Bar"], desc: "10 秒間、カップ 3 ブロック以内の自分のボールを自動で吸い込む" },
    { id: "wall",     name: "バリアウォール",     tier: "weak",   items: ["Moonstone", "Iron Bar"], desc: "背後に 3×3 の壁を一時的に出して後続を足止め" },
    { id: "swap",     name: "スワップオーブ",     tier: "strong", items: ["Lunite", "Iron Bar"], desc: "1 位のプレイヤーと立ち位置を入れ替える（ボールはそのまま）" },
    { id: "ghost",    name: "ゴーストマント",     tier: "weak",   items: ["Golem Eye", "Iron Bar"], desc: "6 秒間 透明化＋すべての妨害を無効化" },
  ],
  // 順位重み：r = 0（1 位）〜 1（最下位）
  ITEM_TIER_WEIGHT: {
    weak:   (r) => 1.7 - 1.3 * r,
    mid:    (r) => 1.0,
    strong: (r) => 0.1 + 1.8 * r,
    rare:   (r) => (r < 0.34 ? 0.02 : 0.05 + 0.9 * r),
  },
  ITEM_FX: {
    ROCKET_SPEED: 26, ROCKET_RANGE: 80, ROCKET_TURN: 5.5, ROCKET_LOCK_DEG: 30, BLAST_R: 4.5,
    THROW_SPEED: 17, THROW_UP: 0.55, THROW_GRAVITY: 18,
    FREEZE_MS: 3000, STUN_ROCKET_MS: 1800, STUN_PISTOL_MS: 1500, STUN_LASER_MS: 2400, STUN_MINE_MS: 1600, STUN_CART_MS: 1500,
    STUN_EGUN_MS: 1700, STUN_RDRIVER_MS: 1500,
    JAM_MS: 2200, AIRHORN_R: 9, AIRHORN_OVERSHOOT: 1.32,
    MINE_ARM_MS: 1000, MINE_R: 1.3, MINE_TTL_MS: 90000, MINE_MAX: 3, MINE_DISARM_R: 2.2,
    CART_MS: 8000, CART_SPEED: 2.7,
    // カートの見た目：本物の乗り物（attemptSpawnVehicle）を出して乗せる。出せなければ Box で組んだゴルフカートが追従
    CART_VEHICLES: ["Lime Kart", "Green Kart", "White Kart", "Yellow Kart"],
    CART_SPEED_VEHICLE: 1.6, // 乗り物に乗っている時の速度倍率（乗り物自体が速いので控えめ）
    BOOTS_H: 17, BOOTS_V: 15,
    COFFEE_MS: 10000, COFFEE_SPEED: 1.65, COFFEE_GAUGE: 0.65,
    LASER_WARN_MS: 1300, LASER_R: 3.5, LASER_RANGE: 140, PISTOL_RANGE: 60,
    EGUN_RANGE: 45, EGUN_RECOIL: 17, EGUN_LEAP_H: 24, EGUN_LEAP_V: 13,
    SHIELD_MS: 6000,
    TORNADO_MS: 3500, TORNADO_R: 5.5, MAGNET_MS: 10000, MAGNET_R: 3,
    WALL_MS: 8000, GHOST_MS: 6000, RDRIVER_SPEED: 1.32,
  },

  // テーマ（バトルの 6 ステージ）：ブロック候補とサーフェス挙動の上書き
  THEMES: {
    meadow: { name: "草原", decor: { mound: 4, kinds: ["house", "tower", "arch", "house"], towerH: [5, 8] } },
    desert: { name: "砂漠", decor: { mound: 5, kinds: ["pillars", "arch", "tower"], towerH: [6, 11] },
      blocks: { fairway: ["Sandstone", "Smooth Sandstone", "Sand"], rough: ["Red Sand", "Sand"], ob: ["Red Sand", "Sand"],
        tee: ["Smooth Sandstone", "Sandstone", "Sand"], soil: ["Sandstone", "Sand", "Dirt"], trunk: ["Cactus", "Green Concrete", "Green Wool"],
        leaves: ["Cactus", "Green Wool", "Dirt"], bunker: ["Sand", "Red Sand"], wall: ["Sandstone Bricks", "Sandstone"],
        deck: ["Sandstone Bricks", "Smooth Sandstone"], bridge: ["Palm Wood Planks", "Maple Wood Planks"],
        scGround: ["Sand", "Red Sand"], scSoil: ["Sandstone", "Sand"], scRock: ["Red Sandstone", "Sandstone"], scRock2: ["Sandstone", "Smooth Sandstone"],
        scSnow: ["Smooth Sandstone", "Sandstone"], scTrunk: ["Cactus", "Green Concrete"], scLeaves: ["Cactus", "Green Concrete"], scFlower: ["Dead Bush", "Sand"],
        scFlower2: ["Dead Bush", "Sand"], scAccent: ["Red Sand", "Sand"], scTrunk2: ["Palm Log", "Maple Log"], scLeaves2: ["Fruity Palm Leaves", "Maple Leaves"] } },
    ice: { name: "氷雪", decor: { mound: 5, kinds: ["tower", "pillars", "arch"], towerH: [6, 12] }, surf: { 2: { roll: 0.45, lin: 0.5 }, 7: { roll: 0.45 }, 3: { roll: 0.7 } },
      blocks: { fairway: ["Snow", "White Wool", "White Concrete"], rough: ["Packed Snow", "White Concrete", "White Wool"],
        ob: ["White Concrete", "White Wool"], tee: ["Ice Bricks", "Ice", "Snow", "White Wool"], green: ["Light Blue Concrete", "Cyan Concrete", "Lime Concrete"],
        bunker: ["Sand", "Light Blue Wool"], trunk: ["Pine Log", "Maple Log"], leaves: ["Pine Leaves", "White Wool"],
        wall: ["Ice Bricks", "Packed Snow"], deck: ["Ice Bricks", "Packed Snow"], bumper: ["Light Blue Concrete", "Cyan Concrete"],
        scGround: ["Snow", "White Wool"], scSoil: ["Packed Snow", "White Wool", "Dirt"], scRock: ["Snowy Messy Stone", "Stone"], scRock2: ["Stone", "Andesite"],
        scSnow: ["Snow", "White Wool"], scTrunk: ["Pine Log", "Maple Log"], scLeaves: ["Pine Leaves", "Pine Cone Leaves", "Green Wool"], scFlower: ["Snow", "White Wool"],
        scFlower2: ["Snow", "White Wool"], scAccent: ["Ice", "Ice Bricks", "Light Blue Concrete"], scTrunk2: ["Pine Log", "Maple Log"], scLeaves2: ["Pine Cone Leaves", "Pine Leaves"] } },
    lava: { name: "溶岩", decor: { mound: 3, kinds: ["tower", "tower", "house", "pillars"], towerH: [6, 12] }, hazardName: "溶岩",
      blocks: { fairway: ["Gray Concrete", "Stone", "Stone Bricks"], rough: ["Magma", "Dark Red Brick", "Black Concrete", "Stone"], ob: ["Black Concrete", "Stone"],
        tee: ["Stone Bricks", "Stone"], water: ["Lava", "Water"], soil: ["Stone", "Dirt"], bunker: ["Gravel", "Sand"],
        trunk: ["Obsidian", "Stone Bricks"], leaves: ["Red Concrete", "Red Wool"], wall: ["Dark Red Brick", "Obsidian", "Stone Bricks"],
        deck: ["Dark Red Brick", "Stone Bricks"], bridge: ["Cedar Wood Planks", "Maple Wood Planks"],
        scGround: ["Black Concrete", "Stone"], scSoil: ["Stone", "Dirt"], scRock: ["Black Concrete", "Stone"], scRock2: ["Dark Red Brick", "Stone"],
        scSnow: ["Magma", "Red Concrete"], scTrunk: ["Obsidian", "Black Concrete"], scLeaves: ["Magma", "Red Concrete"], scFlower: ["Gravel", "Stone"],
        scFlower2: ["Magma", "Red Concrete"], scAccent: ["Magma", "Red Concrete"], scTrunk2: ["Obsidian", "Black Concrete"], scLeaves2: ["Magma", "Red Concrete"] } },
    sky: { name: "空中島", decor: { mound: 3, kinds: ["arch", "pillars", "tower"], towerH: [5, 9] },
      blocks: { rough: ["White Wool", "White Concrete"], ob: ["White Wool", "White Concrete"], soil: ["White Wool", "Dirt"],
        deck: ["White Concrete", "Block of Quartz"], wall: ["Block of Quartz", "White Concrete"],
        scSoil: ["Dirt"], scRock: ["Stone", "Dirt"] } },
    neon: { name: "ネオン立体", decor: { mound: 2, kinds: ["tower", "tower", "house", "arch"], towerH: [8, 16] }, surf: { 2: { roll: 0.8 } },
      blocks: { fairway: ["Cyan Concrete", "Light Blue Concrete", "Blue Concrete"], rough: ["Black Concrete", "Gray Concrete"],
        ob: ["Black Concrete", "Gray Concrete"], green: ["Lime Concrete", "Lime Wool"], tee: ["Magenta Concrete", "Pink Concrete", "Purple Concrete"],
        bunker: ["Yellow Concrete", "Sand"], soil: ["Black Concrete", "Stone"], wall: ["Purple Concrete", "Magenta Concrete", "Blue Concrete"],
        trunk: ["Magenta Concrete", "Purple Concrete"], leaves: ["Pink Concrete", "Magenta Concrete"],
        deck: ["Gray Concrete", "Black Concrete"], bumper: ["Yellow Concrete", "Pink Concrete"],
        scGround: ["Black Concrete", "Gray Concrete"], scSoil: ["Black Concrete", "Stone"], scRock: ["Black Concrete", "Stone"], scRock2: ["Gray Concrete", "Stone"],
        scAccent: ["Gray Concrete", "Stone"], scLeaves: ["Pink Concrete", "Magenta Concrete"], scTrunk: ["Purple Concrete", "Magenta Concrete"] } },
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
    fairway2:["Lime Baked Clay", "Lime Concrete", "Lime Wool"],  // 芝刈りの縞（フェアウェイ）
    green2:  ["Lime Wool", "Lime Concrete"],                     // 芝刈りの市松（グリーン）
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
    // ---- 地形ギミック ----
    ice:     ["Ice", "Ice Bricks", "Light Blue Concrete"],
    jump:    ["Orange Concrete", "Yellow Concrete"],
    boost:   ["Yellow Neon", "Yellow Concrete"],       // ダッシュパネル（矢印模様の明るい方）
    boost2:  ["Orange Neon", "Orange Concrete"],       //                （暗い方）
    warp:    ["Purple Neon", "Purple Concrete"],       // ワープホールの中心
    warpEdge:["Magenta Neon", "Magenta Concrete"],     //              縁
    bumper:  ["Pink Concrete", "Magenta Concrete"],
    lava:    ["Lava", "Water"],
    deck:    ["Smooth Stone", "Stone Bricks"],     // 橋・トンネルの天井・上層の本体
    bridge:  ["Maple Wood Planks", "Pine Wood Planks", "Smooth Stone"], // s:"bridge" の床
    viewer:  ["Glass", "Stone Bricks", "Dirt"],
    // ---- アイテムの見た目（BloxdBlock メッシュ / Box の texture） ----
    mineBlk:  ["Moonstone Explosive", "Bouncy Bomb Block", "Block of Coal", "Black Concrete"],
    iceBomb:  ["Crystal Block", "Ice", "Light Blue Concrete"],
    puffBlk:  ["White Wool", "Light Gray Concrete", "Snow"],
    metalBlk: ["Block of Iron", "Light Gray Concrete", "Stone"],
    // ---- コースの周りの景色（既定＝草原。テーマごとに THEMES[*].blocks で上書き） ----
    scGround: ["Grass Block", "Green Wool"],
    scSoil:   ["Dirt"],
    scRock:   ["Stone", "Andesite", "Dirt"],
    scRock2:  ["Andesite", "Granite", "Stone"],
    scSnow:   ["Snow", "White Wool"],
    scTrunk:  ["Maple Log", "Pine Log", "Dirt"],
    scLeaves: ["Maple Leaves", "Pine Leaves", "Green Wool"],
    scLeaves2:["Cherry Leaves", "Fruity Cherry Leaves", "Pink Wool", "Maple Leaves"],
    scTrunk2: ["Cherry Log", "Maple Log"],
    scFlower: ["Red Tulip", "Daisy", "Tall Grass"],
    scFlower2:["Daisy", "Tall Grass"],
    scAccent: ["Stone", "Andesite"],
    scCloud:  ["White Wool", "White Concrete"],
    scRoad:   ["Gray Concrete", "Stone"],
    scLine:   ["Yellow Concrete", "White Concrete"],
    scGlass:  ["Black Glass", "Gray Glass", "Glass"],
    scNeonA:  ["Cyan Neon", "Cyan Concrete"],
    scNeonB:  ["Magenta Neon", "Magenta Concrete"],
    scNeonC:  ["Yellow Neon", "Yellow Concrete"],
    scNeonD:  ["Lime Neon", "Lime Concrete"],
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
    pad: "jump",
    bumper: "hit",
    cp: "levelUp",
    boost: "jump",
    warp: "levelUp",
  },
};

// ----- 02_course_gen.js --------------------------------------------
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
    const timeUp = () => tEnd > 0 && Date.now() > tEnd;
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
      padCd: 0,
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

  // dt 秒だけ進める。戻り値 = null | {type:'stop'|'water'|'ob'|'cup'|'land'|'wall'|'bumper'|'pad'|'leaf'|'lip', ...}
  // 'land' 'wall' 'bumper' 'pad' は演出用の通知（続行）
  const lvC = { floor: 0, ceil: 0, surf: 0, deck: false, kind: 0, solid: false, obst: false };
  const lvN = { floor: 0, ceil: 0, surf: 0, deck: false, kind: 0, solid: false, obst: false };
  function step(ball, course, wind, dt) {
    if (!ball.moving) return null;
    const g = P.GRAVITY;
    const R = P.BALL_R;
    const pos = ball.pos, vel = ball.vel;
    let note = null;
    ball.t += dt;
    if (ball.lipCd > 0) ball.lipCd -= dt;
    if (ball.padCd > 0) ball.padCd -= dt;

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

    // ---- 範囲外（島の外・奈落） → 地表高さより下へ落ちたら OB ----
    if (ni < 0) {
      pos[0] = nx; pos[1] = ny; pos[2] = nz;
      if (ball.onGround) ball.onGround = false;
      if (ny < CFG.BASE_Y + CFG.H_MIN - 1 || ball.t > P.MAX_SIM_SEC) { ball.moving = false; return { type: "ob" }; }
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

    // 今いる層（橋の上 / 下）を基準に、移動先セルの床・天井を求める
    course.level(ni, pos[1] - R, lvN);
    if (ci >= 0) course.level(ci, pos[1] - R, lvC); else { lvC.floor = lvN.floor; lvC.ceil = 1e9; lvC.deck = false; }

    // 橋の側面・上層の縁に横から当たった
    if (lvN.solid && ni !== ci) {
      reflectXZ(ball, nx, nz, P.WALL_E);
      return note || { type: "wall" };
    }
    // 天井（トンネル・橋の下）
    if (ny + R > lvN.ceil) {
      ny = lvN.ceil - R - 0.01;
      if (vel[1] > 0) vel[1] = -vel[1] * 0.3;
    }

    const sNew = lvN.surf;
    const topNew = lvN.floor;
    const groundNew = topNew + R;
    if (topNew < -9000) { // 奈落（橋の下の void）を落下中
      pos[0] = nx; pos[1] = ny; pos[2] = nz;
      if (ball.onGround) ball.onGround = false;
      if (ny < CFG.BASE_Y + CFG.H_MIN - 1 || ball.t > P.MAX_SIM_SEC) { ball.moving = false; return { type: "ob" }; }
      return null;
    }

    // ---- カップマグネット（アイテム）：カップ周辺の転がるボールを強く引き寄せる ----
    if (ball.magnet && ball.onGround && !lvN.deck) {
      const cp = course.cupPos();
      const dx = nx - cp[0], dz = nz - cp[2];
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d < CFG.ITEM_FX.MAGNET_R && d > 0.05 && Math.abs(ny - cp[1]) < 1.5) {
        vel[0] -= dx / d * 9 * dt; vel[2] -= dz / d * 9 * dt;
        const hs = Math.sqrt(vel[0] * vel[0] + vel[2] * vel[2]);
        if (hs > 4) { vel[0] *= 4 / hs; vel[2] *= 4 / hs; }
      }
    }

    // ---- カップ判定 ----
    if (ni === course.cupIdx() && !lvN.deck) {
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
        if ((ball.onGround && hs <= P.CUP_ROLL_MAX) || (!ball.onGround && descending && sp <= P.CUP_DUNK_MAX) || (ball.magnet && hs <= P.CUP_ROLL_MAX * 1.6)) {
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
      const stepUp = topNew - lvC.floor;
      const cameFromAbove = pos[1] >= groundNew - 0.02;
      if (!cameFromAbove && ni !== ci && stepUp > 0.5) {
        // 段差・壁・バンパー（横から当たった）
        const hs2 = vel[0] * vel[0] + vel[2] * vel[2];
        if (lvN.kind === OBST.BUMPER) {
          reflectXZ(ball, nx, nz, P.BUMPER_E);
          const mv = course.moverVel && course.moverVel(ni);
          if (mv) { vel[0] += mv[0] * 0.8; vel[2] += mv[1] * 0.8; }
          const hs = Math.sqrt(vel[0] * vel[0] + vel[2] * vel[2]);
          // 加速は反発係数だけ（最低速度は動くバンパーに叩かれた時のみ。止まりかけの球が永久に往復しないように）
          const want = mv ? U.clamp(hs, P.BUMPER_MIN, P.BUMPER_MAX) : Math.min(hs, P.BUMPER_MAX);
          if (hs > 0.01) { vel[0] *= want / hs; vel[2] *= want / hs; }
          return { type: "bumper" };
        }
        if (ball.onGround && !lvN.obst && stepUp <= 1.01 && hs2 > 2 * g * stepUp * P.STEP_CLIMB_MARGIN) {
          // 勢いがあれば 1 段乗り上げる（エネルギーを失う）
          const k = Math.sqrt((hs2 - 2 * g * stepUp * P.STEP_CLIMB_MARGIN) / hs2);
          vel[0] *= k; vel[2] *= k;
          ny = groundNew;
        } else {
          reflectXZ(ball, nx, nz, P.WALL_E);
          return note || { type: "wall" };
        }
      } else if (isHazard(sNew)) {
        pos[0] = nx; pos[1] = groundNew - 0.3; pos[2] = nz;
        ball.moving = false;
        return { type: "water", lava: sNew === SURF.LAVA };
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
            if (keep > 0.99) keep = 0.99;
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

    // ---- ワープホール：触れたら出口へ（出口で速度 v）----
    if (sNew === SURF.WARP && !lvN.deck && ny <= groundNew + 0.05 && ball.padCd <= 0 && course.cellTopCenter) {
      const pd = course.pad(ni);
      if (pd && pd.warp) {
        const ex = course.cellTopCenter(pd.to[0], pd.to[1]);
        pos[0] = ex[0]; pos[1] = ex[1] + R + 0.3; pos[2] = ex[2];
        vel[0] = pd.v[0]; vel[1] = pd.v[1]; vel[2] = pd.v[2];
        ball.onGround = false;
        ball.padCd = 0.8;
        ball.curve = [0, 0];
        return { type: "warp", k: pd.k };
      }
    }
    // ---- ジャンプ台：触れたら打ち出す ----
    if (sNew === SURF.JUMP && !lvN.deck && ny <= groundNew + 0.05 && ball.padCd <= 0) {
      const pd = course.pad(ni);
      if (pd) {
        if (pd.keep) vel[1] = pd.v[1];
        else { vel[0] = pd.v[0]; vel[1] = pd.v[1]; vel[2] = pd.v[2]; }
        ball.onGround = false;
        ball.padCd = P.PAD_CD;
        ball.curve = [0, 0];
        pos[0] = nx; pos[1] = groundNew + 0.05; pos[2] = nz;
        return { type: "pad" };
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
        // 斜面：下り方向へ加速（橋の上・障害物の上は平ら）
        let slopeA = 0;
        if (!lvN.deck && !lvN.obst && course.slope) {
          const sl = course.slope(ni);
          if (sl[0] || sl[1]) {
            vel[0] -= sl[0] * P.SLOPE_ACCEL * dt;
            vel[2] -= sl[1] * P.SLOPE_ACCEL * dt;
            slopeA = Math.sqrt(sl[0] * sl[0] + sl[1] * sl[1]) * P.SLOPE_ACCEL;
          }
        }
        // ダッシュパネル：進行方向へ加速（横ずれは減衰）
        if (sNew === SURF.BOOST && !lvN.deck) {
          const pd = course.pad(ni);
          if (pd && pd.boost) {
            const bl = Math.hypot(pd.boost[0], pd.boost[1]) || 1, ux = pd.boost[0] / bl, uz = pd.boost[1] / bl;
            const along = vel[0] * ux + vel[2] * uz;
            const lat = [vel[0] - ux * along, vel[2] - uz * along];
            const k = Math.max(0, 1 - P.BOOST_LAT_DAMP * dt);
            const na = Math.max(along, bl);
            vel[0] = ux * na + lat[0] * k; vel[2] = uz * na + lat[1] * k;
            if (!(ball.boostCd > 0)) { ball.boostCd = 0.6; note = note || { type: "boost" }; }
          }
        }
        if (ball.boostCd > 0) ball.boostCd -= dt;
        const hs = Math.sqrt(vel[0] * vel[0] + vel[2] * vel[2]);
        if (hs > 0) {
          let ns = hs - sd.roll * dt;
          ns *= Math.max(0, 1 - sd.lin * dt);
          if (ns < 0) ns = 0;
          const k = ns / hs;
          vel[0] *= k; vel[2] *= k;
        }
        if (sNew === SURF.OB) { pos[0] = nx; pos[1] = ny; pos[2] = nz; ball.moving = false; return { type: "ob" }; }
        if (Math.sqrt(vel[0] * vel[0] + vel[2] * vel[2]) < P.STOP_SPEED && slopeA < sd.roll * 0.9) {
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
      const lv = course.level(i, pos[1] - R, lvN);
      if (lv.floor < -9000) return { type: "ob" };
      if (isHazard(lv.surf)) return { type: "water", lava: lv.surf === SURF.LAVA };
      pos[1] = lv.floor + R;
      return { type: "stop" };
    }
    return note;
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
      level: (i, y, o) => { o.floor = 0; o.ceil = 1e9; o.surf = surfCode; o.deck = false; o.kind = 0; o.solid = false; o.obst = false; return o; },
      pad: () => null, slope: null,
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
        if (end === "stop" && (e.type === "water" || e.type === "ob" || e.type === "cup")) { end = e.type; b.moving = false; }
      }
    }
    path.push(b.pos.slice());
    return { carry: carry || b.pos.slice(), rest: b.pos.slice(), path, end };
  }

  // 弾道（CFG.TRAJ の 1 つ）をショット設定に反映。パターと標準はそのまま
  function withTraj(opts, t) {
    if (!t || opts.putter || t.id === "mid") return opts;
    return Object.assign({}, opts, {
      loftDeg: Math.min(70, opts.loftDeg * t.loftMul + t.loftAdd), speed: opts.speed * t.speedMul,
      landKeep: (opts.landKeep || 1) * t.keepMul, bounceMul: (opts.bounceMul || 1) * t.bounceMul,
    });
  }

  return { create, launch, step, advance, estimate, shotOpts, simulateDistance, push, predict, withTraj };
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

  // 乗り物（カート）：attemptSpawnVehicle で出し、destroy で despawnVehicle する（物理メッシュ上限 100 に注意）
  function vehicle(tag, types, pos, spawnerId) {
    if (!A.has("attemptSpawnVehicle")) return null;
    for (const t of types) {
      let id = null;
      try { id = api.attemptSpawnVehicle(t, pos[0], pos[1], pos[2], spawnerId ? { spawnerId } : {}); }
      catch (e) { id = null; }
      if (id !== null && id !== undefined) { ents[id] = { tag, type: "Vehicle", vehicle: true }; return id; }
    }
    return null;
  }

  function destroy(id) {
    if (id === null || id === undefined) return;
    const known = !!ents[id];
    const veh = known && ents[id].vehicle;
    delete ents[id];
    if (!known) return;
    if (veh) { A.quiet("despawnVehicle", id); return; }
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

  return { create, createTemp, vehicle, setTtl, exists, sweep, sweepOrphans, move, update, destroy, destroyTag, destroyPrefix, destroyAll, count, countTag };
})();

// ---------------------------------------------------------------------
// Anim：人型（プレイヤー / Person メッシュ）のアニメーション
//   animateEntity の AnimationSchema（回転はラジアン、timeFraction 0..1）。ノード名は EntityNamedNode。
//   クラブは updateEntityNodeMeshAttachment で右腕に Box を付ける。どれも無ければ静かに何もしない。
// ---------------------------------------------------------------------
const Anim = (() => {
  const kf = (t, r) => ({ timeFraction: t, rotation: { lerpMode: "catmull-rom-spline", point: r } });
  // ゴルフスイング（3 押しショットに合わせて 2 段階）
  //   パワー開始 → backswing（アドレス → トップまで振り上げて hold-on-last-frame で止める）
  //   決定       → downswing（トップ → インパクト(0.18) → フォロースルー → フィニッシュ）
  //   腕は x 軸（前後）と z 軸（左右）で振り、胴体は y 軸でひねる。パターは小さな振り子。
  const P_ADDR = { R: [-0.35, 0, 0.12], L: [-0.35, 0, -0.12], T: [0.12, 0, 0], H: [0.35, 0, 0] };
  function topPose(k) {
    return { R: [-2.55 * k, 0.2, 1.05 * k], L: [-2.4 * k, 0.2, 0.75 * k], T: [0.12, 0.8 * k, 0], H: [0.38, 0.15, 0], LL: [0.1, 0, -0.08 * k], LR: [-0.05, 0, 0.05] };
  }
  const PUTT_TOP = { R: [-0.75, 0, 0.12], L: [-0.75, 0, -0.12], T: [0.15, 0.05, 0], H: [0.4, 0, 0], LL: [0, 0, 0], LR: [0, 0, 0] };
  function backswingSchema(putter) {
    const top = putter ? PUTT_TOP : topPose(1);
    return {
      animationDurationMs: putter ? 450 : 700, loop: "hold-on-last-frame",
      nodeAnimations: {
        ArmRightMesh: { timeline: [kf(0, P_ADDR.R), kf(0.35, [-1.0, 0.05, 0.55]), kf(1, top.R)] },
        ArmLeftMesh: { timeline: [kf(0, P_ADDR.L), kf(0.35, [-0.95, 0.05, 0.3]), kf(1, top.L)] },
        TorsoNode: { timeline: [kf(0, P_ADDR.T), kf(1, top.T)] },
        HeadMesh: { timeline: [kf(0, P_ADDR.H), kf(1, top.H)] },
        LegLeftMesh: { timeline: [kf(0, [0, 0, 0]), kf(1, top.LL)] },
        LegRightMesh: { timeline: [kf(0, [0, 0, 0]), kf(1, top.LR)] },
      },
    };
  }
  const IMPACT_FRAC = 0.18;
  function downswingSchema(putter, power) {
    if (putter) {
      return {
        animationDurationMs: 700, loop: false,
        nodeAnimations: {
          ArmRightMesh: { timeline: [kf(0, PUTT_TOP.R), kf(0.25, P_ADDR.R), kf(0.55, [0.25, 0, 0.12]), kf(1, P_ADDR.R)] },
          ArmLeftMesh: { timeline: [kf(0, PUTT_TOP.L), kf(0.25, P_ADDR.L), kf(0.55, [0.25, 0, -0.12]), kf(1, P_ADDR.L)] },
          TorsoNode: { timeline: [kf(0, PUTT_TOP.T), kf(0.55, [0.15, -0.05, 0]), kf(1, P_ADDR.T)] },
          HeadMesh: { timeline: [kf(0, PUTT_TOP.H), kf(1, P_ADDR.H)] },
        },
      };
    }
    const top = topPose(1);
    const f = 0.6 + 0.4 * U.clamp(power === undefined ? 1 : power, 0, 1); // 弱いショットはフォローも小さい
    return {
      animationDurationMs: 950, loop: false,
      nodeAnimations: {
        ArmRightMesh: { timeline: [kf(0, top.R), kf(IMPACT_FRAC, [-0.25, 0, 0.05]), kf(0.4, [-1.9 * f, -0.2, -0.9 * f]), kf(0.62, [-2.8 * f, -0.3, -1.15 * f]), kf(0.85, [-2.7 * f, -0.3, -1.05 * f]), kf(1, [0, 0, 0])] },
        ArmLeftMesh: { timeline: [kf(0, top.L), kf(IMPACT_FRAC, [-0.25, 0, -0.05]), kf(0.4, [-1.8 * f, -0.2, -0.7 * f]), kf(0.62, [-2.6 * f, -0.3, -1.0 * f]), kf(0.85, [-2.5 * f, -0.3, -0.95 * f]), kf(1, [0, 0, 0])] },
        TorsoNode: { timeline: [kf(0, top.T), kf(IMPACT_FRAC, [0.12, -0.05, 0]), kf(0.55, [0.02, -0.95 * f, 0]), kf(0.85, [0, -0.9 * f, 0]), kf(1, [0, 0, 0])] },
        HeadMesh: { timeline: [kf(0, top.H), kf(IMPACT_FRAC + 0.05, [0.38, 0, 0]), kf(0.55, [0.05, -0.6, 0]), kf(0.85, [0, -0.65, 0]), kf(1, [0, 0, 0])] },
        LegLeftMesh: { timeline: [kf(0, top.LL), kf(0.55, [-0.05, 0, 0.12]), kf(0.85, [-0.05, 0, 0.12]), kf(1, [0, 0, 0])] },
        LegRightMesh: { timeline: [kf(0, top.LR), kf(0.55, [0.4, 0, 0.1]), kf(0.85, [0.4, 0, 0.1]), kf(1, [0, 0, 0])] },
      },
    };
  }
  // 構え（方向指定・パワー中）：クラブを地面に向けて前傾。hold-on-last-frame で止める
  const ADDRESS = {
    animationDurationMs: 300, loop: "hold-on-last-frame",
    nodeAnimations: {
      ArmRightMesh: { timeline: [kf(0, [0, 0, 0]), kf(1, [-0.35, 0, 0.12])] },
      ArmLeftMesh: { timeline: [kf(0, [0, 0, 0]), kf(1, [-0.35, 0, -0.12])] },
      TorsoNode: { timeline: [kf(0, [0, 0, 0]), kf(1, [0.12, 0, 0])] },
      HeadMesh: { timeline: [kf(0, [0, 0, 0]), kf(1, [0.35, 0, 0])] },
    },
  };
  // 歩き（CPU 用。Person メッシュは自動で歩かないので手足を振る）
  const WALK = {
    animationDurationMs: 620, loop: true,
    nodeAnimations: {
      LegLeftMesh: { timeline: [kf(0, [0.6, 0, 0]), kf(0.5, [-0.6, 0, 0]), kf(1, [0.6, 0, 0])] },
      LegRightMesh: { timeline: [kf(0, [-0.6, 0, 0]), kf(0.5, [0.6, 0, 0]), kf(1, [-0.6, 0, 0])] },
      ArmLeftMesh: { timeline: [kf(0, [-0.5, 0, 0]), kf(0.5, [0.5, 0, 0]), kf(1, [-0.5, 0, 0])] },
      ArmRightMesh: { timeline: [kf(0, [0.4, 0, 0]), kf(0.5, [-0.4, 0, 0]), kf(1, [0.4, 0, 0])] },
    },
  };
  // 殴り（クラブを振り下ろす）
  const SMASH = {
    animationDurationMs: 380, loop: false,
    nodeAnimations: {
      ArmRightMesh: { timeline: [kf(0, [0, 0, 0]), kf(0.35, [-2.8, 0, 0.3]), kf(0.6, [-0.4, 0, -0.2]), kf(1, [0, 0, 0])] },
      TorsoNode: { timeline: [kf(0, [0, 0, 0]), kf(0.35, [-0.1, 0.3, 0]), kf(0.6, [0.25, -0.2, 0]), kf(1, [0, 0, 0])] },
    },
  };
  // 喜び（カップイン）：両手を上げて跳ねる
  const CHEER = {
    animationDurationMs: 1400, loop: false,
    nodeAnimations: {
      ArmRightMesh: { timeline: [kf(0, [0, 0, 0]), kf(0.2, [-3.0, 0, 0.3]), kf(0.4, [-2.6, 0, 0.5]), kf(0.6, [-3.0, 0, 0.3]), kf(0.85, [-2.7, 0, 0.4]), kf(1, [0, 0, 0])] },
      ArmLeftMesh: { timeline: [kf(0, [0, 0, 0]), kf(0.2, [-3.0, 0, -0.3]), kf(0.4, [-2.6, 0, -0.5]), kf(0.6, [-3.0, 0, -0.3]), kf(0.85, [-2.7, 0, -0.4]), kf(1, [0, 0, 0])] },
      HeadMesh: { timeline: [kf(0, [0, 0, 0]), kf(0.3, [-0.3, 0, 0]), kf(0.7, [-0.3, 0, 0]), kf(1, [0, 0, 0])] },
    },
  };
  const CLUB_COLOR = {
    driver: [0.15, 0.15, 0.2], iron: [0.75, 0.78, 0.82], wedge: [0.85, 0.7, 0.35], putter: [0.3, 0.3, 0.35],
  };

  function play(eId, schema, speed) {
    if (eId === null || eId === undefined) return false;
    if (!A.has("animateEntity")) return false;
    try { api.animateEntity(eId, schema, 0, speed || 1); return true; } catch (e) { return false; }
  }
  function stop(eId) { if (eId !== null && eId !== undefined) A.quiet("animateEntity", eId, null, 0, 1); }
  function backswing(eId, putter, speed) { return play(eId, backswingSchema(!!putter), speed || 1); }
  function downswing(eId, putter, power) { return play(eId, downswingSchema(!!putter, power), 1); }
  function address(eId) { return play(eId, ADDRESS, 1); }
  function walk(eId, speed) { return play(eId, WALK, speed || 1); }
  function smash(eId) { return play(eId, SMASH, 1); }
  function cheer(eId) { return play(eId, CHEER, 1); }
  // クラブを右腕に持たせる（club = "driver"|"iron"|"wedge"|"putter"、null で外す）
  const held = {};
  function holdClub(eId, club) {
    if (eId === null || eId === undefined || !A.has("updateEntityNodeMeshAttachment")) return;
    if (held[eId] === (club || null)) return;
    held[eId] = club || null;
    try {
      if (!club) { api.updateEntityNodeMeshAttachment(eId, "ArmRightMesh", null); delete held[eId]; return; }
      const c = CLUB_COLOR[club] || CLUB_COLOR.iron;
      api.updateEntityNodeMeshAttachment(eId, "ArmRightMesh", "Box",
        { width: club === "driver" ? 0.16 : 0.1, height: club === "putter" ? 1.0 : 1.35, depth: club === "driver" ? 0.16 : 0.1, diffuseColor: c, emissiveColor: [c[0] * 0.3, c[1] * 0.3, c[2] * 0.3] },
        [0, club === "putter" ? -0.75 : -0.9, 0.12], [0.25, 0, 0]);
    } catch (e) { delete held[eId]; }
  }
  function forget(eId) { delete held[eId]; }
  return { IMPACT_FRAC, backswing, downswing, address, walk, smash, cheer, stop, holdClub, forget, play };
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
    if (!n || Virt.has(pid)) return;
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
  const friction = {};   // pid -> 現在の groundFrictionScale（氷床）
  const padCd = {};      // pid -> ジャンプ台の再発動時刻
  const bumpCd = {};     // pid -> バンパーの再発動時刻
  const boostCd = {};    // pid -> ダッシュパネルの再発動時刻
  const warpCd = {};     // pid -> ワープの再発動時刻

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
    if (rules.extraPlayers) { const ex = rules.extraPlayers(s, pids); if (ex && ex.length) { pids = pids.concat(ex); s.order = pids.slice(); } }
    for (const pid of pids) {
      byPlayer[pid] = s;
      s.P[pid] = {
        pid, name: pname(pid), strokes: 0, scores: [], holed: false, ball: BallPhysics.create([0, 0, 0]),
        meshId: null, lastShotPos: null, shot: { state: "idle" }, coinsEarned: 0, lastScore: 0,
        selectedSlot: 0, fx: {}, items: [], points: 0, traj: 0, isCpu: Virt.has(pid),
      };
      giveClubs(pid);
      clearExtraSlots(pid);
      Coins.init(pid);
      lockFirstPerson(pid, true);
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
    if (friction[pid] !== undefined) { delete friction[pid]; A.quiet("setClientOption", pid, "groundFrictionScale", 1); }
    A.quiet("setClientOption", pid, "gameCamera", { mode: "default" });
    lockFirstPerson(pid, false);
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
    const wa = grid.windDir !== undefined ? grid.windDir * Math.PI / 180 : Math.random() * Math.PI * 2;
    s.windSpeed = ws;
    s.wind = [Math.cos(wa) * ws, Math.sin(wa) * ws];
    const tee = s.course.teePos();
    // バトルは全員が横一列に並んでスタート（それぞれ自分のボールの前に立つ）
    const slots = s.mode === "battle" ? s.course.teeSlots(s.order.length, CFG.BATTLE.TEE_SPACING) : null;
    s.order.forEach((pid, k) => {
      const pl = s.P[pid];
      const t = slots ? slots[k] : tee;
      pl.strokes = 0; pl.holed = false; pl.finishOrder = 0; pl.shot = { state: "idle" };
      pl.ball = BallPhysics.create([t[0], t[1] + CFG.PHYS.BALL_R, t[2]]);
      pl.lastShotPos = pl.ball.pos.slice();
    });
    s.turn = null;
    s.builder.start(grid);
    s.phase = "build"; s.phaseAt = U.nowMs();
    s.buildMinEnd = U.nowMs() + 400;
    const c = s.course.center();
    placeViewer(s, c[0], c[2]);
    for (const pid of s.order) UI.big(pid, "HOLE " + (i + 1) + " を生成中…", 1600, "#ffffff");
  }

  // 見学台（ガラス 3x3）：生成中にプレイヤーを置いてチャンクをロードさせる
  // 生成待ちの見学台（MINIGAME.PLATFORM_R の広い台＋見えない壁）。待っている間は「スター集め」ミニゲーム
  function placeViewer(s, x, z) {
    removeViewer(s, true);
    const y = BuilderStatic.clearTop() + 4;
    const bx = Math.floor(x), bz = Math.floor(z);
    const R = CFG.MINIGAME.ON ? CFG.MINIGAME.PLATFORM_R : 1;
    const blk = Blocks.get("viewer"), wall = Blocks.get("invisWall");
    const cells = [];
    A.call("setBlockRect", [bx - R, y, bz - R], [bx + R, y, bz + R], blk);
    cells.push([[bx - R, y, bz - R], [bx + R, y, bz + R]]);
    if (R > 1) {
      for (const w of [[[bx - R - 1, bz - R - 1], [bx + R + 1, bz - R - 1]], [[bx - R - 1, bz + R + 1], [bx + R + 1, bz + R + 1]],
        [[bx - R - 1, bz - R], [bx - R - 1, bz + R]], [[bx + R + 1, bz - R], [bx + R + 1, bz + R]]]) {
        const a = [w[0][0], y, w[0][1]], b = [w[1][0], y + 4, w[1][1]];
        A.call("setBlockRect", a, b, wall);
        cells.push([a, b]);
      }
    }
    s.viewer = { x: bx, y, z: bz, cells, movedAt: U.nowMs() };
    for (const pid of s.order) {
      if (Virt.has(pid)) { A.call("setPosition", pid, bx + 0.5, y + 1.1, bz + 0.5); continue; }
      A.call("setPosition", pid, bx + 0.5 + U.rand(-R + 1, R - 1), y + 1.1, bz + 0.5 + U.rand(-R + 1, R - 1));
    }
    if (CFG.MINIGAME.ON) miniStart(s);
  }
  function removeViewer(s, moving) {
    if (!s.viewer) return;
    for (const c of s.viewer.cells) A.quiet("setBlockRect", c[0], c[1], "Air");
    s.viewer = null;
    if (!moving) miniEnd(s);
  }

  // ---- ミニゲーム「スター集め」：台の上に浮かぶスターに触れると +1。ジャンプしないと届かないスターもある ----
  function miniStart(s) {
    if (!s.mini) s.mini = { score: {}, stars: [], startedAt: U.nowMs() };
    for (const st of s.mini.stars) MeshMgr.destroy(st.id);
    s.mini.stars = [];
    const humans = s.order.filter((p) => !Virt.has(p)).length;
    const n = Math.min(CFG.MINIGAME.MAX_STARS, 2 + humans);
    for (let k = 0; k < n; k++) miniSpawn(s);
    if (!s.mini.told) {
      s.mini.told = true;
      for (const pid of s.order) if (!Virt.has(pid)) UI.msg(pid, "⭐ 生成を待つ間にミニゲーム！ 浮かんでいるスターに触れて集めよう（ジャンプで高いスターも）", "#ffe066");
    }
  }
  function miniSpawn(s) {
    const v = s.viewer; if (!v) return;
    const R = CFG.MINIGAME.PLATFORM_R - 1;
    const pos = [v.x + 0.5 + U.rand(-R, R), v.y + 1 + U.rand(0.6, 2.4), v.z + 0.5 + U.rand(-R, R)];
    const id = MeshMgr.create(tag(s, "mini"), "Box", { width: 0.6, height: 0.6, depth: 0.6, diffuseColor: [1, 0.9, 0.2], emissiveColor: [1, 0.8, 0] }, pos);
    if (id !== null) s.mini.stars.push({ id, pos });
  }
  function miniTick(s) {
    const m = s.mini; if (!m || !s.viewer) return;
    for (const pid of s.order) {
      if (Virt.has(pid)) continue;
      const p = A.quiet("getPosition", pid); if (!p) continue;
      for (let k = m.stars.length - 1; k >= 0; k--) {
        const st = m.stars[k];
        const dx = st.pos[0] - p[0], dz = st.pos[2] - p[2], dy = st.pos[1] - (p[1] + 0.9);
        if (dx * dx + dz * dz < 1.1 && Math.abs(dy) < 1.3) {
          MeshMgr.destroy(st.id); m.stars.splice(k, 1);
          m.score[pid] = (m.score[pid] || 0) + 1;
          Fx.sound(pid, CFG.SFX.nice, 0.5, 1.6);
          Fx.burst(st.pos, [255, 220, 60], 10, 2);
          UI.flying(pid, "⭐ +1（" + m.score[pid] + "）", 600);
          miniSpawn(s);
        }
      }
    }
  }
  function miniEnd(s) {
    const m = s.mini; if (!m) return;
    MeshMgr.destroyTag(tag(s, "mini"));
    const ranked = Object.keys(m.score).sort((a, b) => m.score[b] - m.score[a]);
    if (ranked.length) {
      const w = ranked[0];
      for (const pid of s.order) if (!Virt.has(pid)) UI.msg(pid, "⭐ ミニゲーム結果：" + ranked.map((p) => s.P[p].name + " " + m.score[p]).join(" / ") + "  🏆 " + s.P[w].name + "（+" + CFG.MINIGAME.WIN_COINS + " コイン）", "#ffe066");
      Coins.add(w, CFG.MINIGAME.WIN_COINS);
    }
    s.mini = null;
  }

  function buildTick(s) {
    const res = s.builder.step(CFG.BUILD_BUDGET_PER_TICK, CFG.BUILD_MS_PER_TICK);
    if (!res.done && !res.courseDone) {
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
    spawnMoverMeshes(s);
    const tee = course.teePos();
    const dir = dirTo(tee, cup);
    const d = s.holes[s.holeIdx];
    const distY = U.yards(U.hyp2(cup[0] - tee[0], cup[2] - tee[2]));
    const themeName = course.theme.name ? "［" + course.theme.name + "］" : "";
    s.order.forEach((pid, k) => {
      // バトル：自分のボールの真後ろ（横一列）。ほかのモード：ティーの後ろに少しずつずらして
      const bp = s.mode === "battle" ? s.P[pid].ball.pos : tee;
      const off = s.mode === "battle" ? 0 : (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 1.2;
      const px = bp[0] - dir[0] * 2.2 + dir[1] * off, pz = bp[2] - dir[1] * 2.2 - dir[0] * off;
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
      if (d.route) UI.msg(pid, "🧭 " + d.route, "#ffdd88");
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
    const py = Math.max(s.course.standY(px, pz, pl.ball.pos[1]), pl.ball.pos[1] - CFG.PHYS.BALL_R) + 0.05;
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

  // アニメーションを当てるエンティティ（CPU は Person メッシュ、人はプレイヤー本人）
  function animEnt(pid) { return Virt.has(pid) ? Cpu.meshOf(pid) : pid; }

  function shotClub(pid, pl, s) { return clubBySlot(currentSlot(pid)) || suggestClub(s, pl); }

  function enterAim(s, pl) {
    const pid = pl.pid;
    let club = shotClub(pid, pl, s);
    if (CFG.ASSIST.AUTO_CLUB && !Virt.has(pid)) {
      club = suggestClub(s, pl);
      A.quiet("setSelectedInventorySlotI", pid, club.slot);
      pl.selectedSlot = club.slot;
    }
    // 向いている方向で構える。カップの方をだいたい向いていれば（AIM.SNAP_DEG 以内）カップへぴったり合わせる
    const toCup = dirTo(pl.ball.pos, s.course.cupPos());
    const face = facingDir(pid);
    const dir = !face || Math.abs((heading(face) - heading(toCup) + 540) % 360 - 180) < CFG.AIM.SNAP_DEG ? toCup : face;
    MeshMgr.destroyTag(tag(s, "aim:" + pid));
    const markerOpts = { width: 1.1, height: 0.12, depth: 1.1, diffuseColor: [1, 0.85, 0.1], emissiveColor: [1, 0.8, 0] };
    const marker = MeshMgr.create(tag(s, "aim:" + pid), "Box", markerOpts, pl.ball.pos);
    const restMarker = MeshMgr.create(tag(s, "aim:" + pid), "Box", { width: 0.5, height: 0.1, depth: 0.5, diffuseColor: [1, 0.2, 0.2], emissiveColor: [1, 0.1, 0.1] }, pl.ball.pos);
    pl.shot = { state: "aim", club, lockClubUntil: U.nowMs() + 500, dir, rot: 0, yaw: facingDir(pid), pred: null, predAt: 0, dotAt: 0, camAt: 0, camHeading: null, marker, restMarker, dirty: true };
    updatePrediction(s, pl, 1);
    updateMapCamera(s, pl, true);
    Anim.address(animEnt(pid));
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
    sh.pinGauge = undefined;
    sh.start = U.nowMs();
    sh.gaugeMs = club.gaugeMs * CFG.ASSIST.GAUGE_SLOW * (s.rules.gaugeMul ? s.rules.gaugeMul(s, pl) : 1);
    sh.predAt = 0;
    Anim.backswing(animEnt(pid), club.putter, 1); // テークバック → トップで止まる
    // 打つ方向を後ろから見るカメラ
    const b = pl.ball.pos, d = sh.dir;
    const look = sh.pred ? sh.pred.carry : [b[0] + d[0] * 20, b[1], b[2] + d[1] * 20];
    A.quiet("setClientOption", pid, "gameCamera", {
      mode: "fixed", position: [b[0] - d[0] * 5, b[1] + 2.6, b[2] - d[1] * 5], lookAt: [look[0], look[1], look[2]], blendInMs: 350,
    });
    Fx.sound(pid, CFG.SFX.turn, 0.4, 1.7);
  }

  // 一人称に戻す（ラウンド中は CFG.CAM.FORCE_FIRST_PERSON で三人称へのズームを禁止している）
  function firstPerson(pid, blendMs) {
    A.quiet("setClientOption", pid, "gameCamera", { mode: "default", blendInMs: blendMs || 0 });
  }
  function lockFirstPerson(pid, on) {
    if (!CFG.CAM.FORCE_FIRST_PERSON || Virt.has(pid)) return;
    A.quiet("setClientOptions", pid, on ? { playerZoom: 0, maxPlayerZoom: 0 } : { maxPlayerZoom: 15 });
  }

  // M キー：構えのカメラ（ボールの後ろ ⇔ マップ）を切り替え
  function toggleAimView(pid) {
    const s = byPlayer[pid]; if (!s) return;
    const pl = s.P[pid];
    pl.aimView = pl.aimView === "map" ? "behind" : "map";
    UI.flying(pid, pl.aimView === "map" ? "🗺 マップ視点" : "🎥 ボールの後ろの視点");
    if (pl.shot.state === "aim") updateMapCamera(s, pl, true);
  }

  function cancelShot(s, pl, msg) {
    if (pl.shot.state === "idle") return;
    MeshMgr.destroyTag(tag(s, "aim:" + pl.pid));
    pl.shot = { state: "idle" };
    UI.clearGauge(pl.pid);
    Anim.stop(animEnt(pl.pid));
    firstPerson(pl.pid, 250);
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

  // 弾道（標準 / 高弾道 / 低弾道）を打ち出しパラメータに反映
  function trajOf(pl) { return CFG.TRAJ[pl.traj || 0] || CFG.TRAJ[0]; }
  function applyTraj(pl, opts) { return BallPhysics.withTraj(opts, trajOf(pl)); }
  function shotOptsFor(s, pl, club, gaugeVal) {
    const power = U.clamp(Math.pow(gaugeVal, club.gaugeCurve || 1), 0.02, 1);
    let opts = applyTraj(pl, BallPhysics.shotOpts(club, power, lieMul(s, pl, club), 0));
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

  // 構えのカメラ：既定はボールの真後ろの三人称（打つ方向を見る）。M キーで真上寄りのマップ視点に切り替え
  function updateMapCamera(s, pl, force) {
    const sh = pl.shot;
    const hd = heading(sh.dir);
    if (!force && sh.camHeading !== null && Math.abs(hd - sh.camHeading) < 1 && U.nowMs() - sh.camAt < 1000) return;
    if (!force && U.nowMs() - sh.camAt < 120) return;
    sh.camAt = U.nowMs(); sh.camHeading = hd;
    if (pl.aimView !== "map") {
      const b = pl.ball.pos, d = sh.dir, C = CFG.CAM;
      const look = sh.pred ? sh.pred.carry : [b[0] + d[0] * 25, b[1], b[2] + d[1] * 25];
      const far = U.hyp2(look[0] - b[0], look[2] - b[2]);
      // 遠くを狙うほど少し高く・後ろから（落下点が画面に入るように）
      const back = C.AIM_BACK + Math.min(4, far / 40), up = C.AIM_UP + Math.min(5, far / 30);
      A.quiet("setClientOption", pl.pid, "gameCamera", {
        mode: "fixed", position: [b[0] - d[0] * back, b[1] + up, b[2] - d[1] * back],
        lookAt: [b[0] + d[0] * Math.min(far, 40) * 0.6, b[1] + 0.5, b[2] + d[1] * Math.min(far, 40) * 0.6], blendInMs: force ? 300 : 110,
      });
      return;
    }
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
    if (club.id !== sh.club.id && U.nowMs() > (sh.lockClubUntil || 0)) { sh.club = club; changed = true; }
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
    if (club.id !== sh.club.id && U.nowMs() > (sh.lockClubUntil || 0)) { // パワー中に持ち替え → 方向指定に戻る
      sh.state = "aim"; sh.club = club; sh.dirty = true; UI.clearGauge(pl.pid); updateMapCamera(s, pl, true);
      UI.flying(pl.pid, "クラブ変更：方向指定に戻ります");
      return;
    }
    const g = gaugeValue(pl, U.nowMs());
    const est = estCarry(s, pl, club, g.value);
    if (sh.pinGauge === undefined) sh.pinGauge = pinGauge(s, pl, club);
    UI.gauge(pl.pid, g.value, g.rising, club, U.yards(est), sh.pinGauge);
    if (U.nowMs() - sh.predAt >= CFG.AIM.PREDICT_INTERVAL_MS) updatePrediction(s, pl, g.value);
  }

  // ゲージ値 → だいたいの飛距離（ブロック）
  function estCarry(s, pl, club, gv) {
    const opts = shotOptsFor(s, pl, club, gv);
    const p = U.clamp(Math.pow(gv, club.gaugeCurve || 1), 0.02, 1);
    return BallPhysics.estimate(club, Math.pow(gv, club.gaugeCurve || 1)).total * Math.pow(opts.speed / Math.max(0.01, club.vmax * Math.sqrt(p)), 2);
  }
  // カップまで届くゲージ値（ゲージの「ピン」の目印）。届かなければ null
  function pinGauge(s, pl, club) {
    const cup = s.course.cupPos(), b = pl.ball.pos;
    const d = U.hyp2(cup[0] - b[0], cup[2] - b[2]);
    let best = null, bd = 1e9;
    for (let k = 4; k <= 100; k += 2) {
      const e = Math.abs(estCarry(s, pl, club, k / 100) - d);
      if (e < bd) { bd = e; best = k / 100; }
    }
    return bd < Math.max(3, d * 0.12) ? best : null;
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
    const over = sh.overshoot || 0; // エアホーンで暴走：最大パワー以上で打ってしまう
    if (over) { gaugeVal = 1; rising = false; }
    // ⛳（カップまでの強さ）の近くで止めたら吸い付く（人のショットだけ）
    let snapped = false;
    if (!over && sh.pinGauge !== undefined && sh.pinGauge !== null && Math.abs(gaugeVal - sh.pinGauge) <= CFG.ASSIST.PIN_SNAP) { gaugeVal = sh.pinGauge; rising = true; snapped = true; }
    const power = U.clamp(Math.pow(gaugeVal, club.gaugeCurve || 1), 0.02, 1);
    const lie = lieOf(s, pl);
    const lieDef = s.course.surfDef(lie).lie;
    let powerMul = lieMul(s, pl, club) * (over || 1);
    const G = CFG.GAUGE;
    const just = !over && !club.putter && rising && gaugeVal >= G.JUST_LO && gaugeVal <= G.JUST_HI;
    if (just) powerMul *= G.JUST_BONUS;
    let dir = dir0, angleErr = 0, curve = 0;
    if (club.putter) angleErr = rising ? 0 : U.randn() * 0.035;
    else if (!just) {
      const disp = lieDef.disp * Math.pow(power, 1.3) * (rising ? 1 : CFG.ASSIST.FALLING_DISP) * (sh.dispMul === undefined ? CFG.ASSIST.DISP : 1) * (snapped ? 0.5 : 1);
      const dm = sh.dispMul === undefined ? 1 : sh.dispMul; // CPU の腕前（曲がりにくさ）
      curve = U.randn() * disp * club.curveMax * dm;
      angleErr = U.randn() * disp * 0.035 * dm;
    }
    if (angleErr) dir = rotate(dir, angleErr * 180 / Math.PI);
    pl.lastShotPos = pl.ball.pos.slice();
    pl.strokes++;
    let opts = applyTraj(pl, BallPhysics.shotOpts(club, power, powerMul, curve));
    if (s.rules.modifyShot) opts = s.rules.modifyShot(s, pl, opts, false) || opts;
    BallPhysics.launch(pl.ball, dir, opts);
    pl.ball.blasted = false;
    Anim.downswing(animEnt(pid), club.putter, power); // ダウンスイング → インパクト → フィニッシュ
    pl.lastShot = { club, power, just, curve, start: pl.lastShotPos.slice(), lie, special: opts.special || null, over: !!over };
    if (over) { for (const id of s.order) UI.big(id, (id === pid ? "" : pl.name + " ") + "📯 パワー暴走！ 打ちすぎた！", 1500, "#ffaa55"); }
    const p = pl.lastShotPos;
    if (lie === SURF.BUNKER) Fx.sandPuff(p); else if (!club.putter) Fx.turfPuff(p);
    Fx.sound(null, club.putter ? CFG.SFX.putt : CFG.SFX.shot, club.putter ? 0.6 : 1, club.putter ? 1.4 : U.rand(0.9, 1.1), p, 50);
    if (snapped && !just) UI.flying(pid, "⛳ ピッタリ！", 900);
    if (just) {
      Fx.niceShot(p);
      Fx.sound(pid, CFG.SFX.nice, 0.8, 1.2);
      for (const id of s.order) UI.big(id, id === pid ? "ナイスショット！" : pl.name + " ナイスショット！", 1400, "#ffd84a");
      A.quiet("shakePlayerCamera", pid, 0.25, 200);
    } else if (!club.putter && Math.abs(curve) > club.curveMax * 0.45) {
      UI.flying(pid, curve > 0 ? "フック！（左へ曲がる）" : "スライス！（右へ曲がる）");
    }
    // 打った瞬間だけ三人称（ボールの後ろ）で打ち出しを見せ、すぐに一人称へ戻す（走ってボールを追いかけられる）
    if (!Virt.has(pid)) {
      const bp = pl.ball.pos;
      A.quiet("setClientOption", pid, "gameCamera", {
        mode: "fixed", position: [bp[0] - dir[0] * CFG.CAM.AIM_BACK, bp[1] + CFG.CAM.AIM_UP, bp[2] - dir[1] * CFG.CAM.AIM_BACK],
        lookAt: [bp[0] + dir[0] * 20, bp[1] + 3, bp[2] + dir[1] * 20], blendInMs: 0,
      });
      Timers.after(club.putter ? CFG.CAM.AFTER_PUTT_MS : CFG.CAM.AFTER_SHOT_MS, () => {
        if (pl.shot.state === "idle") firstPerson(pid, 250);
      }, tag(s, "cam:" + pid));
    }
    A.quiet("clearDirectionArrow", pid, "cup");
    A.quiet("setClientOption", pid, "groundArrowPath", null);
    if (s.rules.onShot) s.rules.onShot(s, pl);
  }

  // エアホーン：構えている（方向指定・パワー中の）相手を最大パワー以上で暴発させる
  function forceFire(s, pl, overshoot) {
    if (pl.shot.state !== "aim" && pl.shot.state !== "power") return false;
    if (!pl.shot.club) pl.shot.club = shotClub(pl.pid, pl, s);
    pl.shot.overshoot = overshoot;
    pl.shot.dir = rotate(pl.shot.dir, U.randn() * 12);
    fire(s, pl, 1, false);
    return true;
  }
  // CPU のショット（UI 操作なしで直接打つ）
  //   rising = false でゲージの下降中に止めた扱い（ミスショット：曲がりやすい）
  //   dispMul = 曲がりやすさの倍率（強い CPU ほど小さい）
  function cpuShoot(s, pl, club, dir, gaugeVal, traj, rising, dispMul) {
    if (pl.ball.moving || pl.holed || s.phase !== "play") return false;
    pl.traj = traj || 0;
    pl.shot = { state: "power", club, dir, start: U.nowMs(), gaugeMs: club.gaugeMs, dispMul };
    fire(s, pl, gaugeVal, rising !== false);
    return true;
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
      } else if (ev.type === "bumper") {
        Fx.burst(ball.pos, [255, 120, 220], 14, 4);
        Fx.sound(null, CFG.SFX.bumper, 0.7, 1.5, ball.pos, 40);
      } else if (ev.type === "pad") {
        Fx.burst(ball.pos, [255, 170, 40], 20, 5);
        Fx.sound(null, CFG.SFX.pad, 0.8, 1.2, ball.pos, 40);
        UI.flyingThrottled(pl.pid, "ジャンプ台！");
      } else if (ev.type === "boost") {
        Fx.burst(ball.pos, [255, 230, 60], 12, 3);
        Fx.sound(null, CFG.SFX.boost, 0.6, 1.7, ball.pos, 30);
        UI.flyingThrottled(pl.pid, "ダッシュパネル！");
      } else if (ev.type === "warp") {
        Fx.burst(ball.pos, [200, 90, 255], 26, 5);
        Fx.sound(null, CFG.SFX.warp, 0.8, 1.6, ball.pos, 40);
        UI.flyingThrottled(pl.pid, "ワープ！");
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
    Timers.after(300, () => { if (alive() && pl.shot.state === "idle") firstPerson(pid, 250); }, tag(s, "turn"));
    const par = s.holes[s.holeIdx].par;
    if (ev.type === "water" || ev.type === "ob") {
      if (ev.type === "water") { Fx.splash(pl.ball.pos); Fx.sound(null, CFG.SFX.splash, 0.8, 1, pl.ball.pos, 50); }
      if (ev.lava) Fx.burst(pl.ball.pos, [255, 120, 30], 30, 5);
      pl.strokes++;
      const label = ev.type === "water" ? (ev.lava ? "溶岩に落ちた！" : s.course.hazardName() + "ポチャ！") : "OB！";
      for (const id of s.order) UI.big(id, (id === pid ? "" : pl.name + " ") + label, 1500, ev.lava ? "#ff8844" : "#66aaff");
      const alt = s.rules.penaltyPos ? s.rules.penaltyPos(s, pl) : null;
      const back = alt ? alt.pos : pl.lastShotPos;
      UI.msg(pid, label + " 1 打罰。" + (alt ? alt.label : "直前の位置") + "から打ち直し（次は " + (pl.strokes + 1) + " 打目）", "#88bbff");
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
    UI.msg(pid, "● " + moved + "y 飛んで " + (CFG.SURFACES[lie] || CFG.SURFACES[1]).name + " へ。残り " + left + "y", "#dddddd");
    if (lie === SURF.BUNKER) UI.flying(pid, "バンカー… ウェッジで脱出！");
    else if (lie === SURF.ICE) UI.flying(pid, "氷の上… よく滑るぞ！");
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
    Anim.cheer(animEnt(pid));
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
    if (id === "traj") { cycleTraj(s, pl); return; }
    if (id === "aim_view") { toggleAimView(pid); return; }
    if (s.rules.onButton) s.rules.onButton(s, pl, id);
  }
  function cycleTraj(s, pl) {
    pl.traj = ((pl.traj || 0) + 1) % CFG.TRAJ.length;
    const t = trajOf(pl);
    UI.flying(pl.pid, "弾道：" + t.name + (t.id === "high" ? "（障害物越え・止まりやすい）" : t.id === "low" ? "（低く転がす・風に強い）" : ""), 1300);
    if (pl.shot.state === "aim") pl.shot.dirty = true;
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
    if (s.rules.respawnPos) { const r = s.rules.respawnPos(s, pl); if (r) return r; }
    const b = pl.holed ? s.course.cupPos() : pl.ball.pos;
    return [b[0] + 0.8, s.course.standY(b[0] + 0.8, b[2], b[1]) + 0.1, b[2]];
  }

  // ---------------- 動くバンパー（回転バー・往復ブロック） ----------------
  function spawnMoverMeshes(s) {
    s.moverMeshes = [];
    s.moverT0 = U.nowMs();
    if (!s.course.movers.length) return;
    const cubes = s.course.updateMovers(0);
    let k = 0;
    s.course.movers.forEach((mv, mi) => {
      const h = s.course.moverHeight(mi);
      for (let j = 0; j < mv.cubes.length; j++) {
        const c = cubes[k++];
        s.moverMeshes.push(MeshMgr.create(tag(s, "hole"), "Box", { width: 0.9, height: h, depth: 0.9, diffuseColor: [1, 0.3, 0.75], emissiveColor: [0.8, 0.15, 0.55] },
          [c[0], meshY(c[1], h), c[2]]));
      }
    });
  }
  function moverTick(s) {
    if (!s.course || !s.course.movers.length) return;
    const cubes = s.course.updateMovers(U.nowMs() - (s.moverT0 || 0));
    const ms = s.moverMeshes || [];
    for (let k = 0; k < cubes.length && k < ms.length; k++) {
      const c = cubes[k];
      MeshMgr.move(ms[k], [c[0], c[1], c[2]]);
    }
    if (s.phase !== "play") return;
    // 止まっているボールにバーが当たったら弾き飛ばす（罰なし扱い）
    for (const pid of s.order) {
      const pl = s.P[pid];
      if (!pl || pl.holed || pl.ball.moving) continue;
      const i = s.course.idx(pl.ball.pos[0], pl.ball.pos[2]);
      if (i < 0) continue;
      const mv = s.course.moverVel(i);
      if (!mv || s.course.obstTop(i) <= pl.ball.pos[1] - CFG.PHYS.BALL_R) continue;
      const sp = Math.max(6, Math.hypot(mv[0], mv[1]) * 1.3);
      const l = Math.hypot(mv[0], mv[1]) || 1;
      pl.ball.preBlastPos = pl.ball.pos.slice();
      pl.ball.blasted = true;
      BallPhysics.push(pl.ball, [mv[0] / l * sp, 3, mv[1] / l * sp]);
      if (pl.shot.state !== "idle") cancelShot(s, pl, "バンパーに弾かれた！");
      UI.flyingThrottled(pid, "ボールがバンパーに弾かれた！");
    }
  }

  // ---------------- プレイヤーと地形ギミック（ジャンプ台・氷床・バンパー・溶岩・奈落） ----------------
  function playerTerrainTick(s) {
    const G = CFG.GIMMICK, now = U.nowMs(), course = s.course;
    // ワープホールの目印（入口と出口に紫のキラキラ）
    s.warpFxAcc = ((s.warpFxAcc || 0) + 1) % 10;
    if (s.warpFxAcc === 0) for (const w of course.grid.warps || []) {
      const a = course.cellTopCenter(Math.floor(w.at[0]), Math.floor(w.at[1]));
      const b = course.cellTopCenter(w.to[0], w.to[1]);
      Fx.ring([a[0], a[1] + 0.3, a[2]], [190, 80, 255], w.r);
      Fx.burst([b[0], b[1] + 0.6, b[2]], [190, 80, 255], 6, 1.5);
    }
    for (const pid of s.order) {
      const pl = s.P[pid];
      if (!pl || pl.isCpu) continue;
      const p = A.quiet("getPosition", pid);
      if (!p) continue;
      const i = course.idx(p[0], p[2]);
      const respawn = (msg) => {
        const r = rescuePos(pid);
        if (!r) return;
        A.call("setPosition", pid, r[0], r[1], r[2]);
        A.quiet("setVelocity", pid, 0, 0, 0);
        UI.big(pid, msg, 1300, "#ffaa66");
      };
      if (i < 0) {
        if (p[1] < CFG.BASE_Y + CFG.BATTLE.VOID_Y && s.mode === "battle") respawn("落下！ チェックポイントから復帰");
        setFriction(pid, 1);
        continue;
      }
      const lv = course.level(i, p[1]);
      const feet = p[1] - lv.floor;
      if (lv.floor < -9000) { if (p[1] < CFG.BASE_Y + CFG.BATTLE.VOID_Y && s.mode === "battle") respawn("落下！ チェックポイントから復帰"); continue; }
      if (lv.surf === SURF.LAVA && feet < 0.6 && !lv.deck) { respawn("🔥 溶岩に落ちた！"); continue; }
      if (feet < 0.45 && lv.surf === SURF.JUMP && !lv.deck && now >= (padCd[pid] || 0)) {
        const pd = course.pad(i);
        if (pd) {
          padCd[pid] = now + G.PLAYER_PAD_CD_MS;
          const v = pd.keep ? [0, pd.v[1], 0] : pd.v;
          A.quiet("setVelocity", pid, v[0] * G.PLAYER_PAD_H, v[1] * G.PLAYER_PAD_V, v[2] * G.PLAYER_PAD_H);
          Fx.burst([p[0], p[1] + 0.3, p[2]], [255, 170, 40], 16, 4);
          Fx.sound(null, CFG.SFX.pad, 0.8, 1, p, 30);
        }
      }
      // ダッシュパネル：矢印の向きへ押し出す
      if (feet < 0.45 && lv.surf === SURF.BOOST && !lv.deck && now >= (boostCd[pid] || 0)) {
        const pd = course.pad(i);
        if (pd && pd.boost) {
          boostCd[pid] = now + G.BOOST_CD_MS;
          const l = Math.hypot(pd.boost[0], pd.boost[1]) || 1;
          A.quiet("applyImpulse", pid, pd.boost[0] / l * G.BOOST_PLAYER, 1.5, pd.boost[1] / l * G.BOOST_PLAYER);
        }
      }
      // ワープホール：出口へテレポート
      if (feet < 0.6 && lv.surf === SURF.WARP && !lv.deck && now >= (warpCd[pid] || 0)) {
        const pd = course.pad(i);
        if (pd && pd.warp) {
          warpCd[pid] = now + G.WARP_CD_MS;
          const ex = course.cellTopCenter(pd.to[0], pd.to[1]);
          Fx.burst([p[0], p[1] + 1, p[2]], [200, 90, 255], 24, 4);
          A.call("setPosition", pid, ex[0], ex[1] + 0.2, ex[2]);
          A.quiet("setVelocity", pid, pd.v[0] * 0.6, Math.max(4, pd.v[1] * 0.7), pd.v[2] * 0.6);
          Fx.burst([ex[0], ex[1] + 1, ex[2]], [200, 90, 255], 24, 4);
          Fx.sound(null, CFG.SFX.warp, 0.8, 1.4, ex, 30);
          UI.flyingThrottled(pid, "ワープ！");
          continue;
        }
      }
      setFriction(pid, feet < 0.6 && (lv.surf === SURF.ICE) ? G.ICE_FRICTION : 1);
      // バンパー：周囲のセルに触れたら弾く
      if (now >= (bumpCd[pid] || 0)) {
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
          const j = course.idx(p[0] + dx * 0.75, p[2] + dz * 0.75);
          if (j < 0 || course.obstKind(j) !== OBST.BUMPER || course.obstTop(j) <= p[1] + 0.2) continue;
          const cx = Math.floor(p[0] + dx * 0.75) + 0.5, cz = Math.floor(p[2] + dz * 0.75) + 0.5;
          let ux = p[0] - cx, uz = p[2] - cz;
          const mv = course.moverVel(j);
          if (mv) { ux += mv[0] * 0.15; uz += mv[1] * 0.15; }
          const l = Math.hypot(ux, uz) || 1;
          A.quiet("applyImpulse", pid, ux / l * G.BUMPER_KNOCK, 4, uz / l * G.BUMPER_KNOCK);
          bumpCd[pid] = now + G.BUMPER_CD_MS;
          Fx.sound(null, CFG.SFX.bumper, 0.6, 1.4, p, 30);
          if (pl.shot.state !== "idle") cancelShot(s, pl, "バンパーに弾かれた！");
          dz = 2; break;
        }
      }
    }
  }
  function setFriction(pid, v) {
    const cur = friction[pid] === undefined ? 1 : friction[pid];
    if (cur === v) return;
    friction[pid] = v;
    A.quiet("setClientOption", pid, "groundFrictionScale", v);
  }

  // ---------------- tick ----------------
  function tick(ms) {
    // 片付け中のアリーナ（セッションなし）を少しずつ進める
    for (const mode in builders) {
      const b = builders[mode];
      if (b.clearing() && !(sessions[mode] && sessions[mode].phase === "build")) guard("arenaClear " + mode, () => b.step(CFG.BUILD_BUDGET_PER_TICK, CFG.BUILD_MS_PER_TICK));
      // コースができてプレイ中：景色の残りを少しずつ裏で作る
      else if (b.busy() && sessions[mode] && sessions[mode].phase !== "build") guard("arenaBg " + mode, () => b.step(CFG.BUILD_BG_BUDGET_PER_TICK, 6));
    }
    for (const s of all()) {
      guard("session " + s.mode, () => {
        if (s.phase === "build") { buildTick(s); if (s.phase === "build") miniTick(s); }
        if (s.phase === "intro" || s.phase === "play" || s.phase === "holeEnd") moverTick(s);
        if (s.phase === "play") {
          s.terrainAcc = (s.terrainAcc || 0) + ms;
          if (s.terrainAcc >= CFG.GIMMICK.TICK_MS) { s.terrainAcc = 0; playerTerrainTick(s); }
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
    animEnt,
    start, end, tick, press, onAltAction, onButton, onSelectSlot, leave, rescuePos,
    sessionOf, get, all, tag, builderOf, arenaBusy: (mode) => !!builders[mode] && builders[mode].busy(), pname, giveClubs, clearExtraSlots,
    startHole, nextHoleOrFinish, holeOut, checkGiveUp, cancelShot, resetPlayerView,
    firstPerson, toggleAimView,
    teleportBehindBall, showCupGuides, spawnBallMesh, syncBallMesh, dirTo, rotate, heading, facingDir,
    distToCup, lieOf, suggestClub, clubBySlot, clubById, currentSlot, gaugeValue,
    scoreLabel, totalStrokes, totalToPar, fire, forceFire, cpuShoot, trajOf, applyTraj, shotOptsFor, lieMul,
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
// 09_mode_battle.js  ―  ② バトルゴルフ（打順なしのリアルタイム乱戦スピードゴルフ）
//   ・全員同時スタート・打順なし。自分のボールまで走って行って打つ（REACH 以内）。1 人なら CPU ライバルが参戦
//   ・アクション：クラブ殴り（相手をスタン＋自分がスピード UP）/ ダイブ（V キー：飛び道具を回避・アイテムを奪う）
//   ・チェックポイント：浮かぶ赤い印を通ると緑に（自分にだけ）。池・溶岩・場外に落ちたら最後に通った所から復帰
//   ・ポイント = ゴール順位 + 打数の少なさボーナス + KO（スタンさせた数）。5 ホール合計で優勝
//   ・1 着が出たらオーバータイム（残り OVERTIME_MS）。制限時間でテンポよく次のホールへ
// =====================================================================

MODES.battle = (() => {
  const R = { id: "battle", title: "バトルゴルフ", short: "バトル", color: "#ff7766" };
  const B = CFG.BATTLE;

  R.holes = (opts) => {
    const st = BattleCourses.stage(opts.stage || B.DEFAULT_STAGE);
    return st ? st.holes.slice() : [];
  };

  // CPU ライバルを追加（人数・強さは待機部屋で設定。opts.cpu が無ければ 1 人の時だけ 1 体）
  R.extraPlayers = (s, pids) => {
    if (!B.CPU || typeof Cpu === "undefined") return [];
    let n = typeof s.opts.cpu === "number" ? s.opts.cpu : (pids.length === 1 ? 1 : 0);
    n = Math.max(0, Math.min(B.CPU_MAX, n, CFG.MAX_PLAYERS - pids.length));
    const out = [];
    for (let k = 0; k < n; k++) out.push(Cpu.create(s, k, s.opts.cpuLevel || B.CPU_LEVEL_DEFAULT));
    return out;
  };
  // ホールの制限時間：長いホールほど長く（PAR と距離から）
  function holeTime(s) {
    const d = s.holes[s.holeIdx];
    const t = s.course.teePos(), c = s.course.cupPos();
    const len = U.hyp2(c[0] - t[0], c[2] - t[2]);
    return Math.round(Math.max(B.HOLE_TIME_MS, B.HOLE_TIME_BASE_MS + d.par * B.HOLE_TIME_PER_PAR_MS + len * B.HOLE_TIME_PER_BLOCK_MS) / 1000) * 1000;
  }

  const humans = (s) => s.order.filter((p) => s.P[p] && !s.P[p].isCpu);

  R.onStart = (s) => {
    const st = BattleCourses.stage(s.opts.stage || B.DEFAULT_STAGE);
    s.data.stage = st;
    for (const pid of s.order) { const pl = s.P[pid]; pl.points = 0; pl.items = [null, null, null]; pl.itemUses = []; pl.fx = {}; pl.koTotal = 0; pl.pointLog = []; }
    BItems.initSession(s);
    // クラブで殴り合えるように（ダメージは onPlayerDamagingOtherPlayer で無効化してスタンに置き換える）
    const hs = humans(s);
    for (const a of hs) {
      A.quiet("setClientOptions", a, { invincible: false });
      for (const b of hs) if (a !== b) A.quiet("setOtherEntitySetting", a, b, "canAttack", true);
    }
    UI.broadcastIn(s.order, "⚔ バトルゴルフ開始！ STAGE " + st.no + "「" + st.name + "」（" + st.theme + "） 参加: " + s.order.map((p) => s.P[p].name).join(", "), "#ff9988");
    const cpus = s.order.filter((p) => s.P[p].isCpu && Cpu.bots[p]);
    if (cpus.length) UI.broadcastIn(humans(s), "🤖 CPU " + cpus.length + " 体：" + cpus.map((p) => Cpu.bots[p].ro.name + Cpu.bots[p].lv.stars + "（" + Cpu.bots[p].ro.style + "）").join(" / "), "#c8b4ff");
    UI.broadcastIn(s.order, "打順なし！ 自分のボールまで走って右クリック。紫のスーツケースでアイテム（6〜8 番）。クラブで殴るとスタン＆加速、V でダイブ、T で弾道切替", "#ffccaa");
  };

  R.onHoleBuilt = (s) => {
    s.data.holeStart = 0;
    s.data.overtime = false;
    for (const pid of s.order) { const pl = s.P[pid]; pl.finishOrder = 0; pl.gaveUp = false; pl.ko = 0; pl.cpLast = -1; pl.cpPassed = {}; }
    s.data.finished = 0;
    BItems.spawnBoxes(s);
    spawnCheckpoints(s);
    if (typeof Cpu !== "undefined") Cpu.onHoleBuilt(s);
  };
  R.onClearHole = (s) => { BItems.clearHole(s); s.data.cps = []; };

  // ---------------- チェックポイント（赤 → 自分が通ったら緑） ----------------
  function spawnCheckpoints(s) {
    s.data.cps = [];
    const hs = humans(s);
    (s.grid.cps || []).forEach((c, k) => {
      const p = s.course.cellTopCenter(c[0], c[1]);
      const at = [p[0], p[1] + 1.9, p[2]];
      const mk = (col, em) => MeshMgr.create(Core.tag(s, "hole"), "Box", { width: 1.5, height: 1.5, depth: 0.25, diffuseColor: col, emissiveColor: em, autoRotate: true },
        [at[0], CFG.MESH_ORIGIN_CENTER ? at[1] : at[1] - 0.75, at[2]], "CP" + (k + 1));
      const red = mk([1, 0.15, 0.15], [0.85, 0.05, 0.05]);
      const green = mk([0.2, 1, 0.3], [0.05, 0.8, 0.15]);
      for (const pid of hs) A.quiet("setOtherEntitySetting", pid, green, "canSee", false);
      s.data.cps.push({ k, pos: p, at, red, green });
    });
  }
  function cpTick(s) {
    for (const cp of s.data.cps || []) {
      for (const pid of s.order) {
        const pl = s.P[pid];
        if (pl.holed) continue;
        const q = A.quiet("getPosition", pid);
        if (!q || U.hyp2(q[0] - cp.at[0], q[2] - cp.at[2]) > B.CP_R || Math.abs(q[1] + 1 - cp.at[1]) > 4) continue;
        const first = !pl.cpPassed[cp.k];
        pl.cpLast = cp.k;
        if (!first) continue;
        pl.cpPassed[cp.k] = true;
        if (!pl.isCpu) {
          A.quiet("setOtherEntitySetting", pid, cp.red, "canSee", false);
          A.quiet("setOtherEntitySetting", pid, cp.green, "canSee", true);
          Fx.burst(cp.at, [80, 255, 110], 30, 4);
          Fx.sound(pid, CFG.SFX.cp, 0.7, 1.5);
          UI.flying(pid, "✅ チェックポイント " + (cp.k + 1) + " 通過！", 1200);
        }
      }
    }
  }
  function cpOf(s, pl) { return pl.cpLast >= 0 && s.data.cps ? s.data.cps[pl.cpLast] : null; }

  // 池・溶岩・OB：最後に通ったチェックポイントの方が先に進んでいて、ボールもそこを越えていればそこから
  R.penaltyPos = (s, pl) => {
    const cp = cpOf(s, pl);
    if (!cp) return null;
    const cup = s.course.cupPos();
    const dc = U.hyp2(cup[0] - cp.pos[0], cup[2] - cp.pos[2]);
    const dl = U.hyp2(cup[0] - pl.lastShotPos[0], cup[2] - pl.lastShotPos[2]);
    const db = U.hyp2(cup[0] - pl.ball.pos[0], cup[2] - pl.ball.pos[2]);
    if (!(dc < dl && db < dc + 3)) return null;
    const pos = [cp.pos[0], cp.pos[1] + CFG.PHYS.BALL_R, cp.pos[2]];
    A.call("setPosition", pl.pid, cp.pos[0] + 0.8, cp.pos[1] + 0.1, cp.pos[2]);
    return { pos, label: "チェックポイント " + (cp.k + 1) + " " };
  };
  // プレイヤーが奈落・溶岩に落ちた時の復帰位置
  R.respawnPos = (s, pl) => {
    const cp = cpOf(s, pl);
    if (cp) return [cp.pos[0] + 0.5, cp.pos[1] + 0.2, cp.pos[2]];
    const b = pl.ball.pos;
    if (pl.holed || !s.course) return null;
    return [b[0] + 0.8, s.course.standY(b[0] + 0.8, b[2], b[1]) + 0.1, b[2]];
  };

  function ballArrow(s, pl) {
    if (pl.isCpu) return;
    if (pl.holed) { A.quiet("clearDirectionArrow", pl.pid, "ball"); return; }
    const b = pl.ball.pos;
    A.quiet("setDirectionArrow", pl.pid, "ball", [b[0], b[1] + 0.3, b[2]], "ボール", true, { color: "#ffffff" });
  }
  function cupArrow(s, pl) {
    if (pl.isCpu) return;
    const c = s.course.cupPos();
    A.quiet("setDirectionArrow", pl.pid, "cup", [c[0], c[1] + 0.5, c[2]], "カップ", true, { color: "#ff5555" });
  }

  R.onPlay = (s) => {
    s.data.holeStart = U.nowMs();
    s.data.deadline = U.nowMs() + holeTime(s);
    s.data.firstIn = 0;
    s.data.lastCount = 0;
    for (const pid of s.order) {
      const pl = s.P[pid];
      ballArrow(s, pl); cupArrow(s, pl);
      A.quiet("setSelectedInventorySlotI", pid, 0);
      pl.selectedSlot = 0;
      UI.big(pid, "GO!!", 1200, "#ff6644");
    }
    Fx.sound(null, CFG.SFX.nice, 1, 1.3, s.course.teePos(), 60);
    if (typeof Cpu !== "undefined") Cpu.onPlay(s);
    UI.broadcastIn(humans(s), "⏱ 制限時間 " + Math.round((s.data.deadline - U.nowMs()) / 1000) + " 秒", "#ffccaa");
  };

  function playerPos(pid) { return A.quiet("getPosition", pid); }
  function distPlayerBall(pl) {
    const p = playerPos(pl.pid);
    if (!p) return 999;
    const b = pl.ball.pos;
    return Math.sqrt((p[0] - b[0]) ** 2 + ((p[1] + 0.3) - b[1]) ** 2 * 0.5 + (p[2] - b[2]) ** 2);
  }
  R.distPlayerBall = distPlayerBall;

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
  R.onButton = (s, pl, id) => { if (id === "dive") BItems.dive(s, pl); };
  // クラブで殴った（onPlayerDamagingOtherPlayer / CPU のメッシュを殴った）
  R.clubHit = (s, att, vic) => BItems.clubHit(s, s.P[att], s.P[vic]);
  // Q でアイテムを捨てる
  R.onDrop = (s, pl, slot) => {
    const k = B.ITEM_SLOTS.indexOf(slot);
    if (k < 0) return false;
    return BItems.discard(s, pl, k);
  };

  R.onShotEnd = (s, pl, kind) => {
    if (pl.isCpu && typeof Cpu !== "undefined") Cpu.onShotEnd(s, pl, kind);
    if (kind === "penalty-pending") return;
    if (kind === "stop" || kind === "penalty") { ballArrow(s, pl); return; }
    // cup / giveup
    s.data.finished = (s.data.finished || 0) + 1;
    pl.finishOrder = kind === "cup" ? s.data.finished : 99;
    A.quiet("clearDirectionArrow", pl.pid, "ball");
    A.quiet("clearDirectionArrow", pl.pid, "cup");
    if (kind === "cup" && !s.data.firstIn) {
      s.data.firstIn = U.nowMs();
      const dl = U.nowMs() + B.OVERTIME_MS;
      if (dl < s.data.deadline) {
        s.data.deadline = dl;
        s.data.overtime = true;
        if (s.order.length > 1) {
          UI.broadcastIn(s.order, "⏰ " + pl.name + " が 1 着！ オーバータイム突入 ― 残り " + Math.round(B.OVERTIME_MS / 1000) + " 秒！", "#ffcc44");
          for (const id of s.order) if (!s.P[id].holed) UI.big(id, "⏰ OVERTIME！ 残り " + Math.round(B.OVERTIME_MS / 1000) + " 秒", 1800, "#ff8844");
        }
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

  // ポイント = ゴール順位 + 打数ボーナス + KO
  function holePoints(s, pl, k) {
    const par = s.holes[s.holeIdx].par;
    const finished = pl.holed && !pl.gaveUp;
    const rank = finished ? (B.POINTS[k] !== undefined ? B.POINTS[k] : 1) : 0;
    const stroke = finished ? Math.max(0, par + B.STROKE_BONUS_BASE - pl.lastScore) : 0;
    const ko = Math.min(B.KO_CAP, (pl.ko || 0) * B.KO_POINT);
    return { rank, stroke, ko, total: rank + stroke + ko };
  }
  R.holePoints = holePoints;

  function endHole(s) {
    if (s.phase !== "play") return;
    s.phase = "holeEnd"; s.phaseAt = U.nowMs();
    const d = s.holes[s.holeIdx];
    const cap = d.par + CFG.MAX_OVER_PAR;
    const ranked = ranking(s);
    const lines = ["―― HOLE " + (s.holeIdx + 1) + " 結果（順位 + 打数ボーナス + KO）――"];
    ranked.forEach((pid, k) => {
      const pl = s.P[pid];
      if (!pl.holed) { pl.scores[s.holeIdx] = cap; pl.lastScore = cap; }
      const pt = holePoints(s, pl, k);
      pl.points += pt.total;
      pl.koTotal = (pl.koTotal || 0) + (pl.ko || 0);
      pl.pointLog[s.holeIdx] = pt.total;
      const coin = pt.total * CFG.COINS.BATTLE_PER_POINT;
      if (coin) { Coins.add(pid, coin); pl.coinsEarned += coin; }
      const stt = pl.holed && !pl.gaveUp ? pl.lastScore + " 打でカップイン" : "未カップイン（残り " + U.yards(Core.distToCup(s, pl)) + "y）";
      lines.push((k + 1) + "着 " + pl.name + "：" + stt + "  +" + pt.total + "pt（順位" + pt.rank + " 打数" + pt.stroke + " KO" + pt.ko + "）計 " + pl.points + "pt");
    });
    UI.broadcastIn(humans(s), lines.join("\n"), "#ffffff");
    for (const pid of s.order) { Core.cancelShot(s, s.P[pid]); A.quiet("clearDirectionArrow", pid, null); }
    BItems.resetAllFx(s);
    Core.nextHoleOrFinish(s);
  }

  R.onTick = (s, ms) => {
    if (s.phase !== "play") return;
    BItems.tick(s, ms);
    if (Core.get("battle") !== s || s.phase !== "play") return;
    s.data.cpAcc = (s.data.cpAcc || 0) + ms;
    if (s.data.cpAcc >= 100) { s.data.cpAcc = 0; cpTick(s); }
    if (typeof Cpu !== "undefined") Cpu.tick(s, ms);
    if (Core.get("battle") !== s || s.phase !== "play") return;
    const left = s.data.deadline - U.nowMs();
    if (left <= 0) {
      UI.broadcastIn(humans(s), s.data.overtime ? "⏰ オーバータイム終了！" : "⏰ タイムアップ！", "#ffcc44");
      endHole(s);
      return;
    }
    // 残り 5 秒のカウントダウン
    const sec = Math.ceil(left / 1000);
    if (sec <= 5 && sec !== s.data.lastCount) {
      s.data.lastCount = sec;
      for (const pid of s.order) if (!s.P[pid].holed) UI.big(pid, String(sec), 900, "#ff6644");
    }
    if (left < 10500 && !s.data.warn10) { s.data.warn10 = true; for (const pid of s.order) UI.big(pid, "残り 10 秒！", 1200, "#ff8844"); }
    if (left > 10500) s.data.warn10 = false;
  };

  R.finish = (s) => {
    s.phase = "final"; s.phaseAt = U.nowMs();
    BItems.resetAllFx(s);
    const ranked = s.order.slice().sort((a, b) => (s.P[b].points - s.P[a].points) || (Core.totalStrokes(s.P[a]) - Core.totalStrokes(s.P[b])));
    const lines = ["=========== ⚔ バトルゴルフ 最終結果（STAGE " + s.data.stage.no + "「" + s.data.stage.name + "」）==========="];
    ranked.forEach((pid, k) => {
      const pl = s.P[pid];
      let bonus = CFG.COINS.ROUND_FINISH;
      if (k === 0 && ranked.length > 1) bonus += CFG.COINS.WINNER;
      Coins.add(pid, bonus); pl.coinsEarned += bonus;
      lines.push((k + 1) + "位 " + pl.name + "  " + pl.points + "pt  [" + pl.pointLog.map((v) => v || 0).join("-") + "]  打数[" + pl.scores.join("-") + "]  KO " + (pl.koTotal || 0) + (pl.isCpu ? "" : "  +" + pl.coinsEarned + " コイン"));
      UI.big(pid, ranked.length > 1 ? (k === 0 ? "🏆 優勝！ " + pl.points + "pt" : (k + 1) + " 位 " + pl.points + "pt") : "STAGE クリア！ " + pl.points + "pt", 5000, "#ffd84a");
      const p = A.quiet("getPosition", pid);
      if (p && !pl.isCpu) Fx.fireworks([p[0], p[1], p[2]], 4);
    });
    UI.broadcastIn(humans(s), lines.join("\n"), "#ffff88");
    const sid = s.id;
    Timers.after(CFG.FINAL_DELAY_MS, () => { if (Core.get("battle") === s && s.id === sid) Core.end(s, false); }, Core.tag(s, "hole"));
  };

  R.onEnd = (s) => {
    BItems.endSession(s);
    const hs = humans(s);
    for (const a of hs) {
      A.quiet("setClientOptions", a, { invincible: true });
      for (const b of hs) if (a !== b) A.quiet("setOtherEntitySettingToDefault", a, b, "canAttack");
    }
    if (typeof Cpu !== "undefined") Cpu.endSession(s);
  };
  R.onLeave = (s, pid) => { BItems.onLeave(s, pid); A.quiet("setClientOptions", pid, { invincible: true }); };
  R.afterLeave = (s) => {
    // 人間がいなくなったら CPU だけで続けない
    if (!humans(s).length) { Core.end(s, true); return; }
    checkAllDone(s);
  };

  R.hudStatus = (s, q) => {
    const st = q.holed ? (q.gaveUp ? "リタイア" : q.finishOrder + "着") : (q.strokes + "打 残" + U.yards(Core.distToCup(s, q)) + "y");
    return q.points + "pt ・ " + st + (q.ko ? " ・KO" + q.ko : "");
  };

  return R;
})();

// ----- 10_items.js -------------------------------------------------
// =====================================================================
// 10_items.js  ―  バトルゴルフの全 17 種アイテム（BItems）＋ アクション（クラブ殴り・ダイブ）
//
//  ・アイテムボックス：コース上に浮かぶ回転する紫のスーツケース（メッシュ「?」）。触れるとアイテム 1 個
//    カップまでの残り距離から順位を出し、後ろの人ほど強力な逆転アイテムが出やすい重み付き抽選（CFG.ITEM_TIER_WEIGHT）
//  ・所持：最大 3 個。ホットバー 6〜8 番（CFG.BATTLE.ITEM_SLOTS）に実在アイテムとして表示
//    そのスロットを選んで右クリック（F / タップ）で使用。Q（ドロップ）で捨てられる
//  ・爆発・レーザー・氷・竜巻・弾・シールドなどの演出メッシュはすべて MeshMgr.createTemp（寿命付き）経由。
//    ホール終了時は Core が "s<id>:fx" プレフィックスで一括 deleteEntity する。
//  ・防御：ゴーストマント = 全妨害無効 / 電磁シールド = アイテム攻撃を無効 / ダイブ中 = 飛び道具を回避
//  ・相手をスタン・凍結させると KO ポイント（ホール終了時に加算）
// =====================================================================

const BItems = (() => {
  const F = CFG.ITEM_FX;
  const B = CFG.BATTLE;
  const NSLOT = B.ITEM_SLOTS.length;
  const now = () => U.nowMs();
  const DEF = {};
  for (const d of CFG.ITEMS) DEF[d.id] = d;

  function st(s) {
    if (!s.data.it) s.data.it = { proj: [], mines: [], tornados: [], lasers: [], walls: [], boxes: [], ramCd: {}, accBox: 0, accFx: 0, cps: [] };
    return s.data.it;
  }
  const fxTag = (s) => Core.tag(s, "fx");
  function fxOf(pl) { if (!pl.fx) pl.fx = {}; return pl.fx; }
  function ghost(pl) { return (fxOf(pl).ghostUntil || 0) > now(); }
  function shielded(pl) { return (fxOf(pl).shieldUntil || 0) > now(); }
  function diving(pl) { return (fxOf(pl).diveUntil || 0) > now(); }
  // kind: "item"（アイテム攻撃）/ "melee"（クラブ殴り・体当たり）
  function protectedFrom(pl, kind) {
    if (ghost(pl)) return "ゴースト";
    if (kind === "item" && shielded(pl)) return "シールド";
    if (kind === "item" && diving(pl)) return "ダイブ";
    return null;
  }
  function frozen(pl) { return (fxOf(pl).freezeUntil || 0) > now(); }
  function stunned(pl) { return (fxOf(pl).stunUntil || 0) > now(); }
  function posOf(pid) { const p = A.quiet("getPosition", pid); return p ? [p[0], p[1], p[2]] : null; }
  function hdist(a, b) { return Math.sqrt((a[0] - b[0]) ** 2 + (a[2] - b[2]) ** 2); }
  function dist3(a, b) { return Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2); }
  function meshY(cy, h) { return CFG.MESH_ORIGIN_CENTER ? cy : cy - h / 2; }
  const enemies = (s, pid) => s.order.filter((p) => p !== pid && s.P[p]);

  function eyeAndDir(pid) {
    const fi = A.quiet("getPlayerFacingInfo", pid);
    const p = posOf(pid) || [0, 0, 0];
    let dir = fi && fi.dir ? fi.dir.slice() : [0, 0, 1];
    const l = Math.sqrt(dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]) || 1;
    dir = [dir[0] / l, dir[1] / l, dir[2] / l];
    const eye = fi && fi.camPos ? fi.camPos.slice() : [p[0], p[1] + 1.6, p[2]];
    return { eye, dir, pos: p };
  }
  function heading(dir) { const l = Math.hypot(dir[0], dir[2]) || 1; return [dir[0] / l, dir[2] / l]; }

  // ---------------- 体に付ける見た目（ノードアタッチメント。期限が来たら playerFxTick が外す） ----------------
  //   右腕は人ならアイテム・CPU ならクラブを持つので使わない
  function attach(pl, node, type, opts, offset, ms) {
    const e = Core.animEnt(pl.pid);
    if (e === null || e === undefined || !A.has("updateEntityNodeMeshAttachment")) return;
    try { api.updateEntityNodeMeshAttachment(e, node, type, opts, offset || [0, 0, 0], [0, 0, 0]); } catch (err) { return; }
    const f = fxOf(pl);
    (f.att = f.att || {})[node] = now() + ms;
  }
  function detachAll(pl, onlyExpired) {
    const f = fxOf(pl);
    if (!f.att) return;
    const T = now();
    const e = Core.animEnt(pl.pid);
    for (const node of Object.keys(f.att)) {
      if (onlyExpired && f.att[node] > T) continue;
      delete f.att[node];
      if (e !== null && e !== undefined) A.quiet("updateEntityNodeMeshAttachment", e, node, null);
    }
  }

  // ---------------- 地雷（爆弾ブロック＋点滅ランプ） ----------------
  function killMine(m) { MeshMgr.destroy(m.mesh); MeshMgr.destroy(m.lamp); }

  // ---------------- ゴルフカート（乗り物が出せない時・CPU 用の組み立てモデル） ----------------
  //   白い車体・緑の屋根・4 本の柱・4 輪・シート。追従は moveCart で全パーツを動かす
  const CART_PARTS = [
    // [dx, dy(地面から中心), dz, w, h, d, diffuse, emissive]
    [0, 0.55, 0, 1.3, 0.45, 2.0, [0.95, 0.95, 0.95], [0.35, 0.35, 0.35]],      // 車体
    [0, 0.95, -0.45, 1.2, 0.35, 0.7, [0.15, 0.45, 0.2], [0.05, 0.2, 0.08]],     // シート
    [0, 1.25, -0.8, 1.2, 0.6, 0.15, [0.15, 0.45, 0.2], [0.05, 0.2, 0.08]],      // 背もたれ
    [0, 2.25, 0, 1.45, 0.12, 2.1, [0.2, 0.7, 0.3], [0.08, 0.35, 0.12]],         // 屋根
    [0.6, 1.55, 0.9, 0.08, 1.3, 0.08, [0.85, 0.85, 0.85], [0.3, 0.3, 0.3]],     // 柱 ×4
    [-0.6, 1.55, 0.9, 0.08, 1.3, 0.08, [0.85, 0.85, 0.85], [0.3, 0.3, 0.3]],
    [0.6, 1.55, -0.9, 0.08, 1.3, 0.08, [0.85, 0.85, 0.85], [0.3, 0.3, 0.3]],
    [-0.6, 1.55, -0.9, 0.08, 1.3, 0.08, [0.85, 0.85, 0.85], [0.3, 0.3, 0.3]],
    [0.68, 0.25, 0.7, 0.22, 0.5, 0.5, [0.1, 0.1, 0.1], [0, 0, 0]],              // 車輪 ×4
    [-0.68, 0.25, 0.7, 0.22, 0.5, 0.5, [0.1, 0.1, 0.1], [0, 0, 0]],
    [0.68, 0.25, -0.7, 0.22, 0.5, 0.5, [0.1, 0.1, 0.1], [0, 0, 0]],
    [-0.68, 0.25, -0.7, 0.22, 0.5, 0.5, [0.1, 0.1, 0.1], [0, 0, 0]],
    [0, 0.75, 1.02, 0.5, 0.2, 0.05, [1, 0.95, 0.5], [1, 0.9, 0.3]],              // ライト
  ];
  function cartPartPos(p, part, dir) {
    // 進行方向 dir=[dx,dz] に合わせて車体ローカル (dx,dz) を回す（Box 自体は回らないので幅と奥行きは近似）
    const fx = dir[0], fz = dir[1];
    const x = p[0] + part[0] * fz + part[2] * fx;
    const z = p[2] - part[0] * fx + part[2] * fz;
    return [x, meshY(p[1] + part[1], part[4]), z];
  }
  function buildCart(s, p, ttl) {
    const ids = [];
    for (const part of CART_PARTS) {
      const id = MeshMgr.createTemp(fxTag(s), "Box", { width: part[3], height: part[4], depth: part[5], diffuseColor: part[6], emissiveColor: part[7] },
        cartPartPos(p, part, [0, 1]), ttl);
      ids.push(id);
    }
    return ids;
  }
  function moveCart(ids, p, dir) {
    for (let k = 0; k < ids.length; k++) if (ids[k] !== null && MeshMgr.exists(ids[k])) MeshMgr.move(ids[k], cartPartPos(p, CART_PARTS[k], dir));
  }
  function endCart(pl) {
    const f = fxOf(pl);
    if (f.cartVehicle !== undefined && f.cartVehicle !== null) {
      A.quiet("exitPlayerVehicle", pl.pid);
      MeshMgr.destroy(f.cartVehicle);
    }
    f.cartVehicle = null;
    if (f.cartMeshes) for (const id of f.cartMeshes) MeshMgr.destroy(id);
    f.cartMeshes = null;
  }

  // ---------------- セッション / ホール ----------------
  function initSession(s) { st(s); }

  function clearHole(s) {
    const t = st(s);
    removeAllWalls(s);
    for (const pid of s.order) if (s.P[pid]) { endCart(s.P[pid]); s.P[pid].fx.cartUntil = 0; }
    t.proj = []; t.mines = []; t.tornados = []; t.lasers = []; t.boxes = []; t.cps = []; // メッシュは Core が prefix で削除
  }

  function endSession(s) {
    removeAllWalls(s);
    resetAllFx(s);
  }

  function resetFx(s, pl) {
    const f = fxOf(pl);
    if (f.ghostOn) A.quiet("setPlayerOpacity", pl.pid, 1);
    endCart(pl);
    detachAll(pl, false);
    pl.fx = {};
    applyMove(pl, true);
  }
  function resetAllFx(s) { for (const pid of s.order) if (s.P[pid]) resetFx(s, s.P[pid]); }

  function onLeave(s, pid) { if (s.P[pid]) resetFx(s, s.P[pid]); /* 設置物は寿命で消える */ }

  // ---------------- アイテムボックス（紫のスーツケース） ----------------
  function spawnBoxes(s) {
    const t = st(s);
    t.boxes = [];
    for (const c of s.grid.items || []) {
      const p = s.course.cellTopCenter(c[0], c[1]);
      const box = { pos: [p[0], p[1] + 1.3, p[2]], mesh: null, respawnAt: 0 };
      makeBoxMesh(s, box);
      t.boxes.push(box);
    }
  }
  function makeBoxMesh(s, box) {
    box.mesh = MeshMgr.create(Core.tag(s, "fxbox"), "Box", {
      width: 0.9, height: 0.7, depth: 0.5, diffuseColor: [0.62, 0.2, 0.95], emissiveColor: [0.45, 0.1, 0.8], autoRotate: true,
    }, [box.pos[0], meshY(box.pos[1], 0.7), box.pos[2]], "?");
  }

  function freeSlot(pl) { for (let k = 0; k < NSLOT; k++) if (!pl.items[k]) return k; return -1; }
  function count(pl) { let n = 0; for (let k = 0; k < NSLOT; k++) if (pl.items[k]) n++; return n; }

  function setSlotItem(pl, k) {
    const slot = B.ITEM_SLOTS[k];
    const id = pl.items[k];
    if (!id) { A.quiet("setItemSlot", pl.pid, slot, "Air"); return; }
    const d = DEF[id];
    const uses = (pl.itemUses && pl.itemUses[k]) || 1;
    A.call("setItemSlot", pl.pid, slot, Items.pick(d.items), 1, {
      customDisplayName: (slot + 1) + ". ★" + d.name.replace(/×\d+$/, "") + (d.uses ? "（残り " + uses + "）" : ""),
      customDescription: d.desc + "（選んで右クリックで使用 / Q で捨てる）",
    });
  }

  // 順位連動の重み付き抽選
  function draw(s, pl) {
    const r = MODES.battle.rankRatio(s, pl.pid);
    let tot = 0;
    const w = CFG.ITEMS.map((d) => { const v = Math.max(0.01, CFG.ITEM_TIER_WEIGHT[d.tier](r)); tot += v; return v; });
    let x = Math.random() * tot;
    for (let i = 0; i < w.length; i++) { x -= w[i]; if (x <= 0) return CFG.ITEMS[i].id; }
    return CFG.ITEMS[CFG.ITEMS.length - 1].id;
  }

  function give(s, pl, id) {
    const k = freeSlot(pl);
    if (k < 0) return false;
    if (!pl.itemUses) pl.itemUses = [];
    pl.items[k] = id;
    pl.itemUses[k] = DEF[id].uses || 1;
    setSlotItem(pl, k);
    return true;
  }
  function discard(s, pl, k) {
    if (!pl.items[k]) return false;
    const id = pl.items[k];
    pl.items[k] = null;
    setSlotItem(pl, k);
    UI.flying(pl.pid, "★ " + DEF[id].name + " を捨てた", 1000);
    return true;
  }

  function pickupFx(s, pl, box, id) {
    Fx.burst(box.pos, [190, 90, 255], 25, 4);
    Fx.sound(pl.pid, CFG.SFX.item, 0.8, 1.3);
    const slot = B.ITEM_SLOTS[pl.items.indexOf(id)];
    UI.big(pl.pid, "★ " + DEF[id].name + "！", 1400, "#d28cff");
    UI.msg(pl.pid, "★ " + DEF[id].name + " を入手（" + (slot + 1) + " 番）― " + DEF[id].desc, "#d28cff");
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
        if (hdist(p, box.pos) > B.BOX_TOUCH_R || Math.abs(p[1] + 0.9 - box.pos[1]) > 2) continue;
        if (freeSlot(pl) < 0) { UI.flyingThrottled(pid, "アイテムがいっぱい（最大 " + NSLOT + " 個・Q で捨てられる）"); continue; }
        const id = draw(s, pl);
        give(s, pl, id);
        MeshMgr.destroy(box.mesh);
        box.mesh = null;
        box.respawnAt = T + B.BOX_RESPAWN_MS;
        pickupFx(s, pl, box, id);
        break;
      }
    }
  }

  // ---------------- 使用 ----------------
  function onSelectSlot(s, pl, slot) {
    const k = B.ITEM_SLOTS.indexOf(slot);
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
    const k = B.ITEM_SLOTS.indexOf(slot);
    if (k < 0 || !pl.items[k]) return false;
    useSlot(s, pl, k);
    return true;
  }
  function useSlot(s, pl, k) {
    if (s.phase !== "play" || !pl.items[k]) return false;
    if (frozen(pl) || stunned(pl)) { UI.flyingThrottled(pl.pid, "今は使えない！"); return false; }
    const id = pl.items[k];
    if (pl.shot.state !== "idle") Core.cancelShot(s, pl);
    let ok = true;
    guard("item " + id, () => { ok = USE[id](s, pl) !== false; });
    if (!ok) return false;
    if (!pl.itemUses) pl.itemUses = [];
    pl.itemUses[k] = (pl.itemUses[k] || 1) - 1;
    if (pl.itemUses[k] <= 0) pl.items[k] = null;
    setSlotItem(pl, k);
    Fx.sound(null, CFG.SFX.item, 0.6, 0.9, posOf(pl.pid) || undefined, 40);
    for (const pid of s.order) if (pid !== pl.pid) UI.flyingThrottled(pid, pl.name + " が " + DEF[id].name.replace(/×\d+$/, "") + " を使った！");
    return true;
  }

  // ---------------- 共通効果 ----------------
  // KO（スタン・凍結させた）を記録
  function creditKo(s, by, victim) {
    if (!by || by === victim.pid || !s.P[by]) return;
    const a = s.P[by];
    a.ko = (a.ko || 0) + 1;
    UI.flyingThrottled(by, "KO！ " + victim.name + "（+" + B.KO_POINT + "pt）", 1000);
  }
  function knock(s, pl, from, h, up, kind) {
    if (protectedFrom(pl, kind || "item")) return false;
    const p = posOf(pl.pid);
    if (!p) return false;
    let dx = p[0] - from[0], dz = p[2] - from[2];
    const l = Math.sqrt(dx * dx + dz * dz);
    if (l < 0.05) { const a = Math.random() * Math.PI * 2; dx = Math.cos(a); dz = Math.sin(a); } else { dx /= l; dz /= l; }
    A.quiet("applyImpulse", pl.pid, dx * h, up, dz * h);
    if (pl.shot.state !== "idle") Core.cancelShot(s, pl, "妨害された！");
    return true;
  }
  function stun(s, pl, ms, by, kind) {
    const pr = protectedFrom(pl, kind || "item");
    if (pr) { blockedFx(s, pl, pr); return false; }
    const f = fxOf(pl);
    const was = stunned(pl);
    f.stunUntil = Math.max(f.stunUntil || 0, now() + ms);
    if (pl.shot.state !== "idle") Core.cancelShot(s, pl, "スタン！");
    UI.big(pl.pid, "💫 スタン！", Math.min(ms, 1500), "#ffee66");
    applyMove(pl, true);
    if (!was) creditKo(s, by, pl);
    return true;
  }
  function blockedFx(s, pl, how) {
    const p = posOf(pl.pid);
    if (p) Fx.ring([p[0], p[1] + 1, p[2]], how === "シールド" ? [120, 200, 255] : [230, 230, 255], 1.2);
    UI.flyingThrottled(pl.pid, how + "で防いだ！", 900);
  }
  function freeze(s, pl, by) {
    const pr = protectedFrom(pl, "item");
    if (pr) { blockedFx(s, pl, pr); return false; }
    const f = fxOf(pl);
    const was = frozen(pl) || stunned(pl);
    f.freezeUntil = now() + F.FREEZE_MS;
    A.quiet("setVelocity", pl.pid, 0, 0, 0);
    if (pl.shot.state !== "idle") Core.cancelShot(s, pl, "凍った！");
    const p = posOf(pl.pid);
    if (p) {
      // 氷ブロック（4 枚の板 + 天井で閉じ込める見た目）
      const c = [p[0], p[1], p[2]];
      const ice = Blocks.get("ice");
      MeshMgr.createTemp(fxTag(s), "Box", { width: 1.4, height: 2.3, depth: 1.4, texture: ice, diffuseColor: [0.75, 0.9, 1], emissiveColor: [0.3, 0.55, 0.8] },
        [c[0], meshY(c[1] + 1.05, 2.3), c[2]], F.FREEZE_MS);
      MeshMgr.createTemp(fxTag(s), "Box", { width: 1.6, height: 0.3, depth: 1.6, texture: ice, diffuseColor: [0.85, 0.95, 1], emissiveColor: [0.5, 0.7, 0.9] },
        [c[0], meshY(c[1] + 2.3, 0.3), c[2]], F.FREEZE_MS);
      // 足元の氷のトゲ（4 本）
      for (let k = 0; k < 4; k++) {
        const a = k * Math.PI / 2 + 0.6;
        MeshMgr.createTemp(fxTag(s), "Box", { width: 0.3, height: 0.9, depth: 0.3, texture: ice, diffuseColor: [0.8, 0.95, 1], emissiveColor: [0.4, 0.6, 0.9] },
          [c[0] + Math.cos(a) * 1.1, meshY(c[1] + 0.45, 0.9), c[2] + Math.sin(a) * 1.1], F.FREEZE_MS);
      }
    }
    UI.big(pl.pid, "❄ 氷漬け！", 1500, "#99ddff");
    applyMove(pl, true);
    if (!was) creditKo(s, by, pl);
    return true;
  }
  // ボールを吹き飛ばす（罰なし。池・OB に落ちたら元の位置に戻る）
  function pushBall(s, pl, v) {
    if (pl.holed || protectedFrom(pl, "item")) return false;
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
  // 爆発：範囲内の敵をスタン＋吹き飛ばし、ボールも飛ばす
  function explodeAt(s, p, r, ownerPid, power, stunMs) {
    Fx.explosion(p, r, fxTag(s));
    A.quiet("shakePlayerCamera", ownerPid, 0.2, 200);
    for (const pid of enemies(s, ownerPid)) {
      const pl = s.P[pid];
      const q = posOf(pid);
      if (!q) continue;
      const d = dist3([q[0], q[1] + 0.9, q[2]], p);
      if (d > r) continue;
      const k = 1 - d / (r + 0.5);
      if (stunMs && !stun(s, pl, stunMs, ownerPid, "item")) continue;
      if (knock(s, pl, p, 6 + power * k, 6 + power * 0.5 * k, "item")) A.quiet("shakePlayerCamera", pid, 0.5, 400);
    }
    blastBalls(s, p, r, power, ownerPid);
  }

  // 狙っている敵（照準の近く）を探す。いなければ null
  function aimedEnemy(s, pl, maxDeg, range) {
    const e = eyeAndDir(pl.pid);
    let best = null, bestScore = 1e9;
    for (const pid of enemies(s, pl.pid)) {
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
  function nearestEnemy(s, pl, range) {
    const p = posOf(pl.pid);
    if (!p) return null;
    let best = null, bd = range;
    for (const pid of enemies(s, pl.pid)) {
      const q = posOf(pid);
      if (!q) continue;
      const d = dist3(p, q);
      if (d < bd) { bd = d; best = s.P[pid]; }
    }
    return best;
  }
  function leaderOtherThan(s, pid, needNotHoled) {
    const r = MODES.battle.ranking(s);
    for (const p of r) if (p !== pid && s.P[p] && (!needNotHoled || !s.P[p].holed)) return s.P[p];
    return null;
  }

  // ---------------- 投射物（ロケット・投擲） ----------------
  function launchProj(s, pl, kind, speed, up, gravity, color, size, range, target) {
    const e = eyeAndDir(pl.pid);
    let d = e.dir;
    if (up) { const h = Math.sqrt(d[0] * d[0] + d[2] * d[2]) || 1; d = [d[0] / h, Math.max(d[1], 0) + up, d[2] / h]; const l = Math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]); d = [d[0] / l, d[1] / l, d[2] / l]; }
    const p = [e.eye[0] + d[0] * 1.0, e.eye[1] + d[1] * 1.0 - 0.2, e.eye[2] + d[2] * 1.0];
    const ttl = Math.round((range / speed) * 1000) + 3000;
    // 見た目：ロケット＝金属の胴体＋赤い弾頭、フリーズボム＝氷の結晶ブロック、トルネードボム＝白い綿ブロック
    let mesh = null, head = null;
    if (kind === "rocket") {
      mesh = MeshMgr.createTemp(fxTag(s), "Box", { width: size, height: size, depth: size, texture: Blocks.get("metalBlk"), diffuseColor: [0.8, 0.8, 0.85], emissiveColor: [0.2, 0.2, 0.2] }, p, ttl);
      head = MeshMgr.createTemp(fxTag(s), "Box", { width: size * 0.7, height: size * 0.7, depth: size * 0.7, diffuseColor: color, emissiveColor: color }, p, ttl);
    } else {
      mesh = MeshMgr.createTemp(fxTag(s), "BloxdBlock", { blockName: Blocks.get(kind === "freeze" ? "iceBomb" : "puffBlk"), size }, p, ttl);
    }
    if (mesh === null) mesh = MeshMgr.createTemp(fxTag(s), "Box", { width: size, height: size, depth: size, diffuseColor: color, emissiveColor: color }, p, ttl);
    st(s).proj.push({ kind, owner: pl.pid, pos: p, vel: [d[0] * speed, d[1] * speed, d[2] * speed], speed, gravity, mesh, head, traveled: 0, range, target: target || null });
  }

  function projTick(s, ms) {
    const t = st(s);
    const dt = ms / 1000;
    const keep = [];
    for (const pr of t.proj) {
      let hit = null;
      // ホーミング：ロックオンした相手へ向きを変える
      if (pr.kind === "rocket" && pr.target && s.P[pr.target]) {
        const q = posOf(pr.target);
        if (q) {
          const want = [q[0] - pr.pos[0], q[1] + 0.9 - pr.pos[1], q[2] - pr.pos[2]];
          const wl = Math.sqrt(want[0] ** 2 + want[1] ** 2 + want[2] ** 2) || 1;
          const turn = Math.min(1, F.ROCKET_TURN * dt);
          for (let k = 0; k < 3; k++) pr.vel[k] = pr.vel[k] * (1 - turn) + want[k] / wl * pr.speed * turn;
          const vl = Math.sqrt(pr.vel[0] ** 2 + pr.vel[1] ** 2 + pr.vel[2] ** 2) || 1;
          for (let k = 0; k < 3; k++) pr.vel[k] *= pr.speed / vl;
          // シールドに当たると消える
          const tp = s.P[pr.target];
          if (wl < 2.6 && protectedFrom(tp, "item") === "シールド") { hit = "shield"; }
        }
      }
      const n = Math.max(1, Math.ceil(Math.sqrt(pr.vel[0] ** 2 + pr.vel[1] ** 2 + pr.vel[2] ** 2) * dt / 0.5));
      const h = dt / n;
      for (let k = 0; k < n && !hit; k++) {
        pr.vel[1] -= pr.gravity * h;
        const np = [pr.pos[0] + pr.vel[0] * h, pr.pos[1] + pr.vel[1] * h, pr.pos[2] + pr.vel[2] * h];
        pr.traveled += dist3(np, pr.pos);
        pr.pos = np;
        const i = s.course.idx(np[0], np[2]);
        if (i >= 0) {
          const lv = s.course.level(i, np[1]);
          if (lv.solid || np[1] <= lv.floor || np[1] >= lv.ceil) { hit = "ground"; pr.pos[1] = Math.max(np[1], lv.floor + 0.1); break; }
        }
        if (np[1] < CFG.BASE_Y + CFG.H_MIN - 6) { hit = "void"; break; }
        if (pr.kind === "rocket") {
          for (const pid of enemies(s, pr.owner)) {
            const q = posOf(pid);
            if (q && dist3([q[0], q[1] + 0.9, q[2]], np) < 1.3) { hit = "player"; break; }
          }
        }
      }
      if (!hit && pr.traveled > pr.range) hit = pr.kind === "rocket" ? "air" : "ground";
      MeshMgr.move(pr.mesh, pr.pos);
      if (pr.head !== null && pr.head !== undefined) {
        const vl = Math.sqrt(pr.vel[0] ** 2 + pr.vel[1] ** 2 + pr.vel[2] ** 2) || 1;
        MeshMgr.move(pr.head, [pr.pos[0] + pr.vel[0] / vl * 0.45, pr.pos[1] + pr.vel[1] / vl * 0.45, pr.pos[2] + pr.vel[2] / vl * 0.45]);
      }
      if (pr.kind === "rocket") {
        Fx.trail(pr.pos);
        Fx.particles({ texture: "pixel_puff_6", pos1: pr.pos, pos2: pr.pos, life0: 0.2, life1: 0.4, pow0: 0.2, pow1: 0.5, size0: 0.25, size1: 0.45, gravity: [0, 0.5, 0], count: 2,
          colors: [{ timeFraction: 0, minColor: [255, 150, 40, 1], maxColor: [255, 230, 120, 1] }] });
      } else if ((st(s).accFx | 0) % 2 === 0) Fx.dot(pr.pos, pr.kind === "freeze" ? [150, 220, 255] : [230, 230, 240], 0.25);
      if (!hit) { keep.push(pr); continue; }
      MeshMgr.destroy(pr.mesh); MeshMgr.destroy(pr.head);
      if (hit === "void") continue;
      if (hit === "shield") { Fx.burst(pr.pos, [120, 200, 255], 30, 5); UI.flyingThrottled(pr.target, "電磁シールドがロケットを防いだ！"); continue; }
      if (pr.kind === "rocket") explodeAt(s, pr.pos, F.BLAST_R, pr.owner, 14, F.STUN_ROCKET_MS);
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
    MeshMgr.createTemp(fxTag(s), "Box", { width: F.BLAST_R * 1.6, height: 0.15, depth: F.BLAST_R * 1.6, texture: Blocks.get("ice"), diffuseColor: [0.7, 0.9, 1], emissiveColor: [0.4, 0.7, 1] },
      [p[0], meshY(p[1] + 0.08, 0.15), p[2]], F.FREEZE_MS);
    Fx.sound(null, CFG.SFX.freeze, 1, 0.8, p, 50);
    for (const pid of enemies(s, owner)) {
      const q = posOf(pid);
      if (q && dist3([q[0], q[1] + 0.9, q[2]], p) <= F.BLAST_R + 0.5) freeze(s, s.P[pid], owner);
    }
    // 範囲内の転がっているボールも止める
    for (const pid of enemies(s, owner)) {
      const b = s.P[pid].ball;
      if (b.moving && !protectedFrom(s.P[pid], "item") && dist3(b.pos, p) <= F.BLAST_R) { b.vel = [0, Math.min(0, b.vel[1]), 0]; }
    }
  }

  // ---------------- 竜巻 ----------------
  function spawnTornado(s, p, owner) {
    // じょうご形：下が細く上が太い回転する 5 段
    const meshes = [];
    for (let k = 0; k < 5; k++) {
      const w = 0.9 + k * 0.75, h = 2.0, y = p[1] + 1 + k * 2;
      const g = 0.62 + k * 0.06;
      meshes.push(MeshMgr.createTemp(fxTag(s), "Box", { width: w, height: h, depth: w, diffuseColor: [g, g, g + 0.05], emissiveColor: [g * 0.45, g * 0.45, g * 0.5], autoRotate: true },
        [p[0], meshY(y, h), p[2]], F.TORNADO_MS));
    }
    st(s).tornados.push({ pos: p.slice(), owner, until: now() + F.TORNADO_MS, meshes, hitAt: {}, ballAt: {} });
    Fx.sound(null, CFG.SFX.horn, 0.8, 0.6, p, 50);
  }
  function randDir() { const a = Math.random() * Math.PI * 2; return [Math.cos(a), Math.sin(a)]; }
  function tornadoTick(s) {
    const t = st(s);
    const T = now();
    t.tornados = t.tornados.filter((tn) => {
      if (T >= tn.until) { for (const m of tn.meshes) MeshMgr.destroy(m); return false; }
      // 段ごとに少しずつ揺らす
      const wob = (T % 1200) / 1200 * Math.PI * 2;
      for (let k = 0; k < tn.meshes.length; k++) {
        const r = 0.15 + k * 0.12;
        MeshMgr.move(tn.meshes[k], [tn.pos[0] + Math.cos(wob + k) * r, meshY(tn.pos[1] + 1 + k * 2, 2), tn.pos[2] + Math.sin(wob + k) * r]);
      }
      const p = tn.pos;
      if ((t.accFx | 0) === 0) {
        for (let k = 0; k < 3; k++) {
          const a = Math.random() * Math.PI * 2, r = U.rand(0.5, F.TORNADO_R * 0.6), y = U.rand(0, 7);
          Fx.particles({ texture: "pixel_puff_6", pos1: [p[0] + Math.cos(a) * r, p[1] + y, p[2] + Math.sin(a) * r], pos2: [p[0] + Math.cos(a) * r, p[1] + y, p[2] + Math.sin(a) * r],
            life0: 0.4, life1: 0.8, pow0: 1, pow1: 2, size0: 0.4, size1: 0.8, gravity: [0, 3, 0], count: 3,
            colors: [{ timeFraction: 0, minColor: [180, 180, 190, 0.9], maxColor: [230, 230, 240, 0.9] }] });
        }
      }
      for (const pid of enemies(s, tn.owner)) {
        const pl = s.P[pid];
        const q = posOf(pid);
        if (q && hdist(q, p) <= F.TORNADO_R && T - (tn.hitAt[pid] || 0) > 450 && !protectedFrom(pl, "item")) {
          tn.hitAt[pid] = T;
          const r = randDir(); // ランダムな方向へ吹き飛ばす
          A.quiet("applyImpulse", pid, r[0] * 10, 10, r[1] * 10);
          if (pl.shot.state !== "idle") Core.cancelShot(s, pl, "竜巻に巻き込まれた！");
        }
        const b = pl.ball;
        if (!pl.holed && hdist(b.pos, p) <= F.TORNADO_R && T - (tn.ballAt[pid] || 0) > 900) {
          tn.ballAt[pid] = T;
          const r = randDir();
          pushBall(s, pl, [r[0] * 8, 10, r[1] * 8]);
        }
      }
      return true;
    });
  }

  // ---------------- 地雷（しゃがみ歩きで近づくと解除できる） ----------------
  function mineTick(s) {
    const t = st(s);
    const T = now();
    t.mines = t.mines.filter((m) => {
      if (m.mesh !== null && !MeshMgr.exists(m.mesh)) { killMine(m); return false; }
      if (T > m.expire) { killMine(m); return false; }
      if (T < m.armAt) return true;
      // 起動中：赤いランプが点滅（1 秒周期）＋小さな火花
      const blink = Math.floor((T - m.armAt) / 500) % 2 === 0;
      if (blink !== m.blink) {
        m.blink = blink;
        MeshMgr.update(m.lamp, "Box", { width: 0.2, height: 0.12, depth: 0.2, diffuseColor: blink ? [1, 0.1, 0.1] : [0.3, 0.05, 0.05], emissiveColor: blink ? [1, 0, 0] : [0.1, 0, 0] });
        if (blink && (t.accFx | 0) % 3 === 0) Fx.dot([m.pos[0], m.pos[1] + 0.55, m.pos[2]], [255, 40, 40], 0.25);
      }
      for (const pid of enemies(s, m.owner)) {
        const pl = s.P[pid];
        const q = posOf(pid);
        if (!q || Math.abs(q[1] - m.pos[1]) > 1.8) continue;
        const d = hdist(q, m.pos);
        if (d <= F.MINE_DISARM_R && A.quiet("isPlayerCrouching", pid) === true) {
          killMine(m);
          Fx.burst([m.pos[0], m.pos[1] + 0.3, m.pos[2]], [200, 200, 200], 15, 2);
          UI.big(pid, "🔧 地雷を解除した！", 1200, "#aaffaa");
          return false;
        }
        if (d > F.MINE_R || ghost(pl)) continue;
        killMine(m);
        Fx.explosion([m.pos[0], m.pos[1] + 0.3, m.pos[2]], 2.5, fxTag(s));
        if (!protectedFrom(pl, "item")) {
          A.quiet("setVelocity", pid, U.rand(-2, 2), 24, U.rand(-2, 2));
          A.quiet("shakePlayerCamera", pid, 0.6, 500);
          stun(s, pl, F.STUN_MINE_MS, m.owner, "item");
          UI.big(pid, "💥 地雷！", 1200, "#ff6644");
        } else blockedFx(s, pl, protectedFrom(pl, "item"));
        blastBalls(s, m.pos, 2.5, 8, m.owner);
        return false;
      }
      return true;
    });
  }

  // ---------------- 軌道レーザー（指定地点へ上空から爆撃） ----------------
  function laserTick(s) {
    const t = st(s);
    const T = now();
    t.lasers = t.lasers.filter((lz) => {
      if (T < lz.at) {
        if ((t.accFx | 0) % 2 === 0) Fx.ring(lz.pos, [255, 60, 60], F.LASER_R);
        return true;
      }
      MeshMgr.destroy(lz.warn);
      const p = lz.pos;
      MeshMgr.createTemp(fxTag(s), "Box", { width: F.LASER_R * 2, height: 40, depth: F.LASER_R * 2, diffuseColor: [1, 0.2, 0.9], emissiveColor: [1, 0.3, 1] },
        [p[0], meshY(p[1] + 20, 40), p[2]], 600);
      MeshMgr.createTemp(fxTag(s), "Box", { width: F.LASER_R * 0.8, height: 40.5, depth: F.LASER_R * 0.8, diffuseColor: [1, 1, 1], emissiveColor: [1, 1, 1] },
        [p[0], meshY(p[1] + 20, 40.5), p[2]], 600);
      Fx.burst([p[0], p[1] + 0.5, p[2]], [255, 80, 255], 70, 9);
      Fx.sound(null, CFG.SFX.laser, 1, 0.8, p, 70);
      Fx.sound(null, CFG.SFX.boom, 1, 0.7, p, 70);
      for (const pid of enemies(s, lz.owner)) {
        const pl = s.P[pid];
        const q = posOf(pid);
        if (!q || hdist(q, p) > F.LASER_R + 0.6) continue;
        if (stun(s, pl, F.STUN_LASER_MS, lz.owner, "item")) knock(s, pl, p, 10, 12, "item");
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
      if ((f.cartUntil || 0) > T) speed = Math.max(speed, f.cartVehicle ? F.CART_SPEED_VEHICLE : F.CART_SPEED);
      if ((f.coffeeUntil || 0) > T) speed = Math.max(speed, F.COFFEE_SPEED);
      if ((f.boostUntil || 0) > T) speed = Math.max(speed, B.CLUB_BOOST);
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
      // カート：メッシュを追従させ、近くの敵に体当たり（スタン）
      if ((f.cartUntil || 0) > T) {
        const p = posOf(pid);
        if (p) {
          if (f.cartMeshes) {
            // 進行方向：前回位置からの移動方向（止まっている時は向きを保つ）
            const lp = f.cartLast || p;
            const dx = p[0] - lp[0], dz = p[2] - lp[2], dl = Math.hypot(dx, dz);
            if (dl > 0.05) f.cartDir = [dx / dl, dz / dl];
            f.cartLast = p;
            moveCart(f.cartMeshes, p, f.cartDir || [0, 1]);
            if ((t.accFx | 0) % 2 === 0 && dl > 0.1) Fx.particles({ texture: "pixel_puff_6", pos1: [p[0] - 0.3, p[1] + 0.1, p[2] - 0.3], pos2: [p[0] + 0.3, p[1] + 0.3, p[2] + 0.3],
              life0: 0.3, life1: 0.6, pow0: 0.2, pow1: 0.6, size0: 0.25, size1: 0.4, gravity: [0, 1, 0], count: 3,
              colors: [{ timeFraction: 0, minColor: [200, 200, 200, 0.7], maxColor: [240, 240, 240, 0.7] }] });
          }
          for (const qid of enemies(s, pid)) {
            const q = posOf(qid);
            const key = pid + ">" + qid;
            if (q && hdist(p, q) < 1.8 && Math.abs(p[1] - q[1]) < 1.5 && T - (t.ramCd[key] || 0) > 900) {
              t.ramCd[key] = T;
              const v = s.P[qid];
              if (protectedFrom(v, "melee")) continue;
              stun(s, v, F.STUN_CART_MS, pid, "melee");
              if (knock(s, v, p, 16, 8, "melee")) { Fx.burst([q[0], q[1] + 1, q[2]], [255, 255, 255], 20, 5); Fx.sound(null, CFG.SFX.land, 1, 0.6, q, 30); }
            }
          }
        }
      } else if (f.cartMeshes || (f.cartVehicle !== undefined && f.cartVehicle !== null)) endCart(pl);
      if (f.att) detachAll(pl, true);
      // ダイブ中：ぶつかった敵からアイテムを奪う
      if (diving(pl) && !f.stoleThisDive) {
        const p = posOf(pid);
        if (p) for (const qid of enemies(s, pid)) {
          const q = posOf(qid);
          if (!q || dist3(p, q) > 1.7) continue;
          f.stoleThisDive = true;
          steal(s, pl, s.P[qid]);
          break;
        }
      }
      if ((t.accFx | 0) === 0) {
        const p = (stunned(pl) || (f.coffeeUntil || 0) > T || ghost(pl) || shielded(pl) || (f.boostUntil || 0) > T) ? posOf(pid) : null;
        if (p && stunned(pl)) Fx.ring([p[0], p[1] + 1.8, p[2]], [255, 240, 80], 0.5);
        if (p && shielded(pl)) Fx.ring([p[0], p[1] + 1, p[2]], [120, 200, 255], 1.3);
        if (p && ((f.coffeeUntil || 0) > T || (f.boostUntil || 0) > T) && !stunned(pl)) Fx.dot([p[0], p[1] + 0.2, p[2]], [255, 200, 80], 0.5);
      }
    }
  }

  function steal(s, pl, victim) {
    if (protectedFrom(victim, "melee")) { blockedFx(s, victim, protectedFrom(victim, "melee")); return false; }
    const ks = [];
    for (let k = 0; k < NSLOT; k++) if (victim.items[k]) ks.push(k);
    const free = freeSlot(pl);
    if (!ks.length || free < 0) { knock(s, victim, posOf(pl.pid) || victim.ball.pos, 7, 4, "melee"); return false; }
    const k = ks[U.randInt(0, ks.length - 1)];
    const id = victim.items[k], uses = (victim.itemUses && victim.itemUses[k]) || 1;
    victim.items[k] = null; setSlotItem(victim, k);
    pl.items[free] = id; if (!pl.itemUses) pl.itemUses = []; pl.itemUses[free] = uses; setSlotItem(pl, free);
    UI.big(pl.pid, "🤸 ダイブで " + DEF[id].name + " を奪った！", 1400, "#d28cff");
    UI.big(victim.pid, "🤸 " + pl.name + " に " + DEF[id].name + " を奪われた！", 1400, "#ff8888");
    return true;
  }

  // ---------------- アクション：ダイブ（V キー） ----------------
  function dive(s, pl) {
    if (s.phase !== "play" || pl.holed) return false;
    const f = fxOf(pl), T = now();
    if (frozen(pl) || stunned(pl)) { UI.flyingThrottled(pl.pid, "今はダイブできない！"); return false; }
    if ((f.diveCdUntil || 0) > T) { UI.flyingThrottled(pl.pid, "ダイブはあと " + Math.ceil((f.diveCdUntil - T) / 1000) + " 秒"); return false; }
    const e = eyeAndDir(pl.pid);
    const h = heading(e.dir);
    if (pl.shot.state !== "idle") Core.cancelShot(s, pl);
    A.quiet("setVelocity", pl.pid, h[0] * B.DIVE_SPEED, B.DIVE_UP, h[1] * B.DIVE_SPEED);
    f.diveUntil = T + B.DIVE_IFRAME_MS;
    f.diveCdUntil = T + B.DIVE_CD_MS;
    f.stoleThisDive = false;
    Fx.particles({ texture: "pixel_puff_6", pos1: [e.pos[0] - 0.3, e.pos[1], e.pos[2] - 0.3], pos2: [e.pos[0] + 0.3, e.pos[1] + 0.5, e.pos[2] + 0.3],
      life0: 0.3, life1: 0.6, pow0: 0.5, pow1: 1.5, size0: 0.3, size1: 0.5, gravity: [0, 1, 0], count: 10,
      colors: [{ timeFraction: 0, minColor: [230, 230, 230, 0.8], maxColor: [255, 255, 255, 0.8] }] });
    UI.flying(pl.pid, "ダイブ！", 600);
    return true;
  }

  // ---------------- アクション：クラブ殴り（相手をスタン＋自分にスピードブースト） ----------------
  function clubHit(s, att, vic) {
    if (s.phase !== "play" || !att || !vic || att === vic) return false;
    const f = fxOf(att), T = now();
    if ((f.clubCdUntil || 0) > T || frozen(att) || stunned(att)) return false;
    f.clubCdUntil = T + B.CLUB_CD_MS;
    const pr = protectedFrom(vic, "melee");
    if (pr) { blockedFx(s, vic, pr); return false; }
    const ap = posOf(att.pid) || att.ball.pos;
    stun(s, vic, B.CLUB_STUN_MS, att.pid, "melee");
    knock(s, vic, ap, 8, 5, "melee");
    f.boostUntil = T + B.CLUB_BOOST_MS;
    applyMove(att, true);
    const q = posOf(vic.pid);
    if (q) Fx.burst([q[0], q[1] + 1.2, q[2]], [255, 230, 120], 18, 4);
    Fx.sound(null, CFG.SFX.shot, 1, 0.7, q || ap, 40);
    UI.big(att.pid, "💥 クラブヒット！ スピード UP", 1100, "#ffd84a");
    UI.big(vic.pid, "💫 " + att.name + " に殴られた！", 1200, "#ffee66");
    return true;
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
      const y0 = Math.floor(i >= 0 ? s.course.standY(x + 0.5, z + 0.5, p[1]) : p[1]);
      for (let y = y0; y < y0 + 3; y++) {
        const b = A.quiet("getBlock", x, y, z);
        if (b !== "Air") continue;
        A.call("setBlock", x, y, z, blk);
        placed.push([x, y, z]);
      }
      if (i >= 0 && !s.course.hasDeck(i)) { s.course.setDyn(i, y0 + 3); cells.push(i); }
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

  // ヒットスキャン（ピストル・エレファントガン）
  function hitscan(s, pl, range, maxDeg) {
    const e = eyeAndDir(pl.pid);
    const tgt = aimedEnemy(s, pl, maxDeg, range);
    if (!tgt) {
      Fx.line(e.eye, [e.eye[0] + e.dir[0] * 20, e.eye[1] + e.dir[1] * 20, e.eye[2] + e.dir[2] * 20], [255, 255, 150], 12);
      return { e, tgt: null };
    }
    const q = posOf(tgt.pid);
    Fx.line(e.eye, [q[0], q[1] + 1.2, q[2]], [255, 255, 150], 14);
    return { e, tgt, q };
  }

  // ---------------- 全 17 種の効果 ----------------
  const USE = {
    // 1. ロケットランチャー：照準の近く（いなければ最寄り）の敵をロックオンして追尾ミサイル
    rocket(s, pl) {
      const tgt = aimedEnemy(s, pl, F.ROCKET_LOCK_DEG, F.ROCKET_RANGE) || nearestEnemy(s, pl, 50);
      launchProj(s, pl, "rocket", F.ROCKET_SPEED, 0, 0, [1, 0.25, 0.1], 0.45, F.ROCKET_RANGE, tgt ? tgt.pid : null);
      Fx.sound(null, CFG.SFX.boom, 0.5, 1.6, posOf(pl.pid) || undefined, 40);
      if (tgt) { UI.flying(pl.pid, "🎯 " + tgt.name + " をロックオン！"); UI.big(tgt.pid, "⚠ ロケットに狙われている！ ダイブで避けろ！", 1500, "#ff5544"); }
    },
    // 2. エアホーン：構えている敵はパワー暴走で打ちすぎ。構えていない敵は集中を乱す
    airhorn(s, pl) {
      const p = posOf(pl.pid);
      Fx.ring(p, [255, 255, 255], 2); Fx.ring(p, [255, 220, 120], F.AIRHORN_R * 0.6); Fx.ring(p, [255, 180, 80], F.AIRHORN_R);
      Fx.sound(null, CFG.SFX.horn, 1, 1, p, 60);
      for (const pid of enemies(s, pl.pid)) {
        const q = posOf(pid);
        const o = s.P[pid];
        if (!q || dist3(p, q) > F.AIRHORN_R) continue;
        const pr = protectedFrom(o, "item");
        if (pr) { blockedFx(s, o, pr); continue; }
        if (!o.ball.moving && !o.holed && (o.shot.state === "aim" || o.shot.state === "power")) {
          Core.forceFire(s, o, F.AIRHORN_OVERSHOOT);
          UI.flying(pl.pid, o.name + " のパワーを暴走させた！");
        } else {
          fxOf(o).jamUntil = now() + F.JAM_MS;
          knock(s, o, p, 9, 4, "item");
          UI.big(pid, "📯 エアホーン！ 集中できない…", 1300, "#ffcc66");
        }
      }
    },
    // 3. 地雷：足元に設置（同時に最大 3 個。3 回使える）
    mine(s, pl) {
      const p = posOf(pl.pid);
      const t = st(s);
      const mine = t.mines.filter((m) => m.owner === pl.pid);
      if (mine.length >= F.MINE_MAX) { const old = mine[0]; killMine(old); t.mines = t.mines.filter((m) => m !== old); }
      // 地面に置かれた爆弾ブロック（小さめ）＋上に点滅ランプ。ブロックが出せなければ赤い円盤
      let mesh = MeshMgr.createTemp(fxTag(s), "BloxdBlock", { blockName: Blocks.get("mineBlk"), size: 0.42 }, [p[0], meshY(p[1] + 0.21, 0.42), p[2]], F.MINE_TTL_MS);
      if (mesh === null) mesh = MeshMgr.createTemp(fxTag(s), "Box", { width: 0.7, height: 0.18, depth: 0.7, diffuseColor: [0.25, 0.25, 0.25], emissiveColor: [0.1, 0.1, 0.1] },
        [p[0], meshY(p[1] + 0.09, 0.18), p[2]], F.MINE_TTL_MS);
      const lamp = MeshMgr.createTemp(fxTag(s), "Box", { width: 0.2, height: 0.12, depth: 0.2, diffuseColor: [1, 0.8, 0.1], emissiveColor: [1, 0.7, 0] },
        [p[0], meshY(p[1] + 0.48, 0.12), p[2]], F.MINE_TTL_MS);
      t.mines.push({ owner: pl.pid, pos: p, armAt: now() + F.MINE_ARM_MS, mesh, lamp, blink: null, expire: now() + F.MINE_TTL_MS });
      Fx.sound(null, CFG.SFX.land, 0.7, 0.7, p, 20);
      UI.flying(pl.pid, "地雷を設置（" + (F.MINE_ARM_MS / 1000) + " 秒後に起動）");
    },
    // 4. ゴルフカート：超高速の突進。体当たりで敵をスタン
    cart(s, pl) {
      const f = fxOf(pl);
      f.cartUntil = now() + F.CART_MS;
      const p = posOf(pl.pid) || pl.ball.pos;
      endCart(pl);
      // 人：本物のカート（乗り物）を出して運転席に乗せる。CPU・出せない時：組み立てたゴルフカートが追従
      if (!pl.isCpu) {
        const v = MeshMgr.vehicle(fxTag(s), F.CART_VEHICLES, [p[0], p[1] + 0.2, p[2]], pl.pid);
        if (v !== null) {
          f.cartVehicle = v;
          MeshMgr.setTtl(v, F.CART_MS + 500);
          if (A.quiet("setPlayerVehicle", pl.pid, v, 0) === false) { /* 戻り値なし */ }
        }
      }
      if (f.cartVehicle === null || f.cartVehicle === undefined) { f.cartMeshes = buildCart(s, p, F.CART_MS + 500); f.cartDir = [0, 1]; }
      Fx.burst([p[0], p[1] + 0.6, p[2]], [140, 255, 140], 25, 4);
      Fx.sound(null, CFG.SFX.horn, 0.7, 1.5, p, 40);
      applyMove(pl, true);
      UI.big(pl.pid, "🚗 ゴルフカート！ 体当たりでスタンさせろ", 1500, "#aaffaa");
    },
    // 5. 軌道レーザー：見ている地点（ブロック）に上空から極太レーザー。地点が無ければ狙った敵 → 1 位
    laser(s, pl) {
      let q = null;
      const ti = A.quiet("getPlayerTargetInfo", pl.pid);
      const me = posOf(pl.pid) || pl.ball.pos;
      if (ti && ti.position && s.course.idx(ti.position[0] + 0.5, ti.position[2] + 0.5) >= 0 && hdist(ti.position, me) <= F.LASER_RANGE) {
        q = [ti.position[0] + 0.5, ti.position[1] + 1, ti.position[2] + 0.5];
      }
      if (!q) {
        const tgt = aimedEnemy(s, pl, 14, F.LASER_RANGE) || leaderOtherThan(s, pl.pid, false);
        if (!tgt) { UI.flying(pl.pid, "標的がいない…"); return false; }
        q = posOf(tgt.pid) || tgt.ball.pos.slice();
      }
      const warn = MeshMgr.createTemp(fxTag(s), "Box", { width: 0.3, height: 30, depth: 0.3, diffuseColor: [1, 0.1, 0.1], emissiveColor: [1, 0, 0] },
        [q[0], meshY(q[1] + 15, 30), q[2]], F.LASER_WARN_MS + 800);
      st(s).lasers.push({ owner: pl.pid, pos: q.slice(), at: now() + F.LASER_WARN_MS, warn });
      for (const pid of enemies(s, pl.pid)) {
        const o = posOf(pid);
        if (o && hdist(o, q) < F.LASER_R + 8) UI.big(pid, "⚠ 軌道レーザーが降ってくる！ 赤い輪から逃げろ！", F.LASER_WARN_MS, "#ff4444");
      }
      UI.flying(pl.pid, "軌道レーザー照射！");
      Fx.sound(null, CFG.SFX.laser, 0.8, 1.4, q, 60);
    },
    // 6. スプリングブーツ：前方へ大ジャンプ
    boots(s, pl) {
      const e = eyeAndDir(pl.pid); const h = heading(e.dir);
      A.quiet("setVelocity", pl.pid, h[0] * F.BOOTS_H, F.BOOTS_V, h[1] * F.BOOTS_H);
      Fx.burst([e.pos[0], e.pos[1] + 0.2, e.pos[2]], [160, 255, 160], 18, 3);
      // 足にバネ（緑のコイル）を付ける
      for (const leg of ["LegLeftMesh", "LegRightMesh"]) attach(pl, leg, "Box", { width: 0.32, height: 0.35, depth: 0.32, diffuseColor: [0.3, 1, 0.4], emissiveColor: [0.1, 0.6, 0.2] }, [0, -0.75, 0], 2500);
      UI.big(pl.pid, "🦘 スプリングジャンプ！", 1000, "#aaffaa");
    },
    // 7. 決闘ピストル：単発の高速弾。照準先の敵をスタン
    pistol(s, pl) {
      const r = hitscan(s, pl, F.PISTOL_RANGE, 8);
      Fx.sound(null, CFG.SFX.shot, 1, 1.8, r.e.pos, 60);
      if (!r.tgt) { UI.flying(pl.pid, "外れた！（敵に照準を合わせて撃とう）"); return; }
      if (stun(s, r.tgt, F.STUN_PISTOL_MS, pl.pid, "item")) { knock(s, r.tgt, r.e.pos, 12, 5, "item"); Fx.burst([r.q[0], r.q[1] + 1.2, r.q[2]], [255, 255, 120], 20, 4); UI.flying(pl.pid, "命中！ " + r.tgt.name + " をスタン"); }
      else UI.flying(pl.pid, r.tgt.name + " に防がれた");
    },
    // 8. コーヒー：10 秒間 移動速度＆パワー溜め速度 UP
    coffee(s, pl) {
      fxOf(pl).coffeeUntil = now() + F.COFFEE_MS; applyMove(pl, true);
      attach(pl, "ArmLeftMesh", "Box", { width: 0.28, height: 0.34, depth: 0.28, diffuseColor: [0.95, 0.95, 0.9], emissiveColor: [0.45, 0.3, 0.15] }, [0, -0.7, 0.15], F.COFFEE_MS); // 手にカップ
      UI.big(pl.pid, "☕ カフェイン全開！", 1200, "#ffcc88");
    },
    // 9. エレファントガン（2 発）：強烈な一撃＋自分に大反動。下を向いて撃つと前方へ吹っ飛ぶ
    egun(s, pl) {
      const r = hitscan(s, pl, F.EGUN_RANGE, 10);
      Fx.sound(null, CFG.SFX.boom, 1, 1.3, r.e.pos, 70);
      A.quiet("shakePlayerCamera", pl.pid, 0.6, 350);
      const h = heading(r.e.dir);
      if (r.e.dir[1] < -0.55) {
        // 下向き発射 → 反動で前方へ大ジャンプ（高速移動テクニック）
        A.quiet("setVelocity", pl.pid, h[0] * F.EGUN_LEAP_H, F.EGUN_LEAP_V, h[1] * F.EGUN_LEAP_H);
        Fx.burst([r.e.pos[0], r.e.pos[1], r.e.pos[2]], [255, 200, 120], 25, 5);
        UI.flying(pl.pid, "反動ジャンプ！", 700);
      } else {
        A.quiet("setVelocity", pl.pid, -r.e.dir[0] * F.EGUN_RECOIL, 4 - r.e.dir[1] * F.EGUN_RECOIL * 0.5, -r.e.dir[2] * F.EGUN_RECOIL);
      }
      if (r.tgt) {
        if (stun(s, r.tgt, F.STUN_EGUN_MS, pl.pid, "item")) { knock(s, r.tgt, r.e.pos, 20, 9, "item"); Fx.burst([r.q[0], r.q[1] + 1.2, r.q[2]], [255, 160, 80], 30, 6); UI.flying(pl.pid, "命中！ " + r.tgt.name + " を吹き飛ばした"); }
        else UI.flying(pl.pid, r.tgt.name + " に防がれた");
      }
    },
    // 10. 電磁シールド：飛び道具・アイテム攻撃を完全ブロック
    shield(s, pl) {
      fxOf(pl).shieldUntil = now() + F.SHIELD_MS;
      attach(pl, "HeadMesh", "Box", { width: 0.9, height: 0.06, depth: 0.9, diffuseColor: [0.5, 0.85, 1], emissiveColor: [0.3, 0.75, 1] }, [0, 0.75, 0], F.SHIELD_MS); // 頭上の光輪
      attach(pl, "TorsoNode", "Box", { width: 1.0, height: 0.08, depth: 0.7, diffuseColor: [0.5, 0.85, 1], emissiveColor: [0.3, 0.75, 1] }, [0, 0, 0], F.SHIELD_MS); // 胴のリング
      const p = posOf(pl.pid);
      if (p) Fx.ring([p[0], p[1] + 1, p[2]], [120, 200, 255], 1.4);
      UI.big(pl.pid, "🛡 電磁シールド展開（" + (F.SHIELD_MS / 1000) + " 秒）", 1400, "#88ccff");
    },
    // 11. フリーズボム：投げて着弾範囲の敵を氷漬け
    freeze(s, pl) { launchProj(s, pl, "freeze", F.THROW_SPEED, F.THROW_UP, F.THROW_GRAVITY, [0.6, 0.9, 1], 0.5, 80); },
    // 12. ロケットドライバー：次の 1 打が超飛距離＋着弾地点で爆発
    rdriver(s, pl) { fxOf(pl).rdriver = true; UI.big(pl.pid, "🚀 次のショットが超強化！", 1500, "#ffaa44"); },
    // 13. トルネードボム：着弾地点に竜巻。敵とボールをランダムな方向へ吹き飛ばす
    tornado(s, pl) { launchProj(s, pl, "tornado", F.THROW_SPEED, F.THROW_UP, F.THROW_GRAVITY, [0.8, 0.8, 0.85], 0.5, 80); },
    // 14. カップマグネット：10 秒間、カップ 3 ブロック以内の自分のボールを吸い込む
    magnet(s, pl) {
      fxOf(pl).magnetUntil = now() + F.MAGNET_MS;
      const c = s.course.cupPos();
      Fx.ring(c, [255, 80, 80], F.MAGNET_R);
      // カップの上に浮かぶ U 字磁石（赤い本体＋銀の先端）
      const U3 = [[-0.6, 3.2, 0, 0.35, 1.2, 0.35, [0.9, 0.1, 0.1]], [0.6, 3.2, 0, 0.35, 1.2, 0.35, [0.9, 0.1, 0.1]], [0, 3.95, 0, 1.55, 0.35, 0.35, [0.9, 0.1, 0.1]],
        [-0.6, 2.45, 0, 0.36, 0.3, 0.36, [0.85, 0.85, 0.9]], [0.6, 2.45, 0, 0.36, 0.3, 0.36, [0.85, 0.85, 0.9]]];
      for (const u of U3) MeshMgr.createTemp(fxTag(s), "Box", { width: u[3], height: u[4], depth: u[5], diffuseColor: u[6], emissiveColor: [u[6][0] * 0.5, u[6][1] * 0.5, u[6][2] * 0.5] },
        [c[0] + u[0], meshY(c[1] + u[1], u[4]), c[2] + u[2]], F.MAGNET_MS);
      UI.big(pl.pid, "🧲 カップマグネット ON（" + (F.MAGNET_MS / 1000) + " 秒）", 1500, "#ff8888");
    },
    // 15. バリアウォール：背後に 3×3 の壁を一時的に出す
    wall(s, pl) {
      if (!placeWall(s, pl)) { UI.flying(pl.pid, "ここには壁を置けない"); return false; }
      UI.flying(pl.pid, "背後にバリアウォール！（" + (F.WALL_MS / 1000) + " 秒）");
    },
    // 16. スワップオーブ：1 位のプレイヤーと立ち位置を入れ替える（ボールはそのまま）
    swap(s, pl) {
      const tgt = leaderOtherThan(s, pl.pid, true);
      if (!tgt || pl.holed) { UI.flying(pl.pid, "入れ替える相手がいない"); return false; }
      const r = MODES.battle.ranking(s);
      if (r.indexOf(pl.pid) < r.indexOf(tgt.pid)) { UI.flying(pl.pid, "あなたがトップです！（使用せず保持）"); return false; }
      const pr = protectedFrom(tgt, "item");
      if (pr) { UI.flying(pl.pid, tgt.name + " は" + pr + "中で入れ替えられない"); return false; }
      const a = posOf(pl.pid), b = posOf(tgt.pid);
      if (!a || !b) return false;
      Core.cancelShot(s, tgt, "スワップされた！");
      A.call("setPosition", pl.pid, b[0], b[1], b[2]); A.call("setPosition", tgt.pid, a[0], a[1], a[2]);
      for (const q of [a, b]) Fx.burst([q[0], q[1] + 1, q[2]], [190, 80, 255], 40, 5);
      UI.big(pl.pid, "🔄 " + tgt.name + " と入れ替わった！", 1500, "#cc88ff");
      UI.big(tgt.pid, "🔄 " + pl.name + " と位置を入れ替えられた！", 1500, "#cc88ff");
    },
    // 17. ゴーストマント：透明化＋全妨害無効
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
    explodeAt(s, pl.ball.pos.slice(), F.BLAST_R + 1, pl.pid, 12, F.STUN_RDRIVER_MS);
  }
  function magnet(s, pl) { return (fxOf(pl).magnetUntil || 0) > now(); }

  function hudLines(s, pl) {
    const out = [];
    const T = now();
    const f = fxOf(pl);
    const items = pl.items || [];
    for (let k = 0; k < NSLOT; k++) {
      const id = items[k];
      const uses = id && DEF[id].uses ? "（" + ((pl.itemUses && pl.itemUses[k]) || 1) + "）" : "";
      out.push([(B.ITEM_SLOTS[k] + 1) + ". ", id ? "★" + DEF[id].name.replace(/×\d+$/, "") + uses : "―", id ? "#d28cff" : "#666666"]);
    }
    const eff = [];
    const add = (until, label) => { if ((until || 0) > T) eff.push(label + Math.ceil((until - T) / 1000) + "s"); };
    add(f.cartUntil, "🚗"); add(f.coffeeUntil, "☕"); add(f.boostUntil, "⚡"); add(f.magnetUntil, "🧲"); add(f.ghostUntil, "👻"); add(f.shieldUntil, "🛡");
    add(f.freezeUntil, "❄"); add(f.stunUntil, "💫"); add(f.jamUntil, "📯");
    if (f.rdriver) eff.push("🚀次打");
    if (eff.length) out.push(["効果 ", eff.join(" "), "#aaffff"]);
    const dcd = (f.diveCdUntil || 0) - T;
    out.push(["ダイブ ", dcd > 0 ? "あと " + Math.ceil(dcd / 1000) + "s" : "OK（V）", dcd > 0 ? "#888888" : "#aaffaa"]);
    return out;
  }

  return {
    initSession, clearHole, endSession, resetAllFx, onLeave, spawnBoxes, tick, tryUse, useSlot, onSelectSlot, blocked,
    gaugeMul, modifyShot, onShot, onLand, magnet, hudLines, give, discard, draw, count, freeSlot, dive, clubHit, stun,
    protectedFrom, DEF, USE, NSLOT,
    // CPU が周りを見るための読み取り用（アイテムボックス・地雷・飛んでくる弾）
    boxes: (s) => st(s).boxes, mines: (s) => st(s).mines, projs: (s) => st(s).proj,
  };
})();

// ----- 10b_cpu.js --------------------------------------------------
// =====================================================================
// 10b_cpu.js  ―  CPU ライバル（バトルゴルフを 1 人で始めた時に参戦）とショット計画 AI
//
//  CpuPlanner（純粋な計算。api を呼ばない）
//    ・コースの「カップまでの道のり距離」マップ（壁を回り込む最短距離）を作り、
//      方向 × クラブ × パワーの候補を BallPhysics.predict で試して一番カップに近づく（池・OB を避ける）ショットを選ぶ
//    ・ジャンプ台・バンパー・橋もすべて物理で予測するので、ギミックを使ったルートも自然に見つける
//    ・build.js はこれで全 30 ホールを自動で回り「クリア可能か」を検査する
//
//  CpuWalk（純粋な計算）
//    ・人が歩ける場所のグラフ（地面の層＋橋・上層の層。1 段までは跳び上がれる・飛び降りは自由）を作り、
//      目的地からの歩行距離マップで道を探す。ジャンプ台（飛ぶ先は CPU の体の物理で予測）・ワープも道として使う
//
//  Cpu（仮想プレイヤー "cpu:N"）
//    ・Virt（00_util.js）経由で getPosition / applyImpulse / setClientOptions などを受け取るので、
//      アイテム・スタン・ノックバックなどのゲームロジックは人間と同じコードがそのまま効く
//    ・見た目は人型 NPC（名札に名前と強さ）。キャラクターごとに性格（足の速さ・正確さ・アイテム好き・乱暴さ・ひとこと）がある
//    ・橋や坂を通って走り、段差は跳び、奈落には落ちる。近くのアイテムボックスに寄り道し、地雷はしゃがんで解除、
//      飛んでくる弾はダイブで避ける。ボールの横に回り込んで構え→テークバック→スイング。打った球を目で追う
// =====================================================================

const CpuPlanner = (() => {
  // ---- カップまでの道のり距離（ダイクストラ。壁・木・バンパーは通れない、奈落・池は少し割高で通れる＝ボールは飛び越えられる）----
  function field(course) {
    if (course._field) return course._field;
    const g = course.grid, W = g.W, L = g.L, N = W * L;
    const dist = new Array(N).fill(1e9);
    const blocked = (i) => {
      const k = g.obstKind[i];
      return (k === OBST.WALL || k === OBST.TRUNK || k === OBST.BUMPER) && g.deckH[i] === NO_DECK && g.obstTop[i] - (CFG.BASE_Y + g.h[i]) >= 2;
    };
    // 上り段差（ボールが転がって登れない崖）は割高：カップ側が 2 段以上高いと「飛ばして乗せる」必要がある
    const H = (i) => (g.deckH[i] !== NO_DECK ? g.deckH[i] : g.h[i]);
    const climbCost = (from, to) => { const c = H(to) - H(from); return c >= 2 ? c * 2.5 : 0; };
    const costMul = (i) => ((g.s[i] === SURF.VOID && g.deckH[i] === NO_DECK) || isHazard(g.s[i]) ? 1.25 : g.s[i] === SURF.OB ? 1.6 : 1);
    // 二分ヒープ
    const heap = [];
    const push = (d, i) => {
      heap.push([d, i]);
      let c = heap.length - 1;
      while (c > 0) { const p = (c - 1) >> 1; if (heap[p][0] <= heap[c][0]) break; const t = heap[p]; heap[p] = heap[c]; heap[c] = t; c = p; }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let c = 0;
        for (;;) {
          const l = c * 2 + 1, r = l + 1;
          let m = c;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === c) break;
          const t = heap[m]; heap[m] = heap[c]; heap[c] = t; c = m;
        }
      }
      return top;
    };
    // ワープ：出口セル → 入口セル（逆向きにたどる）
    const warpRev = {};
    for (const w of g.warps || []) {
      const e = w.to[1] * W + w.to[0];
      (warpRev[e] = warpRev[e] || []).push(...w.cells);
    }
    const ci = g.cup[1] * W + g.cup[0];
    dist[ci] = 0; push(0, ci);
    const NB = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];
    while (heap.length) {
      const [d, i] = pop();
      if (d > dist[i]) continue;
      const x = i % W, z = (i / W) | 0;
      const wr = warpRev[i];
      if (wr) for (const j of wr) { const nd = d + 2; if (nd < dist[j]) { dist[j] = nd; push(nd, j); } }
      for (const nb of NB) {
        const xx = x + nb[0], zz = z + nb[1];
        if (xx < 0 || zz < 0 || xx >= W || zz >= L) continue;
        const j = zz * W + xx;
        if (blocked(j)) continue;
        const nd = d + nb[2] * costMul(j) + climbCost(j, i);
        if (nd < dist[j]) { dist[j] = nd; push(nd, j); }
      }
    }
    course._field = dist;
    return dist;
  }

  function lieOf(course, pos) {
    const i = course.idx(pos[0], pos[2]);
    if (i < 0) return SURF.ROUGH;
    const lv = course.level(i, pos[1] - CFG.PHYS.BALL_R);
    return lv.surf || SURF.ROUGH;
  }
  function lieMul(course, lie, club) {
    const l = course.surfDef(lie).lie;
    return club.putter ? 1 : club.id === "wedge" ? l.wedgePower : l.power;
  }

  // 予測結果の点数（小さいほど良い）
  function score(course, pred, fromPos) {
    if (pred.end === "cup") return -1000;
    if (pred.end === "water" || pred.end === "ob") return 1e6;
    const f = field(course);
    const i = course.idx(pred.rest[0], pred.rest[2]);
    if (i < 0) return 1e6;
    let d = f[i];
    const cup = course.cupPos();
    // 道のり距離 + 直線距離（同じ道のりなら近い方）+ ライの悪さ
    d += 0.15 * U.hyp2(pred.rest[0] - cup[0], pred.rest[2] - cup[2]);
    const lie = course.level(i, pred.rest[1] - CFG.PHYS.BALL_R).surf;
    if (lie === SURF.BUNKER) d += 5;
    else if (lie === SURF.ROUGH) d += 1.5;
    if (Math.abs(pred.rest[1] - cup[1]) > 3) d += 2;
    return d;
  }

  // 下り方向（道のり距離が一番減る向き）
  function flowDirs(course, pos) {
    const f = field(course);
    const out = [];
    for (const r of [5, 12, 24]) {
      let best = 1e12, bd = null;
      for (let k = 0; k < 32; k++) {
        const a = k / 32 * Math.PI * 2;
        const i = course.idx(pos[0] + Math.cos(a) * r, pos[2] + Math.sin(a) * r);
        if (i < 0) continue;
        if (f[i] < best) { best = f[i]; bd = [Math.cos(a), Math.sin(a)]; }
      }
      if (bd) out.push(bd);
    }
    return out;
  }

  // 計画ジョブ（数 tick に分けて評価できる）
  function start(course, pos, wind, opts) {
    opts = opts || {};
    const cup = course.cupPos();
    const dx = cup[0] - pos[0], dz = cup[2] - pos[2];
    const dl = Math.hypot(dx, dz) || 1;
    const bases = [[dx / dl, dz / dl]].concat(flowDirs(course, pos));
    const dirs = [];
    const addDir = (d) => { for (const e of dirs) if (e[0] * d[0] + e[1] * d[1] > 0.9994) return; dirs.push(d); };
    const offs = [0, 6, -6, 14, -14, 26, -26, 42, -42, 65, -65, 95, -95];
    for (const b of bases) for (const o of offs) addDir(Core.rotate(b, o));
    const lie = lieOf(course, pos);
    let clubs;
    const putterClub = CFG.CLUBS.find((c) => c.putter);
    if (lie === SURF.GREEN && dl < 30) clubs = [putterClub];
    else {
      clubs = CFG.CLUBS.filter((c) => !c.putter);
      if (dl < 22 && lie !== SURF.BUNKER) clubs.push(putterClub);
    }
    const powers = (c) => (c.putter ? [0.12, 0.22, 0.34, 0.48, 0.62, 0.8, 1] : [0.3, 0.45, 0.6, 0.75, 0.88, 1]);
    // 弾道：0 標準 / 1 高弾道（ウェッジ・アイアン：崖の上・池越え）/ 2 低弾道（アイアン：トンネル・強風）
    const trajs = (c) => (c.putter ? [0] : c.id === "wedge" ? [0, 1] : c.id === "driver" ? [0] : [0, 1, 2]);
    const cands = [];
    for (const c of clubs) for (const t of trajs(c)) for (const d of dirs) for (const p of powers(c)) cands.push({ club: c, dir: d, power: p, traj: t });
    return { course, pos: pos.slice(), wind, lie, cands, k: 0, best: null, bestScore: 1e12, top: [], refined: false, done: false, caution: opts.caution || 0 };
  }

  function predictOf(job, c, dirOff, powMul) {
    const o = BallPhysics.withTraj(BallPhysics.shotOpts(c.club, U.clamp(c.power * (powMul || 1), 0.02, 1), lieMul(job.course, job.lie, c.club), 0), CFG.TRAJ[c.traj || 0]);
    return BallPhysics.predict(job.pos, dirOff ? Core.rotate(c.dir, dirOff) : c.dir, o, job.course, job.wind);
  }
  function evalOne(job, c) {
    const pred = predictOf(job, c);
    const sc = score(job.course, pred, job.pos) + (c.power > 0.97 ? 0.5 : 0);
    if (sc < job.bestScore) { job.bestScore = sc; job.best = Object.assign({ pred }, c); }
    // 上位候補を残しておく（あとで「少しずれても大丈夫か」を確かめる）
    if (sc < 1e5) {
      const top = job.top;
      const n = 8 + 8 * Math.min(3, job.caution);
      if (top.length < n || sc < top[top.length - 1].sc) {
        top.push(Object.assign({ pred, sc }, c));
        top.sort((a, b) => a.sc - b.sc);
        if (top.length > n) top.pop();
      }
    }
  }
  // 方向 ±3° / パワー ±6% でずれた時に池・OB に入るならその分だけ減点（実際の CPU・人はブレるので）
  const RISK = [[-3.5, 1], [3.5, 1], [0, 0.93], [0, 1.07]];
  //   caution（同じ所から池・OB に入った回数）が増えるほどブレ幅を広く・罰を重く見る → 刻んで安全に
  function robust(job) {
    let best = null, bs = 1e12;
    const cw = 1 + Math.min(3, job.caution) * 0.7, cp = 14 * (1 + Math.min(3, job.caution));
    for (const c of job.top) {
      let pen = 0, cup = c.pred.end === "cup";
      for (const r of RISK) {
        const p = predictOf(job, c, r[0] * cw, 1 + (r[1] - 1) * cw);
        if (p.end === "water" || p.end === "ob") pen += cp;
        else if (cup && p.end !== "cup") pen += 3;
      }
      const sc = (cup ? Math.max(c.sc, -40) : c.sc) + pen;
      if (sc < bs) { bs = sc; best = c; }
    }
    return best;
  }

  // budget 個だけ評価を進める。終わったら true
  function step(job, budget) {
    if (job.done) return true;
    let n = 0;
    while (job.k < job.cands.length && n < budget) { evalOne(job, job.cands[job.k++]); n++; }
    if (job.k < job.cands.length) return false;
    if (!job.refined && job.best) {
      // 一番良かった候補の周りを細かく探す
      job.refined = true;
      const b = job.best;
      for (const da of [-3, 3, -1.5, 1.5]) job.cands.push({ club: b.club, dir: Core.rotate(b.dir, da), power: b.power, traj: b.traj });
      for (const dp of [-0.07, 0.07, -0.035, 0.035]) job.cands.push({ club: b.club, dir: b.dir, power: U.clamp(b.power + dp, 0.05, 1), traj: b.traj });
      return false;
    }
    if (job.top.length) { const r = robust(job); if (r) job.best = r; }
    job.done = true;
    return true;
  }

  // 同期で最後まで（build のクリア検査用）
  function plan(course, pos, wind) {
    const job = start(course, pos, wind);
    while (!step(job, 1e9));
    return job.best;
  }

  // ホールを CPU が回ってみる（風なし）。戻り値 { strokes, holed, log }
  function solve(course, maxStrokes) {
    const tee = course.teePos();
    let pos = [tee[0], tee[1] + CFG.PHYS.BALL_R, tee[2]];
    let strokes = 0;
    const log = [];
    while (strokes < maxStrokes) {
      const b = plan(course, pos, [0, 0]);
      if (!b) break;
      strokes++;
      const ball = BallPhysics.create(pos);
      BallPhysics.launch(ball, b.dir, BallPhysics.withTraj(BallPhysics.shotOpts(b.club, b.power, lieMul(course, lieOf(course, pos), b.club), 0), CFG.TRAJ[b.traj || 0]));
      let end = "stop";
      for (let i = 0; i < 800 && ball.moving; i++) {
        for (const e of BallPhysics.advance(ball, course, [0, 0], 50)) if (end === "stop" && (e.type === "water" || e.type === "ob" || e.type === "cup")) { end = e.type; ball.moving = false; }
      }
      log.push(b.club.id[0] + Math.round(b.power * 100) + ["", "^", "_"][b.traj || 0] + (end !== "stop" ? ":" + end : ""));
      if (end === "cup") return { strokes, holed: true, log };
      if (end === "water" || end === "ob") { strokes++; continue; }
      pos = ball.pos.slice();
    }
    return { strokes, holed: false, log };
  }

  return { field, start, step, plan, solve, lieMul, lieOf };
})();

// ---------------------------------------------------------------------
// CpuWalk：CPU の歩行マップ（純粋な計算）
//   ノード = セル × 層（0 = 地面 / 1 = 橋・上層の上）。H = 立つ高さ（絶対 y、NaN = 立てない）
//   1 段（CLIMB）までは跳び上がれる・飛び降りは自由・水は泳ぐ（割高）・溶岩と奈落は通れない
//   ジャンプ台（CPU の体の物理で着地点を予測）とワープは「特別な道」として逆向きに登録する
// ---------------------------------------------------------------------
const CpuWalk = (() => {
  const CLIMB = 1.05;
  const NB = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];
  const grav = () => CFG.BATTLE.CPU_GRAVITY;

  // 足元の床（y は今の足の高さ。少し上までは「登れる床」として返す）
  function floorAt(course, x, z, y) {
    const i = course.idx(x, z);
    if (i < 0) return { floor: -1e9, surf: SURF.VOID, deck: false, i: -1, kind: 0 };
    const lv = course.level(i, y + 0.6);
    if (lv.solid) return { floor: course.deckTop(i), surf: lv.surf, deck: true, i, kind: 0 };
    return { floor: lv.floor < -9000 ? -1e9 : lv.floor, surf: lv.surf, deck: lv.deck, i, kind: lv.kind };
  }

  // 空中の 1 ステップ（CPU 本体とジャンプ台の着地予測で共通）。着地したら true
  function airStep(course, pos, vel, dt) {
    vel[1] -= grav() * dt;
    const k = 1 - 0.6 * dt;
    vel[0] *= k; vel[2] *= k;
    let nx = pos[0] + vel[0] * dt, nz = pos[2] + vel[2] * dt;
    const ny = pos[1] + vel[1] * dt;
    let f = floorAt(course, nx, nz, pos[1]);
    if (f.floor > pos[1] + 0.05 && f.floor > ny) {
      // 横から壁にぶつかった：水平方向は止まる
      nx = pos[0]; nz = pos[2]; vel[0] *= -0.15; vel[2] *= -0.15;
      f = floorAt(course, nx, nz, pos[1]);
    }
    pos[0] = nx; pos[2] = nz;
    if (ny <= f.floor && vel[1] <= 0) { pos[1] = f.floor; vel[0] = vel[1] = vel[2] = 0; return true; }
    pos[1] = ny;
    return false;
  }
  // ジャンプ台・ノックバックの着地点（null = 奈落）
  function landing(course, p, v) {
    const pos = p.slice(), vel = v.slice();
    for (let t = 0; t < 120; t++) {
      if (airStep(course, pos, vel, 0.05)) return pos;
      if (pos[1] < CFG.BASE_Y + CFG.H_MIN - 2) return null;
    }
    return null;
  }

  function graph(course) {
    if (course._walkG) return course._walkG;
    const g = course.grid, W = g.W, L = g.L, N = W * L;
    const H = new Array(2 * N).fill(NaN);
    const cost = new Array(2 * N).fill(1);
    for (let i = 0; i < N; i++) {
      const sc = g.s[i];
      const hasDeck = g.deckH[i] !== NO_DECK;
      if (sc !== SURF.VOID && sc !== SURF.LAVA) {
        const top = course.top(i), ot = g.obstTop[i];
        let h = top, ok = true;
        if (ot > -9999 && ot > top) { if (g.obstKind[i] === OBST.BUMPER || ot - top > 1.01) ok = false; else h = ot; }
        if (hasDeck && course.deckBottom(i) - h < 1.9) ok = false;
        if (ok) { H[i] = h; cost[i] = sc === SURF.WATER ? 3.5 : sc === SURF.BUNKER ? 1.3 : sc === SURF.OB ? 1.4 : 1; }
      }
      if (hasDeck) H[N + i] = course.deckTop(i);
    }
    const self = { W, L, N, H, cost, rev: {} };
    const addRev = (from, to, c) => { if (from < 0 || to < 0 || from === to) return; (self.rev[to] = self.rev[to] || []).push([from, c]); };
    // ジャンプ台：飛ぶ先を予測
    const G2 = CFG.GIMMICK;
    for (let i = 0; i < N; i++) {
      if (g.s[i] !== SURF.JUMP || isNaN(H[i])) continue;
      const pd = course.pad(i);
      if (!pd || !pd.v) continue;
      const v = pd.keep ? [0, pd.v[1], 0] : pd.v;
      const c = course.cellCenter(i % W, Math.floor(i / W));
      const land = landing(course, [c[0], H[i], c[2]], [v[0] * G2.PLAYER_PAD_H, v[1] * G2.PLAYER_PAD_V, v[2] * G2.PLAYER_PAD_H]);
      if (land) addRev(i, nodeAt(course, self, land[0], land[2], land[1] + 0.2), 3);
    }
    // ワープ
    for (const w of g.warps || []) {
      const ex = course.cellTopCenter(w.to[0], w.to[1]);
      const to = nodeAt(course, self, ex[0], ex[2], ex[1] + 0.2);
      for (const i of w.cells) if (!isNaN(H[i])) addRev(i, to, 2);
    }
    course._walkG = self;
    return self;
  }

  // 位置 → ノード（足の高さ y に一番合う層）
  function nodeAt(course, gr, x, z, y) {
    const i = course.idx(x, z);
    if (i < 0) return -1;
    const a = gr.H[i], b = gr.H[gr.N + i];
    const okA = !isNaN(a), okB = !isNaN(b);
    if (okA && okB) {
      const ua = a <= y + 0.7, ub = b <= y + 0.7;
      if (ua && ub) return b >= a ? gr.N + i : i;
      if (ua) return i;
      if (ub) return gr.N + i;
      return Math.abs(a - y) < Math.abs(b - y) ? i : gr.N + i;
    }
    if (okA) return i;
    if (okB) return gr.N + i;
    return -1;
  }

  // 隣のノードへ歩いて行けるか（a → b）
  function canStep(gr, a, b) {
    const ha = gr.H[a], hb = gr.H[b];
    return !isNaN(ha) && !isNaN(hb) && hb - ha <= CLIMB;
  }
  function cellOk(gr, i, h) {
    const a = gr.H[i], b = gr.H[gr.N + i];
    return (!isNaN(a) && Math.abs(a - h) <= CLIMB) || (!isNaN(b) && Math.abs(b - h) <= CLIMB);
  }

  // 目的地 target からの歩行距離（逆向きダイクストラ）。from に届いたら少し先で打ち切る
  function field(course, target, from) {
    const gr = graph(course);
    const W = gr.W, L = gr.L, N = gr.N;
    const dist = new Array(2 * N).fill(1e9);
    const heap = [];
    const push = (d, i) => {
      heap.push([d, i]);
      let c = heap.length - 1;
      while (c > 0) { const p = (c - 1) >> 1; if (heap[p][0] <= heap[c][0]) break; const t = heap[p]; heap[p] = heap[c]; heap[c] = t; c = p; }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let c = 0;
        for (;;) {
          const l = c * 2 + 1, r = l + 1;
          let m = c;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === c) break;
          const t = heap[m]; heap[m] = heap[c]; heap[c] = t; c = m;
        }
      }
      return top;
    };
    if (target < 0) return { dist, target, complete: true };
    dist[target] = 0; push(0, target);
    let stopAt = 1e9, complete = true;
    while (heap.length) {
      const [d, b] = pop();
      if (d > dist[b]) continue;
      if (d > stopAt) { complete = false; break; }
      if (b === from) stopAt = d + 40;
      const j = b % N, lb = b >= N ? 1 : 0;
      const x = j % W, z = (j / W) | 0;
      const hb = gr.H[b];
      for (const nb of NB) {
        const xx = x + nb[0], zz = z + nb[1];
        if (xx < 0 || zz < 0 || xx >= W || zz >= L) continue;
        const i = zz * W + xx;
        if (nb[2] > 1 && !cellOk(gr, z * W + xx, hb) && !cellOk(gr, zz * W + x, hb)) continue; // 斜めは片側が通れる時だけ
        for (let la = 0; la < 2; la++) {
          const a = la * N + i;
          if (!canStep(gr, a, b)) continue;
          const nd = d + nb[2] * gr.cost[b] + (hb - gr.H[a] > 0.3 ? 0.6 : 0) + (la !== lb ? 0.2 : 0);
          if (nd < dist[a]) { dist[a] = nd; push(nd, a); }
        }
      }
      const rv = gr.rev[b];
      if (rv) for (const e of rv) { const nd = d + e[1]; if (nd < dist[e[0]]) { dist[e[0]] = nd; push(nd, e[0]); } }
    }
    return { dist, target, complete };
  }

  // 今いる場所から次に向かう地点（ワールド座標 [x, z]）。null = 道が無い
  function nextPoint(course, f, pos) {
    const gr = graph(course);
    const W = gr.W, N = gr.N;
    let n = nodeAt(course, gr, pos[0], pos[2], pos[1]);
    if (n < 0 || f.dist[n] >= 1e9) return null;
    if (n === f.target) return { x: pos[0], z: pos[2], arrived: true };
    const chain = [];
    let cur = n;
    for (let step = 0; step < 6; step++) {
      const j = cur % N, x = j % W, z = (j / W) | 0;
      let best = cur, bd = f.dist[cur];
      for (const nb of NB) {
        const xx = x + nb[0], zz = z + nb[1];
        if (xx < 0 || zz < 0 || xx >= W || zz >= gr.L) continue;
        const i = zz * W + xx;
        if (nb[2] > 1 && !cellOk(gr, z * W + xx, gr.H[cur]) && !cellOk(gr, zz * W + x, gr.H[cur])) continue;
        for (let la = 0; la < 2; la++) {
          const b = la * N + i;
          if (f.dist[b] < bd && canStep(gr, cur, b)) { bd = f.dist[b]; best = b; }
        }
      }
      if (best === cur) break; // ジャンプ台・ワープの上（特別な道）か目的地
      chain.push(best);
      cur = best;
      if (cur === f.target) break;
    }
    if (!chain.length) return { x: pos[0], z: pos[2], special: true };
    // 見通しの良い一番先の点へ（角は回り込む）
    let pick = chain[0];
    for (let k = chain.length - 1; k > 0; k--) {
      if (clearLine(course, gr, pos, chain[k])) { pick = chain[k]; break; }
    }
    const j = pick % N;
    return { x: course.ox + (j % W) + 0.5, z: course.oz + Math.floor(j / W) + 0.5, h: gr.H[pick] };
  }
  function clearLine(course, gr, pos, node) {
    const j = node % gr.N;
    const tx = course.ox + (j % gr.W) + 0.5, tz = course.oz + Math.floor(j / gr.W) + 0.5;
    const d = Math.hypot(tx - pos[0], tz - pos[2]);
    const n = Math.ceil(d / 0.5);
    let h = pos[1];
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const m = nodeAt(course, gr, pos[0] + (tx - pos[0]) * t, pos[2] + (tz - pos[2]) * t, h);
      if (m < 0) return false;
      const hm = gr.H[m];
      if (hm - h > CLIMB || h - hm > 1.5) return false; // 段差の上り下りが大きい所は 1 歩ずつ
      const sc = course.grid.s[m % gr.N];
      if (m < gr.N && (sc === SURF.WATER || sc === SURF.JUMP || sc === SURF.WARP || sc === SURF.BOOST)) return false;
      h = hm;
    }
    return true;
  }

  return { graph, field, nextPoint, nodeAt, floorAt, airStep, landing, CLIMB };
})();

const Cpu = (() => {
  const B = CFG.BATTLE;
  const bots = {}; // id -> state
  let seq = 0;
  let lastChat = 0;
  const now = () => U.nowMs();

  // ---- Virt ハンドラ：api 呼び出しを CPU の状態に置き換える ----
  Virt.setHandler((name, args) => {
    const c = bots[args[0]];
    if (!c) return undefined;
    switch (name) {
      case "getPosition": return c.pos.slice();
      case "setPosition": {
        const p = Array.isArray(args[1]) ? args[1] : [args[1], args[2], args[3]];
        if (p.every((v) => typeof v === "number" && isFinite(v))) { c.pos = p.slice(); c.vel = [0, 0, 0]; c.air = false; c.field = null; }
        return undefined;
      }
      case "applyImpulse": c.vel[0] += args[1] * 0.8; c.vel[1] += Math.max(0, args[2]) * 0.8 + 2; c.vel[2] += args[3] * 0.8; c.air = true; return undefined;
      case "setVelocity": c.vel = [args[1], args[2], args[3]]; c.air = true; return undefined;
      case "getPlayerFacingInfo": return { camPos: [c.pos[0], c.pos[1] + 1.6, c.pos[2]], dir: c.facing.slice(), angleDir: { theta: 0, phi: 0 }, moveHeading: 0 };
      case "setClientOptions": if (args[1] && typeof args[1].speedMultiplier === "number") c.speedMul = args[1].speedMultiplier; return undefined;
      case "setClientOption": if (args[1] === "speedMultiplier") c.speedMul = args[2]; return undefined;
      case "getEntityName": return c.name;
      case "getSelectedInventorySlotI": return c.slot;
      case "setSelectedInventorySlotI": c.slot = args[1]; return undefined;
      case "isPlayerCrouching": return !!c.crouch;
      case "setPlayerOpacity": return undefined;
      default: return undefined;
    }
  });

  function levelOf(key, k) {
    if (key === "mix") key = ["easy", "normal", "hard"][k % 3];
    return { key: B.CPU_LEVELS[key] ? key : "normal", L: B.CPU_LEVELS[key] || B.CPU_LEVELS.normal };
  }

  // k = 何人目の CPU か（キャラクターの順番）/ level = easy | normal | hard | mix
  function create(s, k, level) {
    const id = "cpu:" + (++seq);
    const ro = B.CPU_ROSTER[(k || 0) % B.CPU_ROSTER.length];
    const lv = levelOf(level || B.CPU_LEVEL_DEFAULT, k || 0);
    bots[id] = {
      id, sid: s.id, ro, lvKey: lv.key, lv: lv.L, name: "🤖" + ro.name,
      pos: [0, CFG.BASE_Y + 2, 0], vel: [0, 0, 0], air: false, facing: [0, 0, 1], speedMul: 1, slot: 0,
      mesh: null, job: null, thinkUntil: 0, nextItemAt: 0, swingAt: 0, meshTag: Core.tag(s, "cpu"),
      field: null, fieldKey: -2, goal: null, stuck: 0, lastProgress: 0, bestD: 1e9, crouch: false,
      pending: null, stance: null, waitUntil: 0, padCd: 0, warpCd: 0, boostCd: 0, lastStun: 0, chatAt: 0, said: {},
    };
    Virt.add(id);
    return id;
  }
  function isCpuMesh(eId) { for (const id in bots) if (bots[id].mesh === eId) return id; return null; }

  // ---- ひとこと（チャット） ----
  function say(s, c, kind, prob) {
    if (!B.CPU_CHAT || !c.ro.lines || !c.ro.lines[kind]) return;
    const T = now();
    if (Math.random() > (prob === undefined ? 1 : prob)) return;
    if (T - lastChat < B.CPU_CHAT_GAP_MS || T < c.chatAt) return;
    const list = c.ro.lines[kind];
    const line = list[Math.floor(Math.random() * list.length)];
    lastChat = T; c.chatAt = T + 9000;
    const hum = s.order.filter((p) => s.P[p] && !s.P[p].isCpu);
    UI.broadcastIn(hum, c.name + "「" + line + "」", "#c8b4ff");
  }

  // 見た目：人型の NPC（Person メッシュ＋NPC スキン）。作れなければ Box にフォールバック
  function spawnMesh(c) {
    const tagName = "🤖 " + c.ro.name + " " + c.lv.stars;
    c.person = true;
    c.mesh = MeshMgr.create(c.meshTag, "Person", { size: 1, pose: "standing", textures: { head: c.ro.skin } }, c.pos, tagName);
    if (c.mesh === null) {
      c.person = false;
      c.mesh = MeshMgr.create(c.meshTag, "Box", { width: 0.6, height: 1.8, depth: 0.6, diffuseColor: [0.55, 0.35, 0.95], emissiveColor: [0.3, 0.15, 0.6] },
        [c.pos[0], c.pos[1] + (CFG.MESH_ORIGIN_CENTER ? 0.9 : 0), c.pos[2]], tagName);
    }
    if (c.mesh === null) return;
    // クラブで殴れるように（onPlayerDamagingMeshEntity でスタンに置き換える）
    A.quiet("setTargetedPlayerSettingForEveryone", c.mesh, "canAttack", true, true);
    if (c.person) {
      A.quiet("setTargetedPlayerSettingForEveryone", c.mesh, "lockHeadToBody", true, true); // 体ごと向きを変える
      c.anim = ""; c.yaw = null;
      Anim.holdClub(c.mesh, "iron");
    }
  }
  function meshOf(id) { const c = bots[id]; return c && c.person && c.mesh !== null ? c.mesh : null; }

  function onHoleBuilt(s) {
    for (const pid of s.order) {
      const c = bots[pid];
      if (!c) continue;
      c.job = null; c.pending = null; c.stance = null; c.vel = [0, 0, 0]; c.air = false; c.field = null; c.fieldKey = -2; c.goal = null;
      c.nextItemAt = now() + 4000; c.waitUntil = 0; c.crouch = false; c.hunt = null; c.watch = null;
      if (c.mesh === null || !MeshMgr.exists(c.mesh)) spawnMesh(c);
      syncMesh(c);
    }
  }
  // ホール開始（GO!）：少しずつ間をあけて走り出す
  function onPlay(s) {
    let k = 0;
    for (const pid of s.order) {
      const c = bots[pid];
      if (!c) continue;
      c.waitUntil = now() + 300 + c.lv.react * U.rand(200, 700) + (k++) * 120;
      if (s.holeIdx === 0) say(s, c, "start", 0.7);
    }
  }
  function syncMesh(c) {
    if (c.mesh === null) return;
    if (!c.person) { MeshMgr.move(c.mesh, [c.pos[0], c.pos[1] + (CFG.MESH_ORIGIN_CENTER ? 0.9 : 0), c.pos[2]]); return; }
    MeshMgr.move(c.mesh, c.pos);
    const yaw = Math.atan2(c.facing[0], c.facing[2]);
    if (c.yaw === null || Math.abs(yaw - c.yaw) > 0.04) { c.yaw = yaw; A.quiet("setEntityRotation", c.mesh, 0, yaw, 0); }
  }
  // 体の動き：walk / idle / swing（スイング中は他のアニメで上書きしない）
  function setAnim(c, kind) {
    if (!c.person || c.mesh === null || c.anim === kind) return;
    if (c.anim === "swing" && now() < c.swingAnimUntil && kind !== "swing") return;
    c.anim = kind;
    if (kind === "walk") Anim.walk(c.mesh, U.clamp((c.speedMul || 1) * (c.crouch ? 0.5 : 1), 0.5, 2.2));
    else if (kind === "idle") Anim.stop(c.mesh);
  }

  function endSession(s) {
    for (const id of Object.keys(bots)) {
      if (bots[id].sid !== s.id) continue;
      Anim.forget(bots[id].mesh);
      MeshMgr.destroy(bots[id].mesh);
      delete bots[id];
      Virt.remove(id);
    }
  }

  function face(c, target) {
    const dx = target[0] - c.pos[0], dy = target[1] + 1 - (c.pos[1] + 1.6), dz = target[2] - c.pos[2];
    const l = Math.hypot(dx, dy, dz) || 1;
    c.facing = [dx / l, dy / l, dz / l];
  }
  function faceFlat(c, dx, dz) { const l = Math.hypot(dx, dz) || 1; c.facing = [dx / l, 0, dz / l]; }

  function respawn(s, c, pl) {
    const r = MODES.battle.respawnPos(s, pl) || s.course.teePos();
    c.pos = [r[0], r[1], r[2]]; c.vel = [0, 0, 0]; c.air = false; c.field = null;
    Fx.burst([r[0], r[1] + 1, r[2]], [200, 200, 255], 14, 3);
  }

  // ---- 行き先：自分のボール（ボールが飛んでいる間は落ちそうな所）・寄り道のアイテムボックス・殴りに行く相手 ----
  function chooseGoal(s, c, pl) {
    const T = now();
    if (pl.holed) return null;
    if (c.stance) return { p: c.stance, near: 0.12, kind: "stance" };
    if (c.hunt && T < c.hunt.until && s.P[c.hunt.pid] && !s.P[c.hunt.pid].holed) {
      const q = A.quiet("getPosition", c.hunt.pid);
      if (q) return { p: q, near: 1.2, kind: "hunt" };
    }
    c.hunt = null;
    const bp = pl.ball.moving ? (c.watch && c.watch.rest) || null : pl.ball.pos;
    if (!bp) return null;
    // 近くのアイテムボックスへ寄り道（空きスロットがある時）
    if (c.box && (T > c.box.until || c.box.b.mesh === null)) c.box = null;
    if (!c.box && BItems.freeSlot(pl) >= 0 && T >= (c.boxCheckAt || 0)) {
      c.boxCheckAt = T + 500;
      const dBall = U.hyp2(bp[0] - c.pos[0], bp[2] - c.pos[2]);
      let best = null, bs = 1e9;
      for (const b of BItems.boxes(s)) {
        if (b.mesh === null) continue;
        const d1 = U.hyp2(b.pos[0] - c.pos[0], b.pos[2] - c.pos[2]);
        if (d1 > c.ro.box || Math.abs(b.pos[1] - 1.3 - c.pos[1]) > 3) continue;
        const extra = d1 + U.hyp2(bp[0] - b.pos[0], bp[2] - b.pos[2]) - dBall;
        if (extra > c.ro.box * 1.2) continue;
        if (extra < bs) { bs = extra; best = b; }
      }
      if (best) c.box = { b: best, until: T + 6000 };
    }
    if (c.box) return { p: [c.box.b.pos[0], c.box.b.pos[1] - 1.3, c.box.b.pos[2]], near: 0.5, kind: "box" };
    return { p: bp, near: pl.ball.moving ? 3 : B.REACH - 0.7, kind: "ball" };
  }

  // ---- 移動：道を探して走る・段差を跳ぶ・吹き飛ばされる・落下・地形ギミック ----
  function move(s, c, pl, dt) {
    const course = s.course;
    const T = now();
    const G2 = CFG.GIMMICK;
    if (c.air) {
      if (CpuWalk.airStep(course, c.pos, c.vel, dt)) { c.air = false; c.vel = [0, 0, 0]; }
    } else {
      const stopped = (pl.fx.stunUntil || 0) > T || (pl.fx.freezeUntil || 0) > T;
      const goal = T >= c.waitUntil && (!c.pending || c.pending.phase === "walk") ? chooseGoal(s, c, pl) : null;
      let walking = false;
      let want = [0, 0];
      if (goal && !stopped) {
        const dx = goal.p[0] - c.pos[0], dz = goal.p[2] - c.pos[2];
        const d = Math.hypot(dx, dz);
        if (d > goal.near) {
          let tx = goal.p[0], tz = goal.p[2];
          if (d > 1.6 && goal.kind !== "stance") {
            // 道を探す（目的地のセルが変わったら距離マップを作り直す）
            const gr = CpuWalk.graph(course);
            const tn = CpuWalk.nodeAt(course, gr, goal.p[0], goal.p[2], goal.p[1] + 0.2);
            if (tn !== c.fieldKey || !c.field) { c.fieldKey = tn; c.field = getField(course, tn, CpuWalk.nodeAt(course, gr, c.pos[0], c.pos[2], c.pos[1])); }
            let np = CpuWalk.nextPoint(course, c.field, c.pos);
            if (!np && !c.field.complete) { c.field = CpuWalk.field(course, tn, -1); np = CpuWalk.nextPoint(course, c.field, c.pos); }
            if (np && !np.arrived && !np.special) { tx = np.x; tz = np.z; }
            else if (!np) c.noPath = (c.noPath || 0) + dt; // 道が無い：まっすぐ（最後は救済ワープ）
          }
          const ex = tx - c.pos[0], ez = tz - c.pos[2], el = Math.hypot(ex, ez) || 1;
          let sp = B.CPU_SPEED * c.lv.speed * c.ro.speed * (c.speedMul || 1);
          if (c.crouch) sp *= 0.35;
          if (goal.kind === "stance") sp = Math.min(sp, 2.2);
          sp = Math.min(sp, (d - goal.near) / dt + 0.01);
          want = [ex / el * sp, ez / el * sp];
          faceFlat(c, ex, ez);
          walking = sp > 0.05;
        } else if (goal.kind === "box") c.box = null;
      }
      // 地面を歩く（氷の上は滑る）
      const here = CpuWalk.floorAt(course, c.pos[0], c.pos[2], c.pos[1]);
      const acc = here.surf === SURF.ICE && !here.deck ? 4 : 40;
      for (const k of [0, 1]) {
        const vi = k === 0 ? 0 : 2;
        const dv = want[k] - c.vel[vi], lim = acc * dt;
        c.vel[vi] += U.clamp(dv, -lim, lim);
      }
      const swim = here.surf === SURF.WATER && !here.deck;
      const mul = swim ? 0.55 : 1;
      const nx = c.pos[0] + c.vel[0] * dt * mul, nz = c.pos[2] + c.vel[2] * dt * mul;
      const f = CpuWalk.floorAt(course, nx, nz, c.pos[1]);
      if (f.floor - c.pos[1] > CpuWalk.CLIMB + 0.1 || (f.floor - c.pos[1] > 0.3 && f.kind === OBST.BUMPER)) {
        // 壁：止まる（バンパーなら弾かれる）
        if (f.kind === OBST.BUMPER && T >= (c.bumpCd || 0)) {
          c.bumpCd = T + G2.BUMPER_CD_MS;
          const l = Math.hypot(c.vel[0], c.vel[2]) || 1;
          c.vel = [-c.vel[0] / l * G2.BUMPER_KNOCK * 0.8, 5, -c.vel[2] / l * G2.BUMPER_KNOCK * 0.8]; c.air = true;
          Fx.sound(null, CFG.SFX.bumper, 0.6, 1.4, c.pos, 30);
        } else { c.vel[0] = 0; c.vel[2] = 0; }
      } else if (f.floor - c.pos[1] > 0.3) {
        // 1 段の段差：ぴょんと跳ぶ
        c.vel[1] = B.CPU_JUMP_V; c.air = true;
        c.pos[0] = nx; c.pos[2] = nz; c.pos[1] += 0.05;
      } else if (f.floor < c.pos[1] - 0.6) {
        // 段差を降りる・崖から落ちる
        c.pos[0] = nx; c.pos[2] = nz; c.air = true; c.vel[1] = 0;
      } else {
        c.pos = [nx, f.floor, nz];
      }
      if (!c.air) {
        const lv = CpuWalk.floorAt(course, c.pos[0], c.pos[2], c.pos[1]);
        if (lv.surf === SURF.LAVA && !lv.deck) { respawn(s, c, pl); say(s, c, "bad", 0.5); }
        else if (lv.surf === SURF.JUMP && !lv.deck && T >= c.padCd) {
          const pd = course.pad(lv.i);
          if (pd && pd.v) {
            c.padCd = T + G2.PLAYER_PAD_CD_MS;
            const v = pd.keep ? [0, pd.v[1], 0] : pd.v;
            c.vel = [v[0] * G2.PLAYER_PAD_H, v[1] * G2.PLAYER_PAD_V, v[2] * G2.PLAYER_PAD_H]; c.air = true;
            Fx.burst([c.pos[0], c.pos[1] + 0.3, c.pos[2]], [255, 170, 40], 16, 4);
            Fx.sound(null, CFG.SFX.pad, 0.8, 1, c.pos, 30);
          }
        } else if (lv.surf === SURF.BOOST && !lv.deck && T >= c.boostCd) {
          const pd = course.pad(lv.i);
          if (pd && pd.boost) {
            c.boostCd = T + G2.BOOST_CD_MS;
            const l = Math.hypot(pd.boost[0], pd.boost[1]) || 1;
            c.vel = [c.vel[0] + pd.boost[0] / l * G2.BOOST_PLAYER * 0.8, 2.5, c.vel[2] + pd.boost[1] / l * G2.BOOST_PLAYER * 0.8]; c.air = true;
          }
        } else if (lv.surf === SURF.WARP && !lv.deck && T >= c.warpCd) {
          const pd = course.pad(lv.i);
          if (pd && pd.warp) {
            c.warpCd = T + G2.WARP_CD_MS;
            const ex = course.cellTopCenter(pd.to[0], pd.to[1]);
            Fx.burst([c.pos[0], c.pos[1] + 1, c.pos[2]], [200, 90, 255], 20, 4);
            c.pos = [ex[0], ex[1] + 0.2, ex[2]];
            c.vel = [pd.v[0] * 0.6, Math.max(4, pd.v[1] * 0.7), pd.v[2] * 0.6]; c.air = true;
            Fx.burst([ex[0], ex[1] + 1, ex[2]], [200, 90, 255], 20, 4);
          }
        }
      }
      // 動けているか（引っかかったらジャンプ → それでもダメなら道を作り直す → 最後は救済ワープ）
      if (goal && walking) {
        const d = U.hyp2(goal.p[0] - c.pos[0], goal.p[2] - c.pos[2]);
        if (d < c.bestD - 0.8) { c.bestD = d; c.lastProgress = T; }
        else if (T - c.lastProgress > 2500 && !c.air) {
          if (!c.jumpedAt || T - c.jumpedAt > 2500) { c.vel[1] = B.CPU_JUMP_V; c.air = true; c.jumpedAt = T; }
          if (T - c.lastProgress > 6000) c.field = null;
          if (T - c.lastProgress > 11000 || (c.noPath || 0) > 4) rescue(s, c, pl, goal);
        }
      } else { c.bestD = 1e9; c.lastProgress = T; }
      if (!c.pending) setAnim(c, walking ? "walk" : "idle");
    }
    if (c.pos[1] < CFG.BASE_Y + B.VOID_Y) { respawn(s, c, pl); say(s, c, "bad", 0.4); }
    syncMesh(c);
  }
  // どうしても行けない時：ボールの近くへ（チェックポイント復帰と同じ演出）
  function rescue(s, c, pl, goal) {
    const p = goal.kind === "ball" || goal.kind === "stance" ? pl.ball.pos : goal.p;
    const y = s.course.standY(p[0] + 0.8, p[2], p[1]);
    Fx.burst([c.pos[0], c.pos[1] + 1, c.pos[2]], [200, 200, 255], 14, 3);
    c.pos = [p[0] + 0.8, y, p[2]]; c.vel = [0, 0, 0]; c.air = false; c.field = null; c.noPath = 0;
    c.bestD = 1e9; c.lastProgress = now(); c.box = null; c.hunt = null;
    Fx.burst([c.pos[0], c.pos[1] + 1, c.pos[2]], [200, 200, 255], 14, 3);
  }
  // 距離マップのキャッシュ（同じ目的地は CPU 同士で共有）
  function getField(course, target, from) {
    const cache = course._wf || (course._wf = { keys: [], map: {} });
    const hit = cache.map[target];
    if (hit && (hit.complete || (from >= 0 && hit.dist[from] < 1e9))) return hit;
    const f = CpuWalk.field(course, target, from);
    if (!cache.map[target]) cache.keys.push(target);
    cache.map[target] = f;
    while (cache.keys.length > 12) delete cache.map[cache.keys.shift()];
    return f;
  }

  // ---- ショット：考える → ボールの横に回り込む → 構え → テークバック → 打つ ----
  function planShared(course, pos, wind, caution) {
    const key = Math.round(pos[0] * 4) + "," + Math.round(pos[1] * 4) + "," + Math.round(pos[2] * 4) + "|" + wind[0].toFixed(2) + "," + wind[1].toFixed(2) + "|" + (caution | 0);
    const cache = course._plans || (course._plans = {});
    if (!cache[key]) cache[key] = CpuPlanner.start(course, pos, wind, { caution });
    return cache[key];
  }
  function shotTick(s, c, pl, budget) {
    const T = now();
    if (pl.holed || pl.ball.moving || c.air) { c.job = null; c.pending = null; c.stance = null; return; }
    if (MODES.battle.distPlayerBall(pl) > B.REACH - 0.2 && !c.stance) { c.job = null; c.pending = null; return; }
    if (BItems.blocked(s, pl)) { if (c.pending) { c.pending = null; c.stance = null; setAnim(c, "idle"); } return; }
    if (c.pending) {
      if (c.pending.phase === "walk") {
        // 構える位置に着いたら構え（アドレス）→ テークバック
        if (U.hyp2(c.stance[0] - c.pos[0], c.stance[2] - c.pos[2]) > 0.2 && T < c.pending.walkUntil) return;
        const pd = c.pending;
        const side = [pd.dir[1], -pd.dir[0]];
        face(c, [c.pos[0] + side[0] * 10, c.pos[1] + 1, c.pos[2] + side[1] * 10]);
        if (c.person) {
          Anim.holdClub(c.mesh, pd.club.id);
          c.anim = "swing"; c.swingAnimUntil = T + 4000;
          Anim.address(c.mesh);
        }
        pd.phase = "address";
        pd.at = T + (pd.club.putter ? 500 : 700) * c.lv.think;
        return;
      }
      if (c.pending.phase === "address") {
        if (T < c.pending.at) return;
        c.pending.phase = "top";
        c.pending.at = T + (c.pending.club.putter ? 650 : 900);
        if (c.person) Anim.backswing(c.mesh, c.pending.club.putter, 1);
        return;
      }
      if (T < c.pending.at) return;
      const pd = c.pending;
      c.pending = null; c.stance = null;
      c.anim = "swing"; c.swingAnimUntil = T + 1000;
      if (Core.cpuShoot(s, pl, pd.club, pd.dir, pd.gauge, pd.traj, !pd.mishit, c.lv.disp * c.ro.aim)) {
        c.watch = { rest: pd.rest, from: T, reactAt: T + 500 + 500 * c.lv.react };
        c.waitUntil = c.watch.reactAt;
      }
      return;
    }
    if (!c.job) {
      c.job = planShared(s.course, pl.ball.pos, s.wind, Math.min(3, c.fails | 0));
      c.thinkUntil = T + B.CPU_THINK_MS * c.lv.think * U.rand(0.8, 1.3) * (Core.distToCup(s, pl) < 12 ? 1.2 : 1);
      setAnim(c, "idle");
      face(c, s.course.cupPos());
      return;
    }
    if (!CpuPlanner.step(c.job, budget)) return;
    if (T < c.thinkUntil) return;
    const b = c.job.best;
    c.job = null;
    if (!b) return;
    // ロケットドライバーは長い距離の時に使う
    const rk = pl.items.indexOf("rdriver");
    if (rk >= 0 && !b.club.putter && Core.distToCup(s, pl) > 70) BItems.useSlot(s, pl, rk);
    const lv = c.lv, ro = c.ro;
    const dir = Core.rotate(b.dir, U.randn() * lv.aim * ro.aim * (b.club.putter ? 0.5 : 1));
    const power = U.clamp(b.power * (1 + U.randn() * lv.power * ro.power), 0.03, 1);
    let gauge = Math.pow(power, 1 / (b.club.gaugeCurve || 1));
    // ジャストゾーン（+5%・曲がらない）に入るなら、その分だけ弱めに止める
    const GG = CFG.GAUGE;
    if (!b.club.putter && gauge / GG.JUST_BONUS >= GG.JUST_LO && gauge / GG.JUST_BONUS <= GG.JUST_HI) gauge /= GG.JUST_BONUS;
    const mishit = !b.club.putter && Math.random() < lv.mishit;
    // ボールの横（打つ方向に対して左側）に回り込んで構える
    const bp = pl.ball.pos;
    const side = [dir[1], -dir[0]];
    const stx = bp[0] - side[0] * 0.9 - dir[0] * 0.15, stz = bp[2] - side[1] * 0.9 - dir[1] * 0.15;
    if (s.course.idx(stx, stz) >= 0) c.stance = [stx, s.course.standY(stx, stz, bp[1]), stz];
    else c.stance = [c.pos[0], c.pos[1], c.pos[2]];
    c.pending = { phase: "walk", walkUntil: now() + 1500, club: b.club, dir, gauge, traj: b.traj || 0, mishit, rest: b.pred ? b.pred.rest : null };
  }

  // ---- アイテム・クラブ殴り・ダイブで回避・地雷の解除 ----
  const RANGE = { rocket: 55, pistol: 40, egun: 30, freeze: 14, tornado: 14, airhorn: 7, laser: 90 };
  function enemiesNear(s, c, pl) {
    const out = [];
    for (const p of s.order) {
      if (p === pl.pid || !s.P[p] || s.P[p].holed) continue;
      const q = A.quiet("getPosition", p);
      if (!q) continue;
      out.push({ pid: p, q, d: Math.hypot(q[0] - c.pos[0], q[1] - c.pos[1], q[2] - c.pos[2]), rank: MODES.battle.rankRatio(s, p) });
    }
    out.sort((a, b) => a.d - b.d);
    return out;
  }
  function itemTick(s, c, pl) {
    const T = now();
    if (pl.holed) return;
    // 飛んでくる弾をダイブで避ける
    for (const pr of BItems.projs(s)) {
      if (pr.owner === pl.pid || pr["seen_" + c.id]) continue;
      const dx = c.pos[0] - pr.pos[0], dy = c.pos[1] + 1 - pr.pos[1], dz = c.pos[2] - pr.pos[2];
      const d = Math.hypot(dx, dy, dz);
      if (d > 9 || pr.vel[0] * dx + pr.vel[1] * dy + pr.vel[2] * dz <= 0) continue;
      pr["seen_" + c.id] = true;
      if (Math.random() < c.lv.dodge && !c.air) {
        const l = Math.hypot(pr.vel[0], pr.vel[2]) || 1;
        const sgn = Math.random() < 0.5 ? 1 : -1;
        c.facing = [-pr.vel[2] / l * sgn, 0, pr.vel[0] / l * sgn];
        if (BItems.dive(s, pl)) { c.pending = null; c.stance = null; }
      }
    }
    // 地雷：近づいたらしゃがんで解除（強いほど気づく）
    c.crouch = false;
    for (const m of BItems.mines(s)) {
      if (m.owner === pl.pid || T < m.armAt) continue;
      const d = U.hyp2(m.pos[0] - c.pos[0], m.pos[2] - c.pos[2]);
      if (d > 3.2) continue;
      if (m["seen_" + c.id] === undefined) m["seen_" + c.id] = Math.random() < c.lv.mine;
      if (m["seen_" + c.id]) c.crouch = true;
    }
    // 殴られた・スタンした
    const st = pl.fx.stunUntil || 0;
    if (st > T && st !== c.lastStun) {
      c.lastStun = st; say(s, c, "hit", 0.45);
      if (c.pending) { c.pending = null; c.stance = null; }
    }
    if (T < c.nextItemAt) return;
    c.nextItemAt = T + U.rand(900, 2400) * c.lv.react;
    const ens = enemiesNear(s, c, pl);
    const near = ens[0] || null, nd = near ? near.d : 1e9;
    const eager = c.lv.item * c.ro.item;
    // アイテム（リーダーや近い相手を狙う）
    for (let k = 0; k < BItems.NSLOT; k++) {
      const id = pl.items[k];
      if (!id || Math.random() > Math.min(1, eager)) continue;
      let use = false;
      if (RANGE[id]) {
        const tgt = ens.filter((e) => e.d <= RANGE[id]).sort((a, b) => (a.rank - b.rank) * 6 + (a.d - b.d) * 0.1)[0];
        if (tgt) { face(c, tgt.q); use = true; }
      }
      else if (id === "coffee" || id === "cart") use = MODES.battle.distPlayerBall(pl) > 14 && !pl.ball.moving;
      else if (id === "boots") use = MODES.battle.distPlayerBall(pl) > 22 && !pl.ball.moving;
      else if (id === "ghost" || id === "shield") use = !!near && nd < 10;
      else if (id === "magnet") use = Core.distToCup(s, pl) < 25 && Core.distToCup(s, pl) > 2;
      else if (id === "mine") use = !!near && nd < 20 && nd > 3;
      else if (id === "wall") use = !!near && nd < 10;
      else if (id === "swap") use = MODES.battle.rankRatio(s, pl.pid) > 0.5;
      if (use && BItems.useSlot(s, pl, k)) { say(s, c, "item", 0.35); break; }
    }
    // 近くの相手をクラブで殴る / 乱暴なキャラは殴りに行く
    const aggro = c.lv.punch * c.ro.punch;
    if (near && nd < 1.7 && T >= c.swingAt && Math.random() < Math.min(0.95, aggro) && !c.pending) {
      c.swingAt = T + B.CLUB_CD_MS * (2.2 - Math.min(1.2, aggro));
      face(c, near.q);
      if (c.person) { Anim.holdClub(c.mesh, "iron"); Anim.smash(c.mesh); c.anim = "swing"; c.swingAnimUntil = now() + 450; }
      if (MODES.battle.clubHit(s, pl.pid, near.pid)) say(s, c, "attack", 0.35);
      c.hunt = null;
    } else if (near && nd < 7 && aggro > 0.8 && !c.hunt && !c.pending && T >= (c.huntCd || 0) && pl.ball.moving === false && Math.random() < 0.25) {
      c.hunt = { pid: near.pid, until: T + 3000 };
      c.huntCd = T + 14000;
    }
  }

  // 打った球の行方を目で追う
  function watchTick(s, c, pl) {
    if (!pl.ball.moving || c.air) return;
    const b = pl.ball.pos;
    if (now() < c.waitUntil) face(c, [b[0], b[1] - 1, b[2]]);
  }

  // 自分のショットの結果
  function onShotEnd(s, pl, kind) {
    const c = bots[pl.pid];
    if (!c) return;
    c.watch = null;
    if (kind === "cup") {
      say(s, c, "cup", s.data.finished === 1 ? 0.9 : 0.5);
      setAnim(c, "idle");
    } else if (kind === "penalty" || kind === "penalty-pending") {
      // 池・OB・溶岩が続いたら次は慎重に（planShared の caution）。1 打で 2 回来ても 1 回と数える
      if (c.failShot !== pl.strokes) { c.failShot = pl.strokes; c.fails = (c.fails | 0) + 1; }
      say(s, c, "bad", 0.5);
    }
    if (kind === "stop" || kind === "cup" || kind === "giveup") c.fails = 0;
    else if (kind === "stop" && Core.distToCup(s, pl) < 5 && pl.lastShot && !pl.lastShot.club.putter) say(s, c, "nice", 0.6);
  }

  function tick(s, ms) {
    const dt = Math.min(0.1, ms / 1000);
    const list = s.order.filter((p) => bots[p] && s.P[p]);
    const thinking = list.filter((p) => bots[p].job && !bots[p].job.done).length || 1;
    const per = Math.max(12, Math.floor(B.CPU_EVAL_PER_TICK / thinking));
    for (const pid of list) {
      const c = bots[pid];
      const pl = s.P[pid];
      guard("cpu", () => {
        move(s, c, pl, dt);
        shotTick(s, c, pl, per);
        watchTick(s, c, pl);
        itemTick(s, c, pl);
      });
    }
  }

  // 人間が CPU のメッシュを殴った
  function onMeshHit(attacker, eId) {
    const id = isCpuMesh(eId);
    if (!id) return false;
    const s = Core.sessionOf(attacker);
    if (!s || !s.P[id] || s.mode !== "battle") return false;
    MODES.battle.clubHit(s, attacker, id);
    return true;
  }

  return { create, onHoleBuilt, onPlay, onShotEnd, tick, endSession, onMeshHit, isCpuMesh, meshOf, bots, levelOf };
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
    battle: { entrants: [], countdownEnd: 0, stage: CFG.BATTLE.DEFAULT_STAGE, cpu: CFG.BATTLE.CPU_DEFAULT, cpuLevel: CFG.BATTLE.CPU_LEVEL_DEFAULT },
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
  // バトル待機部屋の CPU 設定パッド：CPU −1 / CPU +1 / 強さ切替
  const CPU_PADS = [
    { id: "minus", dx: -3, dz: -2, blocks: ["Light Blue Concrete", "Blue Concrete"], label: "🤖 CPU −1" },
    { id: "plus", dx: 3, dz: -2, blocks: ["Orange Concrete", "Yellow Concrete"], label: "🤖 CPU ＋1" },
    { id: "level", dx: 3, dz: 1, blocks: ["Purple Concrete", "Magenta Concrete"], label: "🤖 CPU の強さ" },
  ];
  function cpuPadPos(p) { const c = RC("battle"); return [c[0] + p.dx, c[1], c[2] + p.dz]; }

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
      for (const cp of CPU_PADS) {
        const p = cpuPadPos(cp);
        set(p[0], y, p[2], pickValid(cp.blocks));
        label([p[0] + 0.5, y + 1.8, p[2] + 0.5], cp.label);
      }
      const sk0 = skip;
      skip = (dx, dz) => sk0(dx, dz) || (Math.abs(Math.abs(dx) - 6) <= 1 && dz >= -4 && dz <= 4) || (Math.abs(Math.abs(dx) - 3) <= 1 && dz >= -3 && dz <= 2);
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
    if (mode === "battle") {
      UI.msg(pid, "ステージ選択: !stage 1〜" + BattleCourses.count() + "（現在 STAGE " + rooms.battle.stage + "「" + BattleCourses.stage(rooms.battle.stage).name + "」）", "#ffaa88");
      UI.msg(pid, "🤖 " + cpuText() + "。CPU パッド（−1 / ＋1 / 強さ）か !cpu 0〜" + CFG.BATTLE.CPU_MAX + " / !cpu easy|normal|hard|mix で変更", "#c8b4ff");
    }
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
        Core.start(mode, list, mode === "battle" ? { stage: room.stage, cpu: room.cpu, cpuLevel: room.cpuLevel } : {});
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
      for (const cp of CPU_PADS) {
        const p = cpuPadPos(cp);
        if (Math.floor(x) !== p[0] || Math.floor(z) !== p[2] || Math.abs(y - p[1]) > 1) continue;
        const r = rooms.battle;
        if (cp.id === "minus") setCpu(pid, r.cpu - 1);
        else if (cp.id === "plus") setCpu(pid, r.cpu + 1);
        else { const o = CFG.BATTLE.CPU_LEVEL_ORDER; setCpuLevel(pid, o[(o.indexOf(r.cpuLevel) + 1) % o.length]); }
        Fx.sound(pid, CFG.SFX.turn, 0.7, 1.4);
        return;
      }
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

  // CPU の人数（0〜CPU_MAX。人間と合わせて MAX_PLAYERS 人まで。足りない分は開始時に減らす）
  function cpuLevelName(k) { return k === "mix" ? "ミックス" : (CFG.BATTLE.CPU_LEVELS[k] || CFG.BATTLE.CPU_LEVELS.normal).name; }
  function cpuText() { const r = rooms.battle; return r.cpu ? "CPU " + r.cpu + " 体（" + cpuLevelName(r.cpuLevel) + "）" : "CPU なし"; }
  function setCpu(pid, n) {
    const k = parseInt(n, 10);
    if (!(k >= 0)) { UI.msg(pid, "!cpu 0〜" + CFG.BATTLE.CPU_MAX + " で CPU の人数を指定（!cpu easy / normal / hard / mix で強さ）", "#ff9999"); return; }
    rooms.battle.cpu = Math.min(CFG.BATTLE.CPU_MAX, k);
    UI.broadcastIn(roomPlayers("battle").concat(where[pid] === "battle" ? [] : [pid]), "🤖 " + cpuText() + " で対戦します", "#c8b4ff");
  }
  function setCpuLevel(pid, key) {
    const k = String(key || "").toLowerCase();
    const alias = { "よわい": "easy", "ふつう": "normal", "つよい": "hard", "ミックス": "mix", e: "easy", n: "normal", h: "hard", m: "mix" };
    const lv = alias[k] || k;
    if (CFG.BATTLE.CPU_LEVEL_ORDER.indexOf(lv) < 0) { UI.msg(pid, "CPU の強さ: easy / normal / hard / mix", "#ff9999"); return; }
    rooms.battle.cpuLevel = lv;
    if (!rooms.battle.cpu) rooms.battle.cpu = 1;
    UI.broadcastIn(roomPlayers("battle").concat(where[pid] === "battle" ? [] : [pid]), "🤖 CPU の強さ：" + cpuLevelName(lv) + "（" + cpuText() + "）", "#c8b4ff");
  }
  // !cpu 3 / !cpu hard / !cpu 3 hard
  function cpuCommand(pid, args) {
    if (!args.length) { UI.msg(pid, "🤖 現在：" + cpuText() + "。!cpu 0〜" + CFG.BATTLE.CPU_MAX + "（人数）/ !cpu easy|normal|hard|mix（強さ）", "#c8b4ff"); return; }
    for (const a of args) { if (/^\d+$/.test(a)) setCpu(pid, a); else setCpuLevel(pid, a); }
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
      const e = BuilderStatic.extent();
      if (x >= a.x + e.x0 - 2 && x <= a.x + e.x1 + 2 && z >= a.z + e.z0 - 2 && z <= a.z + e.z1 + 2 &&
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
    return { where: w, room: r, built: !!built[w], stage: rooms.battle.stage, cpu: cpuText() };
  }

  return {
    tick, rescue, onJoin, onLeave, onAltAction, onStandStart, entry, goRoom, sendHome, sendToRoom, setStage, setCpu, setCpuLevel, cpuCommand,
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

  function gauge(pid, value, rising, club, estY, pinVal) {
    const G = CFG.GAUGE;
    const N = G.BAR_SEGMENTS;
    const filled = Math.round(value * N);
    const pinK = pinVal === null || pinVal === undefined ? -1 : Math.min(N - 1, Math.max(0, Math.round(pinVal * N) - 1));
    const j0 = club.putter ? -1 : Math.floor(G.JUST_LO * N), j1 = club.putter ? -2 : Math.ceil(G.JUST_HI * N) - 1;
    const segs = [];
    let cur = null;
    for (let k = 0; k < N; k++) {
      const isJust = k >= j0 && k <= j1;
      let color, ch;
      if (k === pinK) {
        ch = "⛳";
        color = "#55ddff";
      } else if (k < filled) {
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
    const tail = st("  " + (rising ? "▲" : "▼") + " " + pct + "%  ~" + estY + "y" + (inJust ? "  JUST!" : "") + (pinK >= 0 ? "  ⛳=カップまで" : "") + "  ← もう一度押して打つ", inJust ? "#ffd84a" : "#ffffff");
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
      const end = sh.pred && sh.pred.end !== "stop" ? (sh.pred.end === "water" ? " ⚠ハザード" : sh.pred.end === "ob" ? " ⚠OB" : " ⛳カップ!") : "";
      const tj = sh.club.putter ? "" : "［" + Core.trajOf(pl).name + "］";
      const cup = s.course.cupPos();
      const pin = U.yards(U.hyp2(cup[0] - pl.ball.pos[0], cup[2] - pl.ball.pos[2]));
      const w = windText(s, pl.ball.pos, cup);
      setLower(pid, [st("① 方向指定  " + sh.club.name + tj + "  ", "#ffffff"), st("ピンまで " + pin + "y  ", "#55ddff"),
        st("落下 " + carry + "y → 停止 " + rest + "y" + end, end ? "#ff9966" : "#ffd84a"), st("  風 " + w.arrow + " " + w.text, "#aaddff"),
        st("   ←/→ 調整・1〜4 クラブ・T 弾道・M 視点・もう一度押してパワーへ・X やめる", "#cccccc")], "aim" + carry + "/" + rest + end + sh.club.id + tj + pin + w.arrow);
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

  // ---------------- ミニマップ（右 HUD。■ の色で地面、カップ・自分・ボール・ライバルを重ねる） ----------------
  const MM_COL = {
    0: "#1b1d2a", 1: "#2e7d32", 2: "#66bb6a", 3: "#b2ff59", 4: "#e6d690", 5: "#4fc3f7", 6: "#4a4a4a",
    7: "#9ccc65", 8: "#b3e5fc", 9: "#ff80ab", 10: "#ff7043", 11: "#ffee58", 12: "#ce93d8",
  };
  function minimapBase(s) {
    if (s._mm && s._mm.course === s.course) return s._mm;
    const c = s.course, g = c.grid, M = CFG.MINIMAP;
    const scale = Math.max(g.W / M.W, g.L / M.H);
    const cols = Math.max(1, Math.ceil(g.W / scale)), rows = Math.max(1, Math.ceil(g.L / scale));
    const cells = [];
    for (let r = 0; r < rows; r++) {
      const row = [];
      for (let q = 0; q < cols; q++) {
        // ブロックの中を 3x3 で見て、一番多い地面（橋があれば橋）
        const cnt = {};
        let best = 0, bestK = "0";
        for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
          const x = Math.min(g.W - 1, Math.floor((q + (a + 0.5) / 3) * scale));
          const z = Math.min(g.L - 1, Math.floor((rows - 1 - r + (b + 0.5) / 3) * scale));
          const i = z * g.W + x;
          const k = g.s[i] === SURF.VOID && g.deckH[i] !== NO_DECK ? "deck" : String(g.s[i]);
          cnt[k] = (cnt[k] || 0) + 1;
          if (cnt[k] > best) { best = cnt[k]; bestK = k; }
        }
        row.push(bestK === "deck" ? "#a1887f" : MM_COL[bestK] || "#2e7d32");
      }
      cells.push(row);
    }
    s._mm = { course: c, scale, cols, rows, cells };
    return s._mm;
  }
  function minimap(s, pid) {
    const mm = minimapBase(s), c = s.course;
    const at = (p) => {
      const q = Math.floor((p[0] - c.ox) / mm.scale), r = mm.rows - 1 - Math.floor((p[2] - c.oz) / mm.scale);
      return q >= 0 && r >= 0 && q < mm.cols && r < mm.rows ? r * mm.cols + q : -1;
    };
    const over = {};
    for (const p of s.order) {
      const q = s.P[p];
      if (!q || q.holed) continue;
      if (p !== pid) { const k = at(q.ball.pos); if (k >= 0) over[k] = "#ff6ec7"; }
    }
    const me = s.P[pid];
    if (me && !me.holed) { const k = at(me.ball.pos); if (k >= 0) over[k] = "#ffff00"; }
    const pp = A.quiet("getPosition", pid);
    if (pp) { const k = at(pp); if (k >= 0) over[k] = "#00e5ff"; }
    const kc = at(c.cupPos()); if (kc >= 0) over[kc] = "#ff1744";
    const out = [];
    let cur = null;
    for (let r = 0; r < mm.rows; r++) {
      for (let q = 0; q < mm.cols; q++) {
        const k = r * mm.cols + q;
        const color = over[k] || mm.cells[r][q];
        if (cur && cur.style.color === color) cur.str += "■";
        else { cur = st("■", color); out.push(cur); }
      }
      if (cur) cur.str += "\n"; else out.push(st("\n", "#ffffff"));
    }
    out.push(st("■", "#ff1744"), st("カップ ", "#aaaaaa"), st("■", "#ffff00"), st("ボール ", "#aaaaaa"), st("■", "#00e5ff"), st("自分", "#aaaaaa"));
    if (s.order.length > 1) out.push(st(" ■", "#ff6ec7"), st("他", "#aaaaaa"));
    out.push(st("\n", "#ffffff"));
    return out;
  }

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
      out.push(st((s.data.overtime ? "⏰ OVERTIME " : "⏱ 残り ") + Math.floor(sec / 60) + ":" + (sec % 60 < 10 ? "0" : "") + (sec % 60) + "\n", sec <= 10 || s.data.overtime ? "#ff6644" : "#ffcc66"));
    }
    if (CFG.MINIMAP.ON && s.course && (s.phase === "play" || s.phase === "intro")) { out.push(SEP()); for (const x of minimap(s, pid)) out.push(x); }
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
        if (!club || !club.putter) line(out, "弾道   ", Core.trajOf(pl).name + "（T で切替）", "#cceeff");
        if (s.mode === "battle" && s.data.cps && s.data.cps.length) {
          let n = 0; for (const k in (pl.cpPassed || {})) n++;
          line(out, "CP     ", n + "/" + s.data.cps.length + (pl.cpLast >= 0 ? "（復帰: CP" + (pl.cpLast + 1) + "）" : ""), "#88ff99");
        }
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
        out.push(st("🤖 " + inf.cpu + "\n", "#c8b4ff"));
        out.push(st("!cpu 0〜" + CFG.BATTLE.CPU_MAX + " / !cpu easy|normal|hard|mix\n", "#aaaaaa"));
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
    out.push(st("ショット: 右クリック×3\n①方向（マップ）②パワー開始③決定\n←/→: 方向調整  X: キャンセル\nT: 弾道切替  V: ダイブ（バトル）\n", "#dddddd"));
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
      "・T キーで弾道切替（標準 / 高弾道＝障害物越え / 低弾道＝転がし）",
      "・バトル：打順なしの乱戦。自分のボールまで走って打つ（2.5 ブロック以内）。紫のスーツケースでアイテム（最大 3 個・6〜8 番を選んで右クリック、Q で捨てる）",
      "   クラブで相手を殴るとスタン＋自分がスピード UP / V でダイブ（飛び道具を避ける・ぶつかった相手のアイテムを奪う）",
      "   赤いチェックポイントを通ると緑に。池・溶岩・奈落に落ちたら最後のチェックポイントから復帰",
      "   ポイント = 着順 + 打数ボーナス + KO（スタンさせた数）。1 着が出たらオーバータイム",
      "   CPU：待機部屋の CPU パッドか !cpu 0〜" + CFG.BATTLE.CPU_MAX + "（人数）/ !cpu easy|normal|hard|mix（強さ）。キャラごとに性格が違う",
      "・地形：オレンジ＝ジャンプ台 / 水色＝氷床（よく滑る）/ ピンク＝バンパー（強く跳ね返る）/ 溶岩＝1 打罰",
      "   黄色の矢印＝ダッシュパネル（転がる球と人を加速）/ 紫の渦＝ワープ（球も人も出口へ）",
      "・コマンド: !home !golf !score !battle !join !start !stage N !cpu N !retry !restart !score !quit",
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
      const e = BuilderStatic.extent();
      out.push([[a.x + e.x0 - 4, BuilderStatic.floorY() - 4, a.z + e.z0 - 4], [a.x + e.x1 + 4, BuilderStatic.clearTop() + 45, a.z + e.z1 + 4]]);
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
    { id: "traj", icon: "arrows-up-down", keycode: "KeyT", description: "弾道切替（標準 / 高弾道 / 低弾道）" },
    { id: "dive", icon: "person-running", keycode: "KeyV", description: "バトル：ダイブ（回避・アイテム奪取）" },
    { id: "aim_view", icon: "map", keycode: "KeyM", description: "構えの視点切替（ボールの後ろ / マップ）" },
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
      case "!cpu": Hub.cpuCommand(pid, parts.slice(1)); return false;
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

// クラブは捨てられない。バトルのアイテム（6〜8 番）は Q で「捨てる」（地面には落とさない）
onPlayerDropItem = (playerId, x, y, z, itemName, itemAmount, fromIdx) => {
  let r = "preventDrop";
  guard("onPlayerDropItem", () => {
    const s = Core.sessionOf(playerId);
    if (s && s.rules.onDrop && s.P[playerId] && s.rules.onDrop(s, s.P[playerId], fromIdx)) r = "allowButNoDroppedItemCreated";
  });
  return r;
};

// バトル中のクラブ殴り：ダメージの代わりにスタン＋スピードブースト。それ以外の PvP ダメージは無効
onPlayerDamagingOtherPlayer = (attackingPlayer, damagedPlayer) => {
  guard("onPlayerDamagingOtherPlayer", () => {
    const s = Core.sessionOf(attackingPlayer);
    if (s && s.mode === "battle" && Core.sessionOf(damagedPlayer) === s && s.rules.clubHit) s.rules.clubHit(s, attackingPlayer, damagedPlayer);
  });
  return "preventDamage";
};
// CPU ライバル（メッシュ）を殴った
onPlayerDamagingMeshEntity = (playerId, damagedId) => {
  guard("onPlayerDamagingMeshEntity", () => { Cpu.onMeshHit(playerId, damagedId); });
};
// ゲーム中は倒れない
onAttemptKillPlayer = (killedPlayer) => {
  let r;
  guard("onAttemptKillPlayer", () => { if (Core.sessionOf(killedPlayer) || Hub.known(killedPlayer)) r = "preventDeath"; });
  return r;
};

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
//    items : [[x, z], ...]  アイテムボックスの位置（3〜6 個。void / 水の上は自動で除外。橋の上は OK）
//    cps   : [[x, z], ...]  チェックポイント（ティー側から順番に）
//    route : "安全：… ／ 近道：…"  ホール開始時に表示する攻略ルート
//    地形ギミック（heights / ice / jump / lava / void / bumpers / decks / movers）は 02_course_gen.js 先頭を参照
//  ステージ定義： { no, id, name, theme(表示名), themeId, planned(ホール数), holes:[設計図...] }
//  build.js が全ホールを CPU に回らせてクリアできるか検査する。
// =====================================================================

const BattleCourses = (() => {
  let cache = null;
  function list() {
    if (cache) return cache;
    const raw = [STAGE_MEADOW, STAGE_DESERT, STAGE_ICE, STAGE_LAVA, STAGE_SKY, STAGE_NEON];
    cache = raw.map((st, k) => {
      const holes = st.holes.map((h, i) => Object.assign({ theme: st.themeId, id: "B" + (k + 1) + "-" + (i + 1), teeHalfW: CFG.BATTLE.TEE_HALF_W, auto: CFG.AUTO_DECOR.ON }, h));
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
// courses_battle/01_meadow.js  ―  STAGE 1「グリーンパーク」
//   緑の公園。地形ギミックの入門編：小川と橋・大池・大きな高低差・並木の S 字・風車・螺旋の高台。
//   どのホールも 2〜3 つの「見せ場」が続く長いコース。各ホールに安全ルートとハイリスクな近道（route）がある。
// =====================================================================

const STAGE_MEADOW = {
  id: "meadow", name: "グリーンパーク", theme: "草原", themeId: "meadow", planned: 5,
  holes: [
    // 1-1 二つの小川を越える一直線 ＋ グリーン手前の風車
    {
      name: "二つの小川と風車の丘", par: 4,
      desc: "一直線のロング。小川を 2 本越え、最後はグリーン手前で回る風車の羽根をかわす",
      route: "安全：小川の手前に刻んでアーチ橋を渡る ／ 近道：ドライバーで小川を一気に越え、風車の羽根の隙間を抜ける",
      size: [64, 252], wind: [0, 4], tee: [32, 6], cup: [32, 234],
      hills: [
        { x: 8, z: 40, r: 10, h: 2 }, { x: 56, z: 44, r: 10, h: 2 }, { x: 10, z: 118, r: 9, h: 2 }, { x: 54, z: 122, r: 9, h: 2 },
        { x: 32, z: 198, rx: 22, rz: 10, h: 2 },
      ],
      paint: [
        { s: "fairway", path: [[32, 10], [32, 226]], w: 18 },
        { s: "water", rect: [5, 78, 58, 84] },
        { s: "water", rect: [5, 158, 58, 163] },
        { s: "green", circle: [32, 233, 8] },
        { s: "bunker", circle: [22, 224, 3] }, { s: "bunker", circle: [42, 240, 3] },
        { s: "bunker", circle: [38, 64, 3] }, { s: "bunker", circle: [24, 140, 3] }, { s: "bunker", circle: [42, 176, 2.5] },
      ],
      decks: [
        // アーチ橋：両側から坂で上がって小川の上は 3 段の高さ
        { rect: [28, 68, 35, 72], ramp: [0, 3], path: [[32, 68], [32, 73]], s: "bridge" },
        { rect: [28, 73, 35, 89], top: 3, s: "bridge" },
        { rect: [28, 90, 35, 94], ramp: [3, 0], path: [[32, 90], [32, 95]], s: "bridge" },
        // 2 本目の小川：左右の細い板橋
        { rect: [9, 156, 12, 165], top: 0, s: "bridge" },
        { rect: [51, 156, 54, 165], top: 0, s: "bridge" },
      ],
      movers: [{ spin: [32, 204], len: 6, arms: 4, h: 2, period: 6200 }],
      trees: [[6, 24], [58, 26], [6, 60], [58, 62], [6, 100], [58, 102], [6, 136], [58, 138], [6, 180], [58, 184], [8, 214], [56, 216]],
      items: [[30, 78], [34, 86], [32, 40], [16, 118], [48, 118], [10, 168], [54, 168]],
      cps: [[32, 62], [32, 112], [32, 180]],
    },
    // 1-2 大池を左右どちらから回るか
    {
      name: "大池越えと左右分岐", par: 5,
      desc: "中央は細長い大池。広くて遠い左ルート、狭くて近い右ルート、小島を飛び石にする池越え",
      route: "安全：広い左フェアウェイを回る ／ 近道：池の小島を 2 つ経由して一直線（右の細道はアイテム多め）",
      size: [82, 302], wind: [1, 5], tee: [41, 6], cup: [41, 284],
      hills: [{ x: 41, z: 34, r: 12, h: 2 }, { x: 70, z: 262, r: 10, h: 2 }, { x: 10, z: 262, r: 10, h: 2 }],
      paint: [
        { s: "fairway", path: [[41, 10], [41, 72]], w: 16 },
        { s: "fairway", path: [[41, 70], [16, 106], [12, 190], [30, 250], [41, 276]], w: 14 },
        { s: "fairway", path: [[41, 70], [66, 108], [68, 188], [52, 250], [41, 276]], w: 7 },
        { s: "water", ellipse: [41, 162, 21, 62] },
        { s: "fairway", circle: [41, 128, 4.5] },
        { s: "fairway", circle: [41, 190, 4.5] },
        { s: "green", circle: [41, 283, 8] },
        { s: "bunker", circle: [62, 92, 2.5] }, { s: "bunker", circle: [70, 150, 2.5] }, { s: "bunker", circle: [14, 150, 3] },
        { s: "bunker", circle: [30, 276, 3] }, { s: "bunker", circle: [52, 290, 3] }, { s: "bunker", circle: [41, 240, 3] },
      ],
      trees: [[74, 40], [58, 132], [76, 132], [58, 196], [76, 200], [4, 90], [4, 170], [26, 40], [4, 230], [78, 236]],
      items: [[41, 128], [41, 190], [66, 120], [68, 176], [14, 110], [12, 200], [41, 60]],
      cps: [[41, 56], [12, 160], [70, 160], [41, 252]],
    },
    // 1-3 高さ 14 段の丘からの打ち下ろし → 谷の池 → 小高いグリーン
    {
      name: "巨大丘陵の超打ち下ろし", par: 4,
      desc: "高さ 14 段の丘の上から谷底へ打ち下ろし、池を越えて小高い丘のグリーンへ",
      route: "安全：左のつづら坂をボールと一緒に下る ／ 近道：崖の上から谷底まで直接キャリー（池の手前で止めないと水没）",
      size: [74, 262], wind: [1, 5], tee: [37, 8], cup: [42, 244],
      heights: [
        { set: 14, rect: [0, 0, 73, 56] },
        { ramp: [14, 9], path: [[10, 56], [10, 80]], w: 9 },
        { ramp: [9, 4], path: [[10, 80], [28, 96]], w: 9 },
        { ramp: [4, 0], path: [[28, 96], [28, 114]], w: 9 },
        { add: 1, circle: [62, 140, 9] },
        { ramp: [0, 4], path: [[42, 196], [42, 226]], w: 26 },
        { set: 4, circle: [42, 244, 14] },
      ],
      paint: [
        { s: "fairway", rect: [20, 4, 54, 54] },
        { s: "fairway", path: [[10, 56], [10, 80], [28, 96], [28, 114]], w: 7 },
        { s: "fairway", path: [[36, 106], [42, 236]], w: 18 },
        { s: "water", ellipse: [40, 178, 15, 5] },
        { s: "water", circle: [62, 116, 5] },
        { s: "green", circle: [42, 243, 8] },
        { s: "bunker", circle: [32, 250, 3] }, { s: "bunker", circle: [54, 238, 3] },
        { s: "bunker", circle: [52, 120, 3.5] }, { s: "bunker", circle: [30, 214, 3] },
      ],
      trees: [[4, 20], [68, 22], [62, 68], [54, 82], [66, 94], [8, 130], [68, 160], [10, 196], [66, 206], [8, 236], [70, 250]],
      items: [[37, 30], [10, 70], [24, 94], [40, 128], [56, 140], [42, 200]],
      cps: [[12, 66], [30, 112], [42, 196]],
    },
    // 1-4 並木の S 字 ＋ 追い風のダッシュパネル
    {
      name: "S字ドッグレッグ並木道", par: 5,
      desc: "右・左・右と大きく曲がる S 字の並木道。最後の直線には追い風のダッシュパネル",
      route: "安全：S 字に沿って刻む ／ 近道：並木の上を越えて角を切る（ダッシュパネルに乗せると一気にグリーンまで転がる）",
      size: [88, 312], wind: [1, 5], tee: [20, 6], cup: [32, 294],
      hills: [{ x: 60, z: 30, r: 14, h: 3 }, { x: 22, z: 124, r: 14, h: 3 }, { x: 66, z: 200, r: 12, h: 3 }, { x: 70, z: 284, r: 10, h: 2 }],
      paint: [
        { s: "fairway", path: [[20, 10], [20, 60], [66, 96], [66, 150], [22, 186], [22, 228], [32, 286]], w: 13 },
        { s: "green", circle: [32, 293, 8] },
        { s: "bunker", circle: [32, 64, 3.5] }, { s: "bunker", circle: [56, 156, 3.5] },
        { s: "bunker", circle: [42, 288, 3] }, { s: "bunker", circle: [22, 298, 3] }, { s: "bunker", circle: [12, 214, 3] },
        { s: "water", ellipse: [44, 124, 6, 12] },
        { s: "water", ellipse: [46, 222, 7, 14] },
        { s: "boost", rect: [20, 236, 24, 252], v: [1.5, 17] },
      ],
      trees: [
        // 1 つ目の角（右折）の並木
        [34, 42, 5], [38, 46, 5], [42, 50, 5], [46, 54, 5], [50, 58, 5], [54, 62, 5],
        // 2 つ目の角（左折）の並木
        [50, 160, 5], [46, 164, 5], [42, 168, 5], [38, 172, 5], [34, 176, 5], [30, 180, 5],
        [6, 92], [82, 108], [8, 150], [80, 180], [6, 260], [60, 262],
      ],
      items: [[20, 40], [44, 80], [66, 120], [44, 168], [22, 200], [66, 104], [22, 244]],
      cps: [[40, 78], [66, 136], [24, 196], [24, 256]],
    },
    // 1-5 起伏の草原 → 小川 → 螺旋の高台グリーン
    {
      name: "螺旋の高台グリーン決戦", par: 4,
      desc: "起伏の草原と小川を越え、最後は高さ 12 段の円柱の頂上グリーン。螺旋の坂をぐるっと登れ",
      route: "安全：螺旋の坂道を転がしながら登る ／ 近道：高弾道で崖の上のグリーンへ直接乗せる（ジャンプ台で人も急上昇）",
      size: [90, 224], wind: [1, 6], tee: [45, 6], cup: [45, 184],
      hills: [{ x: 30, z: 40, r: 9, h: 2 }, { x: 60, z: 56, r: 9, h: 2 }, { x: 40, z: 110, r: 10, h: 2 }, { x: 64, z: 128, r: 8, h: 2 }],
      heights: [
        { set: 12, circle: [45, 184, 11] },
        { ramp: [0, 4], path: [[45, 158], [63, 166], [66, 184]], w: 7 },
        { ramp: [4, 8], path: [[66, 184], [60, 200], [45, 205]], w: 7 },
        { ramp: [8, 12], path: [[45, 205], [28, 198], [26, 184], [33, 180]], w: 7 },
      ],
      paint: [
        { s: "fairway", path: [[45, 10], [45, 156]], w: 20 },
        { s: "water", rect: [4, 80, 85, 85] },
        { s: "fairway", path: [[45, 158], [63, 166], [66, 184], [60, 200], [45, 205], [28, 198], [26, 184], [33, 180]], w: 6 },
        { s: "rough", circle: [45, 184, 11] },
        { s: "green", circle: [45, 184, 8] },
        { s: "bunker", circle: [30, 60, 3.5] }, { s: "bunker", circle: [60, 130, 3.5] }, { s: "bunker", circle: [34, 140, 3] },
        { s: "jump", rect: [41, 162, 44, 164], v: [0, 19, 8] },
      ],
      decks: [
        { rect: [20, 78, 25, 87], top: 0, s: "bridge" },
        { rect: [43, 78, 48, 87], top: 0, s: "bridge" },
        { rect: [65, 78, 70, 87], top: 0, s: "bridge" },
      ],
      trees: [[8, 30], [82, 30], [10, 110], [80, 110], [12, 160], [80, 150], [12, 210], [78, 212]],
      items: [[45, 40], [22, 82], [68, 82], [64, 172], [52, 205], [27, 190], [36, 160]],
      cps: [[45, 70], [45, 120], [64, 190]],
    },
  ],
};

// ----- courses_battle/02_desert.js ---------------------------------
// =====================================================================
// courses_battle/02_desert.js  ―  STAGE 2「デザートキャニオン」
//   砂の海・大峡谷・ピラミッド（秘密のワープ抜け穴）・オアシス・断崖の一本道（転がる岩）。
//   砂（バンカー）から打つと飛ばないので、緑の島（フェアウェイ）をどうつなぐかがカギ。
// =====================================================================

const STAGE_DESERT = {
  id: "desert", name: "デザートキャニオン", theme: "砂漠", themeId: "desert", planned: 5,
  holes: [
    // 2-1 砂の海に浮かぶ緑の島をつなぐ
    {
      name: "砂丘サバイバル", par: 5,
      desc: "見渡す限りの砂丘。赤い砂地の間に深い砂の谷（バンカー）がうねる。緑の島（フェアウェイ）をつないで進め",
      route: "安全：緑の島から島へ刻む ／ 近道：砂丘を越えてグリーンへ一直線（砂に捕まると大損）",
      size: [80, 258], wind: [3, 7], tee: [40, 6], cup: [44, 240],
      hills: [
        { x: 22, z: 40, rx: 16, rz: 8, h: 4 }, { x: 60, z: 62, rx: 16, rz: 8, h: 4 },
        { x: 30, z: 100, rx: 20, rz: 7, h: 5 }, { x: 58, z: 132, rx: 18, rz: 8, h: 4 },
        { x: 20, z: 168, r: 10, h: 4 }, { x: 52, z: 196, rx: 18, rz: 7, h: 5 }, { x: 18, z: 222, r: 9, h: 3 },
      ],
      paint: [
        { s: "bunker", ellipse: [30, 40, 18, 9] }, { s: "bunker", ellipse: [58, 80, 16, 8] }, { s: "bunker", ellipse: [30, 100, 22, 7] },
        { s: "bunker", ellipse: [52, 134, 20, 8] }, { s: "bunker", ellipse: [24, 170, 14, 10] }, { s: "bunker", ellipse: [52, 196, 20, 7] },
        { s: "bunker", ellipse: [30, 222, 14, 6] }, { s: "bunker", ellipse: [64, 222, 9, 6] },
        { s: "fairway", path: [[40, 10], [40, 24]], w: 10 },
        { s: "fairway", circle: [34, 62, 9] },
        { s: "fairway", circle: [52, 98, 8] },
        { s: "fairway", circle: [28, 132, 9] },
        { s: "fairway", circle: [54, 166, 8] },
        { s: "fairway", circle: [34, 200, 9] },
        { s: "water", circle: [62, 132, 4] },
        { s: "fairway", circle: [44, 239, 10] },
        { s: "green", circle: [44, 239, 7] },
      ],
      trees: [[12, 24, 3], [66, 30, 3], [46, 76, 3], [12, 86, 3], [68, 108, 3], [40, 116, 3], [14, 146, 3], [66, 180, 3], [24, 186, 3], [64, 226, 3], [28, 226, 3]],
      items: [[34, 62], [52, 98], [28, 132], [54, 166], [34, 200], [20, 80], [62, 150]],
      cps: [[34, 62], [28, 132], [34, 200]],
    },
    // 2-2 二つの大峡谷をジャンプ台とつり橋で越える
    {
      name: "グランドキャニオン・ジャンプ", par: 4,
      desc: "幅 32 と 24 の大峡谷が 2 本。ジャンプ台でボールも人も向こう岸へ！",
      route: "安全：端の細いつり橋を渡る ／ 近道：ジャンプ台に乗せて峡谷を飛び越える（届かなければ奈落）",
      size: [76, 300], wind: [2, 6], tee: [36, 6], cup: [40, 282],
      hills: [{ x: 10, z: 30, r: 10, h: 2 }, { x: 64, z: 30, r: 10, h: 2 }, { x: 60, z: 130, r: 12, h: 3 }, { x: 14, z: 236, r: 10, h: 3 }],
      paint: [
        { s: "bunker", rect: [2, 2, 73, 297] },
        { s: "fairway", path: [[36, 10], [36, 58]], w: 16 },
        { s: "fairway", path: [[10, 40], [10, 66]], w: 6 },
        { s: "void", rect: [0, 66, 75, 97] },
        { s: "jump", rect: [31, 60, 40, 64], v: [0, 14, 19] },
        { s: "fairway", path: [[10, 98], [20, 114], [38, 156]], w: 10 },
        { s: "fairway", path: [[36, 100], [40, 166]], w: 16 },
        { s: "fairway", path: [[58, 140], [60, 168]], w: 8 },
        { s: "void", rect: [0, 172, 75, 195] },
        { s: "jump", rect: [56, 164, 63, 168], v: [0, 13, 17] },
        { s: "fairway", path: [[38, 197], [40, 274]], w: 16 },
        { s: "fairway", path: [[60, 197], [44, 240]], w: 8 },
        { s: "green", circle: [40, 281, 8] },
        { s: "bunker", circle: [30, 270, 3] }, { s: "bunker", circle: [52, 288, 3] }, { s: "bunker", circle: [36, 226, 3] },
      ],
      decks: [
        { rect: [8, 64, 11, 99], top: 0, s: "bridge" },
        { rect: [36, 170, 39, 197], top: 0, s: "bridge" },
      ],
      walls: [
        { rect: [7, 66, 7, 97], h: 1, anchor: true }, { rect: [12, 66, 12, 97], h: 1, anchor: true },
        { rect: [35, 172, 35, 195], h: 1, anchor: true }, { rect: [40, 172, 40, 195], h: 1, anchor: true },
      ],
      trees: [[24, 30, 3], [50, 44, 3], [56, 112, 3], [22, 134, 3], [20, 210, 3], [60, 220, 3], [24, 256, 3]],
      items: [[36, 50], [10, 50], [10, 82], [36, 108], [22, 116], [60, 150], [38, 184], [40, 214]],
      cps: [[36, 56], [36, 106], [38, 204]],
    },
    // 2-3 ピラミッド越え（正面の秘密の抜け穴はワープ）
    {
      name: "ピラミッドと秘密の抜け穴", par: 4,
      desc: "高さ 9 段の階段ピラミッド。正面の紫の渦は裏側へ抜ける秘密のワープ。その先は砂に沈んだ神殿の中庭グリーン",
      route: "安全：左右の細い回廊でピラミッドを迂回 ／ 近道：正面のワープの渦に転がし込んで一気に裏へ（人もワープできる）",
      size: [84, 262], wind: [2, 6], tee: [42, 6], cup: [42, 238],
      heights: [{ pyramid: 9, rect: [22, 72, 61, 110], step: 2 }, { add: -1, circle: [42, 236, 13] }],
      paint: [
        { s: "bunker", rect: [2, 2, 81, 259] },
        { s: "fairway", path: [[42, 10], [42, 64]], w: 18 },
        { s: "fairway", path: [[42, 60], [12, 76], [12, 110], [36, 146]], w: 8 },
        { s: "fairway", path: [[42, 60], [72, 76], [72, 110], [48, 146]], w: 8 },
        { s: "rough", rect: [22, 72, 61, 110] },
        { s: "fairway", rect: [38, 88, 45, 95] },
        { s: "fairway", path: [[42, 116], [42, 222]], w: 16 },
        { s: "rough", circle: [42, 236, 13] },
        { s: "green", circle: [42, 236, 9] },
        { s: "bunker", circle: [26, 196, 4] }, { s: "bunker", circle: [58, 180, 4] }, { s: "bunker", circle: [42, 170, 3] },
      ],
      warps: [{ at: [42, 68], r: 2.2, to: [42, 120], v: [0, 5, 5] }],
      walls: [
        // 神殿の柱（中庭グリーンの入口に 4 本）
        { rect: [30, 220, 31, 221], h: 4 }, { rect: [53, 220, 54, 221], h: 4 }, { rect: [30, 250, 31, 251], h: 4 }, { rect: [53, 250, 54, 251], h: 4 },
        { rect: [34, 154, 35, 155], h: 3 }, { rect: [49, 154, 50, 155], h: 3 },
      ],
      trees: [[6, 40, 3], [78, 40, 3], [6, 136, 3], [78, 136, 3], [10, 200, 3], [74, 214, 3]],
      items: [[42, 91], [12, 92], [72, 92], [42, 130], [42, 40], [26, 176], [58, 206]],
      cps: [[42, 56], [42, 126], [42, 200]],
    },
    // 2-4 岩の回廊 → オアシスを囲むリング → ヤシの林のグリーン
    {
      name: "オアシス・リングロード", par: 4,
      desc: "狭い岩の回廊を抜けると大きなオアシス。リング道路を回るか、ヤシの島を飛び石に池を越えるか",
      route: "安全：リングを左右どちらかから回り込む ／ 近道：オアシスの中島を経由して一直線（池ポチャ注意）",
      size: [90, 256], wind: [2, 6], tee: [45, 6], cup: [45, 236],
      paint: [
        { s: "bunker", rect: [2, 2, 87, 253] },
        { s: "fairway", path: [[45, 10], [45, 84]], w: 14 },
        { s: "fairway", ellipse: [45, 140, 38, 46] },
        { s: "rough", ellipse: [45, 140, 26, 36] },
        { s: "water", ellipse: [45, 140, 23, 33] },
        { s: "fairway", circle: [45, 128, 4.5] },
        { s: "rough", circle: [45, 152, 3] },
        { s: "fairway", path: [[45, 184], [45, 226]], w: 18 },
        { s: "fairway", circle: [45, 236, 10] },
        { s: "green", circle: [45, 236, 7] },
        { s: "bunker", circle: [22, 230, 4] }, { s: "bunker", circle: [68, 230, 4] }, { s: "bunker", circle: [45, 90, 3] },
      ],
      walls: [
        // 岩の回廊（ジグザグに張り出した岩壁）
        { rect: [30, 20, 37, 26], h: 3 }, { rect: [53, 36, 60, 42], h: 3 }, { rect: [30, 52, 37, 58], h: 3 }, { rect: [53, 68, 60, 74], h: 3 },
      ],
      trees: [[45, 152, 4], [21, 116, 4], [69, 116, 4], [20, 166, 4], [70, 166, 4], [8, 140, 4], [82, 140, 4],
        [30, 210, 4], [60, 210, 4], [34, 250, 4], [56, 250, 4]],
      items: [[45, 128], [12, 120], [78, 120], [12, 160], [78, 160], [45, 196], [45, 48]],
      cps: [[45, 92], [12, 140], [78, 140], [45, 190]],
    },
    // 2-5 断崖のジグザグ一本道（転がる岩・追い風）
    {
      name: "断崖の一本道と転がる岩", par: 5,
      desc: "両側は奈落。幅 5 ブロックの崖道がジグザグに登っていく。途中には転がる岩と、崖っぷちへ押し出す追い風パネル",
      route: "安全：崖道に沿って刻む（踊り場で止める）／ 近道：奈落の上を斜めに横切って角を飛ばす",
      size: [64, 300], wind: [3, 8], tee: [32, 6], cup: [32, 280], obBorder: 0,
      heights: [{ ramp: [0, 12], path: [[32, 6], [32, 40], [12, 72], [12, 110], [50, 140], [50, 180], [14, 212], [14, 240], [32, 276]], w: 20 }],
      paint: [
        { s: "void", rect: [0, 0, 63, 299] },
        { s: "rough", path: [[32, 4], [32, 40], [12, 72], [12, 110], [50, 140], [50, 180], [14, 212], [14, 240], [32, 272]], w: 9 },
        { s: "fairway", path: [[32, 4], [32, 40], [12, 72], [12, 110], [50, 140], [50, 180], [14, 212], [14, 240], [32, 272]], w: 5 },
        { s: "fairway", circle: [32, 10, 6] },
        { s: "rough", circle: [32, 42, 7] }, { s: "fairway", circle: [32, 42, 5.5] },
        { s: "rough", circle: [12, 72, 7] }, { s: "fairway", circle: [12, 72, 5.5] },
        { s: "rough", circle: [12, 110, 7] }, { s: "fairway", circle: [12, 110, 5.5] },
        { s: "rough", circle: [50, 140, 7] }, { s: "fairway", circle: [50, 140, 5.5] },
        { s: "rough", circle: [50, 180, 7] }, { s: "fairway", circle: [50, 180, 5.5] },
        { s: "rough", circle: [14, 212, 7] }, { s: "fairway", circle: [14, 212, 5.5] },
        { s: "rough", circle: [14, 240, 7] }, { s: "fairway", circle: [14, 240, 5.5] },
        { s: "boost", rect: [11, 82, 13, 98], v: [0, 14] },
        { s: "rough", circle: [32, 278, 10] },
        { s: "green", circle: [32, 279, 8] },
        { s: "bunker", circle: [24, 286, 2.5] },
      ],
      walls: [{ rect: [8, 64, 8, 80], h: 1 }, { rect: [54, 134, 54, 186], h: 1 }, { rect: [10, 206, 10, 246], h: 1 }],
      movers: [{ slide: [[46, 160], [54, 160]], w: 2, along: "x", h: 2, period: 3200 }],
      items: [[32, 42], [12, 72], [12, 110], [50, 140], [50, 180], [14, 212], [14, 240]],
      cps: [[12, 72], [50, 140], [50, 180], [14, 240]],
    },
  ],
};

// ----- courses_battle/03_ice.js ------------------------------------
// =====================================================================
// courses_battle/03_ice.js  ―  STAGE 3「フロストバレー」
//   氷床（よく滑る）・バンパー・回転バー。氷の上では人も滑る（groundFrictionScale）。
//   長いスライダー・6 段の氷の迷路（隠しワープ）・凍った湖の飛び石・氷柱の森・2 段キッカーの大滑り台。
// =====================================================================

const STAGE_ICE = {
  id: "ice", name: "フロストバレー", theme: "氷雪", themeId: "ice", planned: 5,
  holes: [
    // 3-1 S 字に曲がる超ロングの氷の滑り台（バンパーレール付き）
    {
      name: "超ロング・アイススライダー", par: 5,
      desc: "ゆるい下り坂が全部氷。両側のバンパーレールで跳ね返りながら S 字をどこまでも滑る",
      route: "安全：雪（ラフ）のブレーキ帯で止めて刻む ／ 近道：フルショットでレールに当てながら滑らせる（グリーン奥の湖に注意）",
      size: [70, 306], wind: [2, 6], tee: [35, 6], cup: [35, 280], baseH: 4, tilt: [0, -0.026],
      paint: [
        { s: "ice", path: [[35, 10], [35, 90], [18, 150], [50, 210], [35, 270]], w: 22 },
        { s: "rough", path: [[24, 64], [46, 64]], w: 3 },
        { s: "rough", path: [[8, 138], [30, 138]], w: 3 },
        { s: "rough", path: [[32, 196], [56, 196]], w: 3 },
        { s: "rough", path: [[28, 250], [50, 250]], w: 3 },
        { s: "bunker", circle: [35, 266, 3] },
        { s: "green", circle: [35, 279, 8] },
        { s: "water", rect: [14, 292, 55, 297] },
      ],
      bumpers: [
        { path: [[24, 14], [24, 90], [7, 150], [39, 210], [24, 262]], w: 1.2, h: 1 },
        { path: [[46, 14], [46, 90], [29, 150], [61, 210], [46, 262]], w: 1.2, h: 1 },
      ],
      trees: [[8, 40, 5], [62, 40, 5], [56, 120, 5], [4, 200, 5], [64, 160, 5], [8, 250, 5], [64, 270, 5]],
      items: [[35, 40], [30, 110], [18, 150], [36, 180], [50, 210], [40, 236]],
      cps: [[35, 66], [20, 140], [46, 200], [36, 252]],
    },
    // 3-2 6 段の氷の迷路（左右交互に出口）＋ 回転バー ＋ 隠しワープ
    {
      name: "アイスメイズ・ビリヤード", par: 4,
      desc: "氷の床にバンパー壁の 6 段迷路。出口は左右交互。壁に当てて曲げるビリヤードショット。右下の紫の渦は隠し通路",
      route: "安全：迷路の通路に沿って左右に折り返す ／ 近道：ずれた小窓（幅 3）を壁に当てながら抜ける・右下のワープで迷路の中ほどへ",
      size: [84, 250], wind: [0, 3], tee: [42, 6], cup: [42, 232],
      paint: [
        { s: "ice", rect: [3, 14, 80, 214] },
        { s: "rough", rect: [3, 3, 80, 13] },
        { s: "fairway", rect: [36, 3, 48, 13] },
        { s: "rough", rect: [3, 215, 80, 246] },
        { s: "green", circle: [42, 232, 8] },
      ],
      bumpers: [
        // 外周レール
        { rect: [2, 14, 2, 214], h: 2 }, { rect: [81, 14, 81, 214], h: 2 },
        // 迷路の仕切り（A 段：窓 x 41〜43・右が開く / B 段：窓 x 50〜52・左が開く。窓は一直線に並ばない）
        { rect: [3, 40, 40, 41], h: 2 }, { rect: [44, 40, 62, 41], h: 2 },
        { rect: [22, 72, 49, 73], h: 2 }, { rect: [53, 72, 80, 73], h: 2 },
        { rect: [3, 104, 40, 105], h: 2 }, { rect: [44, 104, 62, 105], h: 2 },
        { rect: [22, 136, 49, 137], h: 2 }, { rect: [53, 136, 80, 137], h: 2 },
        { rect: [3, 168, 40, 169], h: 2 }, { rect: [44, 168, 62, 169], h: 2 },
        { rect: [22, 200, 49, 201], h: 2 }, { rect: [53, 200, 80, 201], h: 2 },
        // 跳ね返し用の島
        { circle: [20, 56, 2.5], h: 2 }, { circle: [64, 88, 2.5], h: 2 }, { circle: [20, 120, 2.5], h: 2 },
        { circle: [64, 152, 2.5], h: 2 }, { circle: [20, 184, 2.5], h: 2 },
        { rect: [26, 220, 30, 221], h: 1 }, { rect: [54, 220, 58, 221], h: 1 },
      ],
      warps: [{ at: [74, 26], r: 2, to: [70, 120], v: [0, 4, 2] }],
      movers: [
        { spin: [70, 56], len: 4, arms: 2, h: 2, period: 5200 },
        { spin: [14, 152], len: 4, arms: 2, h: 2, period: 4800, dir: -1 },
      ],
      items: [[60, 30], [10, 88], [72, 120], [42, 56], [42, 120], [10, 152], [42, 184]],
      cps: [[72, 56], [12, 88], [72, 120], [12, 152], [72, 184]],
    },
    // 3-3 凍った湖の飛び石（左岸の氷の小道・凍ったつり橋）
    {
      name: "凍った湖の飛び石", par: 5,
      desc: "広い湖に浮かぶ飛び石が 9 つ。左岸の凍った岸辺は長い遠回り。湖の真ん中には凍ったつり橋",
      route: "安全：左岸の氷の小道を回る（人は飛び石をジャンプで渡れる）／ 近道：飛び石を経由してグリーンへ直行",
      size: [84, 258], wind: [2, 7], tee: [52, 6], cup: [50, 238],
      paint: [
        { s: "fairway", path: [[52, 10], [52, 34]], w: 16 },
        { s: "water", ellipse: [48, 132, 34, 84] },
        { s: "ice", path: [[16, 34], [8, 90], [8, 170], [18, 226]], w: 8 },
        { s: "rough", circle: [56, 62, 4.5] }, { s: "fairway", circle: [56, 62, 3] },
        { s: "rough", circle: [44, 82, 3.5] },
        { s: "rough", circle: [62, 100, 5] }, { s: "fairway", circle: [62, 100, 3.5] },
        { s: "rough", circle: [42, 120, 4.5] }, { s: "fairway", circle: [42, 120, 3] },
        { s: "rough", circle: [58, 142, 5] }, { s: "fairway", circle: [58, 142, 3.5] },
        { s: "rough", circle: [30, 104, 3] },
        { s: "rough", circle: [40, 166, 4] },
        { s: "rough", circle: [60, 184, 5] }, { s: "fairway", circle: [60, 184, 3.5] },
        { s: "rough", circle: [44, 204, 4] },
        { s: "fairway", circle: [50, 238, 11] },
        { s: "green", circle: [50, 238, 7] },
        { s: "bunker", circle: [36, 242, 3] }, { s: "bunker", circle: [64, 232, 3] },
      ],
      decks: [{ rect: [11, 119, 38, 121], top: 0, s: "bridge" }],
      trees: [[4, 20, 5], [76, 24, 5], [78, 232, 5], [24, 248, 5], [78, 120, 5]],
      items: [[56, 62], [62, 100], [42, 120], [58, 142], [60, 184], [8, 100], [12, 190]],
      cps: [[52, 30], [8, 130], [42, 120], [14, 210]],
    },
    // 3-4 氷柱の森を縫う長いスラローム（往復ブロック 2 つ）
    {
      name: "氷柱の森スラローム", par: 4,
      desc: "林立する氷柱の間を 4 回折り返す。通路はうねり、曲がり角は氷。森の中では氷の塊が往復している",
      route: "安全：うねる広い通路に沿って刻む ／ 近道：氷柱の密林を一直線に打ち抜く（当たると跳ね返る）",
      size: [80, 262], wind: [1, 4], tee: [40, 6], cup: [40, 244],
      hills: [{ x: 40, z: 90, r: 20, h: 2 }, { x: 40, z: 180, r: 18, h: 2 }],
      paint: [
        { s: "rough", rect: [2, 2, 77, 259] },
        { s: "fairway", path: [[40, 10], [16, 50], [62, 96], [18, 142], [62, 188], [40, 236]], w: 12 },
        { s: "ice", circle: [16, 50, 6] }, { s: "ice", circle: [62, 96, 6] }, { s: "ice", circle: [18, 142, 6] }, { s: "ice", circle: [62, 188, 6] },
        { s: "green", circle: [40, 243, 8] },
        { s: "bunker", circle: [50, 232, 2.5] }, { s: "bunker", circle: [28, 250, 2.5] },
      ],
      walls: [
        { circle: [40, 40, 1.2], h: 6 }, { circle: [46, 52, 1.2], h: 6 }, { circle: [34, 58, 1.2], h: 7 }, { circle: [42, 66, 1.2], h: 6 },
        { circle: [36, 78, 1.2], h: 7 }, { circle: [46, 84, 1.2], h: 6 }, { circle: [40, 106, 1.2], h: 7 }, { circle: [34, 114, 1.2], h: 6 },
        { circle: [46, 120, 1.2], h: 6 }, { circle: [40, 130, 1.2], h: 7 }, { circle: [36, 150, 1.2], h: 6 }, { circle: [44, 160, 1.2], h: 7 },
        { circle: [38, 172, 1.2], h: 6 }, { circle: [46, 196, 1.2], h: 7 }, { circle: [36, 206, 1.2], h: 6 }, { circle: [44, 218, 1.2], h: 6 },
        { circle: [24, 30, 1.2], h: 5 }, { circle: [60, 60, 1.2], h: 5 }, { circle: [26, 96, 1.2], h: 5 }, { circle: [56, 136, 1.2], h: 5 },
        { circle: [8, 80, 1.2], h: 5 }, { circle: [72, 120, 1.2], h: 5 }, { circle: [10, 176, 1.2], h: 5 }, { circle: [26, 200, 1.2], h: 5 },
      ],
      bumpers: [{ circle: [40, 92, 2], h: 2 }, { circle: [40, 184, 2], h: 2 }],
      movers: [
        { slide: [[28, 74], [52, 74]], w: 3, h: 2, period: 4200 },
        { slide: [[28, 164], [52, 164]], w: 3, h: 2, period: 3600, phase: 0.5 },
      ],
      items: [[16, 50], [62, 96], [18, 142], [62, 188], [40, 100], [52, 34], [40, 176]],
      cps: [[18, 52], [60, 96], [20, 142], [60, 188]],
    },
    // 3-5 高さ 14 段からの氷の大滑り台（大穴のキッカー → クレバスのキッカー）
    {
      name: "氷の大滑り台", par: 4,
      desc: "高さ 14 段から一気に下る氷の溝。途中の大穴とクレバスはキッカーで飛び越えろ",
      route: "安全：左の細い橋で大穴とクレバスを迂回 ／ 近道：溝の中央のキッカー（ジャンプ台）で 2 回大ジャンプ",
      size: [70, 300], wind: [1, 5], tee: [35, 8], cup: [35, 270],
      heights: [
        { set: 14, rect: [0, 0, 69, 18] },
        { ramp: [14, 2], path: [[35, 18], [35, 190]], w: 80 },
        { set: 2, rect: [0, 190, 69, 299] },
        { pipe: 5, axis: "x", c: 35, half: 15, rect: [0, 18, 69, 189], rel: true },
      ],
      paint: [
        { s: "fairway", rect: [20, 2, 50, 17] },
        { s: "ice", path: [[35, 18], [35, 188]], w: 24 },
        { s: "void", rect: [12, 98, 58, 108] },
        { s: "jump", rect: [30, 90, 40, 92], v: [0, 8, 15] },
        { s: "rough", rect: [10, 190, 60, 196] },
        { s: "fairway", path: [[35, 196], [35, 212]], w: 26 },
        { s: "jump", rect: [30, 206, 40, 208], v: [0, 9, 14] },
        { s: "void", rect: [4, 214, 65, 224] },
        { s: "fairway", path: [[35, 226], [35, 280]], w: 26 },
        { s: "green", circle: [35, 269, 9] },
        { s: "bunker", circle: [22, 264, 3] }, { s: "bunker", circle: [48, 276, 3] },
        { s: "water", rect: [12, 288, 57, 293] },
      ],
      decks: [
        { path: [[16, 94], [16, 112]], w: 4, ramp: [14, 12], s: "bridge" },
        { rect: [6, 212, 9, 226], top: 2, s: "bridge" },
      ],
      walls: [{ rect: [5, 214, 5, 224], h: 1, anchor: true }, { rect: [10, 214, 10, 224], h: 1, anchor: true }],
      bumpers: [{ circle: [28, 54, 1.2], h: 2 }, { circle: [42, 70, 1.2], h: 2 }, { circle: [45, 140, 1.5], h: 2 }, { circle: [27, 160, 1.2], h: 2 }],
      trees: [[6, 30, 5], [64, 36, 5], [4, 150, 5], [66, 160, 5], [60, 240, 5], [8, 250, 5]],
      items: [[35, 40], [16, 104], [35, 120], [35, 170], [56, 200], [8, 219], [35, 236]],
      cps: [[35, 70], [35, 118], [35, 198], [35, 232]],
    },
  ],
};

// ----- courses_battle/04_lava.js -----------------------------------
// =====================================================================
// courses_battle/04_lava.js  ―  STAGE 4「マグマフォートレス」
//   溶岩（池と同じ 1 打罰。人が触れるとチェックポイントへ）・吊り橋・城壁トンネル（落とし格子）・
//   ジャンプ台の島渡り・マグマの流れ（ダッシュパネル）の回廊・火山の火口グリーン（ふもとのワープ）。
//   溶岩の海の外周は anchor 付きの壁でふさいでいる（流れ出さないように）。
// =====================================================================

const STAGE_LAVA = {
  id: "lava", name: "マグマフォートレス", theme: "溶岩", themeId: "lava", planned: 5,
  holes: [
    // 4-1 溶岩の海の吊り橋 → 城の中庭 → 溶岩の堀に囲まれたグリーン
    {
      name: "溶岩海の二本吊り橋", par: 4,
      desc: "溶岩の海に細い吊り橋が 2 本。城の中庭を抜けると、グリーンは溶岩の堀に囲まれた小島",
      route: "安全：右のジグザグ橋（中間の島で一息）→ 堀の板橋からグリーンへ ／ 近道：左の極細一直線の橋、または溶岩の海と堀を一気にキャリー",
      size: [76, 258], wind: [1, 5], tee: [38, 6], cup: [38, 240],
      paint: [
        { s: "fairway", path: [[38, 10], [38, 40]], w: 30 },
        { s: "lava", rect: [3, 46, 72, 136] },
        { s: "rough", circle: [48, 92, 6] }, { s: "fairway", circle: [48, 92, 4] },
        { s: "fairway", path: [[38, 140], [38, 222]], w: 26 },
        { s: "lava", circle: [38, 240, 13] },
        { s: "rough", circle: [38, 240, 10] },
        { s: "green", circle: [38, 240, 8] },
        { s: "bunker", circle: [26, 210, 3] }, { s: "bunker", circle: [50, 214, 3] }, { s: "bunker", circle: [38, 168, 3] },
      ],
      decks: [
        { rect: [21, 44, 22, 138], top: 1, s: "bridge" },
        { path: [[54, 44], [62, 66], [48, 88]], w: 3, top: 1, s: "bridge" },
        { path: [[48, 96], [62, 116], [54, 138]], w: 3, top: 1, s: "bridge" },
        { rect: [36, 225, 39, 231], top: 1, s: "bridge" },
        { rect: [48, 238, 53, 241], top: 1, s: "bridge" },
      ],
      walls: [
        { rect: [0, 44, 2, 138], h: 4, anchor: true }, { rect: [73, 44, 75, 138], h: 4, anchor: true },
        // 城の中庭：両側の胸壁と中央の門柱
        { rect: [12, 176, 30, 178], h: 3 }, { rect: [46, 176, 64, 178], h: 3 },
        { rect: [20, 196, 22, 200], h: 4 }, { rect: [54, 196, 56, 200], h: 4 },
      ],
      movers: [{ slide: [[30, 186], [46, 186]], w: 3, h: 2, period: 3800 }],
      trees: [[8, 20, 3], [68, 24, 3], [8, 150, 3], [68, 156, 3], [8, 230, 3], [68, 236, 3]],
      items: [[21, 70], [21, 112], [48, 92], [60, 64], [60, 118], [38, 186], [38, 150]],
      cps: [[38, 38], [48, 92], [38, 146], [38, 206]],
    },
    // 4-2 城壁 2 枚：跳ね橋のトンネル → 落とし格子の第二城門
    {
      name: "要塞の城門トンネル", par: 4,
      desc: "高さ 9 段の城壁が 2 枚。第一の城門は跳ね橋のトンネル、第二の城門には上下する落とし格子",
      route: "安全：跳ね橋を渡り城門トンネルを低弾道（T）で転がして抜ける ／ 近道：高弾道で城壁越え（届かなければ堀の溶岩）",
      size: [76, 300], wind: [0, 4], tee: [38, 6], cup: [38, 278],
      paint: [
        { s: "fairway", path: [[38, 10], [38, 64]], w: 22 },
        { s: "lava", rect: [3, 68, 72, 75] },
        { s: "fairway", rect: [33, 76, 42, 92] },
        { s: "lava", rect: [3, 93, 72, 102] },
        { s: "fairway", path: [[38, 104], [38, 176]], w: 24 },
        { s: "lava", rect: [3, 180, 72, 186] },
        { s: "fairway", rect: [33, 187, 42, 205] },
        { s: "lava", rect: [3, 206, 72, 212] },
        { s: "fairway", path: [[38, 214], [38, 270]], w: 24 },
        { s: "green", circle: [38, 277, 8] },
        { s: "bunker", circle: [26, 268, 3] }, { s: "bunker", circle: [50, 284, 3] }, { s: "bunker", circle: [38, 122, 3] }, { s: "bunker", circle: [38, 236, 3] },
      ],
      walls: [
        { rect: [2, 77, 32, 91], h: 9 }, { rect: [43, 77, 73, 91], h: 9 },
        { rect: [0, 66, 1, 104], h: 9, anchor: true }, { rect: [74, 66, 75, 104], h: 9, anchor: true },
        { rect: [8, 104, 12, 108], h: 4 }, { rect: [63, 104, 67, 108], h: 4 },
        { rect: [2, 187, 32, 205], h: 9 }, { rect: [43, 187, 73, 205], h: 9 },
        { rect: [0, 178, 1, 214], h: 9, anchor: true }, { rect: [74, 178, 75, 214], h: 9, anchor: true },
      ],
      decks: [
        { rect: [33, 66, 42, 76], top: 0, s: "bridge" },
        { rect: [33, 77, 42, 91], top: 4, t: 2 },
        { rect: [33, 92, 42, 103], top: 0, s: "bridge" },
        { rect: [33, 178, 42, 187], top: 0, s: "bridge" },
        { rect: [33, 188, 42, 204], top: 4, t: 2 },
        { rect: [33, 205, 42, 213], top: 0, s: "bridge" },
      ],
      // 第二城門の落とし格子（トンネルの中を左右に往復）
      movers: [{ slide: [[34, 196], [41, 196]], w: 2, h: 2, period: 2600 }],
      trees: [[8, 30, 3], [68, 30, 3], [8, 140, 3], [68, 140, 3], [8, 240, 3], [68, 240, 3]],
      items: [[38, 84], [20, 40], [56, 40], [22, 130], [54, 130], [38, 160], [38, 196], [38, 230]],
      cps: [[38, 60], [38, 110], [38, 172], [38, 220]],
    },
    // 4-3 溶岩に浮かぶ 6 つの島をジャンプ台で連続ホッピング
    {
      name: "溶岩島ホッピング", par: 5,
      desc: "溶岩に浮かぶ 6 つの小島。島の先端のジャンプ台で次の島へ飛び移れ",
      route: "安全：左端の長い石橋をぐるっと回る ／ 近道：ジャンプ台で島から島へ連続ホップ（人もボールも飛ぶ）",
      size: [76, 300], wind: [1, 4], tee: [44, 6], cup: [44, 280],
      paint: [
        { s: "fairway", path: [[44, 10], [44, 28]], w: 22 },
        { s: "lava", rect: [3, 30, 72, 218] },
        { s: "rough", circle: [44, 44, 8.5] }, { s: "fairway", circle: [44, 44, 6.5] },
        { s: "rough", circle: [48, 74, 8.5] }, { s: "fairway", circle: [48, 74, 6.5] },
        { s: "rough", circle: [40, 104, 8.5] }, { s: "fairway", circle: [40, 104, 6.5] },
        { s: "rough", circle: [46, 134, 8.5] }, { s: "fairway", circle: [46, 134, 6.5] },
        { s: "rough", circle: [40, 164, 8.5] }, { s: "fairway", circle: [40, 164, 6.5] },
        { s: "rough", circle: [46, 194, 8.5] }, { s: "fairway", circle: [46, 194, 6.5] },
        { s: "jump", rect: [43, 48, 46, 50], v: [0.5, 12, 13] },
        { s: "jump", rect: [46, 78, 49, 80], v: [-4.5, 12, 13] },
        { s: "jump", rect: [39, 108, 42, 110], v: [0.8, 12, 13] },
        { s: "jump", rect: [45, 138, 48, 140], v: [-3.2, 12, 13] },
        { s: "jump", rect: [39, 168, 42, 170], v: [2.6, 12, 13] },
        { s: "fairway", path: [[44, 220], [44, 284]], w: 24 },
        { s: "green", circle: [44, 279, 8] },
        { s: "bunker", circle: [32, 274, 3] }, { s: "bunker", circle: [56, 286, 3] }, { s: "bunker", circle: [50, 244, 3] },
      ],
      decks: [
        { path: [[30, 28], [12, 40], [10, 130], [14, 206], [30, 220]], w: 5, top: 1, s: "bridge" },
        // 各島から石橋へ戻る細い渡り板（チェックポイントから歩いて抜けられるように）
        { path: [[44, 74], [11, 74]], w: 2, top: 1, s: "bridge" },
        { path: [[36, 104], [10, 104]], w: 2, top: 1, s: "bridge" },
        { path: [[42, 134], [10, 134]], w: 2, top: 1, s: "bridge" },
        { path: [[36, 164], [11, 164]], w: 2, top: 1, s: "bridge" },
        { path: [[42, 194], [13, 194]], w: 2, top: 1, s: "bridge" },
      ],
      walls: [{ rect: [0, 28, 1, 220], h: 4, anchor: true }, { rect: [74, 28, 75, 220], h: 4, anchor: true }],
      items: [[44, 42], [48, 72], [40, 102], [46, 132], [40, 162], [46, 192], [10, 120], [44, 236]],
      cps: [[48, 74], [40, 104], [46, 134], [40, 164], [46, 194]],
    },
    // 4-4 岩盤を削ったジグザグ回廊（マグマの流れ＝ダッシュパネル）
    {
      name: "ジグザグ溶岩回廊", par: 5,
      desc: "岩盤を削った幅 11 の回廊が 6 回折れ曲がる。角には溶岩だまり、途中にはマグマの流れ（ダッシュパネル）",
      route: "安全：回廊の壁に沿って角ごとに刻む ／ 近道：岩盤の上（OB）を飛び越えて角をショートカット・ダッシュパネルで加速",
      size: [72, 272], wind: [0, 3], tee: [36, 6], cup: [36, 252],
      heights: [
        { set: 6, rect: [0, 0, 71, 271] },
        { set: 0, path: [[36, 4], [36, 34], [12, 62], [60, 104], [12, 146], [60, 188], [14, 226], [36, 244], [36, 262]], w: 11 },
        { set: 0, circle: [36, 252, 10] },
        { set: 0, rect: [26, 0, 46, 14] },
      ],
      paint: [
        { s: "ob", rect: [0, 0, 71, 271] },
        { s: "fairway", path: [[36, 4], [36, 34], [12, 62], [60, 104], [12, 146], [60, 188], [14, 226], [36, 244], [36, 262]], w: 11 },
        { s: "fairway", rect: [26, 2, 46, 14] },
        { s: "lava", circle: [9, 60, 3] }, { s: "lava", circle: [63, 106, 3] }, { s: "lava", circle: [9, 148, 3] }, { s: "lava", circle: [63, 190, 3] },
        { s: "boost", path: [[20, 153], [46, 176]], w: 4, v: [10.5, 9.3] },
        { s: "rough", circle: [36, 252, 10] },
        { s: "green", circle: [36, 252, 8] },
      ],
      bumpers: [{ circle: [36, 83, 1.2], h: 2 }, { circle: [36, 125, 1.2], h: 2 }, { circle: [37, 207, 1.2], h: 2 }],
      items: [[36, 30], [16, 62], [56, 102], [16, 144], [36, 84], [56, 186], [20, 226]],
      cps: [[18, 62], [56, 104], [18, 146], [56, 188], [20, 228]],
    },
    // 4-5 マグマの川を 2 本越え → 火山の火口の浮島グリーン（ふもとのワープで火口の縁へ）
    {
      name: "火山クレーターの浮島", par: 5,
      desc: "マグマの川を 2 本越えると巨大な火山。火口は溶岩の湖で、グリーンはその真ん中に浮かぶ小島",
      route: "安全：火口の縁から下りる石橋を転がして島へ ／ 近道：火山の外から高弾道で島に直接乗せる（ふもとの紫の渦は火口の縁へのワープ）",
      size: [90, 300], wind: [1, 5], tee: [45, 6], cup: [45, 246],
      heights: [
        { cone: [16, 0], circle: [45, 246, 42] },
        { set: 2, circle: [45, 246, 17] },
      ],
      paint: [
        { s: "fairway", path: [[45, 10], [45, 206]], w: 22 },
        { s: "lava", rect: [3, 66, 86, 71] },
        { s: "lava", rect: [3, 128, 86, 132] },
        { s: "rough", circle: [45, 246, 30] },
        { s: "fairway", path: [[45, 206], [45, 226]], w: 8 },
        { s: "lava", circle: [45, 246, 16] },
        { s: "rough", circle: [45, 246, 7] },
        { s: "green", circle: [45, 246, 6] },
        { s: "bunker", circle: [30, 100, 3] }, { s: "bunker", circle: [60, 160, 3] },
      ],
      warps: [{ at: [16, 200], r: 2, to: [45, 222], v: [0, 4, 1] }],
      decks: [
        { path: [[45, 227], [45, 239]], w: 4, ramp: [9, 3], s: "bridge" },
        { rect: [20, 64, 24, 73], top: 0, s: "bridge" }, { rect: [64, 64, 68, 73], top: 0, s: "bridge" },
        { rect: [43, 126, 47, 134], top: 0, s: "bridge" },
      ],
      walls: [
        { rect: [0, 64, 2, 73], h: 3, anchor: true }, { rect: [87, 64, 89, 73], h: 3, anchor: true },
        { rect: [0, 126, 2, 134], h: 3, anchor: true }, { rect: [87, 126, 89, 134], h: 3, anchor: true },
      ],
      trees: [[14, 40, 3], [76, 44, 3], [10, 110, 3], [80, 150, 3], [10, 230, 3], [80, 260, 3]],
      items: [[45, 50], [22, 68], [66, 68], [45, 100], [45, 160], [45, 224], [24, 246], [66, 246]],
      cps: [[45, 56], [45, 120], [45, 190], [45, 224]],
    },
  ],
};

// ----- courses_battle/05_sky.js ------------------------------------
// =====================================================================
// courses_battle/05_sky.js  ―  STAGE 5「スカイアイランド」
//   全面が奈落（void）。浮島・つり橋・2 階建ての空中回廊・強風のアーチ橋・バンパー島・雲のワープ・天空の塔。
//   落ちたボールは OB、人はチェックポイントへ。
//   ※ どのホールも void で全面を空にしてから島を塗る（obBorder: 0）。橋の端は島の内側まで伸ばす（歩いて渡れるように）
// =====================================================================

const STAGE_SKY = {
  id: "sky", name: "スカイアイランド", theme: "空中島", themeId: "sky", planned: 5,
  holes: [
    // 5-1 雲の上の 5 連浮島。つり橋でジグザグ ／ ジャンプ台でボールを次の島へ
    {
      name: "雲上の五連浮島", par: 4,
      desc: "ティーの島から 4 つの浮島を渡ってグリーンの島へ。島の先端のジャンプ台はボールを次の島へ運ぶ",
      route: "安全：くねくねのつり橋で島を 1 つずつ ／ 近道：ジャンプ台に転がしてボールだけ次の島へ・ドライバーで島飛ばし",
      size: [76, 262], wind: [2, 6], tee: [38, 10], cup: [38, 240], obBorder: 0,
      paint: [
        { s: "void", rect: [0, 0, 75, 261] },
        { s: "rough", circle: [38, 14, 12] }, { s: "fairway", circle: [38, 14, 9] },
        { s: "rough", circle: [26, 64, 12] }, { s: "fairway", circle: [26, 64, 9] },
        { s: "rough", circle: [50, 112, 12] }, { s: "fairway", circle: [50, 112, 9] },
        { s: "rough", circle: [28, 160, 12] }, { s: "fairway", circle: [28, 160, 9] },
        { s: "rough", circle: [48, 200, 9] }, { s: "fairway", circle: [48, 200, 6] },
        { s: "rough", circle: [38, 238, 14] }, { s: "fairway", circle: [38, 238, 11] },
        { s: "green", circle: [38, 240, 8] },
        { s: "jump", rect: [36, 22, 39, 24], v: [-2.4, 12, 17] },
        { s: "jump", rect: [27, 72, 30, 74], v: [6.2, 12, 17] },
        { s: "jump", rect: [48, 120, 51, 122], v: [-7.4, 12, 17] },
        { s: "bunker", circle: [20, 60, 2.5] }, { s: "bunker", circle: [56, 116, 2.5] }, { s: "bunker", circle: [22, 164, 2.5] },
        { s: "bunker", circle: [28, 236, 2.5] },
      ],
      decks: [
        { path: [[44, 20], [60, 38], [34, 58]], w: 2, top: 0, s: "bridge" },
        { path: [[18, 70], [12, 90], [44, 106]], w: 2, top: 0, s: "bridge" },
        { path: [[57, 118], [66, 136], [34, 154]], w: 2, top: 0, s: "bridge" },
        { path: [[34, 166], [46, 194]], w: 3, top: 0, s: "bridge" },
        { path: [[50, 206], [42, 228]], w: 3, top: 0, s: "bridge" },
      ],
      items: [[38, 6], [26, 60], [12, 90], [50, 108], [66, 136], [28, 156], [48, 200]],
      cps: [[26, 64], [50, 112], [28, 160], [48, 200]],
    },
    // 5-2 下層の S 字の島道（ダッシュ気流）と、上層の一直線の空中回廊
    {
      name: "天空の二階建て回廊", par: 5,
      desc: "下層は広いけれど大回りの S 字（追い風のダッシュ気流つき）。上層は高さ 8 段・幅 5 の一直線の空中回廊",
      route: "安全：下層の S 字の島道を回る（黄色い気流で加速）／ 近道：坂を登って上層の細い空中回廊を一直線（落ちたら下層か奈落）",
      size: [84, 302], wind: [1, 5], tee: [42, 8], cup: [42, 282], obBorder: 0,
      paint: [
        { s: "void", rect: [0, 0, 83, 301] },
        { s: "rough", circle: [42, 12, 11] }, { s: "fairway", circle: [42, 12, 8] },
        { s: "rough", path: [[42, 14], [14, 46], [14, 120], [70, 160], [70, 234], [42, 270]], w: 15 },
        { s: "fairway", path: [[42, 14], [14, 46], [14, 120], [70, 160], [70, 234], [42, 270]], w: 11 },
        { s: "boost", path: [[14, 60], [14, 104]], w: 3, v: [0, 12] },
        { s: "boost", path: [[70, 176], [70, 220]], w: 3, v: [0, 12] },
        { s: "rough", circle: [42, 280, 12] },
        { s: "green", circle: [42, 281, 8] },
        { s: "bunker", circle: [20, 132, 3] }, { s: "bunker", circle: [64, 246, 3] }, { s: "bunker", circle: [52, 276, 2.5] },
      ],
      decks: [
        { path: [[42, 18], [42, 34]], w: 5, ramp: [0, 8], s: "bridge" },
        { rect: [40, 35, 44, 250], top: 8 },
        { path: [[42, 251], [42, 268]], w: 5, ramp: [8, 0], s: "bridge" },
      ],
      bumpers: [{ circle: [42, 140, 1], h: 1, anchor: true }],
      items: [[42, 70], [42, 120], [42, 200], [14, 80], [40, 140], [70, 196], [42, 262]],
      cps: [[14, 70], [42, 140], [70, 200], [56, 254]],
    },
    // 5-3 横から強風。巨大アーチ橋か、風上の小島づたい
    {
      name: "強風の天空アーチ橋", par: 4,
      desc: "横から強風が吹きつける、高さ 10 段の巨大アーチ橋。風上側には小さな浮島がぽつぽつ",
      route: "安全：風上側の低い小島を 4 つ渡る ／ 近道：アーチ橋の上を一直線（風で流されると奈落）",
      size: [72, 268], wind: [7, 11], windDir: 0, tee: [42, 10], cup: [42, 248], obBorder: 0,
      paint: [
        { s: "void", rect: [0, 0, 71, 267] },
        { s: "rough", circle: [42, 14, 12] }, { s: "fairway", circle: [42, 14, 9] },
        { s: "rough", circle: [14, 60, 8] }, { s: "fairway", circle: [14, 60, 6] },
        { s: "rough", circle: [12, 104, 8] }, { s: "fairway", circle: [12, 104, 6] },
        { s: "rough", circle: [14, 148, 8] }, { s: "fairway", circle: [14, 148, 6] },
        { s: "rough", circle: [16, 192, 8] }, { s: "fairway", circle: [16, 192, 6] },
        { s: "rough", circle: [42, 246, 14] },
        { s: "green", circle: [42, 247, 9] },
        { s: "bunker", circle: [52, 238, 2.5] },
      ],
      decks: [
        { path: [[42, 24], [42, 126]], w: 7, ramp: [0, 10], s: "bridge" },
        { path: [[42, 127], [42, 232]], w: 7, ramp: [10, 0], s: "bridge" },
        { path: [[34, 20], [16, 54]], w: 2, top: 0, s: "bridge" },
        { path: [[14, 66], [12, 98]], w: 2, top: 0, s: "bridge" },
        { path: [[12, 110], [14, 142]], w: 2, top: 0, s: "bridge" },
        { path: [[14, 154], [16, 186]], w: 2, top: 0, s: "bridge" },
        { path: [[18, 198], [34, 238]], w: 2, top: 0, s: "bridge" },
      ],
      // アーチの頂上の見張り台（風よけの柱）
      bumpers: [{ circle: [38, 126, 0.8], h: 2, anchor: true }, { circle: [46, 126, 0.8], h: 2, anchor: true }],
      items: [[42, 126], [14, 60], [12, 104], [14, 148], [16, 192], [42, 70], [42, 190]],
      cps: [[12, 104], [42, 126], [16, 192]],
    },
    // 5-4 バンパーに囲まれた島を回転バーをかわして渡る
    {
      name: "バンパー浮島ラリー", par: 5,
      desc: "ふちをバンパーで囲まれた 5 つの浮島。島の真ん中では回転バーが回る。跳ね返りを計算して渡れ",
      route: "安全：つり橋づたいに島を順番に ／ 近道：バンパーに当てて跳ね返し、島を飛ばしてグリーンへ（雲のワープで 2 島先へ）",
      size: [82, 300], wind: [1, 4], tee: [40, 10], cup: [44, 280], obBorder: 0,
      paint: [
        { s: "void", rect: [0, 0, 81, 299] },
        { s: "fairway", circle: [40, 12, 10] },
        { s: "fairway", circle: [24, 62, 12] },
        { s: "fairway", circle: [58, 110, 12] },
        { s: "fairway", circle: [24, 158, 12] },
        { s: "fairway", circle: [58, 208, 12] },
        { s: "rough", circle: [44, 278, 13] },
        { s: "green", circle: [44, 279, 9] },
        { s: "bunker", circle: [52, 290, 2.5] },
      ],
      warps: [{ at: [14, 66], r: 2, to: [24, 150], v: [0, 3, 1] }],
      bumpers: [
        { ring: [24, 62, 11, 12], h: 1 }, { ring: [58, 110, 11, 12], h: 1 }, { ring: [24, 158, 11, 12], h: 1 },
        { ring: [58, 208, 11, 12], h: 1 }, { ring: [44, 278, 12, 13], h: 1 },
        { circle: [24, 50, 1], h: 2 }, { circle: [58, 122, 1], h: 2 }, { circle: [24, 146, 1], h: 2 }, { circle: [58, 220, 1], h: 2 },
      ],
      decks: [
        { path: [[38, 20], [27, 52]], w: 3, top: 0, s: "bridge" },
        { path: [[31, 69], [51, 103]], w: 3, top: 0, s: "bridge" },
        { path: [[51, 117], [31, 151]], w: 3, top: 0, s: "bridge" },
        { path: [[31, 165], [51, 201]], w: 3, top: 0, s: "bridge" },
        { path: [[54, 219], [46, 267]], w: 3, top: 0, s: "bridge" },
      ],
      movers: [
        { spin: [58, 110], len: 6, arms: 2, h: 1, period: 4600 },
        { spin: [24, 158], len: 6, arms: 2, h: 1, period: 5200, dir: -1 },
        { spin: [58, 208], len: 6, arms: 2, h: 1, period: 6200 },
      ],
      items: [[34, 66], [64, 104], [18, 162], [40, 14], [50, 214], [50, 240], [30, 112]],
      cps: [[24, 62], [58, 110], [24, 158], [58, 208]],
    },
    // 5-5 浮島の階段を登り詰め、高さ 16 段の塔の頂上グリーンへ
    {
      name: "天空の塔・最終グリーン", par: 5,
      desc: "浮島の階段を 4 段登り、最後は高さ 16 段の塔の頂上グリーンへ。中段の島には上段へのワープ",
      route: "安全：島をつなぐ登り坂の橋を一段ずつ ／ 近道：紫の渦で 2 段上の島へワープ・高弾道で上の島へ直接",
      size: [90, 300], wind: [2, 6], tee: [45, 10], cup: [50, 278], obBorder: 0,
      heights: [
        { set: 3, circle: [22, 66, 11] },
        { set: 6, circle: [66, 116, 11] },
        { set: 9, circle: [24, 166, 11] },
        { set: 12, circle: [64, 216, 11] },
        { set: 16, circle: [50, 276, 13] },
      ],
      paint: [
        { s: "void", rect: [0, 0, 89, 299] },
        { s: "rough", circle: [45, 12, 12] }, { s: "fairway", circle: [45, 12, 9] },
        { s: "rough", circle: [22, 66, 11] }, { s: "fairway", circle: [22, 66, 8] },
        { s: "rough", circle: [66, 116, 11] }, { s: "fairway", circle: [66, 116, 8] },
        { s: "rough", circle: [24, 166, 11] }, { s: "fairway", circle: [24, 166, 8] },
        { s: "rough", circle: [64, 216, 11] }, { s: "fairway", circle: [64, 216, 8] },
        { s: "rough", circle: [50, 276, 13] },
        { s: "green", circle: [50, 277, 9] },
        { s: "bunker", circle: [30, 160, 2.5] }, { s: "bunker", circle: [58, 222, 2.5] },
      ],
      warps: [{ at: [72, 122], r: 2, to: [64, 208], v: [0, 3, 1] }],
      bumpers: [{ ring: [50, 276, 12, 13], h: 1 }],
      decks: [
        { path: [[40, 22], [26, 57]], w: 3, ramp: [0, 3], s: "bridge" },
        { path: [[30, 70], [58, 110]], w: 3, ramp: [3, 6], s: "bridge" },
        { path: [[59, 123], [32, 160]], w: 3, ramp: [6, 9], s: "bridge" },
        { path: [[31, 172], [56, 210]], w: 3, ramp: [9, 12], s: "bridge" },
        { path: [[61, 226], [52, 265]], w: 3, ramp: [12, 16], s: "bridge" },
      ],
      items: [[45, 8], [22, 62], [66, 112], [24, 162], [64, 212], [46, 92], [44, 190], [57, 246]],
      cps: [[22, 66], [66, 116], [24, 166], [64, 216]],
    },
  ],
};

// ----- courses_battle/06_neon.js -----------------------------------
// =====================================================================
// courses_battle/06_neon.js  ―  STAGE 6「ネオンシティ」
//   光る立体都市。2 部屋のピンボール・ビルの屋上パルクール（エレベーターのワープ）・カオス混合（コンベア）・
//   S 字のメガハーフパイプ・全ギミック総動員の最終ホール。ダッシュパネルとワープが主役。
// =====================================================================

const STAGE_NEON = {
  id: "neon", name: "ネオンシティ", theme: "ネオン立体", themeId: "neon", planned: 5,
  holes: [
    // 6-1 2 部屋のピンボール（サイドレーンはダッシュパネル・中央の穴はジャックポットのワープ）
    {
      name: "ダブル・ピンボール", par: 4,
      desc: "バンパーだらけの部屋が 2 つ。サイドレーンは加速するダッシュパネル、中央のバンパー林の奥にはジャックポットのワープ穴",
      route: "安全：左右のレーン（ダッシュパネル）を転がして上る ／ 近道：中央のバンパー林を打ち抜き、奥の紫の穴に入れてグリーン前へワープ",
      size: [80, 250], wind: [0, 2], tee: [40, 8], cup: [40, 231],
      paint: [
        { s: "fairway", rect: [3, 3, 76, 246] },
        { s: "rough", rect: [3, 3, 76, 14] },
        { s: "fairway", rect: [32, 3, 48, 14] },
        { s: "boost", path: [[8, 44], [8, 104]], w: 3, v: [0, 12] },
        { s: "boost", path: [[72, 44], [72, 104]], w: 3, v: [0, 12] },
        { s: "boost", path: [[8, 140], [8, 196]], w: 3, v: [0, 11] },
        { s: "boost", path: [[72, 140], [72, 196]], w: 3, v: [0, 11] },
        { s: "green", circle: [40, 231, 9] },
      ],
      warps: [{ at: [40, 112], r: 1.5, to: [40, 136], v: [0, 3, 2] }],
      bumpers: [
        // 外周
        { rect: [2, 2, 2, 247], h: 2 }, { rect: [77, 2, 77, 247], h: 2 }, { rect: [2, 247, 77, 247], h: 2 },
        // スリングショット（ティー前の斜め）
        { path: [[12, 22], [24, 34]], w: 1.2, h: 1 }, { path: [[68, 22], [56, 34]], w: 1.2, h: 1 },
        // 第 1 室：レーンの仕切り・バンパー林・ワープ穴の囲い
        { rect: [14, 40, 14, 112], h: 2 }, { rect: [65, 40, 65, 112], h: 2 },
        { circle: [40, 52, 1.6], h: 2 }, { circle: [33, 64, 1.6], h: 2 }, { circle: [47, 64, 1.6], h: 2 },
        { circle: [26, 76, 1.6], h: 2 }, { circle: [40, 76, 1.6], h: 2 }, { circle: [54, 76, 1.6], h: 2 },
        { circle: [33, 88, 1.6], h: 2 }, { circle: [47, 88, 1.6], h: 2 },
        { path: [[34, 106], [37, 116]], w: 1.2, h: 1 }, { path: [[46, 106], [43, 116]], w: 1.2, h: 1 },
        // 2 部屋の仕切り（真ん中に往復ゲート）
        { rect: [3, 122, 31, 123], h: 2 }, { rect: [49, 122, 76, 123], h: 2 },
        // 第 2 室
        { rect: [14, 136, 14, 200], h: 2 }, { rect: [65, 136, 65, 200], h: 2 },
        { circle: [40, 146, 1.6], h: 2 }, { circle: [31, 158, 1.6], h: 2 }, { circle: [49, 158, 1.6], h: 2 },
        { circle: [24, 172, 1.6], h: 2 }, { circle: [40, 172, 1.6], h: 2 }, { circle: [56, 172, 1.6], h: 2 },
        // グリーン両脇のフリッパー状の壁
        { path: [[14, 204], [28, 216]], w: 1.2, h: 1 }, { path: [[65, 204], [52, 216]], w: 1.2, h: 1 },
      ],
      movers: [
        { spin: [26, 98], len: 4, arms: 2, h: 1, period: 3600 },
        { spin: [54, 98], len: 4, arms: 2, h: 1, period: 3600, dir: -1 },
        { slide: [[33, 122], [47, 122]], w: 3, h: 2, period: 3400 },
        { spin: [30, 190], len: 3, arms: 2, h: 1, period: 3200, dir: -1 },
        { spin: [50, 190], len: 3, arms: 2, h: 1, period: 3200 },
        { slide: [[30, 212], [50, 212]], w: 3, h: 1, period: 4600 },
      ],
      items: [[8, 30], [72, 30], [40, 82], [8, 116], [72, 116], [40, 130], [8, 206], [72, 206]],
      cps: [[8, 76], [40, 130], [72, 170], [40, 204]],
    },
    // 6-2 高層ビルの屋上を渡り歩く（エレベーター＝ワープ、ジャンプ台）
    {
      name: "屋上パルクール", par: 5,
      desc: "高さの違う 8 つのビルの屋上を渡り歩く。ビルの間は奈落の谷。右のビルには最上階直通のエレベーター",
      route: "安全：渡り廊下（橋）で低いビルから順番に ／ 近道：ジャンプ台で高いビルへ飛び移る・紫のエレベーターで奥のビルへワープ",
      size: [84, 300], wind: [1, 5], tee: [42, 10], cup: [43, 270], obBorder: 0,
      heights: [
        { set: 4, rect: [26, 0, 58, 22] },
        { set: 8, rect: [6, 40, 34, 72] },
        { set: 6, rect: [50, 50, 78, 84] },
        { set: 12, rect: [12, 98, 42, 128] },
        { set: 9, rect: [52, 112, 78, 142] },
        { set: 10, rect: [8, 166, 36, 196] },
        { set: 7, rect: [50, 176, 78, 206] },
        { set: 14, rect: [24, 246, 62, 290] },
      ],
      paint: [
        { s: "void", rect: [0, 0, 83, 299] },
        { s: "rough", rect: [26, 0, 58, 22] }, { s: "fairway", rect: [28, 2, 56, 20] },
        { s: "rough", rect: [6, 40, 34, 72] }, { s: "fairway", rect: [8, 42, 32, 70] },
        { s: "rough", rect: [50, 50, 78, 84] }, { s: "fairway", rect: [52, 52, 76, 82] },
        { s: "rough", rect: [12, 98, 42, 128] }, { s: "fairway", rect: [14, 100, 40, 126] },
        { s: "rough", rect: [52, 112, 78, 142] }, { s: "fairway", rect: [54, 114, 76, 140] },
        { s: "rough", rect: [8, 166, 36, 196] }, { s: "fairway", rect: [10, 168, 34, 194] },
        { s: "rough", rect: [50, 176, 78, 206] }, { s: "fairway", rect: [52, 178, 76, 204] },
        { s: "rough", rect: [24, 246, 62, 290] }, { s: "fairway", rect: [26, 248, 60, 258] },
        { s: "green", circle: [43, 270, 10] },
        { s: "jump", rect: [56, 76, 60, 79], v: [-8, 17, 13] },
        { s: "jump", rect: [22, 120, 26, 123], v: [0, 14, 17] },
        { s: "boost", rect: [32, 4, 52, 8], v: [0, 9] },
      ],
      warps: [{ at: [72, 70], r: 2, to: [64, 186], v: [0, 3, 1] }],
      walls: [
        { rect: [18, 52, 21, 55], h: 2 }, { rect: [62, 64, 65, 67], h: 2 }, { rect: [24, 108, 27, 111], h: 2 }, { rect: [60, 122, 63, 125], h: 2 },
        { rect: [20, 178, 23, 181], h: 2 }, { rect: [58, 192, 61, 195], h: 2 },
      ],
      decks: [
        { path: [[30, 18], [22, 44]], w: 3, ramp: [4, 8], s: "bridge" },
        { path: [[54, 18], [62, 54]], w: 3, ramp: [4, 6], s: "bridge" },
        { path: [[22, 68], [26, 102]], w: 3, ramp: [8, 12], s: "bridge" },
        { path: [[66, 80], [66, 116]], w: 3, ramp: [6, 9], s: "bridge" },
        { path: [[24, 124], [22, 170]], w: 3, ramp: [12, 10], s: "bridge" },
        { path: [[66, 138], [64, 180]], w: 3, ramp: [9, 7], s: "bridge" },
        { path: [[24, 192], [34, 250]], w: 3, ramp: [10, 14], s: "bridge" },
        { path: [[62, 202], [52, 250]], w: 3, ramp: [7, 14], s: "bridge" },
      ],
      items: [[42, 16], [20, 62], [64, 72], [28, 118], [66, 128], [28, 186], [66, 186], [43, 252]],
      cps: [[14, 56], [32, 104], [14, 186], [70, 190], [43, 254]],
    },
    // 6-3 地面が次々に変わるカオス・ミックス（氷 → 砂 → 池ジャンプ → 関門 → コンベア → 氷の輪のグリーン）
    {
      name: "カオス・ミックス", par: 5,
      desc: "氷の広場 → 砂丘 → ジャンプ台の池越え → 動くバンパーの関門 → 左右に流れるコンベアと溶岩だまり。地面が次々変わる",
      route: "安全：左の普通の芝の小道を進む（遠回り）／ 近道：ジャンプ台で池を飛び越え、関門の隙間とコンベアを抜ける",
      size: [84, 290], wind: [1, 5], tee: [50, 8], cup: [50, 266],
      hills: [{ x: 56, z: 66, rx: 20, rz: 6, h: 3 }, { x: 48, z: 80, rx: 14, rz: 5, h: 2 }],
      paint: [
        { s: "ice", rect: [26, 14, 80, 48] },
        { s: "bunker", rect: [26, 49, 80, 86] },
        { s: "jump", rect: [44, 87, 56, 90], v: [0, 12, 15] },
        { s: "water", rect: [26, 92, 79, 118] },
        { s: "rough", rect: [26, 119, 80, 240] },
        { s: "fairway", path: [[50, 120], [50, 168]], w: 14 },
        { s: "fairway", rect: [26, 170, 80, 214] },
        { s: "boost", path: [[30, 180], [76, 180]], w: 4, v: [9, 0] },
        { s: "boost", path: [[30, 202], [76, 202]], w: 4, v: [-9, 0] },
        { s: "lava", circle: [70, 191, 3.5] }, { s: "lava", circle: [34, 213, 3.5] },
        { s: "fairway", path: [[50, 218], [50, 252]], w: 16 },
        { s: "ice", ring: [50, 266, 11, 16] },
        { s: "green", circle: [50, 266, 9] },
        // 左の安全な小道
        { s: "fairway", path: [[48, 12], [12, 24], [12, 240], [38, 262]], w: 8 },
      ],
      walls: [{ rect: [22, 18, 23, 236], h: 2 }],
      bumpers: [
        { circle: [40, 26, 1.5], h: 2 }, { circle: [60, 34, 1.5], h: 2 }, { circle: [72, 22, 1.5], h: 2 },
        { rect: [26, 144, 44, 145], h: 2 }, { rect: [56, 144, 80, 145], h: 2 },
        { circle: [50, 230, 1.4], h: 2 },
      ],
      movers: [{ slide: [[45, 144], [55, 144]], w: 3, h: 2, period: 3000 }, { slide: [[36, 240], [64, 240]], w: 3, h: 1, period: 4200 }],
      trees: [[70, 60, 4], [34, 70, 4], [70, 130, 4], [34, 130, 4], [74, 226, 4]],
      items: [[50, 30], [60, 70], [12, 90], [50, 130], [12, 160], [50, 190], [12, 220], [62, 248]],
      cps: [[12, 60], [50, 124], [12, 150], [50, 222]],
    },
    // 6-4 S 字に曲がる巨大ハーフパイプ（底はダッシュパネル、ふちにはジャンプ台とワープ）
    {
      name: "メガ・ハーフパイプ", par: 4,
      desc: "深さ 12 段の巨大ハーフパイプが右へ、また左へと S 字に曲がる。底には加速パネル、壁を駆け上がって曲がれ",
      route: "安全：パイプの底を転がして進む（黄色いパネルで加速）／ 近道：ふち（尾根の細道）を一直線・左のふちの紫の渦でグリーン手前へ",
      size: [84, 272], wind: [0, 3], tee: [32, 8], cup: [32, 252],
      heights: [
        { set: 12, rect: [0, 0, 83, 271] },
        { pipe: 12, axis: "x", c: 32, half: 22, rect: [0, 14, 83, 79] },
        { pipe: 12, axis: "x", c: 32, c1: 52, half: 22, rect: [0, 80, 83, 129] },
        { pipe: 12, axis: "x", c: 52, half: 22, rect: [0, 130, 83, 169] },
        { pipe: 12, axis: "x", c: 52, c1: 32, half: 22, rect: [0, 170, 83, 209] },
        { pipe: 12, axis: "x", c: 32, half: 22, rect: [0, 210, 83, 271] },
        { set: 0, rect: [22, 0, 42, 13] },
      ],
      paint: [
        { s: "fairway", rect: [2, 2, 81, 269] },
        { s: "ice", path: [[14, 20], [14, 80], [34, 130], [34, 170], [14, 210], [14, 236]], w: 5 },
        { s: "ice", path: [[50, 20], [50, 80], [70, 130], [70, 170], [50, 210], [50, 236]], w: 5 },
        { s: "rough", path: [[78, 20], [78, 100]], w: 4 }, { s: "rough", path: [[4, 110], [4, 180]], w: 4 }, { s: "rough", path: [[78, 200], [78, 268]], w: 4 },
        { s: "boost", path: [[32, 28], [32, 62]], w: 3, v: [0, 12] },
        { s: "boost", path: [[52, 136], [52, 160]], w: 3, v: [0, 12] },
        { s: "green", circle: [32, 252, 9] },
        { s: "jump", rect: [74, 60, 77, 63], v: [-9, 15, 10] },
        { s: "bunker", circle: [32, 226, 3] },
      ],
      warps: [{ at: [6, 150], r: 2, to: [32, 222], v: [0, 3, 1] }],
      bumpers: [{ circle: [32, 70, 1.5], h: 2 }, { circle: [42, 105, 1.5], h: 2 }, { circle: [52, 166, 1.5], h: 2 }, { circle: [42, 190, 1.5], h: 2 }],
      items: [[32, 40], [78, 40], [32, 90], [52, 130], [4, 140], [70, 150], [42, 200], [78, 230]],
      cps: [[32, 56], [52, 120], [52, 176], [32, 222]],
    },
    // 6-5 全ギミック総動員グランドフィナーレ超ロング
    {
      name: "グランドフィナーレ・オールスター", par: 5,
      desc: "氷の坂 → 奈落のジャンプ → ピンボール → 2 階建てと溶岩 → ハーフパイプ → ネオン・コンベア → 高台グリーン。全部入り！",
      route: "安全：つり橋・下層・坂道を使って区間ごとに刻む ／ 近道：ジャンプ台と上層回廊、コンベアの紫の渦（高台の坂の下へワープ）で一気に駆け抜ける",
      size: [90, 316], wind: [1, 5], tee: [45, 8], cup: [45, 290],
      heights: [
        { set: 6, rect: [0, 0, 89, 26] },
        { ramp: [6, 0], path: [[45, 26], [45, 58]], w: 100 },
        { set: 0, rect: [0, 59, 89, 260] },
        { pipe: 5, axis: "x", c: 45, half: 18, rect: [0, 150, 89, 178], base: 0 },
        { set: 8, circle: [45, 290, 14] },
        { ramp: [0, 8], path: [[45, 264], [45, 278]], w: 10 },
      ],
      paint: [
        { s: "fairway", rect: [2, 2, 87, 26] },
        { s: "ice", rect: [2, 27, 87, 58] },
        { s: "fairway", rect: [2, 59, 87, 64] },
        { s: "jump", rect: [38, 60, 52, 63], v: [0, 13, 17] },
        { s: "void", rect: [0, 66, 89, 86] },
        { s: "fairway", rect: [2, 87, 87, 120] },
        { s: "water", ellipse: [72, 104, 9, 9] },
        { s: "rough", rect: [2, 121, 87, 149] },
        { s: "fairway", path: [[16, 122], [74, 134], [16, 146]], w: 8 },
        { s: "lava", circle: [50, 128, 3] }, { s: "lava", circle: [40, 140, 3] },
        { s: "fairway", rect: [2, 150, 87, 276] },
        // ネオン・コンベア（S 字に流れる加速パネル）と溶岩だまり
        { s: "boost", path: [[14, 186], [76, 200]], w: 4, v: [11, 2.5] },
        { s: "boost", path: [[76, 214], [14, 228]], w: 4, v: [-11, 2.5] },
        { s: "boost", path: [[14, 242], [45, 256]], w: 4, v: [9, 4] },
        { s: "lava", circle: [80, 207, 3] }, { s: "lava", circle: [9, 235, 3] },
        { s: "rough", circle: [45, 290, 14] },
        { s: "green", circle: [45, 290, 10] },
        { s: "jump", rect: [70, 272, 73, 275], v: [-11.4, 17, 6.4] },
      ],
      warps: [{ at: [76, 186], r: 2, to: [45, 262], v: [0, 3, 1] }],
      decks: [
        { rect: [6, 64, 9, 88], top: 0, s: "bridge" },
        { rect: [43, 121, 47, 149], top: 5 },
        { path: [[45, 113], [45, 120]], w: 5, ramp: [0, 5], s: "bridge" },
        { path: [[45, 150], [45, 157]], w: 5, ramp: [5, 0], s: "bridge" },
      ],
      walls: [{ rect: [5, 66, 5, 86], h: 1, anchor: true }, { rect: [10, 66, 10, 86], h: 1, anchor: true }],
      bumpers: [
        { circle: [30, 38, 1.4], h: 2 }, { circle: [60, 46, 1.4], h: 2 },
        { circle: [30, 100, 1.6], h: 2 }, { circle: [45, 108, 1.6], h: 2 }, { circle: [58, 96, 1.6], h: 2 },
        { circle: [30, 210, 1.4], h: 2 }, { circle: [60, 232, 1.4], h: 2 },
        // 高台グリーンの縁（南側の坂の入口だけ開いている）
        { path: [[51.3, 278.1], [55.3, 281.3], [57.8, 285.8], [58.5, 290.9], [57.1, 295.9], [54, 300], [49.6, 302.7], [44.5, 303.5], [39.5, 302.3], [35.3, 299.4], [32.5, 295.1], [31.5, 290], [32.5, 284.9], [35.3, 280.6]], w: 1.2, h: 1 },
      ],
      movers: [{ spin: [24, 108], len: 5, arms: 2, h: 1, period: 4200 }, { slide: [[24, 248], [66, 248]], w: 3, h: 1, period: 5200 }],
      items: [[45, 18], [8, 76], [30, 108], [45, 135], [74, 134], [45, 190], [20, 220], [70, 256]],
      cps: [[45, 92], [16, 140], [45, 182], [45, 250]],
    },
  ],
};

