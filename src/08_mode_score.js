// =====================================================================
// 08_mode_score.js  ―  ③ スコアアタック（1 人用）
//   ・いつでも 1 人で 5 ホールに挑戦。ホールごとの最少打数とホールインワン記録を DB に永続保存
//   ・ホットバー 9 番（時計）を選ぶ / R キー / !retry で今のホールを即リトライ（生成し直さない）
//   ・!restart で 1 番ホールからやり直し
// DB キー（setPlayerDbValue）：sa_best_<holeId> / sa_best_total / sa_hio_<holeId> / sa_hio_total / sa_plays
// =====================================================================

MODES.score = (() => {
  const R = { id: "score", title: "スコアアタック", short: "スコアアタック", color: "#66ccff" };
  const K = (k) => CFG.SCORE.DB + k;
  const NEXT_MS = 3800;

  R.holes = () => COURSES_NORMAL.slice();

  function giveRetryItem(pid) {
    A.call("setItemSlot", pid, CFG.SCORE.RETRY_SLOT, Items.pick(CFG.SCORE.RETRY_ITEMS), 1, {
      customDisplayName: (CFG.SCORE.RETRY_SLOT + 1) + ". 即リトライ", customDescription: "選ぶと今のホールを 1 打目からやり直し（R キーでも可）",
    });
  }

  function loadRecords(s, pid) {
    const rec = { best: {}, hio: {}, bestTotal: Db.getNum(pid, K("best_total")), hioTotal: Db.getNum(pid, K("hio_total")) || 0 };
    for (const h of s.holes) {
      rec.best[h.id] = Db.getNum(pid, K("best_" + h.id));
      rec.hio[h.id] = Db.getNum(pid, K("hio_" + h.id)) || 0;
    }
    return rec;
  }

  R.onStart = (s) => {
    const pid = s.order[0];
    s.data.rec = loadRecords(s, pid);
    s.data.retries = 0;
    s.data.locked = false;
    Db.set(pid, K("plays"), (Db.getNum(pid, K("plays")) || 0) + 1);
    giveRetryItem(pid);
    const r = s.data.rec;
    UI.msg(pid, "⏱ スコアアタック開始！ ベスト合計: " + (r.bestTotal !== null ? r.bestTotal + " 打" : "まだなし") + " ・ ホールインワン通算 " + r.hioTotal + " 回", "#66ccff");
    UI.msg(pid, "R キー / ホットバー 9 番 / !retry で即リトライ・!restart で最初から", "#aaddff");
  };

  function beginAttempt(s) {
    const pid = s.order[0];
    const pl = s.P[pid];
    s.data.locked = false;
    Core.teleportBehindBall(s, pid);
    const h = s.holes[s.holeIdx];
    const best = s.data.rec.best[h.id];
    UI.msg(pid, "▶ HOLE " + (s.holeIdx + 1) + " PAR " + h.par + " ・ このホールのベスト: " + (best !== null ? best + " 打" : "—") + " ・ " + (pl.strokes + 1) + " 打目", "#ffff99");
  }

  R.onPlay = (s) => beginAttempt(s);

  R.canShoot = (s) => (s.data.locked ? "ホール終了処理中…（R でリトライ）" : true);

  R.onShotEnd = (s, pl, kind) => {
    if (kind === "penalty-pending") return;
    const sid = s.id;
    const alive = () => Core.get("score") === s && s.id === sid;
    if (kind === "stop" || kind === "penalty") {
      Timers.after(700, () => { if (alive() && s.phase === "play" && !pl.holed && !pl.ball.moving) Core.teleportBehindBall(s, pl.pid); }, Core.tag(s, "turn"));
      return;
    }
    // cup / giveup → 記録して次のホールへ（その間も R でリトライ可）
    s.data.locked = true;
    if (kind === "cup") record(s, pl);
    else UI.msg(pl.pid, "R キーでリトライできます", "#aaddff");
    Timers.after(NEXT_MS, () => {
      if (!alive() || !s.data.locked) return;
      if (s.holeIdx + 1 < s.holes.length) Core.startHole(s, s.holeIdx + 1);
      else R.finish(s);
    }, Core.tag(s, "hole"));
  };

  function record(s, pl) {
    const pid = pl.pid;
    const h = s.holes[s.holeIdx];
    const rec = s.data.rec;
    const n = pl.lastScore;
    const prev = rec.best[h.id];
    if (prev === null || n < prev) {
      rec.best[h.id] = n;
      Db.set(pid, K("best_" + h.id), n);
      Coins.add(pid, CFG.COINS.SA_NEW_BEST); pl.coinsEarned += CFG.COINS.SA_NEW_BEST;
      UI.big(pid, "🎉 NEW RECORD！ " + n + " 打", 2400, "#66ffff");
      UI.msg(pid, "🎉 HOLE " + (s.holeIdx + 1) + " 自己ベスト更新！ " + (prev === null ? "" : prev + " → ") + n + " 打（+" + CFG.COINS.SA_NEW_BEST + " コイン）", "#66ffff");
    } else {
      UI.msg(pid, "HOLE " + (s.holeIdx + 1) + "：" + n + " 打（ベスト " + prev + " 打）。R キーでもう一度挑戦！", "#dddddd");
    }
    if (n === 1) {
      rec.hio[h.id] = (rec.hio[h.id] || 0) + 1;
      rec.hioTotal++;
      Db.set(pid, K("hio_" + h.id), rec.hio[h.id]);
      Db.set(pid, K("hio_total"), rec.hioTotal);
      UI.msg(pid, "⭐ ホールインワン記録！ このホール " + rec.hio[h.id] + " 回目 / 通算 " + rec.hioTotal + " 回", "#ff99ff");
    }
  }

  // 即リトライ：ホールは生成し直さず、ボールと打数だけ戻す
  R.onRetry = (s, pl) => {
    if (s.phase !== "play") { UI.flying(pl.pid, "ホール開始後にリトライできます"); return; }
    Timers.cancelGroup(Core.tag(s, "turn"));
    Timers.cancelGroup(Core.tag(s, "hole"));
    Core.cancelShot(s, pl);
    const tee = s.course.teePos();
    pl.strokes = 0; pl.holed = false; pl.gaveUp = false;
    pl.scores[s.holeIdx] = undefined;
    pl.scores.length = Math.min(pl.scores.length, s.holeIdx);
    pl.ball = BallPhysics.create([tee[0], tee[1] + CFG.PHYS.BALL_R, tee[2]]);
    pl.lastShotPos = pl.ball.pos.slice();
    Core.spawnBallMesh(s, pl.pid);
    s.data.retries++;
    A.quiet("setClientOption", pl.pid, "gameCamera", { mode: "default" });
    UI.big(pl.pid, "リトライ！", 900, "#66ccff");
    Fx.sound(pl.pid, CFG.SFX.turn, 0.7, 0.8);
    beginAttempt(s);
  };

  R.onSelectSlot = (s, pl, slot) => {
    if (slot !== CFG.SCORE.RETRY_SLOT) return;
    R.onRetry(s, pl);
    const club = s.course && !pl.holed ? Core.suggestClub(s, pl) : Core.clubById("driver");
    A.quiet("setSelectedInventorySlotI", pl.pid, club.slot);
    pl.selectedSlot = club.slot;
  };

  R.restart = (s) => {
    for (const pid of s.order) { s.P[pid].scores = []; s.P[pid].coinsEarned = 0; }
    s.data.retries = 0;
    Core.startHole(s, 0);
  };

  R.finish = (s) => {
    s.phase = "final"; s.phaseAt = U.nowMs();
    const pid = s.order[0];
    const pl = s.P[pid];
    const rec = s.data.rec;
    const tot = Core.totalStrokes(pl);
    let par = 0; for (const h of s.holes) par += h.par;
    const lines = ["=========== ⏱ スコアアタック結果（PAR " + par + "）===========",
      "合計 " + tot + " 打（" + U.toPar(Core.totalToPar(s, pl)) + "） [" + pl.scores.join("-") + "] ・ リトライ " + s.data.retries + " 回"];
    let bonus = CFG.COINS.ROUND_FINISH;
    if (rec.bestTotal === null || tot < rec.bestTotal) {
      lines.push("🎉 合計スコア自己ベスト更新！ " + (rec.bestTotal === null ? "" : rec.bestTotal + " → ") + tot + " 打");
      rec.bestTotal = tot;
      Db.set(pid, K("best_total"), tot);
      bonus += CFG.COINS.SA_NEW_BEST_TOTAL;
      UI.big(pid, "🏆 NEW BEST " + tot + " 打！", 5000, "#66ffff");
    } else {
      lines.push("ベスト合計 " + rec.bestTotal + " 打");
      UI.big(pid, "ラウンド終了！ " + tot + " 打", 5000, "#ffd84a");
    }
    lines.push("ホール別ベスト: " + s.holes.map((h) => (rec.best[h.id] !== null ? rec.best[h.id] : "-")).join(" ") + " ・ ホールインワン通算 " + rec.hioTotal + " 回");
    Coins.add(pid, bonus); pl.coinsEarned += bonus;
    lines.push("獲得コイン +" + pl.coinsEarned);
    UI.msg(pid, lines.join("\n"), "#ffff88");
    const p = A.quiet("getPosition", pid);
    if (p) Fx.fireworks([p[0], p[1], p[2]], 5);
    const sid = s.id;
    Timers.after(CFG.FINAL_DELAY_MS, () => { if (Core.get("score") === s && s.id === sid) Core.end(s, false); }, Core.tag(s, "hole"));
  };

  R.hudStatus = (s, q) => (q.holed ? "IN " + q.lastScore : (q.strokes + "打 残" + U.yards(Core.distToCup(s, q)) + "y"));

  return R;
})();
