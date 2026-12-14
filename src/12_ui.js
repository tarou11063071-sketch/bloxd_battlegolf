// =====================================================================
// 12_ui.js  ―  HUD（RightInfoText）・パワーゲージ / 方向指定ガイド（middleTextLower）・メッセージ類
// =====================================================================

const UI = (() => {
  const st = (str, color) => ({ str: String(str), style: color ? { color } : {} });

  function msg(pid, text, color) { A.call("sendMessage", pid, text, color ? { color } : undefined); }
  function broadcast(text, color) { A.call("broadcastMessage", text, color ? { color } : undefined); }
  function broadcastIn(pids, text, color) { for (const p of pids) msg(p, text, color); }
  function big(pid, text, ms, color) { A.quiet("queueMiddleTextUpper", pid, [st(text, color || "#ffffff")], ms || 1500); }
  function flying(pid, text, ms) { A.quiet("sendFlyingMiddleMessage", pid, [text], 30, ms || 1200); }
  const flyAt = {};
  function flyingThrottled(pid, text, ms) {
    const k = pid + "|" + text;
    if (flyAt[k] && U.nowMs() - flyAt[k] < 1600) return;
    flyAt[k] = U.nowMs();
    flying(pid, text, ms);
  }

  // ---------------- middleTextLower（ゲージ / ガイド） ----------------
  const lowerState = {};
  function setLower(pid, content, key) {
    if (lowerState[pid] === key) return;
    lowerState[pid] = key;
    A.quiet("setClientOption", pid, "middleTextLower", content);
  }

  function gauge(pid, value, rising, club, estY, pinVal) {
    const G = CFG.GAUGE;
    const N = G.BAR_SEGMENTS;
    const filled = Math.round(value * N);
    const pinK = pinVal === null || pinVal === undefined ? -1 : Math.min(N - 1, Math.max(0, Math.round(pinVal * N) - 1));
    const j0 = club.putter ? -1 : Math.floor(G.JUST_LO * N), j1 = club.putter ? -2 : Math.ceil(G.JUST_HI * N) - 1;
    const segs = [];
    let cur = null;
    for (let k = 0; k < N; k++) {
      const isJust = k >= j0 && k <= j1;
      let color, ch;
      if (k === pinK) {
        ch = "⛳";
        color = "#55ddff";
      } else if (k < filled) {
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
    const head = st("② パワー  " + club.name + "  ", "#ffffff");
    const tail = st("  " + (rising ? "▲" : "▼") + " " + pct + "%  ~" + estY + "y" + (inJust ? "  JUST!" : "") + (pinK >= 0 ? "  ⛳=カップまで" : "") + "  ← もう一度押して打つ", inJust ? "#ffd84a" : "#ffffff");
    setLower(pid, [head].concat(segs, [tail]), "g" + pct + (rising ? "u" : "d") + club.id);
  }

  function clearGauge(pid) { setLower(pid, "", ""); }

  // ゲージ以外の時のガイド表示
  function lowerGuide(s, pid) {
    const pl = s.P[pid];
    if (!pl || s.phase !== "play") { setLower(pid, "", "none"); return; }
    if (pl.shot.state === "power") return; // ゲージは Core が描く
    if (pl.holed) { setLower(pid, [st("ホールアウト！ 他のプレイヤーを待っています", "#88ff88")], "holed"); return; }
    if (pl.ball.moving) { setLower(pid, "", "moving"); return; }
    if (pl.shot.state === "aim") {
      const sh = pl.shot;
      const carry = sh.pred ? U.yards(U.hyp2(sh.pred.carry[0] - pl.ball.pos[0], sh.pred.carry[2] - pl.ball.pos[2])) : 0;
      const rest = sh.pred ? U.yards(U.hyp2(sh.pred.rest[0] - pl.ball.pos[0], sh.pred.rest[2] - pl.ball.pos[2])) : 0;
      const end = sh.pred && sh.pred.end !== "stop" ? (sh.pred.end === "water" ? " ⚠ハザード" : sh.pred.end === "ob" ? " ⚠OB" : " ⛳カップ!") : "";
      const tj = sh.club.putter ? "" : "［" + Core.trajOf(pl).name + "］";
      const cup = s.course.cupPos();
      const pin = U.yards(U.hyp2(cup[0] - pl.ball.pos[0], cup[2] - pl.ball.pos[2]));
      const w = windText(s, pl.ball.pos, cup);
      setLower(pid, [st("① 方向指定  " + sh.club.name + tj + "  ", "#ffffff"), st("ピンまで " + pin + "y  ", "#55ddff"),
        st("落下 " + carry + "y → 停止 " + rest + "y" + end, end ? "#ff9966" : "#ffd84a"), st("  風 " + w.arrow + " " + w.text, "#aaddff"),
        st("   ←/→ 調整・1〜4 クラブ・T 弾道・M 視点・もう一度押してパワーへ・X やめる", "#cccccc")], "aim" + carry + "/" + rest + end + sh.club.id + tj + pin + w.arrow);
      return;
    }
    const ok = s.rules.canShoot(s, pl);
    if (ok !== true) { setLower(pid, [st(ok, "#cccccc")], "w" + ok); return; }
    const club = Core.clubBySlot(Core.currentSlot(pid));
    const t = club ? "▶ " + club.name + "：右クリック（F / タップ）で方向指定 → パワー → ショット"
      : (s.mode === "battle" ? "▶ アイテム選択中：右クリックで使用（1〜4 番でクラブ）" : "▶ 1〜4 番でクラブを選んで右クリック");
    setLower(pid, [st(t, "#ffffaa")], "h" + (club ? club.id : "x"));
  }

  // ---------------- 風の表示（ボール→カップ方向を基準にした相対矢印） ----------------
  function windText(s, from, to) {
    const ws = s.windSpeed;
    if (ws < 0.3) return { arrow: "・", text: "無風" };
    const dx = to[0] - from[0], dz = to[2] - from[2];
    const l = Math.sqrt(dx * dx + dz * dz) || 1;
    const fx = dx / l, fz = dz / l;
    const fwd = s.wind[0] * fx + s.wind[1] * fz;
    const right = s.wind[0] * fz - s.wind[1] * fx; // 右方向 = (fz, -fx)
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
      const s = Core.sessionOf(pid);
      if (s) lowerGuide(s, pid);
      else if (lowerState[pid] && lowerState[pid] !== "") clearGauge(pid);
      const content = s ? sessionHud(s, pid) : lobbyHud(pid);
      const key = JSON.stringify(content);
      if (hudCache[pid] === key) continue; // 変化がなければ送らない
      hudCache[pid] = key;
      A.quiet("setClientOption", pid, "RightInfoText", content);
    }
  }
  function forget(pid) {
    delete hudCache[pid]; delete lowerState[pid];
    for (const k of Object.keys(flyAt)) if (k.indexOf(pid + "|") === 0) delete flyAt[k];
  }

  function line(arr, label, value, color) { arr.push(st(label, "#aaaaaa"), st(value + "\n", color || "#ffffff")); }
  const SEP = () => st("━━━━━━━━━━━━━━\n", "#555555");

  // ---------------- ミニマップ（右 HUD。■ の色で地面、カップ・自分・ボール・ライバルを重ねる） ----------------
  const MM_COL = {
    0: "#1b1d2a", 1: "#2e7d32", 2: "#66bb6a", 3: "#b2ff59", 4: "#e6d690", 5: "#4fc3f7", 6: "#4a4a4a",
    7: "#9ccc65", 8: "#b3e5fc", 9: "#ff80ab", 10: "#ff7043", 11: "#ffee58", 12: "#ce93d8",
  };
  function minimapBase(s) {
    if (s._mm && s._mm.course === s.course) return s._mm;
    const c = s.course, g = c.grid, M = CFG.MINIMAP;
    const scale = Math.max(g.W / M.W, g.L / M.H);
    const cols = Math.max(1, Math.ceil(g.W / scale)), rows = Math.max(1, Math.ceil(g.L / scale));
    const cells = [];
    for (let r = 0; r < rows; r++) {
      const row = [];
      for (let q = 0; q < cols; q++) {
        // ブロックの中を 3x3 で見て、一番多い地面（橋があれば橋）
        const cnt = {};
        let best = 0, bestK = "0";
        for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) {
          const x = Math.min(g.W - 1, Math.floor((q + (a + 0.5) / 3) * scale));
          const z = Math.min(g.L - 1, Math.floor((rows - 1 - r + (b + 0.5) / 3) * scale));
          const i = z * g.W + x;
          const k = g.s[i] === SURF.VOID && g.deckH[i] !== NO_DECK ? "deck" : String(g.s[i]);
          cnt[k] = (cnt[k] || 0) + 1;
          if (cnt[k] > best) { best = cnt[k]; bestK = k; }
        }
        row.push(bestK === "deck" ? "#a1887f" : MM_COL[bestK] || "#2e7d32");
      }
      cells.push(row);
    }
    s._mm = { course: c, scale, cols, rows, cells };
    return s._mm;
  }
  function minimap(s, pid) {
    const mm = minimapBase(s), c = s.course;
    const at = (p) => {
      const q = Math.floor((p[0] - c.ox) / mm.scale), r = mm.rows - 1 - Math.floor((p[2] - c.oz) / mm.scale);
      return q >= 0 && r >= 0 && q < mm.cols && r < mm.rows ? r * mm.cols + q : -1;
    };
    const over = {};
    for (const p of s.order) {
      const q = s.P[p];
      if (!q || q.holed) continue;
      if (p !== pid) { const k = at(q.ball.pos); if (k >= 0) over[k] = "#ff6ec7"; }
    }
    const me = s.P[pid];
    if (me && !me.holed) { const k = at(me.ball.pos); if (k >= 0) over[k] = "#ffff00"; }
    const pp = A.quiet("getPosition", pid);
    if (pp) { const k = at(pp); if (k >= 0) over[k] = "#00e5ff"; }
    const kc = at(c.cupPos()); if (kc >= 0) over[kc] = "#ff1744";
    const out = [];
    let cur = null;
    for (let r = 0; r < mm.rows; r++) {
      for (let q = 0; q < mm.cols; q++) {
        const k = r * mm.cols + q;
        const color = over[k] || mm.cells[r][q];
        if (cur && cur.style.color === color) cur.str += "■";
        else { cur = st("■", color); out.push(cur); }
      }
      if (cur) cur.str += "\n"; else out.push(st("\n", "#ffffff"));
    }
    out.push(st("■", "#ff1744"), st("カップ ", "#aaaaaa"), st("■", "#ffff00"), st("ボール ", "#aaaaaa"), st("■", "#00e5ff"), st("自分", "#aaaaaa"));
    if (s.order.length > 1) out.push(st(" ■", "#ff6ec7"), st("他", "#aaaaaa"));
    out.push(st("\n", "#ffffff"));
    return out;
  }

  function sessionHud(s, pid) {
    const R = s.rules;
    const out = [st("⛳ " + CFG.TITLE + "  " + R.title + "\n", R.color)];
    if (s.mode === "battle" && s.data.stage) out.push(st("STAGE " + s.data.stage.no + "「" + s.data.stage.name + "」\n", "#ffaa88"));
    const hole = s.holes[s.holeIdx];
    if (!hole) return out;
    if (s.phase === "build") {
      out.push(st("HOLE " + (s.holeIdx + 1) + "/" + s.holes.length + "  PAR " + hole.par + "\n", "#ffffff"));
      out.push(st("コース生成中… " + Math.round((s.buildProgress || 0) * 100) + "%\n", "#ffff88"));
      return out;
    }
    if (s.phase === "final") {
      out.push(st("🏁 ラウンド終了\n", "#ffd84a"));
      const ranked = s.mode === "battle"
        ? s.order.slice().sort((a, b) => s.P[b].points - s.P[a].points)
        : s.order.slice().sort((a, b) => Core.totalStrokes(s.P[a]) - Core.totalStrokes(s.P[b]));
      ranked.forEach((p, k) => out.push(st((k + 1) + ". " + s.P[p].name + "  " + (s.mode === "battle" ? s.P[p].points + "pt" : Core.totalStrokes(s.P[p]) + " (" + U.toPar(Core.totalToPar(s, s.P[p])) + ")") + "\n", p === pid ? "#ffff66" : "#ffffff")));
      out.push(st("まもなく待機部屋へ戻ります\n", "#aaaaaa"));
      return out;
    }
    const pl = s.P[pid];
    const cup = s.course ? s.course.cupPos() : null;
    const tee = s.course ? s.course.teePos() : null;
    const len = cup && tee ? U.yards(U.hyp2(cup[0] - tee[0], cup[2] - tee[2])) : 0;
    out.push(st("HOLE " + (s.holeIdx + 1) + "/" + s.holes.length + "  PAR " + hole.par + "  " + len + "y\n", "#ffffff"));
    out.push(st(hole.name + "\n", "#bbbbbb"));
    if (s.mode === "battle" && s.phase === "play" && s.data.deadline) {
      const sec = Math.max(0, Math.ceil((s.data.deadline - U.nowMs()) / 1000));
      out.push(st((s.data.overtime ? "⏰ OVERTIME " : "⏱ 残り ") + Math.floor(sec / 60) + ":" + (sec % 60 < 10 ? "0" : "") + (sec % 60) + "\n", sec <= 10 || s.data.overtime ? "#ff6644" : "#ffcc66"));
    }
    if (CFG.MINIMAP.ON && s.course && (s.phase === "play" || s.phase === "intro")) { out.push(SEP()); for (const x of minimap(s, pid)) out.push(x); }
    out.push(SEP());
    if (pl && s.course) {
      const toPar = Core.totalToPar(s, pl);
      line(out, "打数   ", pl.holed ? "ホールアウト（" + pl.lastScore + "）" : (pl.strokes + 1) + " 打目", pl.holed ? "#88ff88" : "#ffffff");
      if (s.mode === "battle") line(out, "ポイント ", pl.points + "pt", "#ffd84a");
      else line(out, "通算   ", U.toPar(toPar), toPar < 0 ? "#55ddff" : toPar > 0 ? "#ffaaaa" : "#ffffff");
      if (s.mode === "score" && s.data.rec) {
        const b = s.data.rec.best[hole.id];
        line(out, "ベスト ", (b !== null && b !== undefined ? b + " 打" : "—") + (s.data.rec.hio[hole.id] ? "  HIO×" + s.data.rec.hio[hole.id] : ""), "#66ffff");
      }
      if (!pl.holed) {
        const lie = Core.lieOf(s, pl);
        line(out, "残り   ", U.yards(Core.distToCup(s, pl)) + "y  (" + CFG.SURFACES[lie].name + ")", lie === SURF.BUNKER ? "#ffdd88" : "#ffffff");
        const w = windText(s, pl.ball.pos, cup);
        line(out, "風     ", w.arrow + " " + w.text, "#aaddff");
        const club = Core.clubBySlot(Core.currentSlot(pid));
        if (club) line(out, "クラブ ", club.name + "（最大 " + U.yards(BallPhysics.estimate(club, 1).total) + "y）", "#ffff88");
        else line(out, "クラブ ", "1〜4 番で選択", "#ff9999");
        if (!club || !club.putter) line(out, "弾道   ", Core.trajOf(pl).name + "（T で切替）", "#cceeff");
        if (s.mode === "battle" && s.data.cps && s.data.cps.length) {
          let n = 0; for (const k in (pl.cpPassed || {})) n++;
          line(out, "CP     ", n + "/" + s.data.cps.length + (pl.cpLast >= 0 ? "（復帰: CP" + (pl.cpLast + 1) + "）" : ""), "#88ff99");
        }
      }
      if (s.mode === "battle") {
        out.push(SEP());
        for (const l of BItems.hudLines(s, pl)) line(out, l[0], l[1], l[2]);
      }
    }
    out.push(SEP());
    const order = s.mode === "battle" ? MODES.battle.ranking(s) : s.order;
    for (const p of order) {
      const q = s.P[p];
      if (!q) continue;
      const isTurn = s.turn === p;
      out.push(st((isTurn ? "▶ " : "   ") + q.name + "  " + R.hudStatus(s, q) + "\n", isTurn ? "#ffff66" : p === pid ? "#ffffaa" : q.holed ? "#88ff88" : "#dddddd"));
    }
    out.push(st("コイン " + Coins.get(pid) + "\n", "#ffd84a"));
    return out;
  }

  function lobbyHud(pid) {
    const inf = Hub.info(pid);
    const out = [st("⛳ " + CFG.TITLE + "\n", "#7cff6b")];
    if (inf.where === "hub") {
      out.push(st("ホーム\n", "#ffffff"));
      out.push(st("端末を右クリック（E / タップ）\nまたは端末前のパッドに乗って\n各モードの待機部屋へ\n", "#ffff88"));
      out.push(SEP());
      for (const m of Hub.MODE_ORDER) {
        const s = Core.get(m);
        out.push(st(CFG.ROOMS[m].title + "：" + (s ? "プレイ中 " + s.order.length + "人（H" + (s.holeIdx + 1) + "/" + s.holes.length + "）" : "空き") + "\n", CFG.ROOMS[m].color));
      }
      out.push(st("チャット: !golf !score !battle\n", "#aaaaaa"));
    } else {
      const m = inf.where;
      out.push(st(CFG.ROOMS[m].title + " 待機部屋\n", CFG.ROOMS[m].color));
      const s = Core.get(m);
      if (m === "battle") {
        const stg = BattleCourses.stage(inf.stage);
        out.push(st("STAGE " + inf.stage + "「" + stg.name + "」" + stg.theme + "\n", "#ffaa88"));
        out.push(st("!stage 1〜" + BattleCourses.count() + " で変更\n", "#aaaaaa"));
        out.push(st("🤖 " + inf.cpu + "\n", "#c8b4ff"));
        out.push(st("!cpu 0〜" + CFG.BATTLE.CPU_MAX + " / !cpu easy|normal|hard|mix\n", "#aaaaaa"));
      }
      if (s) out.push(st("ラウンド進行中（HOLE " + (s.holeIdx + 1) + "/" + s.holes.length + "）\n", "#ffcc66"));
      if (m === "score") {
        const q = inf.room.queue;
        out.push(st("金色のパッド / !start ですぐ開始\n", "#ffff88"));
        if (q.length) out.push(st("待ち " + q.length + " 人" + (q.indexOf(pid) >= 0 ? "（あなたは " + (q.indexOf(pid) + 1) + " 番目）" : "") + "\n", "#ffcc66"));
        const bt = Db.getNum(pid, CFG.SCORE.DB + "best_total");
        const hio = Db.getNum(pid, CFG.SCORE.DB + "hio_total");
        out.push(st("ベスト合計: " + (bt !== null ? bt + " 打" : "—") + "\nホールインワン通算: " + (hio || 0) + " 回\n", "#66ffff"));
      } else {
        out.push(st("金色のパッド / !join でエントリー\n", "#ffff88"));
        if (inf.room.countdownEnd) {
          const sec = Math.max(0, Math.ceil((inf.room.countdownEnd - U.nowMs()) / 1000));
          out.push(st("エントリー " + inf.room.entrants.length + " 人 ・ 開始まで " + sec + " 秒\n", "#88ff88"));
          out.push(st("!start ですぐ開始\n", "#aaaaaa"));
        }
      }
      out.push(st("白いパッド / !home でホームへ\n", "#aaaaaa"));
    }
    out.push(SEP());
    out.push(st("ショット: 右クリック×3\n①方向（マップ）②パワー開始③決定\n←/→: 方向調整  X: キャンセル\nT: 弾道切替  V: ダイブ（バトル）\n", "#dddddd"));
    out.push(st("コイン " + Coins.get(pid) + "\n", "#ffd84a"));
    return out;
  }

  function help(pid) {
    const lines = [
      "―― " + CFG.TITLE + " 操作説明 ――",
      "・ホーム：3 つの端末（バトルゴルフ / ゴルフ / スコアアタック）を右クリックかパッドに乗って待機部屋へ",
      "・ホットバー 1:ドライバー 2:アイアン 3:ウェッジ 4:パター（バトルは 6〜9 番がアイテム）",
      "・ショットは 3 ステップ：",
      "   ① 右クリック（F / タップ）→ マップ視点で方向指定。黄色い板 = 落下点、赤い板 = 止まる位置",
      "      ←/→ キー（またはマウス）で向きを調整、1〜4 でクラブを替えると予測も変わる",
      "   ② もう一度押す → 方向決定・パワーゲージ開始（落下予測がゲージに合わせて動く）",
      "   ③ もう一度押す → ショット！ 上昇中の金色ゾーンで止めるとナイスショット",
      "・X キーでショットをキャンセル。ラフ=飛距離減 / バンカー=減速 / 池・OB=1 打罰",
      "・スコアアタック：R キー / 9 番（時計）/ !retry で即リトライ、!restart で最初から",
      "・T キーで弾道切替（標準 / 高弾道＝障害物越え / 低弾道＝転がし）",
      "・バトル：打順なしの乱戦。自分のボールまで走って打つ（2.5 ブロック以内）。紫のスーツケースでアイテム（最大 3 個・6〜8 番を選んで右クリック、Q で捨てる）",
      "   クラブで相手を殴るとスタン＋自分がスピード UP / V でダイブ（飛び道具を避ける・ぶつかった相手のアイテムを奪う）",
      "   赤いチェックポイントを通ると緑に。池・溶岩・奈落に落ちたら最後のチェックポイントから復帰",
      "   ポイント = 着順 + 打数ボーナス + KO（スタンさせた数）。1 着が出たらオーバータイム",
      "   CPU：待機部屋の CPU パッドか !cpu 0〜" + CFG.BATTLE.CPU_MAX + "（人数）/ !cpu easy|normal|hard|mix（強さ）。キャラごとに性格が違う",
      "・地形：オレンジ＝ジャンプ台 / 水色＝氷床（よく滑る）/ ピンク＝バンパー（強く跳ね返る）/ 溶岩＝1 打罰",
      "   黄色の矢印＝ダッシュパネル（転がる球と人を加速）/ 紫の渦＝ワープ（球も人も出口へ）",
      "・コマンド: !home !golf !score !battle !join !start !stage N !cpu N !retry !restart !score !quit",
    ];
    msg(pid, lines.join("\n"), "#aaffaa");
  }

  function scorecard(pid) {
    const s = Core.sessionOf(pid);
    if (!s) { msg(pid, "ラウンド中ではありません", "#cccccc"); return; }
    const lines = ["―― スコアカード ――", "PAR: " + s.holes.map((h) => h.par).join(" ")];
    for (const p of s.order) {
      const q = s.P[p];
      lines.push(q.name + ": " + s.holes.map((h, i) => (q.scores[i] ? q.scores[i] : "-")).join(" ") + "  (" + U.toPar(Core.totalToPar(s, q)) + ")" + (s.mode === "battle" ? "  " + q.points + "pt" : ""));
    }
    msg(pid, lines.join("\n"), "#ffffff");
  }

  return { forget, msg, broadcast, broadcastIn, big, flying, flyingThrottled, gauge, clearGauge, refreshAll, help, scorecard, windText };
})();
