// =====================================================================
// test/smoke.js ― モック api 上でボットが実際に 5 ホールを回る統合テスト
//   node build.js --smoke [--verbose]
// 確認すること：例外ログが出ない / 全ホール完走 / 終了後にメッシュが 0 個 / 途中退出に耐える
// =====================================================================
"use strict";
const vm = require("vm");
const { createMockApi } = require("./mock_api.js");

function scenario(code, cfg) {
  const mock = createMockApi({ quiet: true, loadRadius: cfg.loadRadius });
  const ctx = mock.context;
  vm.createContext(ctx);
  vm.runInContext(code, ctx, { filename: "dist_world_code.js" });
  const G = (expr) => vm.runInContext(expr, ctx);
  const st = mock.state;

  const pids = [];
  for (let k = 0; k < cfg.players; k++) {
    const id = "p" + (k + 1);
    pids.push(id);
    mock.addPlayer(id, ["Alice", "Bob", "Chika", "Dan"][k]);
    ctx.onPlayerJoin(id);
  }
  const step = (n) => { for (let i = 0; i < (n || 1); i++) { st.time += 50; ctx.tick(50); } };
  step(10);
  if (!G("Golf.Lobby.built")) throw new Error("lobby not built");
  for (let k = 1; k < pids.length; k++) ctx.onPlayerChat(pids[k], "!golf");
  ctx.onPlayerChat(pids[0], "!start");

  const LAG = G("CFG.GAUGE.LAG_COMP_MS");
  let bot = { turn: null, at: 0, target: null };
  let ticks = 0, shots = 0, maxTicks = 20 * 60 * 40;
  let leftDone = false;
  const holesSeen = new Set();
  while (ticks++ < maxTicks) {
    step(1);
    const S = G("Golf.view()");
    if (!S.active) break;
    holesSeen.add(S.holeIdx);
    if (cfg.leaveAt && !leftDone && S.holeIdx === cfg.leaveAt[0] && S.phase === "play") {
      leftDone = true;
      ctx.onPlayerLeave(cfg.leaveAt[1]);
      mock.removePlayer(cfg.leaveAt[1]);
      continue;
    }
    if (S.phase !== "play" || !S.turn || S.flying) { bot.turn = null; continue; }
    const pid = S.turn;
    const pl = S.P[pid];
    if (bot.turn !== pid + ":" + pl.strokes) { bot = { turn: pid + ":" + pl.strokes, at: st.time, target: null }; continue; }
    if (!pl.charging) {
      if (st.time - bot.at < 400) continue;
      // カップへ向く（少しだけ狙いをぶらす）
      const cup = S.course.cupPos(), b = pl.ball.pos;
      const a = Math.atan2(cup[2] - b[2], cup[0] - b[0]) + (Math.random() - 0.5) * 0.06;
      st.players[pid].facing = [Math.cos(a), -0.3, Math.sin(a)];
      ctx.onPlayerAltAction(pid, 0, 0, 0, "Air", null);
      bot.pressAt = st.time;
      continue;
    }
    if (st.time - bot.pressAt < 250) continue;
    if (bot.target === null) {
      const club = pl.charging.club;
      const d = G("Golf.distToCup(Golf.view().P['" + pid + "'])");
      const lie = G("Golf.lieOf(Golf.view().P['" + pid + "'])");
      const lieDef = G("CFG.SURFACES[" + lie + "].lie");
      const mul = club.putter ? 1 : club.id === "wedge" ? lieDef.wedgePower : lieDef.power;
      // 必要パワーを二分探索
      let lo = 0, hi = 1;
      for (let i = 0; i < 20; i++) {
        const m = (lo + hi) / 2;
        const est = G("BallPhysics.estimate(CFG.CLUBS.find(c=>c.id==='" + club.id + "'), " + m + ").total") * mul * mul;
        if (est < d * (club.putter ? 1.08 : 1)) lo = m; else hi = m;
      }
      bot.target = Math.pow(Math.min(1, lo), 1 / (club.gaugeCurve || 1));
    }
    const g = G("Golf._gaugeValue(Golf.view().P['" + pid + "'], " + (st.time - LAG) + ")");
    if ((g.rising && g.value >= bot.target) || (!g.rising && g.value <= bot.target)) {
      ctx.onPlayerAltAction(pid, 0, 0, 0, "Air", null);
      shots++;
    }
  }
  // 終了処理の残りを流す
  step(40);
  const errors = st.logs.filter((l) => /\[Golf\] (?!blocks:|lobby built|Bloxd Golf)/.test(l));
  const S = G("Golf.view()");
  return {
    name: cfg.name, ticks, shots, holes: holesSeen.size, active: S.active,
    meshesLeft: Object.keys(st.meshes).length, maxMeshes: st.maxMeshes, errors,
    setBlocks: st.setBlockCount,
    results: st.messages.filter((m) => /最終リザルト/.test(m[1])).map((m) => m[1]).slice(0, 1),
    unknownCalls: Object.keys(st.calls).filter((k) => !(k in mock.impl)),
  };
}

function runSmoke(code, opts) {
  opts = opts || {};
  const scenarios = [
    { name: "solo", players: 1 },
    { name: "3 players + leave", players: 3, leaveAt: [1, "p2"] },
    { name: "small load radius", players: 2, loadRadius: 70 },
  ];
  let ok = true;
  for (const sc of scenarios) {
    let r;
    try { r = scenario(code, sc); }
    catch (e) { console.error("✘ smoke[" + sc.name + "] crashed: " + e.stack); ok = false; continue; }
    const pass = !r.active && r.holes === 5 && r.meshesLeft === 0 && r.errors.length === 0 && r.unknownCalls.length === 0;
    console.log((pass ? "✔" : "✘") + " smoke[" + r.name + "] holes=" + r.holes + " shots=" + r.shots + " gameTime=" +
      Math.round(r.ticks / 20) + "s meshesLeft=" + r.meshesLeft + " maxMeshes=" + r.maxMeshes + " setBlocks=" + r.setBlocks +
      (r.unknownCalls.length ? " UNKNOWN_API=" + r.unknownCalls.join(",") : ""));
    if (opts.verbose || !pass) {
      for (const e of r.errors.slice(0, 10)) console.log("    error: " + e);
      for (const l of r.results) console.log("    " + l.split("\n").join("\n    "));
    }
    if (!pass) ok = false;
  }
  return ok;
}

module.exports = { runSmoke };
