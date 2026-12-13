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
  function hubSpawn() { const c = HC(); return [c[0] + 0.5, c[1] + 1.1, c[2] - 5.5]; }
  function roomSpawn(mode) { const c = RC(mode); return [c[0] + 0.5, c[1] + 1.1, c[2] - 1.5]; }
  function startPad(mode) { const c = RC(mode); return [c[0], c[1], c[2] + 3]; }
  function homePad(mode) { const c = RC(mode); return [c[0], c[1], c[2] - 5]; }

  // ---------------- 建設（チャンクがロードされてから） ----------------
  function loaded(c) {
    const b = A.quiet("getBlock", c[0], c[1], c[2]);
    return !(b === "Unloaded" || b === undefined || b === null);
  }
  function disc(c, r, floor, edge) {
    for (let dx = -r - 1; dx <= r + 1; dx++) for (let dz = -r - 1; dz <= r + 1; dz++) {
      const d2 = dx * dx + dz * dz;
      if (d2 > (r + 0.5) * (r + 0.5)) continue;
      const x = c[0] + dx, z = c[2] + dz;
      api.setBlock(x, c[1] - 1, z, Blocks.get("soil"));
      api.setBlock(x, c[1], z, d2 > (r - 0.7) * (r - 0.7) ? edge : floor);
      api.setBlockRect([x, c[1] + 1, z], [x, c[1] + 6, z], "Air");
    }
  }
  function pad(p, blk) { for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) api.setBlock(p[0] + dx, p[1], p[2] + dz, blk); }

  function buildHub() {
    const c = HC();
    disc(c, CFG.HUB.radius, Blocks.get("lobby"), Blocks.get("lobbyEdge"));
    MODE_ORDER.forEach((mode, k) => {
      const x = c[0] + (k - 1) * 6, z = c[2] + 4;
      const blk = Blocks.get(TERM_BLOCK[mode]);
      api.setBlock(x, c[1] + 1, z, blk);           // 台座
      pad([x, c[1], z - 2], blk);                   // 乗っても移動できるパッド
      termPads[mode] = [x, c[1], z - 2];
      const id = MeshMgr.create("hub", "BloxdBlock", { blockName: blk, size: 1.1, autoRotate: true },
        [x + 0.5, c[1] + 3, z + 0.5], CFG.ROOMS[mode].title);
      if (id !== null) {
        terminals[id] = mode;
        A.quiet("setTargetedPlayerSettingForEveryone", id, "interactable", true, true);
        A.quiet("setTargetedPlayerSettingForEveryone", id, "interactionPrompt", CFG.ROOMS[mode].title + " の待機部屋へ", true);
      }
    });
  }
  function buildRoom(mode) {
    const R = CFG.ROOMS[mode];
    disc(R.center, R.radius, Blocks.get(R.floor), Blocks.get("lobbyEdge"));
    pad(startPad(mode), Blocks.get("startPad"));
    pad(homePad(mode), Blocks.get("homePad"));
  }

  function tryBuild() {
    if (!built.hub && loaded(HC())) guard("buildHub", () => { buildHub(); built.hub = true; Log.info("hub built"); });
    for (const mode of MODE_ORDER) {
      if (!built[mode] && loaded(RC(mode))) guard("buildRoom " + mode, () => { buildRoom(mode); built[mode] = true; });
    }
    // 建設待ちだったプレイヤーを床の上へ置き直す
    for (const pid of Object.keys(pending)) {
      const dest = pending[pid];
      if (built[dest]) { delete pending[pid]; teleport(pid, dest); }
    }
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
  }

  function setStage(pid, n) {
    const k = parseInt(n, 10);
    if (!(k >= 1 && k <= BattleCourses.count())) { UI.msg(pid, "!stage 1〜" + BattleCourses.count() + " で指定してください", "#ff9999"); return; }
    rooms.battle.stage = k;
    const st = BattleCourses.stage(k);
    UI.broadcastIn(roomPlayers("battle").concat(where[pid] === "battle" ? [] : [pid]),
      "⚔ ステージ変更：STAGE " + k + "「" + st.name + "」（" + st.theme + "・" + st.holes.length + " ホール）", "#ffaa88");
  }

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

  function tick() {
    tryBuild();
    roomTick();
  }

  // コース・ホーム・待機部屋のブロックを保護
  function isProtected(x, y, z) {
    for (const k in CFG.ARENAS) {
      const a = CFG.ARENAS[k];
      if (x >= a.x - 2 && x <= a.x + CFG.MAX_HOLE_W + 2 && z >= a.z - 2 && z <= a.z + CFG.MAX_HOLE_L + 2 &&
          y >= BuilderStatic.floorY() - 1 && y <= BuilderStatic.clearTop() + 6) return true;
    }
    const inDisc = (c, r) => Math.abs(x - c[0]) <= r + 1 && Math.abs(z - c[2]) <= r + 1 && y >= c[1] - 2 && y <= c[1] + 7;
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
    isProtected, info, hubSpawn, roomSpawn, where, rooms, MODE_ORDER,
  };
})();
