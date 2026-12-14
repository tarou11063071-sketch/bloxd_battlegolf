// =====================================================================
// 09_mode_battle.js  ―  ② バトルゴルフ（打順なしのリアルタイム乱戦スピードゴルフ）
//   ・全員同時スタート・打順なし。自分のボールまで走って行って打つ（REACH 以内）。1 人なら CPU ライバルが参戦
//   ・アクション：クラブ殴り（相手をスタン＋自分がスピード UP）/ ダイブ（V キー：飛び道具を回避・アイテムを奪う）
//   ・チェックポイント：浮かぶ赤い印を通ると緑に（自分にだけ）。池・溶岩・場外に落ちたら最後に通った所から復帰
//   ・ポイント = ゴール順位 + 打数の少なさボーナス + KO（スタンさせた数）。5 ホール合計で優勝
//   ・1 着が出たらオーバータイム（残り OVERTIME_MS）。制限時間でテンポよく次のホールへ
// =====================================================================

MODES.battle = (() => {
  const R = { id: "battle", title: "バトルゴルフ", short: "バトル", color: "#ff7766" };
  const B = CFG.BATTLE;

  R.holes = (opts) => {
    const st = BattleCourses.stage(opts.stage || B.DEFAULT_STAGE);
    return st ? st.holes.slice() : [];
  };

  // CPU ライバルを追加（人数・強さは待機部屋で設定。opts.cpu が無ければ 1 人の時だけ 1 体）
  R.extraPlayers = (s, pids) => {
    if (!B.CPU || typeof Cpu === "undefined") return [];
    let n = typeof s.opts.cpu === "number" ? s.opts.cpu : (pids.length === 1 ? 1 : 0);
    n = Math.max(0, Math.min(B.CPU_MAX, n, CFG.MAX_PLAYERS - pids.length));
    const out = [];
    for (let k = 0; k < n; k++) out.push(Cpu.create(s, k, s.opts.cpuLevel || B.CPU_LEVEL_DEFAULT));
    return out;
  };
  // ホールの制限時間：長いホールほど長く（PAR と距離から）
  function holeTime(s) {
    const d = s.holes[s.holeIdx];
    const t = s.course.teePos(), c = s.course.cupPos();
    const len = U.hyp2(c[0] - t[0], c[2] - t[2]);
    return Math.round(Math.max(B.HOLE_TIME_MS, B.HOLE_TIME_BASE_MS + d.par * B.HOLE_TIME_PER_PAR_MS + len * B.HOLE_TIME_PER_BLOCK_MS) / 1000) * 1000;
  }

  const humans = (s) => s.order.filter((p) => s.P[p] && !s.P[p].isCpu);

  R.onStart = (s) => {
    const st = BattleCourses.stage(s.opts.stage || B.DEFAULT_STAGE);
    s.data.stage = st;
    for (const pid of s.order) { const pl = s.P[pid]; pl.points = 0; pl.items = [null, null, null]; pl.itemUses = []; pl.fx = {}; pl.koTotal = 0; pl.pointLog = []; }
    BItems.initSession(s);
    // クラブで殴り合えるように（ダメージは onPlayerDamagingOtherPlayer で無効化してスタンに置き換える）
    const hs = humans(s);
    for (const a of hs) {
      A.quiet("setClientOptions", a, { invincible: false });
      for (const b of hs) if (a !== b) A.quiet("setOtherEntitySetting", a, b, "canAttack", true);
    }
    UI.broadcastIn(s.order, "⚔ バトルゴルフ開始！ STAGE " + st.no + "「" + st.name + "」（" + st.theme + "） 参加: " + s.order.map((p) => s.P[p].name).join(", "), "#ff9988");
    const cpus = s.order.filter((p) => s.P[p].isCpu && Cpu.bots[p]);
    if (cpus.length) UI.broadcastIn(humans(s), "🤖 CPU " + cpus.length + " 体：" + cpus.map((p) => Cpu.bots[p].ro.name + Cpu.bots[p].lv.stars + "（" + Cpu.bots[p].ro.style + "）").join(" / "), "#c8b4ff");
    UI.broadcastIn(s.order, "打順なし！ 自分のボールまで走って右クリック。紫のスーツケースでアイテム（6〜8 番）。クラブで殴るとスタン＆加速、V でダイブ、T で弾道切替", "#ffccaa");
  };

  R.onHoleBuilt = (s) => {
    s.data.holeStart = 0;
    s.data.overtime = false;
    for (const pid of s.order) { const pl = s.P[pid]; pl.finishOrder = 0; pl.gaveUp = false; pl.ko = 0; pl.cpLast = -1; pl.cpPassed = {}; }
    s.data.finished = 0;
    BItems.spawnBoxes(s);
    spawnCheckpoints(s);
    if (typeof Cpu !== "undefined") Cpu.onHoleBuilt(s);
  };
  R.onClearHole = (s) => { BItems.clearHole(s); s.data.cps = []; };

  // ---------------- チェックポイント（赤 → 自分が通ったら緑） ----------------
  function spawnCheckpoints(s) {
    s.data.cps = [];
    const hs = humans(s);
    (s.grid.cps || []).forEach((c, k) => {
      const p = s.course.cellTopCenter(c[0], c[1]);
      const at = [p[0], p[1] + 1.9, p[2]];
      const mk = (col, em) => MeshMgr.create(Core.tag(s, "hole"), "Box", { width: 1.5, height: 1.5, depth: 0.25, diffuseColor: col, emissiveColor: em, autoRotate: true },
        [at[0], CFG.MESH_ORIGIN_CENTER ? at[1] : at[1] - 0.75, at[2]], "CP" + (k + 1));
      const red = mk([1, 0.15, 0.15], [0.85, 0.05, 0.05]);
      const green = mk([0.2, 1, 0.3], [0.05, 0.8, 0.15]);
      for (const pid of hs) A.quiet("setOtherEntitySetting", pid, green, "canSee", false);
      s.data.cps.push({ k, pos: p, at, red, green });
    });
  }
  function cpTick(s) {
    for (const cp of s.data.cps || []) {
      for (const pid of s.order) {
        const pl = s.P[pid];
        if (pl.holed) continue;
        const q = A.quiet("getPosition", pid);
        if (!q || U.hyp2(q[0] - cp.at[0], q[2] - cp.at[2]) > B.CP_R || Math.abs(q[1] + 1 - cp.at[1]) > 4) continue;
        const first = !pl.cpPassed[cp.k];
        pl.cpLast = cp.k;
        if (!first) continue;
        pl.cpPassed[cp.k] = true;
        if (!pl.isCpu) {
          A.quiet("setOtherEntitySetting", pid, cp.red, "canSee", false);
          A.quiet("setOtherEntitySetting", pid, cp.green, "canSee", true);
          Fx.burst(cp.at, [80, 255, 110], 30, 4);
          Fx.sound(pid, CFG.SFX.cp, 0.7, 1.5);
          UI.flying(pid, "✅ チェックポイント " + (cp.k + 1) + " 通過！", 1200);
        }
      }
    }
  }
  function cpOf(s, pl) { return pl.cpLast >= 0 && s.data.cps ? s.data.cps[pl.cpLast] : null; }

  // 池・溶岩・OB：最後に通ったチェックポイントの方が先に進んでいて、ボールもそこを越えていればそこから
  R.penaltyPos = (s, pl) => {
    const cp = cpOf(s, pl);
    if (!cp) return null;
    const cup = s.course.cupPos();
    const dc = U.hyp2(cup[0] - cp.pos[0], cup[2] - cp.pos[2]);
    const dl = U.hyp2(cup[0] - pl.lastShotPos[0], cup[2] - pl.lastShotPos[2]);
    const db = U.hyp2(cup[0] - pl.ball.pos[0], cup[2] - pl.ball.pos[2]);
    if (!(dc < dl && db < dc + 3)) return null;
    const pos = [cp.pos[0], cp.pos[1] + CFG.PHYS.BALL_R, cp.pos[2]];
    A.call("setPosition", pl.pid, cp.pos[0] + 0.8, cp.pos[1] + 0.1, cp.pos[2]);
    return { pos, label: "チェックポイント " + (cp.k + 1) + " " };
  };
  // プレイヤーが奈落・溶岩に落ちた時の復帰位置
  R.respawnPos = (s, pl) => {
    const cp = cpOf(s, pl);
    if (cp) return [cp.pos[0] + 0.5, cp.pos[1] + 0.2, cp.pos[2]];
    const b = pl.ball.pos;
    if (pl.holed || !s.course) return null;
    return [b[0] + 0.8, s.course.standY(b[0] + 0.8, b[2], b[1]) + 0.1, b[2]];
  };

  function ballArrow(s, pl) {
    if (pl.isCpu) return;
    if (pl.holed) { A.quiet("clearDirectionArrow", pl.pid, "ball"); return; }
    const b = pl.ball.pos;
    A.quiet("setDirectionArrow", pl.pid, "ball", [b[0], b[1] + 0.3, b[2]], "ボール", true, { color: "#ffffff" });
  }
  function cupArrow(s, pl) {
    if (pl.isCpu) return;
    const c = s.course.cupPos();
    A.quiet("setDirectionArrow", pl.pid, "cup", [c[0], c[1] + 0.5, c[2]], "カップ", true, { color: "#ff5555" });
  }

  R.onPlay = (s) => {
    s.data.holeStart = U.nowMs();
    s.data.deadline = U.nowMs() + holeTime(s);
    s.data.firstIn = 0;
    s.data.lastCount = 0;
    for (const pid of s.order) {
      const pl = s.P[pid];
      ballArrow(s, pl); cupArrow(s, pl);
      A.quiet("setSelectedInventorySlotI", pid, 0);
      pl.selectedSlot = 0;
      UI.big(pid, "GO!!", 1200, "#ff6644");
    }
    Fx.sound(null, CFG.SFX.nice, 1, 1.3, s.course.teePos(), 60);
    if (typeof Cpu !== "undefined") Cpu.onPlay(s);
    UI.broadcastIn(humans(s), "⏱ 制限時間 " + Math.round((s.data.deadline - U.nowMs()) / 1000) + " 秒", "#ffccaa");
  };

  function playerPos(pid) { return A.quiet("getPosition", pid); }
  function distPlayerBall(pl) {
    const p = playerPos(pl.pid);
    if (!p) return 999;
    const b = pl.ball.pos;
    return Math.sqrt((p[0] - b[0]) ** 2 + ((p[1] + 0.3) - b[1]) ** 2 * 0.5 + (p[2] - b[2]) ** 2);
  }
  R.distPlayerBall = distPlayerBall;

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
  R.onButton = (s, pl, id) => { if (id === "dive") BItems.dive(s, pl); };
  // クラブで殴った（onPlayerDamagingOtherPlayer / CPU のメッシュを殴った）
  R.clubHit = (s, att, vic) => BItems.clubHit(s, s.P[att], s.P[vic]);
  // Q でアイテムを捨てる
  R.onDrop = (s, pl, slot) => {
    const k = B.ITEM_SLOTS.indexOf(slot);
    if (k < 0) return false;
    return BItems.discard(s, pl, k);
  };

  R.onShotEnd = (s, pl, kind) => {
    if (pl.isCpu && typeof Cpu !== "undefined") Cpu.onShotEnd(s, pl, kind);
    if (kind === "penalty-pending") return;
    if (kind === "stop" || kind === "penalty") { ballArrow(s, pl); return; }
    // cup / giveup
    s.data.finished = (s.data.finished || 0) + 1;
    pl.finishOrder = kind === "cup" ? s.data.finished : 99;
    A.quiet("clearDirectionArrow", pl.pid, "ball");
    A.quiet("clearDirectionArrow", pl.pid, "cup");
    if (kind === "cup" && !s.data.firstIn) {
      s.data.firstIn = U.nowMs();
      const dl = U.nowMs() + B.OVERTIME_MS;
      if (dl < s.data.deadline) {
        s.data.deadline = dl;
        s.data.overtime = true;
        if (s.order.length > 1) {
          UI.broadcastIn(s.order, "⏰ " + pl.name + " が 1 着！ オーバータイム突入 ― 残り " + Math.round(B.OVERTIME_MS / 1000) + " 秒！", "#ffcc44");
          for (const id of s.order) if (!s.P[id].holed) UI.big(id, "⏰ OVERTIME！ 残り " + Math.round(B.OVERTIME_MS / 1000) + " 秒", 1800, "#ff8844");
        }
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

  // ポイント = ゴール順位 + 打数ボーナス + KO
  function holePoints(s, pl, k) {
    const par = s.holes[s.holeIdx].par;
    const finished = pl.holed && !pl.gaveUp;
    const rank = finished ? (B.POINTS[k] !== undefined ? B.POINTS[k] : 1) : 0;
    const stroke = finished ? Math.max(0, par + B.STROKE_BONUS_BASE - pl.lastScore) : 0;
    const ko = Math.min(B.KO_CAP, (pl.ko || 0) * B.KO_POINT);
    return { rank, stroke, ko, total: rank + stroke + ko };
  }
  R.holePoints = holePoints;

  function endHole(s) {
    if (s.phase !== "play") return;
    s.phase = "holeEnd"; s.phaseAt = U.nowMs();
    const d = s.holes[s.holeIdx];
    const cap = d.par + CFG.MAX_OVER_PAR;
    const ranked = ranking(s);
    const lines = ["―― HOLE " + (s.holeIdx + 1) + " 結果（順位 + 打数ボーナス + KO）――"];
    ranked.forEach((pid, k) => {
      const pl = s.P[pid];
      if (!pl.holed) { pl.scores[s.holeIdx] = cap; pl.lastScore = cap; }
      const pt = holePoints(s, pl, k);
      pl.points += pt.total;
      pl.koTotal = (pl.koTotal || 0) + (pl.ko || 0);
      pl.pointLog[s.holeIdx] = pt.total;
      const coin = pt.total * CFG.COINS.BATTLE_PER_POINT;
      if (coin) { Coins.add(pid, coin); pl.coinsEarned += coin; }
      const stt = pl.holed && !pl.gaveUp ? pl.lastScore + " 打でカップイン" : "未カップイン（残り " + U.yards(Core.distToCup(s, pl)) + "y）";
      lines.push((k + 1) + "着 " + pl.name + "：" + stt + "  +" + pt.total + "pt（順位" + pt.rank + " 打数" + pt.stroke + " KO" + pt.ko + "）計 " + pl.points + "pt");
    });
    UI.broadcastIn(humans(s), lines.join("\n"), "#ffffff");
    for (const pid of s.order) { Core.cancelShot(s, s.P[pid]); A.quiet("clearDirectionArrow", pid, null); }
    BItems.resetAllFx(s);
    Core.nextHoleOrFinish(s);
  }

  R.onTick = (s, ms) => {
    if (s.phase !== "play") return;
    BItems.tick(s, ms);
    if (Core.get("battle") !== s || s.phase !== "play") return;
    s.data.cpAcc = (s.data.cpAcc || 0) + ms;
    if (s.data.cpAcc >= 100) { s.data.cpAcc = 0; cpTick(s); }
    if (typeof Cpu !== "undefined") Cpu.tick(s, ms);
    if (Core.get("battle") !== s || s.phase !== "play") return;
    const left = s.data.deadline - U.nowMs();
    if (left <= 0) {
      UI.broadcastIn(humans(s), s.data.overtime ? "⏰ オーバータイム終了！" : "⏰ タイムアップ！", "#ffcc44");
      endHole(s);
      return;
    }
    // 残り 5 秒のカウントダウン
    const sec = Math.ceil(left / 1000);
    if (sec <= 5 && sec !== s.data.lastCount) {
      s.data.lastCount = sec;
      for (const pid of s.order) if (!s.P[pid].holed) UI.big(pid, String(sec), 900, "#ff6644");
    }
    if (left < 10500 && !s.data.warn10) { s.data.warn10 = true; for (const pid of s.order) UI.big(pid, "残り 10 秒！", 1200, "#ff8844"); }
    if (left > 10500) s.data.warn10 = false;
  };

  R.finish = (s) => {
    s.phase = "final"; s.phaseAt = U.nowMs();
    BItems.resetAllFx(s);
    const ranked = s.order.slice().sort((a, b) => (s.P[b].points - s.P[a].points) || (Core.totalStrokes(s.P[a]) - Core.totalStrokes(s.P[b])));
    const lines = ["=========== ⚔ バトルゴルフ 最終結果（STAGE " + s.data.stage.no + "「" + s.data.stage.name + "」）==========="];
    ranked.forEach((pid, k) => {
      const pl = s.P[pid];
      let bonus = CFG.COINS.ROUND_FINISH;
      if (k === 0 && ranked.length > 1) bonus += CFG.COINS.WINNER;
      Coins.add(pid, bonus); pl.coinsEarned += bonus;
      lines.push((k + 1) + "位 " + pl.name + "  " + pl.points + "pt  [" + pl.pointLog.map((v) => v || 0).join("-") + "]  打数[" + pl.scores.join("-") + "]  KO " + (pl.koTotal || 0) + (pl.isCpu ? "" : "  +" + pl.coinsEarned + " コイン"));
      UI.big(pid, ranked.length > 1 ? (k === 0 ? "🏆 優勝！ " + pl.points + "pt" : (k + 1) + " 位 " + pl.points + "pt") : "STAGE クリア！ " + pl.points + "pt", 5000, "#ffd84a");
      const p = A.quiet("getPosition", pid);
      if (p && !pl.isCpu) Fx.fireworks([p[0], p[1], p[2]], 4);
    });
    UI.broadcastIn(humans(s), lines.join("\n"), "#ffff88");
    const sid = s.id;
    Timers.after(CFG.FINAL_DELAY_MS, () => { if (Core.get("battle") === s && s.id === sid) Core.end(s, false); }, Core.tag(s, "hole"));
  };

  R.onEnd = (s) => {
    BItems.endSession(s);
    const hs = humans(s);
    for (const a of hs) {
      A.quiet("setClientOptions", a, { invincible: true });
      for (const b of hs) if (a !== b) A.quiet("setOtherEntitySettingToDefault", a, b, "canAttack");
    }
    if (typeof Cpu !== "undefined") Cpu.endSession(s);
  };
  R.onLeave = (s, pid) => { BItems.onLeave(s, pid); A.quiet("setClientOptions", pid, { invincible: true }); };
  R.afterLeave = (s) => {
    // 人間がいなくなったら CPU だけで続けない
    if (!humans(s).length) { Core.end(s, true); return; }
    checkAllDone(s);
  };

  R.hudStatus = (s, q) => {
    const st = q.holed ? (q.gaveUp ? "リタイア" : q.finishOrder + "着") : (q.strokes + "打 残" + U.yards(Core.distToCup(s, q)) + "y");
    return q.points + "pt ・ " + st + (q.ko ? " ・KO" + q.ko : "");
  };

  return R;
})();
