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
