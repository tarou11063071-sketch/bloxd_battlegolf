// =====================================================================
// test/smoke.js ― モック api 上でボットが実際にプレイする統合テスト
//   node build.js --smoke [--verbose]
//   （デバッグ用の環境変数：SMOKE_ONLY=シナリオ名の一部 / SMOKE_DUMP=1 で全メッセージ（--verbose と一緒に）/ SMOKE_TRACE=1 でバトルの各人の位置を 10 秒ごと）
// 確認すること：
//   ・ホーム → 端末（interactable メッシュ）→ 待機部屋 → スタートパッド → ラウンド開始 の導線
//   ・3 段階ショット（方向指定 → パワー開始 → 決定）で全ホール完走（ノーマル / スコアアタック / バトル）
//   ・3 モード同時進行（別アリーナ）
//   ・スコアアタックの即リトライ・DB 記録
//   ・バトルの全 15 アイテム使用（例外なし）・走ってボールへ近づく
//   ・例外ログ 0 / 終了後メッシュ 0 個 / モックに無い api を呼んでいない
// =====================================================================
"use strict";
const vm = require("vm");
const { createMockApi } = require("./mock_api.js");

function scenario(code, cfg) {
  const mock = createMockApi({ quiet: true, loadRadius: cfg.loadRadius, db: cfg.db });
  const st = mock.state;
  let ctx = mock.context;
  vm.createContext(ctx);
  vm.runInContext(code, ctx, { filename: "dist_world_code.js" });
  const G = (expr) => vm.runInContext(expr, ctx);
  // ワールドコードの再起動：api（ワールドの状態）はそのまま、スクリプトだけ新しく読み直す
  function restartScript() {
    const fresh = Object.assign({}, mock.context);
    for (const k of Object.keys(fresh)) if (!["api", "console", "Math", "Date", "JSON", "Object", "Array", "String", "Number", "Boolean", "Error", "Map", "Set", "Infinity", "NaN", "isNaN", "parseInt", "parseFloat"].includes(k)) delete fresh[k];
    ctx = fresh;
    vm.createContext(ctx);
    vm.runInContext(code, ctx, { filename: "dist_world_code.js" });
  }
  // 旧バージョン（ステップ1）のロビーが残っている状態を再現
  if (cfg.legacy) {
    for (let dx = -8; dx <= 8; dx++) for (let dz = -8; dz <= 8; dz++) st.blocks.set((1036 + dx) + ",70," + (960 + dz), "Stone Bricks");
    st.blocks.set("1036,70,963", "Block of Gold");
  }
  const names = ["Alice", "Bob", "Chika", "Dan", "Emi", "Fumi"];
  const step = (n) => { for (let i = 0; i < (n || 1); i++) { st.time += 50; ctx.tick(50); } };
  const checks = {};

  // ---- 参加 → ホーム ----
  const pids = [];
  for (let k = 0; k < cfg.players; k++) {
    const id = "p" + (k + 1);
    pids.push(id);
    mock.addPlayer(id, names[k]);
    ctx.onPlayerJoin(id);
  }
  step(10);
  if (!G("Hub.info('p1').built")) throw new Error("hub not built");
  // ホームの見えない壁・装飾
  {
    const c = G("CFG.HUB.center"), r = G("CFG.HUB.radius");
    const wallAt = st.blocks.get((c[0] + r + 1) + "," + (c[1] + 2) + "," + c[2]);
    if (wallAt !== "Invisible Solid") throw new Error("hub invisible wall missing: " + wallAt);
    const names = new Set(st.blocks.values());
    for (const n of ["Block of Quartz", "Block of Gold", "Dim Lamp On", "Red Tulip", "Chiseled Block of Quartz"]) if (!names.has(n)) throw new Error("hub decoration missing: " + n);
  }

  // ---- 端末（interactable な BloxdBlock メッシュ）を右クリック → 待機部屋 ----
  const termOf = (mode) => {
    const title = G("CFG.ROOMS['" + mode + "'].title");
    for (const id in st.meshes) if (st.meshes[id].type === "BloxdBlock" && st.meshes[id].name === title && st.entitySettings[id] && st.entitySettings[id].interactable) return +id;
    throw new Error("terminal not found: " + mode);
  };
  for (const mode of ["normal", "score", "battle"]) {
    const t = termOf(mode);
    if (!st.entitySettings[t] || st.entitySettings[t].interactable !== true) throw new Error("terminal not interactable: " + mode);
  }
  const groups = cfg.groups; // [{mode, pids:[...], stage?}]
  function enterAll() {
  for (const g of groups) for (const pid of g.pids) ctx.onPlayerAltAction(pid, 0, 0, 0, "Air", termOf(g.mode));
  step(20); // 部屋の建設待ち
  for (const g of groups) {
    const rc = G("CFG.ROOMS['" + g.mode + "']");
    if (st.blocks.get((rc.center[0] - rc.radius - 1) + "," + (rc.center[1] + 1) + "," + rc.center[2]) !== "Invisible Solid") throw new Error("room wall missing: " + g.mode);
    for (const pid of g.pids) if (G("Hub.info('" + pid + "').where") !== g.mode) throw new Error(pid + " not in room " + g.mode);
    if (g.stage) ctx.onPlayerChat(g.pids[0], "!stage " + g.stage);
    if (g.mode === "battle") ctx.onPlayerChat(g.pids[0], "!cpu " + (g.cpu === undefined ? 0 : g.cpu));
    // スタートパッドに乗る（先頭はパッド、残りは !join、最後に !start）
    const c = G("CFG.ROOMS['" + g.mode + "'].center");
    ctx.onBlockStandStart(g.pids[0], c[0], c[1], c[2] + 3, "Block of Gold");
    for (let k = 1; k < g.pids.length; k++) ctx.onPlayerChat(g.pids[k], "!join");
    if (g.mode !== "score") ctx.onPlayerChat(g.pids[0], "!start");
  }
  step(2);
  for (const g of groups) if (!G("!!Core.get('" + g.mode + "')")) throw new Error("session not started: " + g.mode);
  }
  enterAll();

  // ---- ボット ----
  const bots = {};
  for (const p of pids) bots[p] = { at: 0, target: null };
  const SG = (mode, expr) => G("(() => { const s = Core.get('" + mode + "'); return " + expr + "; })()");
  const stats = { shots: 0, aims: 0, retries: 0, itemsUsed: {}, ran: 0, holes: {}, aimTaps: 0, planned: 0 };
  const itemOrder = G("CFG.ITEMS.map(d => d.id)");
  let itemK = 0, lastItemAt = 0, leftDone = false, retryDone = 0, restarted = false;
  let ticks = 0;
  const maxTicks = 20 * 60 * 60;

  function botAct(mode, pid) {
    const b = bots[pid];
    const info = SG(mode, "(() => { const pl = s.P['" + pid + "']; if (!pl) return null; return { phase: s.phase, turn: s.turn, busy: !!s.data.busy, locked: !!s.data.locked, holed: pl.holed, moving: pl.ball.moving, shot: pl.shot.state, ball: pl.ball.pos, cup: s.course ? s.course.cupPos() : null, strokes: pl.strokes, hole: s.holeIdx }; })()");
    if (!info || info.phase !== "play" || info.holed || info.moving) { b.at = st.time; b.target = null; return; }
    if (mode === "normal" && (info.turn !== pid || info.busy)) { b.at = st.time; return; }
    if (mode === "score" && info.locked) return;
    const me = st.players[pid];
    if (mode === "battle") {
      // 自分のボールまで走る（7 ブロック/秒）
      const dx = info.ball[0] - me.pos[0], dz = info.ball[2] - me.pos[2];
      const d = Math.hypot(dx, dz);
      if (d > 1.8) {
        const sp = Math.min(d - 1.2, 0.35);
        const nx = me.pos[0] + dx / d * sp, nz = me.pos[2] + dz / d * sp;
        me.pos = [nx, SG(mode, "s.course.standY(" + nx + "," + nz + ")") + 0.02, nz];
        stats.ran++;
        b.at = st.time;
        return;
      }
    }
    if (info.shot === "idle") {
      if (st.time - b.at < 400) return;
      b.plan = null;
      if (mode === "battle") {
        // バトルはギミックだらけなので CPU と同じショット計画 AI で方向・クラブ・パワー・弾道を決める
        b.plan = SG(mode, "(() => { const pl = s.P['" + pid + "']; const p = CpuPlanner.plan(s.course, pl.ball.pos, s.wind); if (!p) return null; pl.traj = p.traj || 0; " +
          "return { slot: p.club.slot, dir: p.dir, gauge: Math.pow(p.power, 1 / (p.club.gaugeCurve || 1)) }; })()");
        stats.planned++;
      }
      if (b.plan) {
        me.slot = b.plan.slot;
        me.facing = [b.plan.dir[0], -0.3, b.plan.dir[1]];
      } else {
        const club = SG(mode, "Core.suggestClub(s, s.P['" + pid + "']).slot");
        me.slot = club;
        const a = Math.atan2(info.cup[2] - info.ball[2], info.cup[0] - info.ball[0]) + (Math.random() - 0.5) * 0.05;
        me.facing = [Math.cos(a), -0.3, Math.sin(a)];
      }
      ctx.onPlayerAltAction(pid, 0, 0, 0, "Air", null);
      b.at = st.time;
      return;
    }
    if (info.shot === "aim") {
      if (st.time - b.at < 300) return;
      // ←/→ ボタンをタップして戻す（方向調整の動作確認）
      if (Math.random() < 0.3) {
        ctx.onPlayerPressedButton(pid, "aim_left"); ctx.onPlayerReleasedButton(pid, "aim_left");
        ctx.onPlayerPressedButton(pid, "aim_right"); ctx.onPlayerReleasedButton(pid, "aim_right");
        stats.aimTaps++;
      }
      const pred = SG(mode, "s.P['" + pid + "'].shot.pred");
      if (!pred || !pred.carry) throw new Error("no prediction in aim");
      stats.aims++;
      ctx.onPlayerAltAction(pid, 0, 0, 0, "Air", null);
      b.at = st.time; b.target = null;
      return;
    }
    if (info.shot === "power") {
      if (st.time - b.at < 250) return;
      if (b.target === null && b.plan) b.target = b.plan.gauge;
      if (b.target === null) {
        const club = SG(mode, "s.P['" + pid + "'].shot.club");
        const d = SG(mode, "Core.distToCup(s, s.P['" + pid + "'])");
        const lie = SG(mode, "Core.lieOf(s, s.P['" + pid + "'])");
        const lieDef = SG(mode, "s.course.surfDef(" + lie + ").lie");
        const mul = club.putter ? 1 : club.id === "wedge" ? lieDef.wedgePower : lieDef.power;
        let lo = 0, hi = 1;
        for (let i = 0; i < 20; i++) {
          const m = (lo + hi) / 2;
          const est = G("BallPhysics.estimate(CFG.CLUBS.find(c=>c.id==='" + club.id + "'), " + m + ").total") * mul * mul;
          if (est < d * (club.putter ? 1.08 : 1)) lo = m; else hi = m;
        }
        b.target = Math.pow(Math.min(1, lo), 1 / (club.gaugeCurve || 1));
      }
      const g = SG(mode, "Core.gaugeValue(s.P['" + pid + "'], " + (st.time - G("CFG.GAUGE.LAG_COMP_MS")) + ")");
      if ((g.rising && g.value >= b.target) || (!g.rising && g.value <= b.target)) {
        ctx.onPlayerAltAction(pid, 0, 0, 0, "Air", null);
        stats.shots++;
        b.at = st.time;
      }
    }
  }

  // バトル：一定間隔でアイテムを渡して使わせる（全 15 種を順番に）
  function feedItem(g) {
    if (st.time - lastItemAt < 1500) return;
    const phase = SG("battle", "s.phase");
    if (phase !== "play") return;
    // 凍結・スタン中の人は使えない（正しい挙動）ので、使える人を探して渡す
    const id = itemOrder[itemK % itemOrder.length];
    // スワップは先頭だと使えない（正しい挙動）ので、後ろの人から探す
    const cand = id === "swap" ? SG("battle", "MODES.battle.ranking(s).slice().reverse()").filter((p) => g.pids.indexOf(p) >= 0)
      : g.pids.map((_, j) => g.pids[(itemK + j) % g.pids.length]);
    let user = null;
    for (let j = 0; j < cand.length && !user; j++) {
      const p = cand[j];
      const ok = SG("battle", "(() => { const pl = s.P['" + p + "']; return pl && !pl.holed && !pl.ball.moving && pl.shot.state === 'idle' && !BItems.blocked(s, pl); })()");
      if (ok) user = p;
    }
    if (!user) return;
    // 敵の方を向く（照準系アイテム用）
    const other = g.pids.find((p) => p !== user && st.players[p]);
    if (other) {
      const a = st.players[user].pos, o = st.players[other].pos;
      const d = Math.hypot(o[0] - a[0], o[2] - a[2]) || 1;
      st.players[user].facing = [(o[0] - a[0]) / d, (o[1] - a[1]) / d * 0.5, (o[2] - a[2]) / d];
    }
    const had = SG("battle", "s.P['" + user + "'].items.filter(Boolean).length");
    if (had >= G("BItems.NSLOT")) SG("battle", "(s.P['" + user + "'].items = [null,null,null], 0)");
    G("BItems.give(Core.get('battle'), Core.get('battle').P['" + user + "'], '" + id + "')");
    const k = SG("battle", "s.P['" + user + "'].items.indexOf('" + id + "')");
    const slot = G("CFG.BATTLE.ITEM_SLOTS")[k];
    st.players[user].slot = slot;
    ctx.onPlayerSelectInventorySlot(user, slot);
    st.time += 200; // AltAction の連打判定を避ける
    const usesBefore = SG("battle", "s.P['" + user + "'].itemUses[" + k + "]");
    // 軌道レーザーは「見ている地点」に落とす：相手の足元のブロックを見ていることにする
    if (other && id === "laser") { const o = st.players[other].pos; st.players[user].target = [Math.floor(o[0]), Math.floor(o[1]) - 1, Math.floor(o[2])]; }
    ctx.onPlayerAltAction(user, 0, 0, 0, "Air", null);
    st.players[user].target = null;
    const left = SG("battle", "s.P['" + user + "'].items[" + k + "]");
    const usesAfter = SG("battle", "s.P['" + user + "'].itemUses[" + k + "]");
    if (left !== id || usesAfter < usesBefore) stats.itemsUsed[id] = (stats.itemsUsed[id] || 0) + 1;
    st.players[user].slot = 0;
    ctx.onPlayerSelectInventorySlot(user, 0);
    lastItemAt = st.time;
    itemK++;
  }

  while (ticks++ < maxTicks) {
    step(1);
    let anyActive = false;
    for (const g of groups) {
      const active = G("!!Core.get('" + g.mode + "')");
      if (!active) continue;
      anyActive = true;
      const hole = SG(g.mode, "s.holeIdx");
      (stats.holes[g.mode] = stats.holes[g.mode] || new Set()).add(hole);
      // 途中でワールドコードを再起動（旗・ボールが残る状況を再現）→ 古いメッシュが消えるか
      if (cfg.restartAt && !restarted && g.mode === cfg.restartAt.mode && hole === cfg.restartAt.hole && SG(g.mode, "s.phase") === "play") {
        restarted = true;
        const before = Object.keys(st.meshes).length;
        restartScript();
        step(40);
        const tracked = G("MeshMgr.count()"), now = Object.keys(st.meshes).length;
        if (now !== tracked) throw new Error("orphan meshes left after restart: world=" + now + " tracked=" + tracked);
        checks.restart = { before, after: now };
        for (const p of pids) if (st.players[p] && G("Hub.info('" + p + "').where") !== "hub") throw new Error("not back at hub after restart: " + p);
        stats.holes = {};
        enterAll();
        anyActive = true;
        break;
      }
      // 途中退出
      if (cfg.leaveAt && !leftDone && g.mode === cfg.leaveAt.mode && hole === cfg.leaveAt.hole && SG(g.mode, "s.phase") === "play") {
        leftDone = true;
        ctx.onPlayerLeave(cfg.leaveAt.pid);
        mock.removePlayer(cfg.leaveAt.pid);
        g.pids = g.pids.filter((p) => p !== cfg.leaveAt.pid);
        continue;
      }
      // スコアアタック：ホール 2 で R キー、ホール 3 で 9 番スロットのリトライ
      if (g.mode === "score") {
        const pid = g.pids[0];
        const sk = SG("score", "s.P['" + pid + "'].strokes");
        if (hole === 1 && retryDone === 0 && sk === 1 && !SG("score", "s.P['" + pid + "'].ball.moving")) {
          ctx.onPlayerPressedButton(pid, "retry");
          if (SG("score", "s.P['" + pid + "'].strokes") !== 0) throw new Error("retry did not reset strokes");
          retryDone = 1; stats.retries++;
        } else if (hole === 2 && retryDone === 1 && sk === 1 && !SG("score", "s.P['" + pid + "'].ball.moving")) {
          st.players[pid].slot = 8;
          ctx.onPlayerSelectInventorySlot(pid, 8);
          if (SG("score", "s.P['" + pid + "'].strokes") !== 0) throw new Error("slot retry did not reset strokes");
          retryDone = 2; stats.retries++;
        }
      }
      if (SG(g.mode, "s.phase") === "build") {
        checks.buildTicks = (checks.buildTicks || 0) + 1; // 生成待ちの tick 数
        // ミニゲーム：1 人目のボットをスターの位置へ動かして集めさせる
        const star = SG(g.mode, "s.mini && s.mini.stars[0] ? s.mini.stars[0].pos : null");
        if (star && st.players[g.pids[0]]) st.players[g.pids[0]].pos = [star[0], star[1] - 0.9, star[2]];
        const got = SG(g.mode, "s.mini ? Object.values(s.mini.score).reduce((a, b) => a + b, 0) : 0");
        checks.miniStars = Math.max(checks.miniStars || 0, got || 0);
      }
      if (g.mode === "battle" && cfg.items) feedItem(g);
      // CPU の打数（全ホールの合計の最大値を記録）
      if (g.mode === "battle" && ticks % 20 === 0) {
        const n = SG("battle", "s.order.filter(p => s.P[p].isCpu).reduce((a, p) => a + s.P[p].scores.reduce((x, y) => x + (y || 0), 0) + s.P[p].strokes, 0)");
        checks.cpuShots = Math.max(checks.cpuShots || 0, n);
      }
      if (process.env.SMOKE_TRACE && g.mode === "battle" && ticks % 200 === 0) console.log("      t" + ticks + " " + SG("battle", "(s.holeIdx+1) + ' ' + s.order.map(p => { const q = s.P[p]; const bp = q.ball && q.ball.pos ? q.ball.pos : [0,0,0]; const pp = A.call('getPosition', p) || [0,0,0]; return q.name + ':' + q.strokes + (q.holed ? 'H' : '') + ' b' + Math.round(bp[0]-s.course.ox) + ',' + Math.round(bp[2]-s.course.oz) + ' p' + Math.round(pp[0]-s.course.ox) + ',' + Math.round(pp[1]) + ',' + Math.round(pp[2]-s.course.oz); }).join(' | ')"));
      for (const pid of g.pids) if (st.players[pid]) botAct(g.mode, pid);
    }
    if (!anyActive) break;
  }
  step(60);
  // ラウンド後のコース片付け（最大 60 秒）→ アリーナにブロックが残っていないか
  for (let i = 0; i < 1200 && G("['normal','score','battle'].some(m => Core.arenaBusy(m))"); i++) step(1);
  let arenaBlocksLeft = 0;
  const arenas = G("CFG.ARENAS"), ext = G("BuilderStatic.extent()");
  for (const k of st.blocks.keys()) {
    const [x, , z] = k.split(",").map(Number);
    for (const m in arenas) if (x >= arenas[m].x + ext.x0 && x <= arenas[m].x + ext.x1 && z >= arenas[m].z + ext.z0 && z <= arenas[m].z + ext.z1) arenaBlocksLeft++;
  }
  checks.arenaBlocksLeft = arenaBlocksLeft;
  if (cfg.legacy) checks.legacyLeft = st.blocks.get("1036,70,963") || null;
  const errors = st.logs.filter((l) => /\[Golf\] (?!blocks:|hub built|Bloxd Golf|legacy lobby removed|build: forcing|removed \d+ orphan)/.test(l));
  const activeLeft = groups.filter((g) => G("!!Core.get('" + g.mode + "')")).map((g) => g.mode);
  const holes = {};
  for (const k in stats.holes) holes[k] = stats.holes[k].size;
  return {
    name: cfg.name, ticks, stats, holes, activeLeft, checks, allMessages: st.messages, blockCalls: (st.calls.setBlock || 0) + (st.calls.setBlockRect || 0),
    meshesLeft: Object.keys(st.meshes).length - G("MeshMgr.countTag('hub')"), // ホームの常設メッシュ以外が残っていないか
    visuals: { created: st.created, animations: st.animations, vehicles: st.vehicles, rides: st.rides, attachments: st.attachments },
    maxMeshes: st.maxMeshes, errors, setBlocks: st.setBlockCount, impulses: st.impulses, db: st.db,
    results: st.messages.filter((m) => /最終|結果（PAR/.test(m[1])).map((m) => m[1]).slice(0, 3),
    unknownCalls: Object.keys(st.calls).filter((k) => !(k in mock.impl)),
    whereAfter: pids.filter((p) => st.players[p]).map((p) => p + ":" + G("Hub.info('" + p + "').where")),
  };
}

function runSmoke(code, opts) {
  opts = opts || {};
  const sharedDb = {};
  const scenarios = [
    { name: "normal solo + legacy lobby", players: 1, legacy: true, groups: [{ mode: "normal", pids: ["p1"] }], expect: { normal: 5 },
      check: (r) => r.checks.legacyLeft === null && r.checks.miniStars > 0 }, // 生成待ちのミニゲームでスターを集められる
    { name: "restart mid-round (orphan flags)", players: 2, groups: [{ mode: "normal", pids: ["p1", "p2"] }], restartAt: { mode: "normal", hole: 1 }, expect: { normal: 5 },
      check: (r) => !!r.checks.restart },
    { name: "normal 3p + leave", players: 3, groups: [{ mode: "normal", pids: ["p1", "p2", "p3"] }], leaveAt: { mode: "normal", hole: 1, pid: "p2" }, expect: { normal: 5 } },
    { name: "score attack + retry", players: 1, db: sharedDb, groups: [{ mode: "score", pids: ["p1"] }], expect: { score: 5 },
      check: (r) => r.stats.retries === 2 && r.db.p1 && typeof r.db.p1.sa_best_total === "number" && typeof r.db.p1["sa_best_N1"] === "number" },
    { name: "score attack (records persist)", players: 1, db: sharedDb, groups: [{ mode: "score", pids: ["p1"] }], expect: { score: 5 },
      check: (r) => r.db.p1.sa_plays === 2 },
    { name: "battle 3p stage1 + all 17 items", players: 3, groups: [{ mode: "battle", pids: ["p1", "p2", "p3"] }], items: true, expect: { battle: 5 },
      // 見た目：スイングのアニメーション・カートの乗り物・地雷の爆弾ブロック・体に付ける小物
      check: (r) => Object.keys(r.stats.itemsUsed).length === 17 && r.stats.ran > 0 && r.impulses > 0 &&
        r.visuals.animations > 0 && r.visuals.vehicles > 0 && r.visuals.rides > 0 && (r.visuals.created.BloxdBlock || 0) > 0 && r.visuals.attachments > 0 },
    { name: "all 3 modes at once (5p)", players: 5, groups: [{ mode: "normal", pids: ["p1", "p2"] }, { mode: "battle", pids: ["p3", "p4"] }, { mode: "score", pids: ["p5"] }],
      items: true, expect: { normal: 5, battle: 5, score: 5 } },
    { name: "battle stage2 desert canyon", players: 2, groups: [{ mode: "battle", pids: ["p1", "p2"], stage: 2 }], expect: { battle: 5 } },
    { name: "battle stage3 frost valley (ice/bumpers)", players: 2, groups: [{ mode: "battle", pids: ["p1", "p2"], stage: 3 }], items: true, expect: { battle: 5 } },
    { name: "battle solo vs 3 CPU (mix) stage4 magma", players: 1, groups: [{ mode: "battle", pids: ["p1"], stage: 4, cpu: "3 mix" }], expect: { battle: 5 },
      // CPU は人型の NPC（Person メッシュ）でスイングする・3 体がそれぞれ打つ・キャラ名が結果に出る
      check: (r) => r.results.join("\n").indexOf("🤖") >= 0 && (r.visuals.created.Person || 0) >= 3 && r.visuals.animations > 0 && r.visuals.attachments > 0 &&
        r.checks.cpuShots >= 15 },
    { name: "battle stage5 sky (void)", players: 2, groups: [{ mode: "battle", pids: ["p1", "p2"], stage: 5 }], expect: { battle: 5 } },
    { name: "battle stage6 neon + small load radius", players: 2, loadRadius: 70, groups: [{ mode: "battle", pids: ["p1", "p2"], stage: 6 }], items: true, expect: { battle: 5 } },
  ];
  let ok = true;
  for (const sc of scenarios) {
    if (process.env.SMOKE_ONLY && sc.name.indexOf(process.env.SMOKE_ONLY) < 0) continue; // 1 シナリオだけ回す（デバッグ用）
    let r;
    try { r = scenario(code, sc); }
    catch (e) { console.error("✘ smoke[" + sc.name + "] crashed: " + e.stack); ok = false; continue; }
    let pass = !r.activeLeft.length && r.checks.arenaBlocksLeft === 0 && r.meshesLeft === 0 && r.errors.length === 0 && r.unknownCalls.length === 0;
    for (const m in sc.expect) if (r.holes[m] !== sc.expect[m]) pass = false;
    if (sc.check && !sc.check(r)) pass = false;
    console.log((pass ? "✔" : "✘") + " smoke[" + r.name + "] holes=" + JSON.stringify(r.holes) + " shots=" + r.stats.shots +
      " gameTime=" + Math.round(r.ticks / 20) + "s arenaBlocksLeft=" + r.checks.arenaBlocksLeft + " meshesLeft=" + r.meshesLeft +
      (r.checks.restart ? " restart(meshes " + r.checks.restart.before + "→" + r.checks.restart.after + ")" : "") + " maxMeshes=" + r.maxMeshes +
      (Object.keys(r.stats.itemsUsed).length ? " items=" + Object.keys(r.stats.itemsUsed).length + "/17" : "") +
      (r.stats.retries ? " retries=" + r.stats.retries : "") +
      (r.visuals.animations ? " anim=" + r.visuals.animations : "") + (r.visuals.created.Person ? " npc=" + r.visuals.created.Person : "") +
      (r.visuals.vehicles ? " karts=" + r.visuals.vehicles : "") + (r.checks.cpuShots ? " cpuShots=" + r.checks.cpuShots : "") + (r.checks.buildTicks ? " buildSec=" + (r.checks.buildTicks / 20).toFixed(1) : "") + " blockCalls=" + r.blockCalls + " stars=" + (r.checks.miniStars || 0) +
      (r.unknownCalls.length ? " UNKNOWN_API=" + r.unknownCalls.join(",") : "") +
      (r.activeLeft.length ? " STILL_ACTIVE=" + r.activeLeft.join(",") : ""));
    if (opts.verbose || !pass) {
      for (const e of r.errors.slice(0, 10)) console.log("    error: " + e);
      for (const l of r.results) console.log("    " + l.split("\n").join("\n    "));
      if (process.env.SMOKE_DUMP) for (const m of r.allMessages) console.log("      [" + m[0] + "] " + m[1].split("\n").join(" / "));
      console.log("    after: " + r.whereAfter.join(" ") + (Object.keys(r.stats.itemsUsed).length ? " itemsUsed=" + JSON.stringify(r.stats.itemsUsed) : ""));
    }
    if (!pass) ok = false;
  }
  return ok;
}

module.exports = { runSmoke, scenario };
