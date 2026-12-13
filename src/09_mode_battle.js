// =====================================================================
// 09_mode_battle.js  ―  ② バトルゴルフ（走って妨害しあうスピードゴルフ）
//   ・全員同時スタート・打順なし。自分のボールまで実際に走って行って打つ（REACH 以内）
//   ・コース上のアイテムボックスに触れるとアイテム（ホットバー 6〜9 番・最大 4 個）
//   ・カップインした順にポイント。誰かが入れたら残り AFTER_FIRST_MS で締め切り
//   ・ステージ（BATTLE_STAGES）× 5 ホール。合計ポイントで順位
// =====================================================================

MODES.battle = (() => {
  const R = { id: "battle", title: "バトルゴルフ", short: "バトル", color: "#ff7766" };
  const B = CFG.BATTLE;

  R.holes = (opts) => {
    const st = BattleCourses.stage(opts.stage || B.DEFAULT_STAGE);
    return st ? st.holes.slice() : [];
  };

  R.onStart = (s) => {
    const st = BattleCourses.stage(s.opts.stage || B.DEFAULT_STAGE);
    s.data.stage = st;
    for (const pid of s.order) { s.P[pid].points = 0; s.P[pid].items = [null, null, null, null]; s.P[pid].fx = {}; }
    BItems.initSession(s);
    UI.broadcastIn(s.order, "⚔ バトルゴルフ開始！ STAGE " + st.no + "「" + st.name + "」（" + st.theme + "） 参加: " + s.order.map((p) => s.P[p].name).join(", "), "#ff9988");
    UI.broadcastIn(s.order, "自分のボールまで走って右クリック！ アイテムボックス（光る箱）に触れるとアイテム。6〜9 番を持って右クリックで使用", "#ffccaa");
  };

  R.onHoleBuilt = (s) => {
    s.data.holeStart = 0;
    for (const pid of s.order) { const pl = s.P[pid]; pl.finishOrder = 0; pl.gaveUp = false; }
    s.data.finished = 0;
    BItems.spawnBoxes(s);
  };
  R.onClearHole = (s) => BItems.clearHole(s);

  function ballArrow(s, pl) {
    if (pl.holed) { A.quiet("clearDirectionArrow", pl.pid, "ball"); return; }
    const b = pl.ball.pos;
    A.quiet("setDirectionArrow", pl.pid, "ball", [b[0], b[1] + 0.3, b[2]], "ボール", true, { color: "#ffffff" });
  }
  function cupArrow(s, pl) {
    const c = s.course.cupPos();
    A.quiet("setDirectionArrow", pl.pid, "cup", [c[0], c[1] + 0.5, c[2]], "カップ", true, { color: "#ff5555" });
  }

  R.onPlay = (s) => {
    s.data.holeStart = U.nowMs();
    s.data.deadline = U.nowMs() + B.HOLE_TIME_MS;
    s.data.firstIn = 0;
    for (const pid of s.order) {
      const pl = s.P[pid];
      ballArrow(s, pl); cupArrow(s, pl);
      A.quiet("setSelectedInventorySlotI", pid, 0);
      pl.selectedSlot = 0;
      UI.big(pid, "GO!!", 1200, "#ff6644");
    }
    Fx.sound(null, CFG.SFX.nice, 1, 1.3, s.course.teePos(), 60);
  };

  function playerPos(pid) { return A.quiet("getPosition", pid); }
  function distPlayerBall(pl) {
    const p = playerPos(pl.pid);
    if (!p) return 999;
    const b = pl.ball.pos;
    return Math.sqrt((p[0] - b[0]) ** 2 + ((p[1] + 0.3) - b[1]) ** 2 * 0.5 + (p[2] - b[2]) ** 2);
  }

  R.canShoot = (s, pl) => {
    const blk = BItems.blocked(s, pl);
    if (blk) return blk;
    const d = distPlayerBall(pl);
    if (d > B.REACH) return "ボールまで走って！（あと " + Math.round(d) + " ブロック）";
    return true;
  };
  R.gaugeMul = (s, pl) => B.GAUGE_MUL * BItems.gaugeMul(s, pl);
  R.modifyShot = (s, pl, opts, preview) => BItems.modifyShot(s, pl, opts, preview);
  R.onShot = (s, pl) => { A.quiet("clearDirectionArrow", pl.pid, "ball"); BItems.onShot(s, pl); };
  R.onLand = (s, pl, ev) => BItems.onLand(s, pl, ev);
  R.ballMagnet = (s, pl) => BItems.magnet(s, pl);
  R.onBallMoved = (s, pl) => ballArrow(s, pl);
  R.onPressItem = (s, pl) => BItems.tryUse(s, pl);
  R.onSelectSlot = (s, pl, slot) => BItems.onSelectSlot(s, pl, slot);
  R.onCancel = () => {};

  R.onShotEnd = (s, pl, kind) => {
    if (kind === "penalty-pending") return;
    if (kind === "stop" || kind === "penalty") { ballArrow(s, pl); return; }
    // cup / giveup
    s.data.finished = (s.data.finished || 0) + 1;
    pl.finishOrder = kind === "cup" ? s.data.finished : 99;
    A.quiet("clearDirectionArrow", pl.pid, "ball");
    A.quiet("clearDirectionArrow", pl.pid, "cup");
    if (kind === "cup" && !s.data.firstIn) {
      s.data.firstIn = U.nowMs();
      const dl = U.nowMs() + B.AFTER_FIRST_MS;
      if (dl < s.data.deadline) {
        s.data.deadline = dl;
        if (s.order.length > 1) UI.broadcastIn(s.order, "⏰ " + pl.name + " が 1 着！ 残り " + Math.round(B.AFTER_FIRST_MS / 1000) + " 秒で締め切り！", "#ffcc44");
      }
    }
    checkAllDone(s);
  };

  function checkAllDone(s) {
    if (s.phase !== "play") return;
    for (const pid of s.order) if (!s.P[pid].holed) return;
    const sid = s.id;
    Timers.after(1200, () => { if (Core.get("battle") === s && s.id === sid) endHole(s); }, Core.tag(s, "turn"));
  }

  // 順位：カップイン済み（着順）→ 未カップイン（カップまでの距離が近い順）
  function ranking(s) {
    return s.order.slice().sort((a, b) => {
      const A1 = s.P[a], B1 = s.P[b];
      const fa = A1.holed && !A1.gaveUp ? A1.finishOrder : 1000, fb = B1.holed && !B1.gaveUp ? B1.finishOrder : 1000;
      if (fa !== fb) return fa - fb;
      const ga = A1.gaveUp ? 1 : 0, gb = B1.gaveUp ? 1 : 0;
      if (ga !== gb) return ga - gb;
      return Core.distToCup(s, A1) - Core.distToCup(s, B1);
    });
  }
  // r = 0（1 位）〜 1（最下位）
  function rankRatio(s, pid) {
    const r = ranking(s);
    if (r.length <= 1) return 0.5;
    return r.indexOf(pid) / (r.length - 1);
  }
  R.ranking = ranking;
  R.rankRatio = rankRatio;

  function endHole(s) {
    if (s.phase !== "play") return;
    s.phase = "holeEnd"; s.phaseAt = U.nowMs();
    const d = s.holes[s.holeIdx];
    const cap = d.par + CFG.MAX_OVER_PAR;
    const ranked = ranking(s);
    const lines = ["―― HOLE " + (s.holeIdx + 1) + " 結果 ――"];
    ranked.forEach((pid, k) => {
      const pl = s.P[pid];
      if (!pl.holed) { pl.scores[s.holeIdx] = cap; pl.lastScore = cap; }
      const pts = pl.holed && !pl.gaveUp ? (B.POINTS[k] !== undefined ? B.POINTS[k] : 1) : 0;
      pl.points += pts;
      const coin = pts * CFG.COINS.BATTLE_PER_POINT;
      if (coin) { Coins.add(pid, coin); pl.coinsEarned += coin; }
      const st = pl.holed && !pl.gaveUp ? pl.lastScore + " 打でカップイン" : "未カップイン（残り " + U.yards(Core.distToCup(s, pl)) + "y）";
      lines.push((k + 1) + "着 " + pl.name + "：" + st + "  +" + pts + "pt（計 " + pl.points + "pt）");
    });
    UI.broadcastIn(s.order, lines.join("\n"), "#ffffff");
    for (const pid of s.order) { Core.cancelShot(s, s.P[pid]); A.quiet("clearDirectionArrow", pid, null); }
    BItems.resetAllFx(s);
    Core.nextHoleOrFinish(s);
  }

  R.onTick = (s, ms) => {
    if (s.phase !== "play") return;
    BItems.tick(s, ms);
    if (Core.get("battle") !== s || s.phase !== "play") return;
    const left = s.data.deadline - U.nowMs();
    if (left <= 0) {
      UI.broadcastIn(s.order, "⏰ タイムアップ！", "#ffcc44");
      endHole(s);
      return;
    }
    if (left < 10500 && !s.data.warn10) { s.data.warn10 = true; for (const pid of s.order) UI.big(pid, "残り 10 秒！", 1200, "#ff8844"); }
    if (left > 10500) s.data.warn10 = false;
  };

  R.finish = (s) => {
    s.phase = "final"; s.phaseAt = U.nowMs();
    BItems.resetAllFx(s);
    const ranked = s.order.slice().sort((a, b) => (s.P[b].points - s.P[a].points) || (Core.totalStrokes(s.P[a]) - Core.totalStrokes(s.P[b])));
    const lines = ["=========== ⚔ バトルゴルフ 最終結果（STAGE " + s.data.stage.no + "）==========="];
    ranked.forEach((pid, k) => {
      const pl = s.P[pid];
      let bonus = CFG.COINS.ROUND_FINISH;
      if (k === 0 && ranked.length > 1) bonus += CFG.COINS.WINNER;
      Coins.add(pid, bonus); pl.coinsEarned += bonus;
      lines.push((k + 1) + "位 " + pl.name + "  " + pl.points + "pt  [" + pl.scores.join("-") + "]  +" + pl.coinsEarned + " コイン");
      UI.big(pid, ranked.length > 1 ? (k === 0 ? "🏆 優勝！ " + pl.points + "pt" : (k + 1) + " 位 " + pl.points + "pt") : "STAGE クリア！ " + pl.points + "pt", 5000, "#ffd84a");
      const p = A.quiet("getPosition", pid);
      if (p) Fx.fireworks([p[0], p[1], p[2]], 4);
    });
    UI.broadcastIn(s.order, lines.join("\n"), "#ffff88");
    const sid = s.id;
    Timers.after(CFG.FINAL_DELAY_MS, () => { if (Core.get("battle") === s && s.id === sid) Core.end(s, false); }, Core.tag(s, "hole"));
  };

  R.onEnd = (s) => BItems.endSession(s);
  R.onLeave = (s, pid) => BItems.onLeave(s, pid);
  R.afterLeave = (s) => checkAllDone(s);

  R.hudStatus = (s, q) => {
    const st = q.holed ? (q.gaveUp ? "リタイア" : q.finishOrder + "着") : (q.strokes + "打 残" + U.yards(Core.distToCup(s, q)) + "y");
    return q.points + "pt ・ " + st;
  };

  return R;
})();
