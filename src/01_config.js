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
  SCENERY: { ON: false, MARGIN: 14 }, // 生成を速くするため既定はオフ（true で景色あり）

  // ホーム（ハブ）：3 つの端末（バトルゴルフ / ゴルフ / スコアアタック）を押すと各待機部屋へ飛ぶ
  HUB: { center: [1200, 70, 856], radius: 13 },
  ROOMS: {
    battle: { center: [1240, 70, 908], radius: 9, title: "バトルゴルフ",         floor: "roomBattle", trim: "trimBattle", color: "#ff7766", rgb: [255, 119, 102] },
  },
  WALL_HEIGHT: 7,          // ホーム・待機部屋を囲む見えない壁の高さ
  // 旧バージョン（ステップ1）のロビー。見つけたら一度だけ片付ける
  LEGACY_LOBBY: { center: [1036, 70, 960], radius: 8, pad: [1036, 70, 963] },
  ORPHAN_SWEEP_MS: 5000,
  // 使わなくなった場所（旧ノーマル / スコアアタックのコース・待機部屋、旧バトルの景色）を Air にする。
  //   ワールドに 1 回だけ（終わったら MARK に目印ブロックを置き、次の起動からは何もしない）
  CLEANUP: {
    ON: true,
    MARK: [1000, 8, 1000],       // 完了の目印（地下深く）
    RECTS_PER_TICK: 40,          // 1 tick の setBlockRect 回数の上限
    MS_PER_TICK: 8,
    // [x1, y1, z1, x2, y2, z2]（両端含む）
    BOXES: [
      [ 984, 56,  984, 1105, 130, 1345],   // 旧ノーマルのコース（景色込み）
      [1184, 56,  984, 1305, 130, 1345],   // 旧スコアアタックのコース
      [1384, 56,  984, 1399, 130, 1345],   // 旧バトルの景色（左右・前後のはみ出し。コース本体 1400..1489 / 1000..1329 は除く）
      [1490, 56,  984, 1505, 130, 1345],
      [1400, 56,  984, 1489, 130,  999],
      [1400, 56, 1330, 1489, 130, 1345],
      [1148, 62,  896, 1172,  86,  920],   // 旧ノーマル待機部屋
      [1188, 62,  906, 1212,  86,  930],   // 旧スコアアタック待機部屋
    ],
  },   // 管理外のメッシュ（再起動前の旗など）を探して消す間隔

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
  BUILD_MS_PER_TICK: 32,         // 1tick あたりに生成へ使う最大時間（ms）。重いサーバーでも tick を止めない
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
    BAR_SEGMENTS: 20,      // 文字のゲージ（画面下）のマス数
    // 縦のパワーゲージ（ボールの横に立つメッシュ。構えた瞬間から上下に動く）。マスの色 = その強さで打った時に止まる場所
    BAND_SEGMENTS: 10,     // 縦ゲージのマス数（= 落下予測の回数。多いほど重い）
    BAND_INTERVAL_MS: 450,
    BANDS_PER_TICK: 2,     // 1 tick に計算するマス数（重さ対策で何 tick かに分ける） // 向き・クラブを変えた時に色を計算し直す最短間隔
    BAR_SIDE: 1.7,         // ボールから右へ何ブロック離して立てるか
    BAR_H: 3.2,            // 縦ゲージの高さ（ブロック）
    OUTCOME: {             // 止まる場所ごとの色（hex は画面下の文字ゲージ・rgb は縦ゲージ）
      cup:     { hex: "#ffd84a", rgb: [1, 0.85, 0.15], name: "カップ" },
      green:   { hex: "#a8ff7a", rgb: [0.6, 1, 0.45], name: "グリーン" },
      fairway: { hex: "#3fcf5a", rgb: [0.2, 0.78, 0.3], name: "フェアウェイ" },
      rough:   { hex: "#2e7d32", rgb: [0.12, 0.42, 0.14], name: "ラフ" },
      bunker:  { hex: "#e8d08a", rgb: [0.92, 0.8, 0.5], name: "バンカー" },
      water:   { hex: "#3a8dff", rgb: [0.15, 0.45, 1], name: "水" },
      lava:    { hex: "#ff4a1a", rgb: [1, 0.25, 0.05], name: "溶岩" },
      ob:      { hex: "#555555", rgb: [0.2, 0.2, 0.2], name: "OB" },
      void:    { hex: "#222222", rgb: [0.05, 0.05, 0.08], name: "奈落" },
      ice:     { hex: "#9ff0ff", rgb: [0.6, 0.95, 1], name: "氷" },
      gimmick: { hex: "#ff9a3a", rgb: [1, 0.6, 0.2], name: "ギミック" },
    },
    PRESS_GAP_MS: 190,     // AltAction 長押しリピートを1回の押下として扱う間隔
    LAG_COMP_MS: 90,       // 通信遅延の補正（決定クリックの瞬間より少し前のゲージ値を採用）
  },

  // ---- 方向指定（エイム）：1 回目の押下でマップ視点 + 落下予測を表示 ----
  // ---- スイングの向き（実機で逆に振っていたので左右を反転。前後が逆なら FLIP_X: true） ----
  SWING: { MIRROR: true, FLIP_X: false },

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
  HOLE_END_DELAY_MS: 4200,
  FINAL_DELAY_MS: 9000,
  LOBBY_COUNTDOWN_MS: 8000,     // 待機部屋でスタートパッドを踏んでから開始までの受付時間
  MAX_OVER_PAR: 5,              // パー+5 打でホールアウト扱い（ギブアップ）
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
    roomBattle:["Red Concrete", "Red Wool", "Stone Bricks"],
    termBattle:["Dark Red Brick", "Red Concrete", "Block of Gold"],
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
