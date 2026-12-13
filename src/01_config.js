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
