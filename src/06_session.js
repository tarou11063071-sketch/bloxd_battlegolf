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
    // グリーン上の狙い線（軌道表示）は出さない
    A.quiet("setClientOption", pid, "groundArrowPath", null);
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

  // 押下は 2 回：①構える（縦ゲージがすぐ動き出す。向き・クラブはこの間に調整）→ ②決定でショット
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
    } else if (st === "aim" || st === "power") {
      if (U.nowMs() - (pl.shot.start || 0) < CFG.GAUGE.PRESS_GAP_MS * 2) return; // 構えた押下の連打・長押しで暴発しない
      const ok = s.rules.canShoot(s, pl); // 構え中に離れた・スタンした等
      if (ok !== true) { cancelShot(s, pl, ok || "今は打てません"); return; }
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
    const marker = null, restMarker = null; // 軌道・落下点の表示はしない（ゲージの色だけ）
    pl.shot = { state: "aim", club, lockClubUntil: U.nowMs() + 500, dir, rot: 0, yaw: facingDir(pid), pred: null, predAt: 0, dotAt: 0, camAt: 0, camHeading: null, marker, restMarker, dirty: true,
      start: U.nowMs(), gaugeMs: gaugeMsOf(s, pl, club), pinGauge: undefined, bands: null, bandAt: 0, bandsDirty: true, bar: null };
    UI.clearGauge(pid); // 画面下の文字ゲージは出さない（縦ゲージだけ）
    updatePrediction(s, pl, 0);
    updateBands(s, pl, true);
    updateMapCamera(s, pl, true);
    Anim.gaugeSwing(animEnt(pid), club.putter, pl.shot.gaugeMs); // ゲージに合わせてクラブが上がる
    Fx.sound(pid, CFG.SFX.turn, 0.4, 1.4);
    if (!pl.aimHelpShown) { pl.aimHelpShown = true; UI.msg(pid, "🏌 ゲージスタート！ ゲージに合わせてクラブが上がります。もう一度押すとショット。向きは ←/→ かマウス（1〜4 でクラブ・X でキャンセル）。ゲージの色＝その強さで止まる場所（青=水 赤=溶岩 黒=OB 金=カップ）", "#ffffaa"); }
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

  function gaugeMsOf(s, pl, club) { return club.gaugeMs * CFG.ASSIST.GAUGE_SLOW * (s.rules.gaugeMul ? s.rules.gaugeMul(s, pl) : 1); }

  // 構え中（方向調整とパワーゲージを同時に）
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
    if (club.id !== sh.club.id && U.nowMs() > (sh.lockClubUntil || 0)) {
      sh.club = club; sh.pinGauge = undefined; sh.gaugeMs = gaugeMsOf(s, pl, club); changed = true;
      MeshMgr.destroyTag(tag(s, "aim:" + pl.pid)); sh.bar = null; sh.bandJob = null; updateBands(s, pl, true); // クラブ名・ジャスト帯・⛳ を作り直す
      sh.start = U.nowMs(); Anim.gaugeSwing(animEnt(pl.pid), club.putter, sh.gaugeMs); // 持ち替えたらゲージを最初から
    }
    if (changed) { sh.bandsDirty = true; sh.dirty = true; }
    const now = U.nowMs();
    const g = gaugeValue(pl, now);
    if (now - sh.predAt >= CFG.AIM.PREDICT_INTERVAL_MS * 3) { updatePrediction(s, pl, g.value); if (sh.dirty) { sh.dirty = false; updateMapCamera(s, pl, false); } }
    if (sh.bandsDirty && !sh.bandJob && now - sh.bandAt >= CFG.GAUGE.BAND_INTERVAL_MS) updateBands(s, pl, false);
    bandStep(s, pl);
    if (sh.pinGauge === undefined) sh.pinGauge = pinGauge(s, pl, sh.club);
    drawPin(s, pl);
    moveBarCursor(s, pl, g.value);
  }

  // ---------------- 縦のパワーゲージ（結果の色つき） ----------------
  // 予測の結果 → 色のキー（CFG.GAUGE.OUTCOME）
  function outcomeKey(s, pred) {
    if (pred.end === "cup") return "cup";
    const sf = s.course.surf(s.course.idx(pred.rest[0], pred.rest[2]));
    if (pred.end === "water") return sf === SURF.LAVA ? "lava" : "water";
    if (pred.end === "ob") return sf === SURF.VOID ? "void" : "ob";
    switch (sf) {
      case SURF.GREEN: return "green";
      case SURF.FAIRWAY: case SURF.TEE: return "fairway";
      case SURF.BUNKER: return "bunker";
      case SURF.ICE: return "ice";
      case SURF.WATER: return "water";
      case SURF.LAVA: return "lava";
      case SURF.VOID: return "void";
      case SURF.OB: return "ob";
      case SURF.JUMP: case SURF.BOOST: case SURF.WARP: return "gimmick";
      default: return "rough";
    }
  }
  // マス k（下から）を打った時の結果を全マス分予測する
  //   重いので 1 tick に BANDS_PER_TICK マスずつ計算し（実行時間の上限対策）、全部そろったら描く
  function updateBands(s, pl, force) {
    const sh = pl.shot;
    sh.bandAt = U.nowMs(); sh.bandsDirty = false;
    sh.bandJob = { k: 0, out: [], force: !!force || !sh.bands };
    if (!sh.bands) sh.bands = new Array(CFG.GAUGE.BAND_SEGMENTS).fill("rough");
  }
  function bandStep(s, pl) {
    const sh = pl.shot, job = sh.bandJob, N = CFG.GAUGE.BAND_SEGMENTS;
    if (!job) return;
    for (let n = 0; n < CFG.GAUGE.BANDS_PER_TICK && job.k < N; n++, job.k++) {
      if (A.has("isNearInterrupt") && api.isNearInterrupt()) return;
      const gv = (job.k + 0.5) / N;
      const pred = BallPhysics.predict(pl.ball.pos, sh.dir, shotOptsFor(s, pl, sh.club, gv), s.course, s.wind);
      job.out.push(outcomeKey(s, pred));
    }
    if (job.k < N) return;
    sh.bandJob = null;
    sh.bands = job.out;
    if (!Virt.has(pl.pid)) drawBar(s, pl, job.force);
  }
  function barBase(pl) {
    const sh = pl.shot, b = pl.ball.pos, G = CFG.GAUGE;
    // 右方向 = (dz, -dx)
    return [b[0] + sh.dir[1] * G.BAR_SIDE, b[1] + 0.2, b[2] - sh.dir[0] * G.BAR_SIDE];
  }
  //   縦ゲージの見た目：黒い枠（上にクラブ名）・結果の色のマス・白いカーソル・⛳（カップまでの強さ）・金の線（ジャスト帯）
  function barPos(pl, frac, h) {
    const base = barBase(pl), G = CFG.GAUGE;
    return [base[0], meshY(base[1] + G.BAR_H * frac, h), base[2]];
  }
  function drawBar(s, pl, force) {
    const sh = pl.shot, G = CFG.GAUGE, N = G.BAND_SEGMENTS;
    const t = tag(s, "aim:" + pl.pid);
    const segH = G.BAR_H / N;
    const FH = G.BAR_H + 0.3;
    if (!sh.bar) {
      sh.bar = { segs: [], keys: [], cursor: null, frame: null, deco: [] };
      sh.bar.frame = MeshMgr.create(t, "Box", { width: 0.6, height: FH, depth: 0.6, diffuseColor: [0.06, 0.06, 0.08], emissiveColor: [0.02, 0.02, 0.03] },
        barPos(pl, 0.5, FH), sh.club.name);
      sh.bar.cursor = MeshMgr.create(t, "Box", { width: 1.15, height: 0.18, depth: 1.15, diffuseColor: [1, 1, 1], emissiveColor: [1, 1, 1] }, barPos(pl, 0, 0.18));
      // ジャスト帯の上下の金の線（パター以外）
      if (!sh.club.putter) for (const f of [G.JUST_LO, G.JUST_HI]) {
        const id = MeshMgr.create(t, "Box", { width: 0.9, height: 0.06, depth: 0.9, diffuseColor: [1, 0.85, 0.2], emissiveColor: [1, 0.75, 0.1] }, barPos(pl, f, 0.06));
        sh.bar.deco.push({ id, f, h: 0.06 });
      }
    } else if (sh.bar.frame !== null) MeshMgr.move(sh.bar.frame, barPos(pl, 0.5, FH)); // 向きを変えたらボールの右へ付いてくる
    for (const d of sh.bar.deco) MeshMgr.move(d.id, barPos(pl, d.f, d.h));
    for (let k = 0; k < N; k++) {
      const key = sh.bands[k];
      const pos = barPos(pl, (k + 0.5) / N, segH * 0.88);
      if (!force && sh.bar.keys[k] === key && sh.bar.segs[k] !== null && sh.bar.segs[k] !== undefined) { MeshMgr.move(sh.bar.segs[k], pos); continue; }
      const o = G.OUTCOME[key] || G.OUTCOME.rough;
      if (sh.bar.segs[k] !== null && sh.bar.segs[k] !== undefined) MeshMgr.destroy(sh.bar.segs[k]); // 色の変更は作り直し
      sh.bar.segs[k] = MeshMgr.create(t, "Box", { width: 0.7, height: segH * 0.88, depth: 0.7, diffuseColor: o.rgb, emissiveColor: o.rgb.map((v) => v * 0.7) }, pos);
      sh.bar.keys[k] = key;
    }
  }
  // ⛳ の目印（カップまでちょうどの強さ）。名札に ⛳ を出す
  function drawPin(s, pl) {
    const sh = pl.shot;
    if (!sh.bar || sh.bar.pinDone) return;
    sh.bar.pinDone = true;
    if (sh.pinGauge === null || sh.pinGauge === undefined) return;
    const id = MeshMgr.create(tag(s, "aim:" + pl.pid), "Box", { width: 1.0, height: 0.1, depth: 1.0, diffuseColor: [0.3, 0.9, 1], emissiveColor: [0.2, 0.8, 1] },
      barPos(pl, sh.pinGauge, 0.1), "⛳");
    sh.bar.deco.push({ id, f: sh.pinGauge, h: 0.1 });
  }
  function moveBarCursor(s, pl, value) {
    const sh = pl.shot;
    if (!sh.bar || sh.bar.cursor === null) return;
    MeshMgr.move(sh.bar.cursor, barPos(pl, value, 0.18));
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
