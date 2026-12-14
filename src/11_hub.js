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
