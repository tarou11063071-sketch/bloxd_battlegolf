// =====================================================================
// 10_items.js  ―  バトルゴルフの全 15 種アイテム（BItems）
//
//  ・アイテムボックス：コース上に浮かぶ回転する光る箱（メッシュ）。触れるとランダムでアイテム 1 個
//    順位が低い（カップまで遠い）ほど強いアイテムが出やすい重み付き抽選（CFG.ITEM_TIER_WEIGHT）
//  ・所持：最大 4 個。ホットバー 6〜9 番（CFG.BATTLE.ITEM_SLOTS）に実在アイテムとして表示
//    そのスロットを選んで右クリック（F / タップ）で使用
//  ・爆発・レーザー・氷・竜巻・弾などの演出メッシュはすべて MeshMgr.createTemp（寿命付き）経由。
//    ホール終了時は Core が "s<id>:fx" プレフィックスで一括 deleteEntity する。
//  ・ゴーストマント中は全妨害（ノックバック・スタン・凍結・ボール吹き飛ばし・スワップ）を無効化
// =====================================================================

const BItems = (() => {
  const F = CFG.ITEM_FX;
  const now = () => U.nowMs();
  const DEF = {};
  for (const d of CFG.ITEMS) DEF[d.id] = d;

  function st(s) {
    if (!s.data.it) s.data.it = { proj: [], mines: [], tornados: [], lasers: [], walls: [], boxes: [], ramCd: {}, accBox: 0, accFx: 0 };
    return s.data.it;
  }
  const fxTag = (s) => Core.tag(s, "fx");
  function fxOf(pl) { if (!pl.fx) pl.fx = {}; return pl.fx; }
  function immune(pl) { return (fxOf(pl).ghostUntil || 0) > now(); }
  function frozen(pl) { return (fxOf(pl).freezeUntil || 0) > now(); }
  function stunned(pl) { return (fxOf(pl).stunUntil || 0) > now(); }
  function posOf(pid) { const p = A.quiet("getPosition", pid); return p ? [p[0], p[1], p[2]] : null; }
  function hdist(a, b) { return Math.sqrt((a[0] - b[0]) ** 2 + (a[2] - b[2]) ** 2); }
  function dist3(a, b) { return Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2); }
  function meshY(cy, h) { return CFG.MESH_ORIGIN_CENTER ? cy : cy - h / 2; }

  function eyeAndDir(pid) {
    const fi = A.quiet("getPlayerFacingInfo", pid);
    const p = posOf(pid) || [0, 0, 0];
    let dir = fi && fi.dir ? fi.dir.slice() : [0, 0, 1];
    const l = Math.sqrt(dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]) || 1;
    dir = [dir[0] / l, dir[1] / l, dir[2] / l];
    const eye = fi && fi.camPos ? fi.camPos.slice() : [p[0], p[1] + 1.6, p[2]];
    return { eye, dir, pos: p };
  }

  // ---------------- セッション / ホール ----------------
  function initSession(s) { st(s); }

  function clearHole(s) {
    const t = st(s);
    removeAllWalls(s);
    t.proj = []; t.mines = []; t.tornados = []; t.lasers = []; t.boxes = []; // メッシュは Core が prefix で削除
  }

  function endSession(s) {
    removeAllWalls(s);
    resetAllFx(s);
  }

  function resetFx(s, pl) {
    const f = fxOf(pl);
    if (f.ghostOn) A.quiet("setPlayerOpacity", pl.pid, 1);
    pl.fx = {};
    applyMove(pl, true);
  }
  function resetAllFx(s) { for (const pid of s.order) if (s.P[pid]) resetFx(s, s.P[pid]); }

  function onLeave(s, pid) { if (s.P[pid]) resetFx(s, s.P[pid]); /* 設置物は寿命で消える */ }

  // ---------------- アイテムボックス ----------------
  function spawnBoxes(s) {
    const t = st(s);
    t.boxes = [];
    for (const c of s.grid.items || []) {
      const p = s.course.cellCenter(c[0], c[1]);
      const box = { pos: [p[0], p[1] + 1.3, p[2]], mesh: null, respawnAt: 0 };
      makeBoxMesh(s, box);
      t.boxes.push(box);
    }
  }
  function makeBoxMesh(s, box) {
    box.mesh = MeshMgr.create(Core.tag(s, "fxbox"), "Box", {
      width: 0.8, height: 0.8, depth: 0.8, diffuseColor: [1, 0.75, 0.1], emissiveColor: [1, 0.65, 0.05], autoRotate: true,
    }, [box.pos[0], meshY(box.pos[1], 0.8), box.pos[2]], "?");
  }

  function freeSlot(pl) { for (let k = 0; k < 4; k++) if (!pl.items[k]) return k; return -1; }

  function setSlotItem(pl, k) {
    const slot = CFG.BATTLE.ITEM_SLOTS[k];
    const id = pl.items[k];
    if (!id) { A.quiet("setItemSlot", pl.pid, slot, "Air"); return; }
    const d = DEF[id];
    A.call("setItemSlot", pl.pid, slot, Items.pick(d.items), 1, {
      customDisplayName: (slot + 1) + ". ★" + d.name, customDescription: d.desc + "（選んで右クリックで使用）",
    });
  }

  // 順位連動の重み付き抽選
  function draw(s, pl) {
    const r = MODES.battle.rankRatio(s, pl.pid);
    let tot = 0;
    const w = CFG.ITEMS.map((d) => { const v = Math.max(0.02, CFG.ITEM_TIER_WEIGHT[d.tier](r)); tot += v; return v; });
    let x = Math.random() * tot;
    for (let i = 0; i < w.length; i++) { x -= w[i]; if (x <= 0) return CFG.ITEMS[i].id; }
    return CFG.ITEMS[CFG.ITEMS.length - 1].id;
  }

  function give(s, pl, id) {
    const k = freeSlot(pl);
    if (k < 0) return false;
    pl.items[k] = id;
    setSlotItem(pl, k);
    return true;
  }

  function boxTick(s) {
    const t = st(s);
    const T = now();
    for (const box of t.boxes) {
      if (box.mesh === null) {
        if (box.respawnAt && T >= box.respawnAt) { box.respawnAt = 0; makeBoxMesh(s, box); }
        continue;
      }
      for (const pid of s.order) {
        const pl = s.P[pid];
        const p = posOf(pid);
        if (!p) continue;
        if (hdist(p, box.pos) > CFG.BATTLE.BOX_TOUCH_R || Math.abs(p[1] + 0.9 - box.pos[1]) > 2) continue;
        if (freeSlot(pl) < 0) { UI.flyingThrottled(pid, "アイテムがいっぱい（最大 4 個）"); continue; }
        const id = draw(s, pl);
        give(s, pl, id);
        MeshMgr.destroy(box.mesh);
        box.mesh = null;
        box.respawnAt = T + CFG.BATTLE.BOX_RESPAWN_MS;
        Fx.burst(box.pos, [255, 210, 60], 25, 4);
        Fx.sound(pid, CFG.SFX.item, 0.8, 1.3);
        const slot = CFG.BATTLE.ITEM_SLOTS[pl.items.indexOf(id)];
        UI.big(pid, "★ " + DEF[id].name + "！", 1400, "#ffd84a");
        UI.msg(pid, "★ " + DEF[id].name + " を入手（" + (slot + 1) + " 番）― " + DEF[id].desc, "#ffd84a");
        break;
      }
    }
  }

  // ---------------- 使用 ----------------
  function onSelectSlot(s, pl, slot) {
    const k = CFG.BATTLE.ITEM_SLOTS.indexOf(slot);
    if (k < 0 || !pl.items[k]) return;
    UI.flying(pl.pid, "★ " + DEF[pl.items[k]].name + "：右クリックで使用", 1100);
  }

  function blocked(s, pl) {
    if (frozen(pl)) return "凍っていて動けない！";
    if (stunned(pl)) return "スタン中…";
    if ((fxOf(pl).jamUntil || 0) > now()) return "エアホーンで集中できない！";
    return null;
  }

  function tryUse(s, pl) {
    const slot = Core.currentSlot(pl.pid);
    const k = CFG.BATTLE.ITEM_SLOTS.indexOf(slot);
    if (k < 0 || !pl.items[k]) return false;
    if (s.phase !== "play") return true;
    if (frozen(pl) || stunned(pl)) { UI.flyingThrottled(pl.pid, "今は使えない！"); return true; }
    const id = pl.items[k];
    if (pl.shot.state !== "idle") Core.cancelShot(s, pl);
    let ok = true;
    guard("item " + id, () => { ok = USE[id](s, pl) !== false; });
    if (ok) {
      pl.items[k] = null;
      setSlotItem(pl, k);
      Fx.sound(null, CFG.SFX.item, 0.6, 0.9, posOf(pl.pid) || undefined, 40);
      for (const pid of s.order) if (pid !== pl.pid) UI.flyingThrottled(pid, pl.name + " が " + DEF[id].name + " を使った！");
    }
    return true;
  }

  // ---------------- 共通効果 ----------------
  function knock(s, pl, from, h, up) {
    if (immune(pl)) return false;
    const p = posOf(pl.pid);
    if (!p) return false;
    let dx = p[0] - from[0], dz = p[2] - from[2];
    const l = Math.sqrt(dx * dx + dz * dz);
    if (l < 0.05) { const a = Math.random() * Math.PI * 2; dx = Math.cos(a); dz = Math.sin(a); } else { dx /= l; dz /= l; }
    A.quiet("applyImpulse", pl.pid, dx * h, up, dz * h);
    if (pl.shot.state !== "idle") Core.cancelShot(s, pl, "妨害された！");
    return true;
  }
  function stun(s, pl, ms) {
    if (immune(pl)) return false;
    const f = fxOf(pl);
    f.stunUntil = Math.max(f.stunUntil || 0, now() + ms);
    if (pl.shot.state !== "idle") Core.cancelShot(s, pl, "スタン！");
    UI.big(pl.pid, "💫 スタン！", Math.min(ms, 1500), "#ffee66");
    return true;
  }
  function freeze(s, pl) {
    if (immune(pl)) return false;
    const f = fxOf(pl);
    f.freezeUntil = now() + F.FREEZE_MS;
    A.quiet("setVelocity", pl.pid, 0, 0, 0);
    if (pl.shot.state !== "idle") Core.cancelShot(s, pl, "凍った！");
    const p = posOf(pl.pid);
    if (p) MeshMgr.createTemp(fxTag(s), "Box", { width: 1.3, height: 2.2, depth: 1.3, diffuseColor: [0.6, 0.85, 1], emissiveColor: [0.3, 0.55, 0.8] },
      [p[0], meshY(p[1] + 1.0, 2.2), p[2]], F.FREEZE_MS);
    UI.big(pl.pid, "❄ 凍った！", 1500, "#99ddff");
    return true;
  }
  // ボールを吹き飛ばす（罰なし。池・OB に落ちたら元の位置に戻る）
  function pushBall(s, pl, v) {
    if (pl.holed || immune(pl)) return false;
    const ball = pl.ball;
    if (!ball.moving) ball.preBlastPos = ball.pos.slice();
    else if (!ball.blasted) ball.preBlastPos = (pl.lastShotPos || ball.pos).slice();
    ball.blasted = true;
    BallPhysics.push(ball, v);
    if (pl.shot.state !== "idle") Core.cancelShot(s, pl, "ボールが飛ばされた！");
    return true;
  }
  function blastBalls(s, center, r, power, ownerPid) {
    for (const pid of s.order) {
      if (pid === ownerPid) continue;
      const pl = s.P[pid];
      const d = dist3(pl.ball.pos, center);
      if (d > r) continue;
      let dx = pl.ball.pos[0] - center[0], dz = pl.ball.pos[2] - center[2];
      const l = Math.sqrt(dx * dx + dz * dz) || 1; dx /= l; dz /= l;
      const k = 1 - d / (r + 0.5);
      pushBall(s, pl, [dx * (3 + power * k), 4 + power * 0.6 * k, dz * (3 + power * k)]);
    }
  }
  function explodeAt(s, p, r, ownerPid, power) {
    Fx.explosion(p, r, fxTag(s));
    A.quiet("shakePlayerCamera", ownerPid, 0.2, 200);
    for (const pid of s.order) {
      if (pid === ownerPid) continue;
      const pl = s.P[pid];
      const q = posOf(pid);
      if (!q) continue;
      const d = dist3([q[0], q[1] + 0.9, q[2]], p);
      if (d > r) continue;
      const k = 1 - d / (r + 0.5);
      if (knock(s, pl, p, 6 + power * k, 6 + power * 0.5 * k)) A.quiet("shakePlayerCamera", pid, 0.5, 400);
    }
    blastBalls(s, p, r, power, ownerPid);
  }

  // 狙っている敵（照準の近く）を探す。いなければ null
  function aimedEnemy(s, pl, maxDeg, range) {
    const e = eyeAndDir(pl.pid);
    let best = null, bestScore = 1e9;
    for (const pid of s.order) {
      if (pid === pl.pid) continue;
      const q = posOf(pid);
      if (!q) continue;
      const v = [q[0] - e.eye[0], q[1] + 1 - e.eye[1], q[2] - e.eye[2]];
      const d = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
      if (d < 0.5 || d > range) continue;
      const cos = (v[0] * e.dir[0] + v[1] * e.dir[1] + v[2] * e.dir[2]) / d;
      const ang = Math.acos(U.clamp(cos, -1, 1)) * 180 / Math.PI;
      if (ang > maxDeg) continue;
      const sc = ang * 3 + d * 0.1;
      if (sc < bestScore) { bestScore = sc; best = s.P[pid]; }
    }
    return best;
  }
  function leaderOtherThan(s, pid, needNotHoled) {
    const r = MODES.battle.ranking(s);
    for (const p of r) if (p !== pid && (!needNotHoled || !s.P[p].holed)) return s.P[p];
    return null;
  }

  // ---------------- 投射物 ----------------
  function launchProj(s, pl, kind, speed, up, gravity, color, size, range) {
    const e = eyeAndDir(pl.pid);
    let d = e.dir;
    if (up) { const h = Math.sqrt(d[0] * d[0] + d[2] * d[2]) || 1; d = [d[0] / h, Math.max(d[1], 0) + up, d[2] / h]; const l = Math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]); d = [d[0] / l, d[1] / l, d[2] / l]; }
    const p = [e.eye[0] + d[0] * 1.0, e.eye[1] + d[1] * 1.0 - 0.2, e.eye[2] + d[2] * 1.0];
    const ttl = Math.round((range / speed) * 1000) + 3000;
    const mesh = MeshMgr.createTemp(fxTag(s), "Box", { width: size, height: size, depth: size, diffuseColor: color, emissiveColor: color }, p, ttl);
    st(s).proj.push({ kind, owner: pl.pid, pos: p, vel: [d[0] * speed, d[1] * speed, d[2] * speed], gravity, mesh, traveled: 0, range });
  }

  function projTick(s, ms) {
    const t = st(s);
    const dt = ms / 1000;
    const keep = [];
    for (const pr of t.proj) {
      let hit = null;
      const n = Math.max(1, Math.ceil(Math.sqrt(pr.vel[0] ** 2 + pr.vel[1] ** 2 + pr.vel[2] ** 2) * dt / 0.5));
      const h = dt / n;
      for (let k = 0; k < n && !hit; k++) {
        pr.vel[1] -= pr.gravity * h;
        const np = [pr.pos[0] + pr.vel[0] * h, pr.pos[1] + pr.vel[1] * h, pr.pos[2] + pr.vel[2] * h];
        pr.traveled += dist3(np, pr.pos);
        pr.pos = np;
        const i = s.course.idx(np[0], np[2]);
        if (i >= 0 && np[1] <= s.course.standY(np[0], np[2])) { hit = "ground"; pr.pos[1] = s.course.standY(np[0], np[2]) + 0.1; break; }
        if (np[1] < CFG.BASE_Y - 6) { hit = "void"; break; }
        if (pr.kind === "rocket") {
          for (const pid of s.order) {
            if (pid === pr.owner) continue;
            const q = posOf(pid);
            if (q && dist3([q[0], q[1] + 0.9, q[2]], np) < 1.3) { hit = "player"; break; }
          }
        }
      }
      if (!hit && pr.traveled > pr.range) hit = pr.kind === "rocket" ? "air" : "ground";
      MeshMgr.move(pr.mesh, pr.pos);
      if (pr.kind === "rocket") Fx.trail(pr.pos);
      if (!hit) { keep.push(pr); continue; }
      MeshMgr.destroy(pr.mesh);
      if (hit === "void") continue;
      if (pr.kind === "rocket") explodeAt(s, pr.pos, F.BLAST_R, pr.owner, 14);
      else if (pr.kind === "freeze") freezeAt(s, pr.pos, pr.owner);
      else if (pr.kind === "tornado") spawnTornado(s, pr.pos, pr.owner);
    }
    t.proj = keep;
  }

  function freezeAt(s, p, owner) {
    Fx.ring(p, [150, 220, 255], F.BLAST_R * 0.6);
    Fx.ring(p, [200, 240, 255], F.BLAST_R);
    Fx.particles({ texture: "snowflake", pos1: [p[0] - F.BLAST_R, p[1], p[2] - F.BLAST_R], pos2: [p[0] + F.BLAST_R, p[1] + 2, p[2] + F.BLAST_R],
      life0: 0.8, life1: 1.5, pow0: 0.5, pow1: 1.5, size0: 0.2, size1: 0.35, gravity: [0, -1, 0], count: 60,
      colors: [{ timeFraction: 0, minColor: [200, 240, 255, 1], maxColor: [255, 255, 255, 1] }] });
    MeshMgr.createTemp(fxTag(s), "Box", { width: F.BLAST_R * 1.6, height: 0.15, depth: F.BLAST_R * 1.6, diffuseColor: [0.7, 0.9, 1], emissiveColor: [0.4, 0.7, 1] },
      [p[0], meshY(p[1] + 0.08, 0.15), p[2]], F.FREEZE_MS);
    Fx.sound(null, CFG.SFX.freeze, 1, 0.8, p, 50);
    for (const pid of s.order) {
      if (pid === owner) continue;
      const q = posOf(pid);
      if (q && dist3([q[0], q[1] + 0.9, q[2]], p) <= F.BLAST_R + 0.5) freeze(s, s.P[pid]);
    }
    // 範囲内の転がっているボールも止める
    for (const pid of s.order) {
      if (pid === owner) continue;
      const b = s.P[pid].ball;
      if (b.moving && !immune(s.P[pid]) && dist3(b.pos, p) <= F.BLAST_R) { b.vel = [0, Math.min(0, b.vel[1]), 0]; }
    }
  }

  // ---------------- 竜巻 ----------------
  function spawnTornado(s, p, owner) {
    const mesh = MeshMgr.createTemp(fxTag(s), "Box", { width: 1.6, height: 9, depth: 1.6, diffuseColor: [0.75, 0.75, 0.8], emissiveColor: [0.35, 0.35, 0.4], autoRotate: true },
      [p[0], meshY(p[1] + 4.5, 9), p[2]], F.TORNADO_MS);
    st(s).tornados.push({ pos: p.slice(), owner, until: now() + F.TORNADO_MS, mesh, hitAt: {}, ballAt: {} });
    Fx.sound(null, CFG.SFX.horn, 0.8, 0.6, p, 50);
  }
  function tornadoTick(s) {
    const t = st(s);
    const T = now();
    t.tornados = t.tornados.filter((tn) => {
      if (T >= tn.until) { MeshMgr.destroy(tn.mesh); return false; }
      const p = tn.pos;
      if ((t.accFx | 0) === 0) {
        for (let k = 0; k < 3; k++) {
          const a = Math.random() * Math.PI * 2, r = U.rand(0.5, F.TORNADO_R * 0.6), y = U.rand(0, 7);
          Fx.particles({ texture: "pixel_puff_6", pos1: [p[0] + Math.cos(a) * r, p[1] + y, p[2] + Math.sin(a) * r], pos2: [p[0] + Math.cos(a) * r, p[1] + y, p[2] + Math.sin(a) * r],
            life0: 0.4, life1: 0.8, pow0: 1, pow1: 2, size0: 0.4, size1: 0.8, gravity: [0, 3, 0], count: 3,
            colors: [{ timeFraction: 0, minColor: [180, 180, 190, 0.9], maxColor: [230, 230, 240, 0.9] }] });
        }
      }
      for (const pid of s.order) {
        if (pid === tn.owner) continue;
        const pl = s.P[pid];
        const q = posOf(pid);
        if (q && hdist(q, p) <= F.TORNADO_R && T - (tn.hitAt[pid] || 0) > 450 && !immune(pl)) {
          tn.hitAt[pid] = T;
          let dx = q[0] - p[0], dz = q[2] - p[2];
          const l = Math.sqrt(dx * dx + dz * dz) || 1; dx /= l; dz /= l;
          A.quiet("applyImpulse", pid, -dz * 7 + dx * 3, 9, dx * 7 + dz * 3); // 回転しながら上へ
          if (pl.shot.state !== "idle") Core.cancelShot(s, pl, "竜巻に巻き込まれた！");
        }
        const b = pl.ball;
        if (!pl.holed && hdist(b.pos, p) <= F.TORNADO_R && T - (tn.ballAt[pid] || 0) > 900) {
          tn.ballAt[pid] = T;
          let dx = b.pos[0] - p[0], dz = b.pos[2] - p[2];
          const l = Math.sqrt(dx * dx + dz * dz) || 1; dx /= l; dz /= l;
          pushBall(s, pl, [-dz * 6 + dx * 5, 10, dx * 6 + dz * 5]);
        }
      }
      return true;
    });
  }

  // ---------------- 地雷 ----------------
  function mineTick(s) {
    const t = st(s);
    const T = now();
    t.mines = t.mines.filter((m) => {
      if (!MeshMgr.exists(m.mesh) && m.mesh !== null) return false;
      if (m.mesh === null && T > m.expire) return false;
      if (T < m.armAt) return true;
      for (const pid of s.order) {
        if (pid === m.owner) continue;
        const pl = s.P[pid];
        const q = posOf(pid);
        if (!q || immune(pl)) continue;
        if (hdist(q, m.pos) <= F.MINE_R && Math.abs(q[1] - m.pos[1]) < 1.8) {
          MeshMgr.destroy(m.mesh);
          Fx.explosion([m.pos[0], m.pos[1] + 0.3, m.pos[2]], 2.5, fxTag(s));
          A.quiet("setVelocity", pid, U.rand(-2, 2), 26, U.rand(-2, 2));
          A.quiet("shakePlayerCamera", pid, 0.6, 500);
          if (pl.shot.state !== "idle") Core.cancelShot(s, pl, "地雷を踏んだ！");
          UI.big(pid, "💥 地雷！", 1200, "#ff6644");
          blastBalls(s, m.pos, 2.5, 8, m.owner);
          return false;
        }
      }
      return true;
    });
  }

  // ---------------- 軌道レーザー ----------------
  function laserTick(s) {
    const t = st(s);
    const T = now();
    t.lasers = t.lasers.filter((lz) => {
      const tgt = s.P[lz.target];
      if (tgt && T < lz.at - 400) { // 着弾 0.4 秒前まで標的を追尾
        const q = posOf(lz.target);
        if (q) { lz.pos = [q[0], q[1], q[2]]; MeshMgr.move(lz.warn, [q[0], meshY(q[1] + 15, 30), q[2]]); }
      }
      if (T < lz.at) {
        Fx.ring(lz.pos, [255, 60, 60], F.LASER_R);
        return true;
      }
      MeshMgr.destroy(lz.warn);
      const p = lz.pos;
      MeshMgr.createTemp(fxTag(s), "Box", { width: F.LASER_R * 2, height: 40, depth: F.LASER_R * 2, diffuseColor: [1, 0.2, 0.9], emissiveColor: [1, 0.3, 1] },
        [p[0], meshY(p[1] + 20, 40), p[2]], 550);
      MeshMgr.createTemp(fxTag(s), "Box", { width: F.LASER_R * 0.8, height: 40.5, depth: F.LASER_R * 0.8, diffuseColor: [1, 1, 1], emissiveColor: [1, 1, 1] },
        [p[0], meshY(p[1] + 20, 40.5), p[2]], 550);
      Fx.burst([p[0], p[1] + 0.5, p[2]], [255, 80, 255], 70, 9);
      Fx.sound(null, CFG.SFX.laser, 1, 0.8, p, 70);
      Fx.sound(null, CFG.SFX.boom, 1, 0.7, p, 70);
      for (const pid of s.order) {
        if (pid === lz.owner) continue;
        const pl = s.P[pid];
        const q = posOf(pid);
        if (!q || hdist(q, p) > F.LASER_R + 0.6) continue;
        if (stun(s, pl, F.STUN_LASER_MS)) knock(s, pl, p, 10, 12);
      }
      blastBalls(s, [p[0], p[1], p[2]], F.LASER_R + 0.5, 12, lz.owner);
      return false;
    });
  }

  // ---------------- 移動系（速度・ジャンプ）の反映 ----------------
  function applyMove(pl, force) {
    const f = fxOf(pl), T = now();
    let speed = 1, jump = 8;
    if ((f.freezeUntil || 0) > T || (f.stunUntil || 0) > T) { speed = 0.02; jump = 0; }
    else {
      if ((f.cartUntil || 0) > T) speed = F.CART_SPEED;
      else if ((f.coffeeUntil || 0) > T) speed = F.COFFEE_SPEED;
      if ((f.bootsUntil || 0) > T) jump = F.BOOTS_JUMP;
    }
    const key = speed + "/" + jump;
    if (!force && f.moveKey === key) return;
    f.moveKey = key;
    A.quiet("setClientOptions", pl.pid, { speedMultiplier: speed, jumpAmount: jump });
  }

  function playerFxTick(s) {
    const t = st(s);
    const T = now();
    for (const pid of s.order) {
      const pl = s.P[pid];
      const f = fxOf(pl);
      applyMove(pl, false);
      if (f.ghostOn && (f.ghostUntil || 0) <= T) { f.ghostOn = false; A.quiet("setPlayerOpacity", pid, 1); UI.flying(pid, "ゴーストマントが切れた"); }
      // カート：メッシュを追従させ、近くの敵に体当たり
      if ((f.cartUntil || 0) > T) {
        const p = posOf(pid);
        if (p) {
          if (MeshMgr.exists(f.cartMesh)) MeshMgr.move(f.cartMesh, [p[0], meshY(p[1] + 0.35, 0.7), p[2]]);
          for (const qid of s.order) {
            if (qid === pid) continue;
            const q = posOf(qid);
            const key = pid + ">" + qid;
            if (q && hdist(p, q) < 1.7 && Math.abs(p[1] - q[1]) < 1.5 && T - (t.ramCd[key] || 0) > 900) {
              t.ramCd[key] = T;
              if (knock(s, s.P[qid], p, 16, 8)) { Fx.burst([q[0], q[1] + 1, q[2]], [255, 255, 255], 20, 5); Fx.sound(null, CFG.SFX.land, 1, 0.6, q, 30); }
            }
          }
        }
      } else if (f.cartMesh !== undefined && f.cartMesh !== null) { MeshMgr.destroy(f.cartMesh); f.cartMesh = null; }
      if ((t.accFx | 0) === 0) {
        const p = (stunned(pl) || (f.coffeeUntil || 0) > T || immune(pl)) ? posOf(pid) : null;
        if (p && stunned(pl)) Fx.ring([p[0], p[1] + 1.8, p[2]], [255, 240, 80], 0.5);
        if (p && (f.coffeeUntil || 0) > T && !stunned(pl)) Fx.dot([p[0], p[1] + 0.2, p[2]], [150, 90, 40], 0.5);
      }
    }
  }

  // ---------------- tick ----------------
  function tick(s, ms) {
    const t = st(s);
    t.accFx = ((t.accFx | 0) + 1) % 6;
    projTick(s, ms);
    mineTick(s);
    tornadoTick(s);
    laserTick(s);
    wallTick(s);
    playerFxTick(s);
    t.accBox += ms;
    if (t.accBox >= 100) { t.accBox = 0; boxTick(s); }
  }

  // ---------------- バリアウォール（ブロック + 物理格子の動的障害物） ----------------
  function placeWall(s, pl) {
    const e = eyeAndDir(pl.pid);
    const p = e.pos;
    let fx = e.dir[0], fz = e.dir[2];
    const l = Math.sqrt(fx * fx + fz * fz) || 1; fx /= l; fz /= l;
    const cx = p[0] - fx * 2.2, cz = p[2] - fz * 2.2;
    const blk = Blocks.get("barrier");
    const placed = [], cells = [];
    for (let k = -1; k <= 1; k++) {
      const x = Math.floor(cx + fz * k), z = Math.floor(cz - fx * k);
      const i = s.course.idx(x + 0.5, z + 0.5);
      const y0 = Math.floor(i >= 0 ? s.course.standY(x + 0.5, z + 0.5) : p[1]);
      for (let y = y0; y < y0 + 3; y++) {
        const b = A.quiet("getBlock", x, y, z);
        if (b !== "Air") continue;
        A.call("setBlock", x, y, z, blk);
        placed.push([x, y, z]);
      }
      if (i >= 0) { s.course.setDyn(i, y0 + 3); cells.push(i); }
    }
    if (!placed.length) return false;
    st(s).walls.push({ placed, cells, until: now() + F.WALL_MS, blk });
    Fx.burst([cx, p[1] + 1.5, cz], [180, 220, 255], 25, 3);
    return true;
  }
  function removeWall(s, w) {
    for (const c of w.placed) if (A.quiet("getBlock", c[0], c[1], c[2]) === w.blk) A.quiet("setBlock", c[0], c[1], c[2], "Air");
    if (s.course) for (const i of w.cells) s.course.clearDyn(i);
  }
  function wallTick(s) {
    const t = st(s);
    const T = now();
    t.walls = t.walls.filter((w) => { if (T < w.until) return true; removeWall(s, w); return false; });
  }
  function removeAllWalls(s) {
    const t = st(s);
    for (const w of t.walls) removeWall(s, w);
    t.walls = [];
  }

  // ---------------- 全 15 種の効果 ----------------
  const USE = {
    // 1. ロケットランチャー：向いた方向へ直進、敵 or 地面に当たると爆発
    rocket(s, pl) {
      launchProj(s, pl, "rocket", F.ROCKET_SPEED, 0, 0, [1, 0.25, 0.1], 0.45, F.ROCKET_RANGE);
      Fx.sound(null, CFG.SFX.boom, 0.5, 1.6, posOf(pl.pid) || undefined, 40);
    },
    // 2. エアホーン：周囲の敵のショットを妨害（一定時間打てない）＋ノックバック
    airhorn(s, pl) {
      const p = posOf(pl.pid);
      Fx.ring(p, [255, 255, 255], 2); Fx.ring(p, [255, 220, 120], F.AIRHORN_R * 0.6); Fx.ring(p, [255, 180, 80], F.AIRHORN_R);
      Fx.sound(null, CFG.SFX.horn, 1, 1, p, 60);
      for (const pid of s.order) {
        if (pid === pl.pid) continue;
        const q = posOf(pid);
        const o = s.P[pid];
        if (!q || dist3(p, q) > F.AIRHORN_R || immune(o)) continue;
        fxOf(o).jamUntil = now() + F.JAM_MS;
        knock(s, o, p, 11, 5);
        UI.big(pid, "📯 エアホーン！ 集中できない…", 1300, "#ffcc66");
      }
    },
    // 3. 地雷：足元に設置。起動後に踏んだ敵を空へ打ち上げる
    mine(s, pl) {
      const p = posOf(pl.pid);
      const mesh = MeshMgr.createTemp(fxTag(s), "Box", { width: 0.7, height: 0.14, depth: 0.7, diffuseColor: [0.6, 0.1, 0.1], emissiveColor: [0.5, 0.05, 0.05] },
        [p[0], meshY(p[1] + 0.08, 0.14), p[2]], F.MINE_TTL_MS);
      st(s).mines.push({ owner: pl.pid, pos: p, armAt: now() + F.MINE_ARM_MS, mesh, expire: now() + F.MINE_TTL_MS });
      UI.flying(pl.pid, "地雷を設置（" + (F.MINE_ARM_MS / 1000) + " 秒後に起動）");
    },
    // 4. ゴルフカート：高速移動＋体当たりで吹き飛ばし
    cart(s, pl) {
      const f = fxOf(pl);
      f.cartUntil = now() + F.CART_MS;
      const p = posOf(pl.pid);
      if (f.cartMesh) MeshMgr.destroy(f.cartMesh);
      f.cartMesh = MeshMgr.createTemp(fxTag(s), "Box", { width: 1.3, height: 0.7, depth: 1.8, diffuseColor: [1, 1, 1], emissiveColor: [0.3, 0.6, 0.3] },
        [p[0], meshY(p[1] + 0.35, 0.7), p[2]], F.CART_MS);
      applyMove(pl, true);
      UI.big(pl.pid, "🚗 ゴルフカート！ 体当たりで吹き飛ばせ", 1500, "#aaffaa");
    },
    // 5. 軌道レーザー：狙った敵（いなければ先頭）の頭上から極太レーザー
    laser(s, pl) {
      const tgt = aimedEnemy(s, pl, 14, 140) || leaderOtherThan(s, pl.pid, false);
      if (!tgt) { UI.flying(pl.pid, "標的がいない…"); return false; }
      const q = posOf(tgt.pid) || tgt.ball.pos;
      const warn = MeshMgr.createTemp(fxTag(s), "Box", { width: 0.25, height: 30, depth: 0.25, diffuseColor: [1, 0.1, 0.1], emissiveColor: [1, 0, 0] },
        [q[0], meshY(q[1] + 15, 30), q[2]], F.LASER_WARN_MS + 800);
      st(s).lasers.push({ owner: pl.pid, target: tgt.pid, pos: q.slice(), at: now() + F.LASER_WARN_MS, warn });
      UI.big(tgt.pid, "⚠ 軌道レーザーに狙われている！ 逃げろ！", F.LASER_WARN_MS, "#ff4444");
      UI.flying(pl.pid, tgt.name + " を軌道レーザーで狙った！");
      Fx.sound(null, CFG.SFX.laser, 0.8, 1.4, q, 60);
    },
    // 6. スプリングブーツ：ハイジャンプ
    boots(s, pl) { fxOf(pl).bootsUntil = now() + F.BOOTS_MS; applyMove(pl, true); UI.big(pl.pid, "🦘 スーパージャンプ！", 1200, "#aaffaa"); },
    // 7. 決闘ピストル：照準先の敵をスタン＋ノックバック（遠距離）
    pistol(s, pl) {
      const e = eyeAndDir(pl.pid);
      const tgt = aimedEnemy(s, pl, 9, F.PISTOL_RANGE);
      Fx.sound(null, CFG.SFX.shot, 1, 1.8, e.pos, 60);
      if (!tgt) {
        Fx.line(e.eye, [e.eye[0] + e.dir[0] * 20, e.eye[1] + e.dir[1] * 20, e.eye[2] + e.dir[2] * 20], [255, 255, 150], 12);
        UI.flying(pl.pid, "外れた！（敵に照準を合わせて撃とう）");
        return;
      }
      const q = posOf(tgt.pid);
      Fx.line(e.eye, [q[0], q[1] + 1.2, q[2]], [255, 255, 150], 14);
      if (stun(s, tgt, F.STUN_PISTOL_MS)) { knock(s, tgt, e.pos, 14, 6); Fx.burst([q[0], q[1] + 1.2, q[2]], [255, 255, 120], 20, 4); UI.flying(pl.pid, "命中！ " + tgt.name + " をスタン"); }
      else UI.flying(pl.pid, tgt.name + " には効かない（ゴースト中）");
    },
    // 8. コーヒー：移動速度＆パワー溜め速度 UP
    coffee(s, pl) { fxOf(pl).coffeeUntil = now() + F.COFFEE_MS; applyMove(pl, true); UI.big(pl.pid, "☕ カフェイン全開！", 1200, "#ffcc88"); },
    // 9. フリーズボム：投げて着弾範囲の敵を凍らせる
    freeze(s, pl) { launchProj(s, pl, "freeze", F.THROW_SPEED, F.THROW_UP, F.THROW_GRAVITY, [0.6, 0.9, 1], 0.4, 80); },
    // 10. ロケットドライバー：次の 1 打が超飛距離＋着弾爆発
    rdriver(s, pl) { fxOf(pl).rdriver = true; UI.big(pl.pid, "🚀 次のショットが超強化！", 1500, "#ffaa44"); },
    // 11. トルネードボム：着弾地点に竜巻。敵とボールを巻き上げる
    tornado(s, pl) { launchProj(s, pl, "tornado", F.THROW_SPEED, F.THROW_UP, F.THROW_GRAVITY, [0.8, 0.8, 0.85], 0.4, 80); },
    // 12. カップマグネット：10 秒間、カップ 3 ブロック以内のボールを吸い込む
    magnet(s, pl) {
      fxOf(pl).magnetUntil = now() + F.MAGNET_MS;
      Fx.ring(s.course.cupPos(), [255, 80, 80], F.MAGNET_R);
      UI.big(pl.pid, "🧲 カップマグネット ON（" + (F.MAGNET_MS / 1000) + " 秒）", 1500, "#ff8888");
    },
    // 13. バリアウォール：背後に 3×3 の壁を一時的に出す
    wall(s, pl) {
      if (!placeWall(s, pl)) { UI.flying(pl.pid, "ここには壁を置けない"); return false; }
      UI.flying(pl.pid, "背後にバリアウォール！（" + (F.WALL_MS / 1000) + " 秒）");
    },
    // 14. スワップオーブ：1 位のプレイヤーと位置（ボールごと）を入れ替える
    swap(s, pl) {
      const tgt = leaderOtherThan(s, pl.pid, true);
      if (!tgt || pl.holed) { UI.flying(pl.pid, "入れ替える相手がいない"); return false; }
      const r = MODES.battle.ranking(s);
      if (r.indexOf(pl.pid) < r.indexOf(tgt.pid)) { UI.flying(pl.pid, "あなたがトップです！（使用せず保持）"); return false; }
      if (immune(tgt)) { UI.flying(pl.pid, tgt.name + " はゴースト中で入れ替えられない"); return false; }
      const a = posOf(pl.pid), b = posOf(tgt.pid);
      Core.cancelShot(s, tgt, "スワップされた！");
      const tb = pl.ball; pl.ball = tgt.ball; tgt.ball = tb;
      const tl = pl.lastShotPos; pl.lastShotPos = tgt.lastShotPos; tgt.lastShotPos = tl;
      Core.syncBallMesh(s, pl); Core.syncBallMesh(s, tgt);
      if (a && b) { A.call("setPosition", pl.pid, b[0], b[1], b[2]); A.call("setPosition", tgt.pid, a[0], a[1], a[2]); }
      for (const q of [a, b]) if (q) Fx.burst([q[0], q[1] + 1, q[2]], [190, 80, 255], 40, 5);
      MODES.battle.onBallMoved(s, pl); MODES.battle.onBallMoved(s, tgt);
      UI.big(pl.pid, "🔄 " + tgt.name + " と入れ替わった！", 1500, "#cc88ff");
      UI.big(tgt.pid, "🔄 " + pl.name + " にスワップされた！", 1500, "#cc88ff");
    },
    // 15. ゴーストマント：透明化＋全妨害無効
    ghost(s, pl) {
      const f = fxOf(pl);
      f.ghostUntil = now() + F.GHOST_MS; f.ghostOn = true;
      A.quiet("setPlayerOpacity", pl.pid, 0.15);
      UI.big(pl.pid, "👻 ゴーストマント（" + (F.GHOST_MS / 1000) + " 秒 無敵）", 1500, "#ddddff");
    },
  };

  // ---------------- ショットへの影響 ----------------
  function gaugeMul(s, pl) { return (fxOf(pl).coffeeUntil || 0) > now() ? F.COFFEE_GAUGE : 1; }
  function modifyShot(s, pl, opts, preview) {
    const f = fxOf(pl);
    if (!f.rdriver || opts.putter) return opts;
    if (!preview) f.rdriver = false;
    return Object.assign({}, opts, { speed: opts.speed * F.RDRIVER_SPEED, special: "rdriver" });
  }
  function onShot(s, pl) {
    if (pl.lastShot && pl.lastShot.special === "rdriver") {
      Fx.explosion(pl.lastShot.start, 2, fxTag(s));
      UI.big(pl.pid, "🚀 ロケットドライバー！", 1200, "#ffaa44");
    }
  }
  function onLand(s, pl) {
    if (!pl.lastShot || pl.lastShot.special !== "rdriver" || pl.ball.blasted) return;
    pl.lastShot.special = null;
    explodeAt(s, pl.ball.pos.slice(), F.BLAST_R + 1, pl.pid, 12);
  }
  function magnet(s, pl) { return (fxOf(pl).magnetUntil || 0) > now(); }

  function hudLines(s, pl) {
    const out = [];
    const T = now();
    const f = fxOf(pl);
    const items = pl.items || [];
    for (let k = 0; k < 4; k++) out.push([(CFG.BATTLE.ITEM_SLOTS[k] + 1) + ". ", items[k] ? "★" + DEF[items[k]].name : "―", items[k] ? "#ffd84a" : "#666666"]);
    const eff = [];
    const add = (until, label) => { if ((until || 0) > T) eff.push(label + Math.ceil((until - T) / 1000) + "s"); };
    add(f.cartUntil, "🚗"); add(f.bootsUntil, "🦘"); add(f.coffeeUntil, "☕"); add(f.magnetUntil, "🧲"); add(f.ghostUntil, "👻");
    add(f.freezeUntil, "❄"); add(f.stunUntil, "💫"); add(f.jamUntil, "📯");
    if (f.rdriver) eff.push("🚀次打");
    if (eff.length) out.push(["効果 ", eff.join(" "), "#aaffff"]);
    return out;
  }

  return {
    initSession, clearHole, endSession, resetAllFx, onLeave, spawnBoxes, tick, tryUse, onSelectSlot, blocked,
    gaugeMul, modifyShot, onShot, onLand, magnet, hudLines, give, draw, DEF, USE,
  };
})();
