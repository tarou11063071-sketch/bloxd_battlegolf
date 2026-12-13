# CLAUDE.md — Bloxd Golf（Bloxd.io World Code）

Bloxd.io のワールドコードで動く本格ゴルフゲーム。段階的に制作中。

| モード | 状態 |
|---|---|
| ① 普通のゴルフ（1人〜複数人ターン制・5ホール） | **ステップ1で実装済み** |
| ② バトルゴルフ（6ステージ×5ホール＝30ホール、走って妨害しあうスピードゴルフ） | 未実装 |
| ③ スコアアタック（1人用） | 未実装 |

## ビルド・テスト

```bash
node build.js            # src/*.js を連結 → dist_world_code.js、構文チェック・起動チェック・全ホールのコンパイル確認
node build.js --smoke    # さらにモック api 上でボットが 5 ホールを完走する統合テスト（3 シナリオ）
node build.js --smoke --verbose
```

- **dist_world_code.js は生成物**。直接編集せず `src/` を直して再ビルドする。生成物もコミットする（ユーザーがそのまま Bloxd に貼るため）。
- 貼り付け方：Bloxd.io のワールドで F8 → World Code に dist_world_code.js の中身を全部貼って保存。
- smoke テストは「例外ログ 0 / 5 ホール完走 / 終了後メッシュ 0 個 / モックに無い api を呼んでいない」を確認する。新しい api を使ったら `test/mock_api.js` にも実装を足すこと（足さないと UNKNOWN_API で失敗する＝実在確認の強制）。

## ファイル構成（ファイル名順に連結される）

| ファイル | 役割 |
|---|---|
| `src/00_util.js` | `U`(数学・時間)、`Log`(スロットリング付き)、`A`(api の安全呼び出し)、`guard()`、`Blocks`(ブロック名検証)、`Items`(アイテム名検証) |
| `src/01_config.js` | `CFG`：座標・物理・地面ごとの挙動・クラブ性能・ゲージ・進行・報酬・ブロック候補・効果音。**調整はまずここ** |
| `src/02_course_gen.js` | `CourseGen.compile(設計図)` → セル格子、`Course(grid)` 地形クエリ、`Builder` tick 予算制のブロック設置 |
| `src/03_courses_normal.js` | `COURSES_NORMAL`：普通のゴルフ用 5 ホールの設計図データ |
| `src/04_ball_physics.js` | `BallPhysics`：重力・風・空気抵抗・バウンド・転がり・段差・木・カップ。api を呼ばない純粋計算 |
| `src/05_mesh_fx.js` | `MeshMgr`(メッシュ一元管理)、`Timers`(tick 駆動タイマー)、`Fx`(パーティクル・効果音) |
| `src/06_golf_core.js` | `Coins`、`Golf`：ロビー・セッション・ホール生成→紹介→ターン制ショット→スコア→リザルト |
| `src/07_ui.js` | `UI`：RightInfoText HUD・パワーゲージ(middleTextLower)・メッセージ |
| `src/08_main.js` | Bloxd コールバック登録（エントリポイント） |
| `test/mock_api.js` / `test/smoke.js` | node 用モック api と統合テスト |

連結後は 1 つのスクリプトになる。トップレベルの名前（`CFG`, `U`, `Golf` …）は全ファイル共通の名前空間なので衝突させないこと。各モジュールは IIFE で閉じ、トップレベルで他モジュールを**呼ばない**（呼ぶのはコールバック実行時のみ）。

## Bloxd.io API の制約・確認済み事項

公式ドキュメント（`https://github.com/Bloxdy/code-api` の README / API_REFERENCE.md / CALLBACKS.md / CLIENT_OPTIONS.md / ENTITY_SETTINGS.md / PARTICLES.md / HOW_TO.md）で確認した上で使っている。

- コールバックはグローバル代入で登録：`tick = (ms) => {}`。`tick` は 20 回/秒。
- **例外を callback の外に漏らさない**：全コールバックを `guard()` で包む。任意の api は `A.call` / `A.quiet`（存在チェック + try/catch）。
- `onPlayerAltAction` は右クリック / E / モバイルタップで発火し、**押しっぱなしだと 50〜150ms ごとに連続発火**する → `CFG.GAUGE.PRESS_GAP_MS` 以内の連続は 1 回の押下として扱う。`onPlayerClick(wasAltClick)` も予備で受ける（同じ判定で重複は 1 回にまとまる）。
- `onPlayerAttemptAltAction` で `"preventAction"` を返すと `onPlayerAltAction` まで止まる恐れがあるので使わない。
- ブロック名は `api.blockNameToBlockId(name, true)`（無効なら null）で起動時に検証し、`CFG.BLOCKS` の候補から先頭の有効なものを使う（`Blocks.get(key)`）。直接ブロック名を書かない。
- アイテム名は `api.getInitialItemMetadata` で検証して候補から選ぶ（`Items.pick`）。
- 未ロードチャンク：`api.getBlock` は `"Unloaded"` を返す。`api.isBlockInLoadedChunk` で確認し、未ロード列は後回し→プレイヤー（見学台）を近くへ移して再試行→`BUILD_GIVEUP_MS` で強制設置。
- `api.setBlock` / `setBlockRect` は大量設置向けに最適化済み。それでも 1 tick の設置量は `CFG.BUILD_BUDGET_PER_TICK` で制限する。
- メッシュ：`api.attemptCreateMeshEntity("Box", {width,height,depth,diffuseColor,emissiveColor}, name, {doPhysics:false})` → `api.setPosition` で移動。**上限 400 個（物理なし）**、各プレイヤーに見えるのは同種の近い 100 個まで。削除は `api.deleteEntity`（失敗時 `deleteMeshEntity`）。
  - **必ず `MeshMgr.create(tag, …)` 経由で作る**。タグ：`"ball:<playerId>"`、`"hole"`（旗など）。ホール切替・退出・終了で `destroyTag/destroyPrefix/destroyAll`。
  - 軌跡・花火・水しぶきは `api.playParticleEffect`（エンティティを作らないので上限を消費しない）。テクスチャ名は PARTICLES.md の一覧から（`glint`, `square_particle`, `bubble`, `pixel_puff_6` など）。色は 0–255 + alpha 0–1。
- カメラ：`setClientOption(pid, "gameCamera", {mode:"follow", target: ballMeshId, offset, …})` でボール追従、`{mode:"path", keyframes}` でホール紹介、`{mode:"default"}` で戻す。
- HUD：`RightInfoText`（CustomTextStyling 配列）。ゲージは `middleTextLower`。大きな告知は `queueMiddleTextUpper`（`queueMiddleTextLower` はゲージと競合するので使わない）。
- コイン：`api.setCurrency(pid, "golfcoin", {amount, icon:"coins", persistent:true})` で定義してから `giveCurrencyAmount`。
- その他使用中：`setDirectionArrow`（カップ方向）、`groundArrowPath`（グリーン上の狙い線）、`customButtons`（F キーでショット）、`setSelectedInventorySlotI`（おすすめクラブ自動選択）、`shakePlayerCamera`。

### 実機で要確認（ドキュメントに明記がなく推測しているもの）
- 効果音名（`CFG.SFX`）。`equip_leather1` 以外は推測。存在しなくても静かに無視される。
- Box メッシュの原点が中心か底面か → 浮く/埋まるなら `CFG.MESH_ORIGIN_CENTER = false`。
- 左右の向き（フック/スライス表示・風の左右矢印）は Babylon 系の左手座標（+z 前方で右が +x）を前提。
- ブロック候補（`Lime Wool` / `Lime Concrete` / `Green Wool` / `Oak Log` / `Oak Leaves` / `Glass` …）はドキュメント例（`Red Concrete`, `Grass Block`, `Stone Bricks`, `Block of Gold` …）からの類推。無効なら自動で次の候補になる。

## コースの仕組み（データ記録 → 都度生成）

- 設計図（`03_courses_normal.js` の形式はファイル先頭コメント参照）を `CourseGen.compile` で W×L のセル格子に展開：地面種別 `SURF`、整数高さ `h`、固体障害物（幹・壁・杭）、葉の範囲。
- **物理はブロックを読まずに格子を参照**（`Course`）。チャンク未ロードや設置漏れでボール挙動が壊れない。
- 専用エリア：ホールローカル (x,z) → ワールド `(COURSE_ORIGIN_X + x, BASE_Y + h, COURSE_ORIGIN_Z + z)`。z がティー→グリーン方向。空中の浮島として生成（地表の下 `FLOOR_DEPTH` 層の土、上は `CLEAR_HEIGHT` まで Air で掃除）。前ホールより狭い場合ははみ出し部分を Air で消す。
- 地面：`1 rough / 2 fairway / 3 green / 4 bunker / 5 water / 6 ob / 7 tee`。外周 `obBorder`(既定2) は OB。池は周囲より 1 段低く（水が流れ出ない）、バンカーは 1 段沈む、グリーン・ティーは平らにならす。カップはグリーン中央付近の 1 ブロックを Air に。
- **新しいホールを足すとき**：同じ形式で設計図を追加 → `node build.js` が全ホールのコンパイル（カップがグリーン上か・サイズ上限）を検査する。水はコース端に接しないように置く。バトルゴルフの 30 ホールは `COURSES_BATTLE`（6 ステージ×5）として別ファイル `03b_…` などで追加予定。

## 物理・操作感の調整ポイント（`CFG`）

- 飛距離（平地・無風・100%）：ドライバー ≈95 / アイアン ≈67 / ウェッジ ≈35 / パター ≈23（グリーン上）ブロック。表示は `YARDS_PER_BLOCK=2.5` でヤード換算。クラブ性能を変えたら smoke の結果（パー前後になるか）を確認。
- `SURFACES[*]`：`e` 反発、`keep` 着地時の横速度保持、`roll` 転がり減速、`lin` 速度比例減衰、`lie` そこから打つ時の補正。
- ゲージ：`gaugeMs`（0→100% の時間）、`JUST_LO/HI`（上昇中のジャストゾーン）、`LAG_COMP_MS`（通信遅延補正）、パターは `gaugeCurve` で短距離を細かく。
- カップ：`CUP_R`、`CUP_ROLL_MAX`（これより速いと蹴られる）、`CUP_PULL`（縁で吸い込む）。

## 進行（普通のゴルフ）

ロビー（金色パッド or `!golf` でエントリー → `LOBBY_COUNTDOWN_MS` 後に開始、`!start` で即開始）→ 各ホール：生成（見学台で待機）→ フライオーバー紹介 → ターン制（ティーはオナー順、以降はカップから遠い人から）→ 全員ホールアウト（上限 パー+`MAX_OVER_PAR`）→ 結果 → 5 ホール後に最終リザルト・コイン → ロビーへ。
池・OB は 1 打罰で直前の打撃位置へ。複数人時は `TURN_TIMEOUT_MS` で空振り扱い。

## 開発ルール

- ブランチ：`claude/youthful-hawking-tsxj4t` で作業。
- コミット前に `node build.js --smoke` を通す。
- 実在しないアイテム名・ブロック名を直接書かない（候補リスト + 検証経由）。
- メッシュは MeshMgr 経由のみ。タイマーは `Timers.after(ms, fn, group)`（セッション切替時に group ごとキャンセル）。
