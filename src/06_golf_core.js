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
