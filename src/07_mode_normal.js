// =====================================================================
// 07_mode_normal.js  ―  ① 普通のゴルフ（1 人〜複数人ターン制・5 ホール）
//   ティーはオナー順、以降はカップから遠い人から。自分の番になるとボールの後ろへ自動移動。
// =====================================================================

MODES.normal = (() => {
  const R = { id: "normal", title: "ゴルフ（ノーマル）", short: "ノーマル", color: "#7cff6b" };

  R.holes = () => COURSES_NORMAL.slice();

  R.onStart = (s) => {
    s.data.busy = false;
    s.data.turnAt = 0;
    UI.broadcastIn(s.order, "🏌 ノーマルゴルフ開始！ 参加: " + s.order.map((p) => s.P[p].name).join(", "), "#88ff88");
  };

  R.onPlay = (s) => nextTurn(s);

  function nextTurn(s) {
    if (s.phase !== "play") return;
    const live = s.order.filter((pid) => s.P[pid] && !s.P[pid].holed);
    if (!live.length) return endHole(s);
    let pick = null;
    const onTee = live.filter((pid) => s.P[pid].strokes === 0);
    if (onTee.length) pick = onTee[0]; // オナー順（s.order は前ホールの成績順）
    else {
      let best = -1;
      for (const pid of live) { const d = Core.distToCup(s, s.P[pid]); if (d > best) { best = d; pick = pid; } }
    }
    s.turn = pick; s.data.turnAt = U.nowMs(); s.data.warned = false; s.data.busy = false;
    for (const pid of s.order) if (pid !== pick) { UI.clearGauge(pid); A.quiet("clearDirectionArrow", pid, "cup"); }
    const pl = s.P[pick];
    Core.teleportBehindBall(s, pick);
    Fx.sound(pick, CFG.SFX.turn, 0.7, 1);
    const left = U.yards(Core.distToCup(s, pl));
    const club = Core.suggestClub(s, pl);
    UI.big(pick, s.order.length > 1 ? "あなたの番！" : (pl.strokes + 1) + " 打目", 1300, "#ffff66");
    UI.msg(pick, "▶ " + (pl.strokes + 1) + " 打目 ・ 残り " + left + "y ・ " + CFG.SURFACES[Core.lieOf(s, pl)].name + " ・ おすすめ: " + club.name, "#ffff99");
    for (const pid of s.order) if (pid !== pick) UI.msg(pid, "⏳ " + pl.name + " の番（" + (pl.strokes + 1) + " 打目・残り " + left + "y）", "#cccccc");
  }

  function scheduleNext(s) {
    s.data.busy = true;
    const sid = s.id;
    Timers.cancelGroup(Core.tag(s, "next"));
    Timers.after(CFG.TURN_DELAY_MS, () => {
      if (Core.get("normal") !== s || s.id !== sid || s.phase !== "play") return;
      nextTurn(s);
    }, Core.tag(s, "next"));
  }

  R.canShoot = (s, pl) => {
    if (s.data.busy || !s.turn) return "少し待ってね";
    if (s.turn !== pl.pid) return "今は " + (s.P[s.turn] ? s.P[s.turn].name : "-") + " の番です";
    return true;
  };
  R.onShot = (s) => { s.data.busy = true; };
  R.onShotEnd = (s, pl, kind) => {
    if (kind === "penalty-pending") return;
    scheduleNext(s);
  };
  R.onClearHole = (s) => Timers.cancelGroup(Core.tag(s, "next"));

  function endHole(s) {
    if (s.phase === "holeEnd") return;
    s.phase = "holeEnd"; s.phaseAt = U.nowMs(); s.turn = null;
    const d = s.holes[s.holeIdx];
    const lines = ["―― HOLE " + (s.holeIdx + 1) + " 結果（PAR " + d.par + "）――"];
    const ranked = s.order.slice().sort((a, b) => s.P[a].lastScore - s.P[b].lastScore);
    for (const pid of ranked) {
      const pl = s.P[pid];
      lines.push(pl.name + "：" + pl.lastScore + " 打（" + Core.scoreLabel(pl.lastScore, d.par).t + "） 通算 " + U.toPar(Core.totalToPar(s, pl)));
    }
    UI.broadcastIn(s.order, lines.join("\n"), "#ffffff");
    // 次ホールのオナー：今ホールのスコア順（同点は前の順番を維持）
    s.order = s.order.map((p, k) => [p, k]).sort((a, b) => (s.P[a[0]].lastScore - s.P[b[0]].lastScore) || (a[1] - b[1])).map((x) => x[0]);
    Core.nextHoleOrFinish(s);
  }

  R.finish = (s) => {
    s.phase = "final"; s.phaseAt = U.nowMs(); s.turn = null;
    const ranked = s.order.slice().sort((a, b) => Core.totalStrokes(s.P[a]) - Core.totalStrokes(s.P[b]));
    let par = 0; for (const h of s.holes) par += h.par;
    const lines = ["=========== 🏁 最終リザルト（PAR " + par + "）==========="];
    let rank = 0, prev = null;
    ranked.forEach((pid, k) => {
      const pl = s.P[pid];
      const tot = Core.totalStrokes(pl);
      if (tot !== prev) rank = k + 1;
      prev = tot;
      let bonus = CFG.COINS.ROUND_FINISH;
      if (rank === 1 && ranked.length > 1) bonus += CFG.COINS.WINNER;
      if (Core.totalToPar(s, pl) < 0) bonus += CFG.COINS.UNDER_PAR_ROUND;
      Coins.add(pid, bonus); pl.coinsEarned += bonus;
      lines.push(rank + "位 " + pl.name + "  " + tot + " 打（" + U.toPar(Core.totalToPar(s, pl)) + "）  [" + pl.scores.join("-") + "]  +" + pl.coinsEarned + " コイン");
    });
    UI.broadcastIn(s.order, lines.join("\n"), "#ffff88");
    for (const pid of s.order) {
      const pl = s.P[pid];
      const me = ranked.indexOf(pid);
      UI.big(pid, ranked.length > 1 ? (me === 0 ? "🏆 優勝！" : (me + 1) + " 位") : "ラウンド終了！ " + Core.totalStrokes(pl) + " 打（" + U.toPar(Core.totalToPar(s, pl)) + "）", 5000, "#ffd84a");
      const p = A.quiet("getPosition", pid);
      if (p) Fx.fireworks([p[0], p[1], p[2]], 5);
    }
    s.result = { at: U.nowMs(), lines };
    const sid = s.id;
    Timers.after(CFG.FINAL_DELAY_MS, () => { if (Core.get("normal") === s && s.id === sid) Core.end(s, false); }, Core.tag(s, "hole"));
  };

  R.afterLeave = (s, pid) => {
    if (s.phase === "play" && (s.turn === pid || !s.turn)) { s.turn = null; scheduleNext(s); }
  };

  // 無操作タイムアウト（複数人時のみ）
  R.onTick = (s) => {
    if (s.phase !== "play" || !s.turn || s.data.busy || s.order.length < 2) return;
    const pl = s.P[s.turn];
    if (!pl || pl.ball.moving || pl.shot.state === "power") return;
    const idle = U.nowMs() - s.data.turnAt;
    if (!s.data.warned && idle > CFG.TURN_TIMEOUT_MS - 10000) { s.data.warned = true; UI.big(s.turn, "あと 10 秒で空振り扱い！", 1500, "#ff8888"); }
    if (idle > CFG.TURN_TIMEOUT_MS) {
      Core.cancelShot(s, pl);
      pl.strokes++;
      UI.broadcastIn(s.order, "⌛ " + pl.name + " は時間切れ（空振り扱い +1）", "#ff9999");
      if (!Core.checkGiveUp(s, pl)) scheduleNext(s);
    }
  };

  R.hudStatus = (s, q) => (q.holed ? "IN " + q.lastScore : (q.strokes + "打 残" + U.yards(Core.distToCup(s, q)) + "y"));

  return R;
})();
