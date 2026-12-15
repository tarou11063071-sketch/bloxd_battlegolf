# CLAUDE.md — Bloxd Golf（Bloxd.io World Code）

Bloxd.io のワールドコードで動く本格ゴルフゲーム。段階的に制作中。

**モードはバトルゴルフのみ**（6ステージ×5ホール＝30ホール、1〜8 人の乱戦＋全17種アイテム＋CPU 0〜7 人・強さ 3 段階＋ミックス）。
通常ゴルフ・スコアアタックは軽量化のため削除済み（`MODES` / `ARENAS` / `ROOMS` は battle だけ）。

ホーム（バトル端末）→ 待機部屋 → ラウンド。ショットは **2 押し**：「①構える（ボールの後ろの三人称＋落下予測。縦のパワーゲージがすぐ上下に動き出し、その間に ←/→・マウスで向き、1〜4 でクラブ。M でマップ視点）→②ショット」。クラブはゲージと同期して上がる（`Anim.gaugeSwing`）。軌道・落下点マーカー・グリーンの狙い線は出さない。
スイングの向きは `CFG.SWING`（実機で逆だったので `MIRROR: true`＝左右反転。前後が逆なら `FLIP_X`）。景色（`SCENERY.ON`）は生成を速くするため既定オフ。重い処理は `api.isNearInterrupt()` で途中で止める（ゲージの色は `BANDS_PER_TICK` ずつ計算）。
パワーゲージはボールの右に立つ**縦のメッシュゲージだけ**（`CFG.GAUGE.BAND_*`・`BAR_*`。黒い枠＋クラブ名・白カーソル・⛳＝カップまでの強さ・金の線＝ジャスト帯）。画面下の横ゲージは無し、右 HUD の一番上に「パワー %・止まる場所」を出す。**マスの色 = その強さで打った時に止まる場所**（`CFG.GAUGE.OUTCOME`：水=青・溶岩=赤・OB=灰・奈落=黒・バンカー=砂・グリーン=黄緑・カップ=金…）。`06_session.js` の `updateBands` が `BAND_SEGMENTS` 回の `BallPhysics.predict` で計算（向き・クラブ変更時に `BAND_INTERVAL_MS` ごと）。
カメラは**構え〜打った瞬間だけ三人称**、打ったら `CFG.CAM.AFTER_SHOT_MS` で一人称に戻る（ラウンド中は `maxPlayerZoom 0` で三人称ズームを禁止、終われば戻す）。バトルは全員が横一列（`BATTLE.TEE_HALF_W` の横長ティー・`TEE_SPACING` 間隔）に並んでスタート。

## ビルド・テスト

```bash
node build.js            # src/*.js を連結 → dist_world_code.js、構文チェック・起動チェック・全ホールのコンパイル確認
                         # バトル 30 ホールはボックス数 3〜8・CP・route の有無・CPU AI(CpuPlanner) で実際にクリアできるか・
                         # ティーと全チェックポイントからカップまで歩いて行けるか（CpuWalk）も検査
node build.js --smoke    # さらにモック api 上でボットが全モードを完走する統合テスト（10 シナリオ。全 6 ステージ・CPU 戦・再起動・途中退出・片付け・見えない壁も検査）
node build.js --smoke --verbose
SMOKE_ONLY="solo vs 3" SMOKE_TRACE=1 node build.js --smoke   # 1 シナリオだけ・バトルの位置を 10 秒ごとに表示（SMOKE_DUMP=1 + --verbose で全メッセージ）
```

- **dist_world_code.js は生成物**。直接編集せず `src/` を直して再ビルドする。生成物もコミットする（ユーザーがそのまま Bloxd に貼るため）。
- 貼り付け方：Bloxd.io のワールドで F8 → World Code に dist_world_code.js の中身を全部貼って保存。
- smoke テストは「ホーム→端末→待機部屋→開始の導線 / 2 押しショットで全ホール完走・構え中にゲージの色（予測結果）が出る / バトル全 17 アイテム使用 / 全 6 ステージ × 5 ホール完走（バトルのボットは CpuPlanner で打つ）/ 1 人バトルで CPU 3 人（ミックス）参戦（人型 NPC・`!cpu`）/ スイングのアニメーション・カートの乗り物・地雷ブロック・体の小物が出る / 例外ログ 0 / 終了後メッシュ 0 個・景色も含めアリーナのブロック 0 / モックに無い api を呼んでいない」を確認する。新しい api を使ったら `test/mock_api.js` にも実装を足すこと（足さないと UNKNOWN_API で失敗する＝実在確認の強制）。

## ファイル構成（src/*.js をファイル名順 → src/courses_battle/*.js をファイル名順に連結）

| ファイル | 役割 |
|---|---|
| `src/00_util.js` | `U`(数学・時間)、`Log`、`A`(api の安全呼び出し。`Virt` の仮想 id `cpu:N` は CPU に回す)、`guard()`、`Blocks`(ブロック名検証・テーマ別候補)、`Items`(アイテム名検証)、`Db`(プレイヤー DB) |
| `src/01_config.js` | `CFG`：アリーナ/ホーム/待機部屋の座標・物理・地面・クラブ・ゲージ・方向指定・バトル・**17 アイテム定義と数値**・ギミック(`GIMMICK`)・弾道(`TRAJ`)・テーマ・報酬・ブロック候補・効果音。**調整はまずここ** |
| `src/02_course_gen.js` | `CourseGen.compile(設計図)` → セル格子、`Course(grid, arena)` 地形クエリ（2 層 `level()`：橋/トンネル/2 階建て、ジャンプ台、斜面、動くバンパー `updateMovers`、テーマ別挙動・動的障害物）、`Scenery`（コースの周りのテーマ別の景色。純関数）、`makeBuilder(arena)` tick 予算制のブロック設置（コース＋景色の差分生成） |
| `src/04_ball_physics.js` | `BallPhysics`：重力・風・バウンド・転がり・坂の加速・木・橋/天井・バンパー反射・ジャンプ台・カップ・マグネット・`push`(外力)・`predict`(落下予測)・`withTraj`(弾道)。api を呼ばない |
| `src/05_mesh_fx.js` | `MeshMgr`(メッシュ一元管理・寿命付き `createTemp`/`sweep`・乗り物 `vehicle`)、`Anim`(人型のアニメーション：構え/テークバック/ダウンスイング/歩き/殴り/喜び・クラブを持たせる)、`Timers`、`Fx`(パーティクル・爆発・効果音) |
| `src/06_session.js` | `Coins`、`MODES`、`Core`：全モード共通のセッションエンジン（ホール生成→紹介→プレイ、**2 押しショット操作・色つき縦ゲージ**、ボール進行、池/OB/カップイン/ギブアップ） |
| `src/09_mode_battle.js` | `MODES.battle`：同時スタート・走って打つ・チェックポイント・クラブ殴り・ダイブ・複合ポイント（着順＋打数＋KO）・オーバータイム・CPU 参戦 |
| `src/10_items.js` | `BItems`：紫スーツケース・順位連動の抽選・所持 3 個(6〜8 番)・捨てる・全 17 種の効果・追尾ロケット/地雷/竜巻/レーザー/シールド/壁 |
| `src/10b_cpu.js` | `CpuPlanner`（道のり距離マップ＋物理予測でショット選択。上位候補は角度・強さをずらして再検査＝池・OB を避ける。同じ所から池・OB が続くと `caution` でブレ幅・罰を大きく見て刻む。build のクリア検査にも使う）、`CpuWalk`（歩行グラフ：地面と橋の 2 層・1 段の段差・ジャンプ台の着地・ワープ。カップからの逆 Dijkstra で次の一歩）、`Cpu`（Person メッシュ＋NPC スキンの人型の仮想プレイヤー。重力・段差ジャンプ・氷で滑る・バンパーで弾かれる体。8 人のキャラ（`CFG.BATTLE.CPU_ROSTER`：速さ・精度・アイテム好き・殴り好き・セリフ）× 強さ（`CPU_LEVELS` easy/normal/hard、mix は混在）。アイテムボックスへ寄り道・飛んでくる弾をダイブでかわす・地雷をしゃがんで解除・首位を狙ってアイテム・チャットでひと言。作れなければ Box） |
| `src/11_hub.js` | `Hub`：ホーム（3 端末）・待機部屋・エントリー/カウントダウン/キュー・救出・保護範囲 |
| `src/11c_cleanup.js` | `Cleanup`：旧ノーマル/スコアアタックのコース・待機部屋・旧バトルの景色（`CFG.CLEANUP.BOXES`）を tick ごとに少しずつ Air に。終わったら `CLEANUP.MARK` に目印を置き、次回からは何もしない |
| `src/12_ui.js` | `UI`：RightInfoText HUD・ゲージ/ガイド(middleTextLower)・メッセージ |
| `src/13_main.js` | Bloxd コールバック登録（エントリポイント）・チャットコマンド |
| `src/courses_battle/00_index.js` | `BattleCourses`：ステージ登録（`STAGE_*` を遅延参照） |
| `src/courses_battle/01_meadow.js`〜`06_neon.js` | `STAGE_MEADOW` … `STAGE_NEON`：各ステージ 5 ホールの設計図（純データ）。グリーンパーク / デザートキャニオン / フロストバレー / マグマフォートレス / スカイアイランド / ネオンシティ |
| `test/mock_api.js` / `test/smoke.js` | node 用モック api と統合テスト |

### モードの作り方（`MODES[mode]` のフック）
`holes(opts)`, `onStart`, `onHoleBuilt`, `onPlay`, `canShoot(s,pl)→true|理由`, `gaugeMul`, `modifyShot(s,pl,opts,preview)`, `onShot`, `onLand`,
`onShotEnd(s,pl,kind)`（kind = stop / penalty-pending / penalty / cup / giveup）, `ballMagnet`, `onBallMoved`, `onPressItem`, `onSelectSlot`, `onRetry`,
`onTick`, `onClearHole`, `onLeave`/`afterLeave`, `finish`, `onEnd`, `hudStatus`。セッションは `Core.get(mode)`、アリーナは `CFG.ARENAS[mode]`。
タイマー group・メッシュ tag は `Core.tag(s, name)`（= `"s<id>:<name>"`）で付け、ホール/セッション終了で一括削除される。

連結後は 1 つのスクリプトになる。トップレベルの名前（`CFG`, `U`, `Golf` …）は全ファイル共通の名前空間なので衝突させないこと。各モジュールは IIFE で閉じ、トップレベルで他モジュールを**呼ばない**（呼ぶのはコールバック実行時のみ）。

## Bloxd.io API の制約・確認済み事項

公式ドキュメント（`https://github.com/Bloxdy/code-api` の README / API_REFERENCE.md / CALLBACKS.md / CLIENT_OPTIONS.md / ENTITY_SETTINGS.md / PARTICLES.md / HOW_TO.md）で確認した上で使っている。

- コールバックはグローバル代入で登録：`tick = (ms) => {}`。`tick` は 20 回/秒。
- **例外を callback の外に漏らさない**：全コールバックを `guard()` で包む。任意の api は `A.call` / `A.quiet`（存在チェック + try/catch）。
- `onPlayerAltAction` は右クリック / E / モバイルタップで発火し、**押しっぱなしだと 50〜150ms ごとに連続発火**する → `CFG.GAUGE.PRESS_GAP_MS` 以内の連続は 1 回の押下として扱う。`onPlayerClick(wasAltClick)` も予備で受ける（同じ判定で重複は 1 回にまとまる）。
- `onPlayerAttemptAltAction` で `"preventAction"` を返すと `onPlayerAltAction` まで止まる恐れがあるので使わない。
- **名前の公式リスト**：`test/data/BLOCK_NAMES.txt` / `ITEM_NAMES.txt`（code-api リポジトリから取得）。モックはこのリストで検証するので、リストに無い名前は smoke で例外になる。新しい名前は必ずここで確認。
- ブロック名は `api.blockNameToBlockId(name, true)`（無効なら null）で起動時に検証し、`CFG.BLOCKS` の候補から先頭の有効なものを使う（`Blocks.get(key)`）。直接ブロック名を書かない。
- アイテム名は `api.getInitialItemMetadata` で検証して候補から選ぶ（`Items.pick`）。
- 未ロードチャンク：`api.getBlock` は `"Unloaded"` を返す。`api.isBlockInLoadedChunk` で確認し、未ロード列は後回し→プレイヤー（見学台）を近くへ移して再試行→`BUILD_GIVEUP_MS` で強制設置。
- `api.setBlock` / `setBlockRect` は大量設置向けに最適化済み。それでも 1 tick の設置量は `CFG.BUILD_BUDGET_PER_TICK` で制限する。
- **景色**（`Scenery`）：コースの外側 `CFG.SCENERY.MARGIN` 列（既定 22）にテーマ別の地形・木・メサ・雪山・尖塔・雲・ビル街を置く。ワールド座標基準のノイズなので同じテーマのホールが続けば景色はほぼ同じ → 列ごとの中身（実ブロック名の区間）を記録して、変わらない列は書かない。アリーナで使う範囲は `BuilderStatic.extent()`（保護・残骸掃除・smoke の片付け検査もこれを使う）。アリーナ間隔 200 なので MARGIN は 50 未満に。
- **生成の書き込み**：1 列の中身をいったん集め（後勝ち）、x 方向に続く同じ区間（y1, y2, ブロック）を 1 回の `setBlockRect` にまとめる（api 呼び出しは従来の約 1/7。smoke の `blockCalls`）。
- **生成の順番**：コースの列（+1 の縁）を先に作り、できたらすぐプレイ開始。景色・はみ出しの掃除はプレイ中に裏で `BUILD_BG_BUDGET_PER_TICK` ずつ。1 tick の生成は `BUILD_BUDGET_PER_TICK` ブロックかつ `BUILD_MS_PER_TICK` ms まで。未ロードのチャンクは `BUILD_GIVEUP_MS` で強制設置。
- **生成待ちのミニゲーム**（`CFG.MINIGAME`）：見学台を半径 `PLATFORM_R` の広い台＋見えない壁にして、浮かぶスター（メッシュ）に触れると +1。ホール開始で結果発表・1 位にコイン。
- **ミニマップ**（`CFG.MINIMAP`）：右 HUD に ■ の色でホールの形（地面・橋）とカップ・自分・自分のボール・ライバルのボール。
- **自動の地形・構造物**（バトル。`CFG.AUTO_DECOR`・テーマの `decor`）：ラフにこんもりした丘、塔（見張り台つき）・家（屋根）・アーチ・柱。ホール id のハッシュで決まり、打つライン・ティー・カップ・CP・アイテムの近くは避ける（`02_course_gen.js` の `autoDecor`）。
- フェアウェイ・グリーンは芝刈りの縞（`CFG.STRIPES`、ブロック候補 `fairway2` / `green2`。テーマが地面を上書きしていれば縞なし）。
- **生成は差分方式**（`makeBuilder`）：列ごとに前回置いた非 Air の範囲・地表・土を記録し、次のホールでは変わった所だけ書く（上空の Air 掃除は前回の一番上まで、土は地表の下 `SOIL_SKIN` 段＋崖の側面だけ）。記録が無い（再起動直後の）最初の 1 回だけ全範囲を掃除する。1 ホールの書き込み量は従来の 1/5〜1/40。
- メッシュ：`api.attemptCreateMeshEntity("Box", {width,height,depth,diffuseColor,emissiveColor}, name, {doPhysics:false})` → `api.setPosition` で移動。**上限 400 個（物理なし）**、各プレイヤーに見えるのは同種の近い 100 個まで。削除は `api.deleteEntity`（失敗時 `deleteMeshEntity`）。
  - **必ず `MeshMgr.create(tag, …)` 経由で作る**。タグ：`Core.tag(s,"ball:<pid>")`、`Core.tag(s,"hole")`（旗）、`Core.tag(s,"aim:<pid>")`（落下予測マーカー）、`Core.tag(s,"fx…")`（爆発・レーザー・氷・竜巻・弾・カート・アイテムボックス）、`"hub"`（ホーム端末・常駐）。ホール切替・退出・終了で `destroyTag/destroyPrefix`。
  - **再起動対策**：ワールドコードを保存し直すと MeshMgr の記録は消えるがメッシュはワールドに残る（＝旗やボールが残るバグの原因）。
    `Main.tick` が `CFG.ORPHAN_SWEEP_MS` ごとに `MeshMgr.sweepOrphans(範囲)`（`getEntitiesInRect` で 3 アリーナ＋ホーム＋待機部屋＋旧ロビーを走査）し、
    プレイヤー以外で記録に無いエンティティを deleteEntity する。**ゲーム範囲内に手動で置いたメッシュ・Mob も消える**点に注意。
  - 演出メッシュは **`MeshMgr.createTemp(tag, …, ttlMs)`**（寿命付き）。`Main.tick` が毎 tick `MeshMgr.sweep()` で期限切れを deleteEntity する。
  - 軌跡・花火・水しぶきは `api.playParticleEffect`（エンティティを作らないので上限を消費しない）。テクスチャ名は PARTICLES.md の一覧から（`glint`, `square_particle`, `bubble`, `pixel_puff_6` など）。色は 0–255 + alpha 0–1。
- カメラ：`setClientOption(pid, "gameCamera", {mode:"follow", target: ballMeshId, offset, …})` でボール追従、`{mode:"path", keyframes}` でホール紹介、`{mode:"default"}` で戻す。
- HUD：`RightInfoText`（CustomTextStyling 配列）。ゲージは `middleTextLower`。大きな告知は `queueMiddleTextUpper`（`queueMiddleTextLower` はゲージと競合するので使わない）。
- コイン：`api.setCurrency(pid, "golfcoin", {amount, icon:"coins", persistent:true})` で定義してから `giveCurrencyAmount`。
- 構えのカメラ：既定は `{mode:"fixed"}` でボールの後ろ（`CFG.CAM.AIM_BACK/AIM_UP`、遠くを狙うほど高く）。M キーでマップ `gameCamera {mode:"frame", targets:[ボール, カップ, 落下点, 停止点], viewElevation, viewHeading}`。パワー中もボールの後ろ。打ったら一人称（`mode:"default"`）。
- ホーム端末：`BloxdBlock` メッシュ + `setTargetedPlayerSettingForEveryone(eId,"interactable",true)` / `"interactionPrompt"` → `onPlayerAltAction` の `targetEId` で判定（台座ブロック・パッドでも可）。
- 方向調整：`customButtons`（ArrowLeft / ArrowRight / KeyX / KeyR / KeyF）＋ `onPlayerPressedButton` / `onPlayerReleasedButton`。
- バトルの乱戦：`onPlayerDamagingOtherPlayer`（クラブ殴り→スタン。`"preventDamage"` を返す）、`onPlayerDamagingMeshEntity`（CPU を殴る）、`onAttemptKillPlayer`（`"preventDeath"`）、`onPlayerDropItem`（Q で捨てる→`"allowButNoDroppedItemCreated"`）、`setOtherEntitySetting(pid,eId,"canSee"|"canAttack")`（チェックポイントの赤/緑を人ごとに・バトル中だけ殴れる）、`isPlayerCrouching`（地雷解除）、`getPlayerTargetInfo`（レーザーの着弾点）、client option `invincible:false`（バトル中）/ `groundFrictionScale`（氷）。
- バトルの妨害：`applyImpulse`（ノックバック）、`setVelocity`（地雷・凍結・ジャンプ台）、`setClientOptions {speedMultiplier, jumpAmount}`（カート・コーヒー・ブーツ・スタン・凍結）、`setPlayerOpacity`（ゴースト）。
- アイテムの見た目は**右クリックしても何も起きない素材アイテム**（`Siege Core` `Choir Bell` `Frost Shard` …）を使う。食べ物（食べて消える）・乗り物（設置される）・投擲物・武器・ブロックは使わない。
- **型付き配列（`Uint8Array` `Float64Array` `ArrayBuffer` など）は Bloxd のエンジンに無い**（起動時に "is not available" で止まる）。普通の配列 `new Array(n).fill(0)` を使う。build.js が検出してエラーにし、モックでも undefined にしてある。
- 見えない壁：`Invisible Solid`（公式リストで確認済み）。ホーム・各待機部屋の外周に高さ `CFG.WALL_HEIGHT`。
- **人型・アニメーション**（MESH_ENTITY_DOCS.md / SKINS_AND_POSES.md / README の AnimationSchema）：
  - CPU：`attemptCreateMeshEntity("Person", {size, pose:"standing", textures:{head:"general"}})`（NPC スキンは head に指定）、`lockHeadToBody` で体ごと `setEntityRotation(eId, 0, yaw, 0)`。
  - `api.animateEntity(eId, {animationDurationMs, loop, nodeAnimations:{ArmRightMesh:{timeline:[{timeFraction, rotation:[x,y,z]ラジアン}]}}}, 0, speed)`、`null` で停止。ノード名は `EntityNamedNode`（TorsoNode / HeadMesh / ArmRightMesh / ArmLeftMesh / LegLeftMesh / LegRightMesh）。プレイヤーにもかける。
  - `updateEntityNodeMeshAttachment(eId, node, "Box"|"BloxdBlock"|null, opts, offset, rotation)`：CPU のクラブ（右腕）、アイテムの小物（光輪・バネ・カップ。人の右腕はアイテムを持つので使わない）。
  - カート：`attemptSpawnVehicle("Lime Kart", x,y,z, {spawnerId})` → `setPlayerVehicle(pid, vId, 0)` → 終了時 `exitPlayerVehicle` → `despawnVehicle`（`MeshMgr.vehicle` が管理。物理メッシュ上限 100 に数える）。
  - Box メッシュの `texture`（ブロック名）で氷・金属の見た目、`BloxdBlock` メッシュで地雷の爆弾ブロック。
- その他使用中：`setDirectionArrow`（カップ方向・バトルでは自分のボール方向も）、`groundArrowPath`（グリーン上の狙い線）、`customButtons`（F キーでショット）、`setSelectedInventorySlotI`（おすすめクラブ自動選択）、`shakePlayerCamera`。

### 実機で要確認（ドキュメントに明記がなく推測しているもの）
- 効果音名（`CFG.SFX`）。`equip_leather1` 以外は推測。存在しなくても静かに無視される。
- Box メッシュの原点が中心か底面か → 浮く/埋まるなら `CFG.MESH_ORIGIN_CENTER = false`。
- 左右の向き（フック/スライス表示・風の左右矢印）は Babylon 系の左手座標（+z 前方で右が +x）を前提。
- ブロック候補（`Lime Wool` / `Lime Concrete` / `Green Wool` / `Oak Log` / `Oak Leaves` / `Glass` …）やテーマ用（`Sandstone` / `Snow` / `Lava` / `Obsidian` / `Cyan Concrete` …）はドキュメント例（`Red Concrete`, `Grass Block`, `Stone Bricks`, `Block of Gold` …）からの類推。無効なら自動で次の候補になる。
- アイテムの見た目（`CFG.ITEMS[*].items`）は候補の先頭から有効なものを使い、最後は確実にある `Iron Bar` / `Diamond Sword`。
- `applyImpulse` / `setVelocity` の強さ（ノックバック 6〜16、地雷 26）は SNIPPETS の例（9 前後）からの推測。弱すぎ/強すぎなら `10_items.js` の数値を調整。
- `speedMultiplier: 0.02` / `jumpAmount: 0` でスタン・凍結中に動けなくしている。
- `gameCamera` の `frame` モードで見下ろし角 `CFG.AIM.MAP_ELEVATION` が効くか。`maxPlayerZoom: 0` で一人称に固定できるか（F5 の三人称切替も止まるか）。fixed カメラ中にマウスで向きが変えられるか（変えられなければ ←/→ で調整）。
- 人のジャンプ台（`setVelocity` に `GIMMICK.PLAYER_PAD_H/V` を掛けた値）で狙った島に届くか（空中島の多くのジャンプ台はボール用で、人は橋を渡る想定）。ダッシュパネル（`GIMMICK.BOOST_PLAYER`）・ワープの人への効き方。
- CPU の動き（`CPU_SPEED`・重力・段差ジャンプ）が実際のプレイヤーと比べて速すぎ/遅すぎないか。ダッシュパネル/ワープの色（`Yellow Neon` / `Purple Neon` / `Magenta Neon` …）の見た目。ボールの軌道は物理で検証済みだが、人の重力・空気抵抗は Bloxd 側なので要調整。
- 氷の `groundFrictionScale`（`GIMMICK.ICE_FRICTION`）の効き具合、`Lava` ブロックに触れた時の Bloxd 標準ダメージ（`onAttemptKillPlayer` で死亡は止めている）。
- `canSee` を人ごとに切り替えたメッシュの見え方、`invincible:false` でクラブ殴りの `onPlayerDamagingOtherPlayer` が来るか。
- スイングの回転軸と向き（`Anim` のキーフレーム。x=前後に振る・z=左右・y=ひねり と仮定）。逆に振っていたら `05_mesh_fx.js` の符号を反転。プレイヤー本体への `animateEntity` が標準の歩き・持ち物の動きとどう混ざるか。
- Person メッシュの原点（足元と仮定）と `setEntityRotation` の yaw の向き（`atan2(dx, dz)` と仮定）。CPU が横を向いて歩いていたら `10b_cpu.js` の `syncMesh` を調整。
- カートの乗り物に `setPlayerVehicle` で乗せた時の操作感・`speedMultiplier` の効き方（`ITEM_FX.CART_SPEED_VEHICLE`）。乗り物が出せない／すぐ降りる場合は Box のゴルフカート模型で代用。
- 景色に使うブロック（`Moonstone Explosive`（地雷）・`Cyan Neon` などのネオン・`Magma`・`Cherry Leaves`・`Snowy Messy Stone` …）は公式リストにあるが見た目は未確認。花（`Red Tulip` など）が浮かずに草の上に立つか。

## コースの仕組み（データ記録 → 都度生成）

- 設計図（`03_courses_normal.js` の形式はファイル先頭コメント参照）を `CourseGen.compile` で W×L のセル格子に展開：地面種別 `SURF`、整数高さ `h`、固体障害物（幹・壁・杭）、葉の範囲。
- **物理はブロックを読まずに格子を参照**（`Course`）。チャンク未ロードや設置漏れでボール挙動が壊れない。
- 専用エリア（アリーナ、モードごと）：ホールローカル (x,z) → ワールド `(ARENAS[mode].x + x, BASE_Y + h, ARENAS[mode].z + z)`。z がティー→グリーン方向。空中の浮島として生成（地表の下 `FLOOR_DEPTH` 層の土、上は `CLEAR_HEIGHT` まで Air で掃除）。前ホールより狭い場合ははみ出し部分を Air で消す。
- 地面：`0 void / 1 rough / 2 fairway / 3 green / 4 bunker / 5 water / 6 ob / 7 tee / 8 ice / 9 jump / 10 lava / 11 boost / 12 warp`。ホールの大きさは W≤90・L≤`MAX_HOLE_L`(330)。void は何も置かない（空中島ステージ。ボールが落ちたら OB）。外周 `obBorder`(既定2) は OB。池は周囲より 1 段低く（水が流れ出ない）、バンカーは 1 段沈む、グリーン・ティーは平らにならす。カップはグリーン中央付近の 1 ブロックを Air に。
- テーマ（`theme`）：`CFG.THEMES` でブロック候補と地面挙動（氷は転がり減速が小さい等）・ハザード名（溶岩）を上書き。
- バトル用は `items: [[x,z],…]` でアイテムボックス位置（3〜6 個）、`cps: [[x,z],…]` でチェックポイント（順番）、`route` で安全／近道ルートの説明。
- 地形ギミックのキー（書式は `02_course_gen.js` 先頭コメント）：
  - `heights`：`{set|add, 図形}` / `{ramp:[h0,h1], path, w}`（螺旋・滑り台）/ `{pipe:深さ, axis, c, c1?, half, rect, rel?}`（ハーフパイプ・曲がる溝）/ `{cone:[中心,外周], circle}`（火山）/ `{pyramid:h, rect, step}`。高さは `H_MIN..H_MAX`（-4..18）。
  - `paint` の `s:"ice" | "jump"(v:[vx,vy,vz]) | "lava" | "void" | "boost"(v:[vx,vz])`。boost＝ダッシュパネル（転がるボールをその向き・速さまで加速、人も押し出す。矢印模様で描く）。
  - `warps:[{at:[x,z], r?, to:[x,z], v?:[vx,vy,vz]}]`：ワープの渦。入ったボール・人が `to` へ飛ぶ（出口は void・池・溶岩・別のワープ不可）。ジャンプ台の `v` はボールにそのまま入る速度（重力 12）。狙った所に落ちるかはスクラッチの padcheck 的に `BallPhysics` で確かめる。
  - `bumpers`（壁と同じ図形 + `h`。`ring:[x,z,内,外]` も可）/ `decks`（宙に浮いた床：`{図形, top | ramp+path, t, s:"bridge"|地面種別}`。void の上でも可。下はくぐれる。床の高さ＝地面と同じなら壁・バンパーの「切れ目」になる）/ `movers`（`{spin:[x,z], len, arms, h, period, dir}` / `{slide:[[x1,z1],[x2,z2]], w, h, period}`。キューブ数 40 以下）。
  - `walls` / `bumpers` は void の上には置かれない（`anchor:true` で置ける＝つり橋の手すり）。
- **ホールを足す・直すとき**：同じ形式で設計図を追加 → `node build.js` が全ホールのコンパイル（カップがグリーン上か・ティーが void でないか・サイズ上限）と、バトルは CPU がクリアできるか・歩いてカップまで行けるか（チェックポイントからも。島に閉じ込められないように橋を渡す）まで検査する。目安：パー4 は直線 220〜260、パー5 は 260〜300 ブロック。水・溶岩はコース端に接しないように置く（溶岩の海の外周は `anchor` 付きの壁でふさぐ）。

## 物理・操作感の調整ポイント（`CFG`）

- **打ちやすさ**（`CFG.ASSIST`）：ゲージを `GAUGE_SLOW` 倍ゆっくり、ジャスト以外の曲がりを `DISP` 倍、⛳（カップまでの強さ）に `PIN_SNAP` 以内で止めると吸い付く、構えた時におすすめクラブへ自動持ち替え（`AUTO_CLUB`）、カップを `AIM.SNAP_DEG` 以内で向いていれば自動でカップへ。バトルの `REACH` は 4。

- 飛距離（平地・無風・100%）：ドライバー ≈95 / アイアン ≈67 / ウェッジ ≈35 / パター ≈23（グリーン上）ブロック。表示は `YARDS_PER_BLOCK=2.5` でヤード換算。クラブ性能を変えたら smoke の結果（パー前後になるか）を確認。
- `SURFACES[*]`：`e` 反発、`keep` 着地時の横速度保持、`roll` 転がり減速、`lin` 速度比例減衰、`lie` そこから打つ時の補正。
- ゲージ：`gaugeMs`（0→100% の時間）、`JUST_LO/HI`（上昇中のジャストゾーン）、`LAG_COMP_MS`（通信遅延補正）、パターは `gaugeCurve` で短距離を細かく。
- カップ：`CUP_R`、`CUP_ROLL_MAX`（これより速いと蹴られる）、`CUP_PULL`（縁で吸い込む）。

## 進行

- ホーム（端末 or パッド）→ 待機部屋 → 金色パッド（`!join` / `!start`）→ ラウンド → 終了後は待機部屋へ戻る。
- ラウンド終了でアリーナのコースは `builder.clear()` で全部 Air に戻す（旗・木・地面を残さない）。起動直後の最初の生成は最大サイズ全体を掃除する（再起動前の残骸対策）。
- 起動時に `onPlayerJoin` が来ないまま居るプレイヤーも 1 秒以内に迎え入れる（ホームへ移動）。ステップ 1 の旧ロビー（[1036,70,960]）は見つけたら片付ける。
- ホーム／待機部屋の見た目は `11_hub.js` の `buildHub` / `buildRoom`（大理石と金の床・レッドカーペット・中央の巨大な旗・ランプ付きの柱・花壇・端末のアーチ・浮かぶ名札・キラキラ）。バトル待機部屋にはステージ選択パッド（乗ると選択）。
- **バトル**：全員同時。CPU の人数はバトル待機部屋の −/＋ パッドか `!cpu 0〜7`、強さは右のパッドか `!cpu よわい|ふつう|つよい|ミックス`（`!cpu 3 mix` のようにまとめても可。既定は 1 人なら CPU 1、複数人なら 0。人＋CPU は最大 `MAX_PLAYERS`）。`BATTLE.REACH` 以内でないと打てない。1 着が出たら `OVERTIME_MS` のオーバータイム、制限時間（`HOLE_TIME_BASE_MS + パー×HOLE_TIME_PER_PAR_MS + 長さ×HOLE_TIME_PER_BLOCK_MS`、最低 `HOLE_TIME_MS`）で強制終了。ポイント＝着順 `POINTS` ＋打数ボーナス＋KO。池・溶岩・奈落はチェックポイント（ボールが先なら）から。アイテムで吹き飛ばされたボールが池・OB に入っても罰なしで元の位置へ。

## 開発ルール

- ブランチ：`claude/youthful-hawking-tsxj4t` で作業。
- コミット前に `node build.js --smoke` を通す。
- 実在しないアイテム名・ブロック名を直接書かない（候補リスト + 検証経由）。
- メッシュは MeshMgr 経由のみ。タイマーは `Timers.after(ms, fn, group)`（セッション切替時に group ごとキャンセル）。
