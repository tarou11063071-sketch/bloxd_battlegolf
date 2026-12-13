// =====================================================================
// 07_ui.js  ―  HUD（RightInfoText）・パワーゲージ・メッセージ類
// =====================================================================

const UI = (() => {
  const st = (str, color) => ({ str: String(str), style: color ? { color } : {} });

  function msg(pid, text, color) { A.call("sendMessage", pid, text, color ? { color } : undefined); }
  function broadcast(text, color) { A.call("broadcastMessage", text, color ? { color } : undefined); }
  function broadcastIn(pids, text, color) { for (const p of pids) msg(p, text, color); }
  function big(pid, text, ms, color) { A.quiet("queueMiddleTextUpper", pid, [st(text, color || "#ffffff")], ms || 1500); }
  function flying(pid, text, ms) { A.quiet("sendFlyingMiddleMessage", pid, [text], 30, ms || 1200); }

  // ---------------- パワーゲージ（middleTextLower） ----------------
  const lowerState = {};
  function setLower(pid, content, key) {
    if (lowerState[pid] === key) return;
    lowerState[pid] = key;
    A.quiet("setClientOption", pid, "middleTextLower", content);
  }

  function gauge(pid, value, rising, club, estY) {
    const G = CFG.GAUGE;
    const N = G.BAR_SEGMENTS;
    const filled = Math.round(value * N);
    const j0 = club.putter ? -1 : Math.floor(G.JUST_LO * N), j1 = club.putter ? -2 : Math.ceil(G.JUST_HI * N) - 1;
    const segs = [];
    let cur = null;
    for (let k = 0; k < N; k++) {
      const isJust = k >= j0 && k <= j1;
      let color, ch;
      if (k < filled) {
        ch = "■";
        color = isJust ? "#ffd84a" : (k / N < 0.5 ? "#7cff6b" : k / N < 0.8 ? "#ffe066" : "#ff8a4a");
      } else {
        ch = "□";
        color = isJust ? "#a08a30" : "#666666";
      }
      if (cur && cur.style.color === color) cur.str += ch;
      else { cur = st(ch, color); segs.push(cur); }
    }
    const pct = Math.round(value * 100);
    const inJust = !club.putter && rising && value >= G.JUST_LO && value <= G.JUST_HI;
    const head = st(club.name + "  ", "#ffffff");
    const tail = st("  " + (rising ? "▲" : "▼") + " " + pct + "%  ~" + estY + "y" + (inJust ? "  JUST!" : ""), inJust ? "#ffd84a" : "#ffffff");
    setLower(pid, [head].concat(segs, [tail]), "g" + pct + (rising ? "u" : "d") + club.id);
  }

  function hint(pid) {
    const slot = Golf.currentSlot(pid);
    const club = Golf.clubBySlot(slot);
    const t = club ? "▶ " + club.name + "：右クリック（F キー / タップ）でスイング開始 → もう一度で決定"
      : "▶ 1〜4 番でクラブを選んで右クリック";
    setLower(pid, [st(t, "#ffffaa")], "h" + slot);
  }

  function clearGauge(pid) { setLower(pid, "", ""); }

  // ---------------- 風の表示（ボール→カップ方向を基準にした相対矢印） ----------------
  function windText(from, to) {
    const S = Golf.view();
    const ws = S.windSpeed;
    if (ws < 0.3) return { arrow: "・", text: "無風" };
    const dx = to[0] - from[0], dz = to[2] - from[2];
    const l = Math.sqrt(dx * dx + dz * dz) || 1;
    const fx = dx / l, fz = dz / l;
    const fwd = S.wind[0] * fx + S.wind[1] * fz;
    const right = S.wind[0] * fz - S.wind[1] * fx; // 右方向 = (fz, -fx)
    const ang = Math.atan2(right, fwd) * 180 / Math.PI; // 0 = 追い風
    const arrows = ["↑", "↗", "→", "↘", "↓", "↙", "←", "↖"];
    const k = ((Math.round(ang / 45) % 8) + 8) % 8;
    const label = Math.abs(ang) < 30 ? "追い風" : Math.abs(ang) > 150 ? "向かい風" : (ang > 0 ? "右へ流される" : "左へ流される");
    return { arrow: arrows[k], text: ws + "m/s " + label };
  }

  // ---------------- 右側 HUD ----------------
  const hudCache = {};
  function refreshAll() {
    const ids = A.quiet("getPlayerIds") || [];
    for (const pid of ids) {
      const content = Golf.inSession(pid) ? sessionHud(pid) : lobbyHud(pid);
      const key = JSON.stringify(content);
      if (hudCache[pid] === key) continue; // 変化がなければ送らない
      hudCache[pid] = key;
      A.quiet("setClientOption", pid, "RightInfoText", content);
    }
  }
  function forget(pid) { delete hudCache[pid]; delete lowerState[pid]; }

  function line(arr, label, value, color) {
    arr.push(st(label, "#aaaaaa"), st(value + "\n", color || "#ffffff"));
  }

  function sessionHud(pid) {
    const S = Golf.view();
    const out = [st("⛳ " + CFG.TITLE + "  ノーマル\n", "#7cff6b")];
    const hole = S.holes[S.holeIdx];
    if (!hole) return out;
    if (S.phase === "build") {
      out.push(st("HOLE " + (S.holeIdx + 1) + "/" + S.holes.length + "  PAR " + hole.par + "\n", "#ffffff"));
      out.push(st("コース生成中… " + Math.round((S.buildProgress || 0) * 100) + "%\n", "#ffff88"));
      return out;
    }
    if (S.phase === "final") {
      out.push(st("🏁 ラウンド終了\n", "#ffd84a"));
      const ranked = S.order.slice().sort((a, b) => Golf.totalStrokes(S.P[a]) - Golf.totalStrokes(S.P[b]));
      ranked.forEach((p, k) => out.push(st((k + 1) + ". " + S.P[p].name + "  " + Golf.totalStrokes(S.P[p]) + " (" + U.toPar(Golf.totalToPar(S.P[p])) + ")\n", p === pid ? "#ffff66" : "#ffffff")));
      out.push(st("まもなくロビーへ戻ります\n", "#aaaaaa"));
      return out;
    }
    const pl = S.P[pid];
    const cup = S.course ? S.course.cupPos() : null;
    const tee = S.course ? S.course.teePos() : null;
    const len = cup && tee ? U.yards(U.hyp2(cup[0] - tee[0], cup[2] - tee[2])) : 0;
    out.push(st("HOLE " + (S.holeIdx + 1) + "/" + S.holes.length + "  PAR " + hole.par + "  " + len + "y\n", "#ffffff"));
    out.push(st(hole.name + "\n", "#bbbbbb"));
    out.push(st("━━━━━━━━━━━━━━\n", "#555555"));
    if (pl && S.course) {
      const toPar = Golf.totalToPar(pl);
      line(out, "打数   ", pl.holed ? "ホールアウト（" + pl.lastScore + "）" : (pl.strokes + 1) + " 打目", pl.holed ? "#88ff88" : "#ffffff");
      line(out, "通算   ", U.toPar(toPar), toPar < 0 ? "#55ddff" : toPar > 0 ? "#ffaaaa" : "#ffffff");
      if (!pl.holed) {
        const lie = Golf.lieOf(pl);
        line(out, "残り   ", U.yards(Golf.distToCup(pl)) + "y  (" + CFG.SURFACES[lie].name + ")", lie === SURF.BUNKER ? "#ffdd88" : "#ffffff");
        const w = windText(pl.ball.pos, cup);
        line(out, "風     ", w.arrow + " " + w.text, "#aaddff");
        const club = Golf.clubBySlot(Golf.currentSlot(pid));
        if (club) line(out, "クラブ ", club.name + "（最大 " + U.yards(BallPhysics.estimate(club, 1).total) + "y）", "#ffff88");
        else line(out, "クラブ ", "1〜4 番で選択", "#ff9999");
      }
    }
    out.push(st("━━━━━━━━━━━━━━\n", "#555555"));
    for (const p of S.order) {
      const q = S.P[p];
      if (!q) continue;
      const isTurn = S.turn === p;
      const status = q.holed ? "IN " + q.lastScore : (q.strokes + "打 残" + U.yards(Golf.distToCup(q)) + "y");
      out.push(st((isTurn ? "▶ " : "   ") + q.name + "  " + status + "\n", isTurn ? "#ffff66" : q.holed ? "#88ff88" : "#dddddd"));
    }
    out.push(st("コイン " + Coins.get(pid) + "\n", "#ffd84a"));
    return out;
  }

  function lobbyHud(pid) {
    const S = Golf.view();
    const L = Golf.Lobby;
    const out = [st("⛳ " + CFG.TITLE + "\n", "#7cff6b"), st("ロビー\n", "#ffffff")];
    if (S.active) {
      out.push(st("ラウンド進行中（HOLE " + (S.holeIdx + 1) + "/" + S.holes.length + "）\n", "#ffcc66"));
      out.push(st("終了後に参加できます\n", "#aaaaaa"));
    } else {
      out.push(st("金色のパッド / !golf でエントリー\n", "#ffff88"));
      if (L.countdownEnd) {
        const sec = Math.max(0, Math.ceil((L.countdownEnd - U.nowMs()) / 1000));
        out.push(st("エントリー " + L.entrants.length + " 人 ・ 開始まで " + sec + " 秒\n", "#88ff88"));
        out.push(st("!start ですぐ開始\n", "#aaaaaa"));
      }
    }
    out.push(st("━━━━━━━━━━━━━━\n", "#555555"));
    out.push(st("1〜4: クラブ選択\n右クリック: スイング開始→決定\n金色ゾーンで止めるとナイスショット！\n", "#dddddd"));
    out.push(st("コイン " + Coins.get(pid) + "\n", "#ffd84a"));
    return out;
  }

  function help(pid) {
    const lines = [
      "―― " + CFG.TITLE + " 操作説明 ――",
      "・ホットバー 1:ドライバー 2:アイアン 3:ウェッジ 4:パター（自分の番に自動でおすすめを選択）",
      "・打ちたい方向へカメラを向けて 右クリック（F キー / タップ）でゲージ開始 → もう一度で決定",
      "・ゲージ上昇中の金色ゾーンで止めると「ナイスショット！」：まっすぐ＆飛距離 UP",
      "・下降中に止めると曲がりやすい。パワーが大きいほど曲がりやすい",
      "・ラフ=飛距離減 / バンカー=大きく減速（ウェッジ推奨） / 池・OB=1 打罰で前の位置から",
      "・HUD の風矢印は「カップ方向を↑」とした向き",
      "・コマンド: !golf 参加 / !start すぐ開始 / !score スコア / !end 終了 / !lobby ロビーへ",
    ];
    msg(pid, lines.join("\n"), "#aaffaa");
  }

  function scorecard(pid) {
    const S = Golf.view();
    if (!S.active) { msg(pid, "ラウンド中ではありません", "#cccccc"); return; }
    const lines = ["―― スコアカード ――", "PAR: " + S.holes.map((h) => h.par).join(" ")];
    for (const p of S.order) {
      const q = S.P[p];
      lines.push(q.name + ": " + S.holes.map((h, i) => (q.scores[i] ? q.scores[i] : "-")).join(" ") + "  (" + U.toPar(Golf.totalToPar(q)) + ")");
    }
    msg(pid, lines.join("\n"), "#ffffff");
  }

  return { forget, msg, broadcast, broadcastIn, big, flying, gauge, hint, clearGauge, refreshAll, help, scorecard, windText };
})();
