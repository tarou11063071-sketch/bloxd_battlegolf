// =====================================================================
// 10_items.js  ―  バトルゴルフの全 17 種アイテム（BItems）＋ アクション（クラブ殴り・ダイブ）
//
//  ・アイテムボックス：コース上に浮かぶ回転する紫のスーツケース（メッシュ「?」）。触れるとアイテム 1 個
//    カップまでの残り距離から順位を出し、後ろの人ほど強力な逆転アイテムが出やすい重み付き抽選（CFG.ITEM_TIER_WEIGHT）
//  ・所持：最大 3 個。ホットバー 6〜8 番（CFG.BATTLE.ITEM_SLOTS）に実在アイテムとして表示
//    そのスロットを選んで右クリック（F / タップ）で使用。Q（ドロップ）で捨てられる
//  ・爆発・レーザー・氷・竜巻・弾・シールドなどの演出メッシュはすべて MeshMgr.createTemp（寿命付き）経由。
//    ホール終了時は Core が "s<id>:fx" プレフィックスで一括 deleteEntity する。
//  ・防御：ゴーストマント = 全妨害無効 / 電磁シールド = アイテム攻撃を無効 / ダイブ中 = 飛び道具を回避
//  ・相手をスタン・凍結させると KO ポイント（ホール終了時に加算）
// =====================================================================

const BItems = (() => {
  const F = CFG.ITEM_FX;
  const B = CFG.BATTLE;
  const NSLOT = B.ITEM_SLOTS.length;
  const now = () => U.nowMs();
  const DEF = {};
  for (const d of CFG.ITEMS) DEF[d.id] = d;

  function st(s) {
    if (!s.data.it) s.data.it = { proj: [], mines: [], tornados: [], lasers: [], walls: [], boxes: [], ramCd: {}, accBox: 0, accFx: 0, cps: [] };
    return s.data.it;
  }
  const fxTag = (s) => Core.tag(s, "fx");
  function fxOf(pl) { if (!pl.fx) pl.fx = {}; return pl.fx; }
  function ghost(pl) { return (fxOf(pl).ghostUntil || 0) > now(); }
  function shielded(pl) { return (fxOf(pl).shieldUntil || 0) > now(); }
  function diving(pl) { return (fxOf(pl).diveUntil || 0) > now(); }
  // kind: "item"（アイテム攻撃）/ "melee"（クラブ殴り・体当たり）
  function protectedFrom(pl, kind) {
    if (ghost(pl)) return "ゴースト";
    if (kind === "item" && shielded(pl)) return "シールド";
    if (kind === "item" && diving(pl)) return "ダイブ";
    return null;
  }
  function frozen(pl) { return (fxOf(pl).freezeUntil || 0) > now(); }
  function stunned(pl) { return (fxOf(pl).stunUntil || 0) > now(); }
  function posOf(pid) { const p = A.quiet("getPosition", pid); return p ? [p[0], p[1], p[2]] : null; }
  function hdist(a, b) { return Math.sqrt((a[0] - b[0]) ** 2 + (a[2] - b[2]) ** 2); }
  function dist3(a, b) { return Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2); }
  function meshY(cy, h) { return CFG.MESH_ORIGIN_CENTER ? cy : cy - h / 2; }
  const enemies = (s, pid) => s.order.filter((p) => p !== pid && s.P[p]);

  function eyeAndDir(pid) {
    const fi = A.quiet("getPlayerFacingInfo", pid);
    const p = posOf(pid) || [0, 0, 0];
    let dir = fi && fi.dir ? fi.dir.slice() : [0, 0, 1];
    const l = Math.sqrt(dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2]) || 1;
    dir = [dir[0] / l, dir[1] / l, dir[2] / l];
    const eye = fi && fi.camPos ? fi.camPos.slice() : [p[0], p[1] + 1.6, p[2]];
    return { eye, dir, pos: p };
  }
  function heading(dir) { const l = Math.hypot(dir[0], dir[2]) || 1; return [dir[0] / l, dir[2] / l]; }

  // ---------------- 体に付ける見た目（ノードアタッチメント。期限が来たら playerFxTick が外す） ----------------
  //   右腕は人ならアイテム・CPU ならクラブを持つので使わない
  function attach(pl, node, type, opts, offset, ms) {
    const e = Core.animEnt(pl.pid);
    if (e === null || e === undefined || !A.has("updateEntityNodeMeshAttachment")) return;
    try { api.updateEntityNodeMeshAttachment(e, node, type, opts, offset || [0, 0, 0], [0, 0, 0]); } catch (err) { return; }
    const f = fxOf(pl);
    (f.att = f.att || {})[node] = now() + ms;
  }
  function detachAll(pl, onlyExpired) {
    const f = fxOf(pl);
    if (!f.att) return;
    const T = now();
    const e = Core.animEnt(pl.pid);
    for (const node of Object.keys(f.att)) {
      if (onlyExpired && f.att[node] > T) continue;
      delete f.att[node];
      if (e !== null && e !== undefined) A.quiet("updateEntityNodeMeshAttachment", e, node, null);
    }
  }

  // ---------------- 地雷（爆弾ブロック＋点滅ランプ） ----------------
  function killMine(m) { MeshMgr.destroy(m.mesh); MeshMgr.destroy(m.lamp); }

  // ---------------- ゴルフカート（乗り物が出せない時・CPU 用の組み立てモデル） ----------------
  //   白い車体・緑の屋根・4 本の柱・4 輪・シート。追従は moveCart で全パーツを動かす
  const CART_PARTS = [
    // [dx, dy(地面から中心), dz, w, h, d, diffuse, emissive]
    [0, 0.55, 0, 1.3, 0.45, 2.0, [0.95, 0.95, 0.95], [0.35, 0.35, 0.35]],      // 車体
    [0, 0.95, -0.45, 1.2, 0.35, 0.7, [0.15, 0.45, 0.2], [0.05, 0.2, 0.08]],     // シート
    [0, 1.25, -0.8, 1.2, 0.6, 0.15, [0.15, 0.45, 0.2], [0.05, 0.2, 0.08]],      // 背もたれ
    [0, 2.25, 0, 1.45, 0.12, 2.1, [0.2, 0.7, 0.3], [0.08, 0.35, 0.12]],         // 屋根
    [0.6, 1.55, 0.9, 0.08, 1.3, 0.08, [0.85, 0.85, 0.85], [0.3, 0.3, 0.3]],     // 柱 ×4
    [-0.6, 1.55, 0.9, 0.08, 1.3, 0.08, [0.85, 0.85, 0.85], [0.3, 0.3, 0.3]],
    [0.6, 1.55, -0.9, 0.08, 1.3, 0.08, [0.85, 0.85, 0.85], [0.3, 0.3, 0.3]],
    [-0.6, 1.55, -0.9, 0.08, 1.3, 0.08, [0.85, 0.85, 0.85], [0.3, 0.3, 0.3]],
    [0.68, 0.25, 0.7, 0.22, 0.5, 0.5, [0.1, 0.1, 0.1], [0, 0, 0]],              // 車輪 ×4
    [-0.68, 0.25, 0.7, 0.22, 0.5, 0.5, [0.1, 0.1, 0.1], [0, 0, 0]],
    [0.68, 0.25, -0.7, 0.22, 0.5, 0.5, [0.1, 0.1, 0.1], [0, 0, 0]],
    [-0.68, 0.25, -0.7, 0.22, 0.5, 0.5, [0.1, 0.1, 0.1], [0, 0, 0]],
    [0, 0.75, 1.02, 0.5, 0.2, 0.05, [1, 0.95, 0.5], [1, 0.9, 0.3]],              // ライト
  ];
  function cartPartPos(p, part, dir) {
    // 進行方向 dir=[dx,dz] に合わせて車体ローカル (dx,dz) を回す（Box 自体は回らないので幅と奥行きは近似）
    const fx = dir[0], fz = dir[1];
    const x = p[0] + part[0] * fz + part[2] * fx;
    const z = p[2] - part[0] * fx + part[2] * fz;
    return [x, meshY(p[1] + part[1], part[4]), z];
  }
  function buildCart(s, p, ttl) {
    const ids = [];
    for (const part of CART_PARTS) {
      const id = MeshMgr.createTemp(fxTag(s), "Box", { width: part[3], height: part[4], depth: part[5], diffuseColor: part[6], emissiveColor: part[7] },
        cartPartPos(p, part, [0, 1]), ttl);
      ids.push(id);
    }
    return ids;
  }
  function moveCart(ids, p, dir) {
    for (let k = 0; k < ids.length; k++) if (ids[k] !== null && MeshMgr.exists(ids[k])) MeshMgr.move(ids[k], cartPartPos(p, CART_PARTS[k], dir));
  }
  function endCart(pl) {
    const f = fxOf(pl);
    if (f.cartVehicle !== undefined && f.cartVehicle !== null) {
      A.quiet("exitPlayerVehicle", pl.pid);
      MeshMgr.destroy(f.cartVehicle);
    }
    f.cartVehicle = null;
    if (f.cartMeshes) for (const id of f.cartMeshes) MeshMgr.destroy(id);
    f.cartMeshes = null;
  }

  // ---------------- セッション / ホール ----------------
  function initSession(s) { st(s); }

  function clearHole(s) {
    const t = st(s);
    removeAllWalls(s);
    for (const pid of s.order) if (s.P[pid]) { endCart(s.P[pid]); s.P[pid].fx.cartUntil = 0; }
    t.proj = []; t.mines = []; t.tornados = []; t.lasers = []; t.boxes = []; t.cps = []; // メッシュは Core が prefix で削除
  }

  function endSession(s) {
    removeAllWalls(s);
    resetAllFx(s);
  }

  function resetFx(s, pl) {
    const f = fxOf(pl);
    if (f.ghostOn) A.quiet("setPlayerOpacity", pl.pid, 1);
    endCart(pl);
    detachAll(pl, false);
    pl.fx = {};
    applyMove(pl, true);
  }
  function resetAllFx(s) { for (const pid of s.order) if (s.P[pid]) resetFx(s, s.P[pid]); }

  function onLeave(s, pid) { if (s.P[pid]) resetFx(s, s.P[pid]); /* 設置物は寿命で消える */ }

  // ---------------- アイテムボックス（紫のスーツケース） ----------------
  function spawnBoxes(s) {
    const t = st(s);
    t.boxes = [];
    for (const c of s.grid.items || []) {
      const p = s.course.cellTopCenter(c[0], c[1]);
      const box = { pos: [p[0], p[1] + 1.3, p[2]], mesh: null, respawnAt: 0 };
      makeBoxMesh(s, box);
      t.boxes.push(box);
    }
  }
  function makeBoxMesh(s, box) {
    box.mesh = MeshMgr.create(Core.tag(s, "fxbox"), "Box", {
      width: 0.9, height: 0.7, depth: 0.5, diffuseColor: [0.62, 0.2, 0.95], emissiveColor: [0.45, 0.1, 0.8], autoRotate: true,
    }, [box.pos[0], meshY(box.pos[1], 0.7), box.pos[2]], "?");
  }

  function freeSlot(pl) { for (let k = 0; k < NSLOT; k++) if (!pl.items[k]) return k; return -1; }
  function count(pl) { let n = 0; for (let k = 0; k < NSLOT; k++) if (pl.items[k]) n++; return n; }

  function setSlotItem(pl, k) {
    const slot = B.ITEM_SLOTS[k];
    const id = pl.items[k];
    if (!id) { A.quiet("setItemSlot", pl.pid, slot, "Air"); return; }
    const d = DEF[id];
    const uses = (pl.itemUses && pl.itemUses[k]) || 1;
    A.call("setItemSlot", pl.pid, slot, Items.pick(d.items), 1, {
      customDisplayName: (slot + 1) + ". ★" + d.name.replace(/×\d+$/, "") + (d.uses ? "（残り " + uses + "）" : ""),
      customDescription: d.desc + "（選んで右クリックで使用 / Q で捨てる）",
    });
  }

  // 順位連動の重み付き抽選
  function draw(s, pl) {
    const r = MODES.battle.rankRatio(s, pl.pid);
    let tot = 0;
    const w = CFG.ITEMS.map((d) => { const v = Math.max(0.01, CFG.ITEM_TIER_WEIGHT[d.tier](r)); tot += v; return v; });
    let x = Math.random() * tot;
    for (let i = 0; i < w.length; i++) { x -= w[i]; if (x <= 0) return CFG.ITEMS[i].id; }
    return CFG.ITEMS[CFG.ITEMS.length - 1].id;
  }

  function give(s, pl, id) {
    const k = freeSlot(pl);
    if (k < 0) return false;
    if (!pl.itemUses) pl.itemUses = [];
    pl.items[k] = id;
    pl.itemUses[k] = DEF[id].uses || 1;
    setSlotItem(pl, k);
    return true;
  }
  function discard(s, pl, k) {
    if (!pl.items[k]) return false;
    const id = pl.items[k];
    pl.items[k] = null;
    setSlotItem(pl, k);
    UI.flying(pl.pid, "★ " + DEF[id].name + " を捨てた", 1000);
    return true;
  }

  function pickupFx(s, pl, box, id) {
    Fx.burst(box.pos, [190, 90, 255], 25, 4);
    Fx.sound(pl.pid, CFG.SFX.item, 0.8, 1.3);
    const slot = B.ITEM_SLOTS[pl.items.indexOf(id)];
    UI.big(pl.pid, "★ " + DEF[id].name + "！", 1400, "#d28cff");
    UI.msg(pl.pid, "★ " + DEF[id].name + " を入手（" + (slot + 1) + " 番）― " + DEF[id].desc, "#d28cff");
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
        if (hdist(p, box.pos) > B.BOX_TOUCH_R || Math.abs(p[1] + 0.9 - box.pos[1]) > 2) continue;
        if (freeSlot(pl) < 0) { UI.flyingThrottled(pid, "アイテムがいっぱい（最大 " + NSLOT + " 個・Q で捨てられる）"); continue; }
        const id = draw(s, pl);
        give(s, pl, id);
        MeshMgr.destroy(box.mesh);
        box.mesh = null;
        box.respawnAt = T + B.BOX_RESPAWN_MS;
        pickupFx(s, pl, box, id);
        break;
      }
    }
  }

  // ---------------- 使用 ----------------
  function onSelectSlot(s, pl, slot) {
    const k = B.ITEM_SLOTS.indexOf(slot);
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
    const k = B.ITEM_SLOTS.indexOf(slot);
    if (k < 0 || !pl.items[k]) return false;
    useSlot(s, pl, k);
    return true;
  }
  function useSlot(s, pl, k) {
    if (s.phase !== "play" || !pl.items[k]) return false;
    if (frozen(pl) || stunned(pl)) { UI.flyingThrottled(pl.pid, "今は使えない！"); return false; }
    const id = pl.items[k];
    if (pl.shot.state !== "idle") Core.cancelShot(s, pl);
    let ok = true;
    guard("item " + id, () => { ok = USE[id](s, pl) !== false; });
    if (!ok) return false;
    if (!pl.itemUses) pl.itemUses = [];
    pl.itemUses[k] = (pl.itemUses[k] || 1) - 1;
    if (pl.itemUses[k] <= 0) pl.items[k] = null;
    setSlotItem(pl, k);
    Fx.sound(null, CFG.SFX.item, 0.6, 0.9, posOf(pl.pid) || undefined, 40);
    for (const pid of s.order) if (pid !== pl.pid) UI.flyingThrottled(pid, pl.name + " が " + DEF[id].name.replace(/×\d+$/, "") + " を使った！");
    return true;
  }

  // ---------------- 共通効果 ----------------
  // KO（スタン・凍結させた）を記録
  function creditKo(s, by, victim) {
    if (!by || by === victim.pid || !s.P[by]) return;
    const a = s.P[by];
    a.ko = (a.ko || 0) + 1;
    UI.flyingThrottled(by, "KO！ " + victim.name + "（+" + B.KO_POINT + "pt）", 1000);
  }
  function knock(s, pl, from, h, up, kind) {
    if (protectedFrom(pl, kind || "item")) return false;
    const p = posOf(pl.pid);
    if (!p) return false;
    let dx = p[0] - from[0], dz = p[2] - from[2];
    const l = Math.sqrt(dx * dx + dz * dz);
    if (l < 0.05) { const a = Math.random() * Math.PI * 2; dx = Math.cos(a); dz = Math.sin(a); } else { dx /= l; dz /= l; }
    A.quiet("applyImpulse", pl.pid, dx * h, up, dz * h);
    if (pl.shot.state !== "idle") Core.cancelShot(s, pl, "妨害された！");
    return true;
  }
  function stun(s, pl, ms, by, kind) {
    const pr = protectedFrom(pl, kind || "item");
    if (pr) { blockedFx(s, pl, pr); return false; }
    const f = fxOf(pl);
    const was = stunned(pl);
    f.stunUntil = Math.max(f.stunUntil || 0, now() + ms);
    if (pl.shot.state !== "idle") Core.cancelShot(s, pl, "スタン！");
    UI.big(pl.pid, "💫 スタン！", Math.min(ms, 1500), "#ffee66");
    applyMove(pl, true);
    if (!was) creditKo(s, by, pl);
    return true;
  }
  function blockedFx(s, pl, how) {
    const p = posOf(pl.pid);
    if (p) Fx.ring([p[0], p[1] + 1, p[2]], how === "シールド" ? [120, 200, 255] : [230, 230, 255], 1.2);
    UI.flyingThrottled(pl.pid, how + "で防いだ！", 900);
  }
  function freeze(s, pl, by) {
    const pr = protectedFrom(pl, "item");
    if (pr) { blockedFx(s, pl, pr); return false; }
    const f = fxOf(pl);
    const was = frozen(pl) || stunned(pl);
    f.freezeUntil = now() + F.FREEZE_MS;
    A.quiet("setVelocity", pl.pid, 0, 0, 0);
    if (pl.shot.state !== "idle") Core.cancelShot(s, pl, "凍った！");
    const p = posOf(pl.pid);
    if (p) {
      // 氷ブロック（4 枚の板 + 天井で閉じ込める見た目）
      const c = [p[0], p[1], p[2]];
      const ice = Blocks.get("ice");
      MeshMgr.createTemp(fxTag(s), "Box", { width: 1.4, height: 2.3, depth: 1.4, texture: ice, diffuseColor: [0.75, 0.9, 1], emissiveColor: [0.3, 0.55, 0.8] },
        [c[0], meshY(c[1] + 1.05, 2.3), c[2]], F.FREEZE_MS);
      MeshMgr.createTemp(fxTag(s), "Box", { width: 1.6, height: 0.3, depth: 1.6, texture: ice, diffuseColor: [0.85, 0.95, 1], emissiveColor: [0.5, 0.7, 0.9] },
        [c[0], meshY(c[1] + 2.3, 0.3), c[2]], F.FREEZE_MS);
      // 足元の氷のトゲ（4 本）
      for (let k = 0; k < 4; k++) {
        const a = k * Math.PI / 2 + 0.6;
        MeshMgr.createTemp(fxTag(s), "Box", { width: 0.3, height: 0.9, depth: 0.3, texture: ice, diffuseColor: [0.8, 0.95, 1], emissiveColor: [0.4, 0.6, 0.9] },
          [c[0] + Math.cos(a) * 1.1, meshY(c[1] + 0.45, 0.9), c[2] + Math.sin(a) * 1.1], F.FREEZE_MS);
      }
    }
    UI.big(pl.pid, "❄ 氷漬け！", 1500, "#99ddff");
    applyMove(pl, true);
    if (!was) creditKo(s, by, pl);
    return true;
  }
  // ボールを吹き飛ばす（罰なし。池・OB に落ちたら元の位置に戻る）
  function pushBall(s, pl, v) {
    if (pl.holed || protectedFrom(pl, "item")) return false;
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
  // 爆発：範囲内の敵をスタン＋吹き飛ばし、ボールも飛ばす
  function explodeAt(s, p, r, ownerPid, power, stunMs) {
    Fx.explosion(p, r, fxTag(s));
    A.quiet("shakePlayerCamera", ownerPid, 0.2, 200);
    for (const pid of enemies(s, ownerPid)) {
      const pl = s.P[pid];
      const q = posOf(pid);
      if (!q) continue;
      const d = dist3([q[0], q[1] + 0.9, q[2]], p);
      if (d > r) continue;
      const k = 1 - d / (r + 0.5);
      if (stunMs && !stun(s, pl, stunMs, ownerPid, "item")) continue;
      if (knock(s, pl, p, 6 + power * k, 6 + power * 0.5 * k, "item")) A.quiet("shakePlayerCamera", pid, 0.5, 400);
    }
    blastBalls(s, p, r, power, ownerPid);
  }

  // 狙っている敵（照準の近く）を探す。いなければ null
  function aimedEnemy(s, pl, maxDeg, range) {
    const e = eyeAndDir(pl.pid);
    let best = null, bestScore = 1e9;
    for (const pid of enemies(s, pl.pid)) {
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
  function nearestEnemy(s, pl, range) {
    const p = posOf(pl.pid);
    if (!p) return null;
    let best = null, bd = range;
    for (const pid of enemies(s, pl.pid)) {
      const q = posOf(pid);
      if (!q) continue;
      const d = dist3(p, q);
      if (d < bd) { bd = d; best = s.P[pid]; }
    }
    return best;
  }
  function leaderOtherThan(s, pid, needNotHoled) {
    const r = MODES.battle.ranking(s);
    for (const p of r) if (p !== pid && s.P[p] && (!needNotHoled || !s.P[p].holed)) return s.P[p];
    return null;
  }

  // ---------------- 投射物（ロケット・投擲） ----------------
  function launchProj(s, pl, kind, speed, up, gravity, color, size, range, target) {
    const e = eyeAndDir(pl.pid);
    let d = e.dir;
    if (up) { const h = Math.sqrt(d[0] * d[0] + d[2] * d[2]) || 1; d = [d[0] / h, Math.max(d[1], 0) + up, d[2] / h]; const l = Math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]); d = [d[0] / l, d[1] / l, d[2] / l]; }
    const p = [e.eye[0] + d[0] * 1.0, e.eye[1] + d[1] * 1.0 - 0.2, e.eye[2] + d[2] * 1.0];
    const ttl = Math.round((range / speed) * 1000) + 3000;
    // 見た目：ロケット＝金属の胴体＋赤い弾頭、フリーズボム＝氷の結晶ブロック、トルネードボム＝白い綿ブロック
    let mesh = null, head = null;
    if (kind === "rocket") {
      mesh = MeshMgr.createTemp(fxTag(s), "Box", { width: size, height: size, depth: size, texture: Blocks.get("metalBlk"), diffuseColor: [0.8, 0.8, 0.85], emissiveColor: [0.2, 0.2, 0.2] }, p, ttl);
      head = MeshMgr.createTemp(fxTag(s), "Box", { width: size * 0.7, height: size * 0.7, depth: size * 0.7, diffuseColor: color, emissiveColor: color }, p, ttl);
    } else {
      mesh = MeshMgr.createTemp(fxTag(s), "BloxdBlock", { blockName: Blocks.get(kind === "freeze" ? "iceBomb" : "puffBlk"), size }, p, ttl);
    }
    if (mesh === null) mesh = MeshMgr.createTemp(fxTag(s), "Box", { width: size, height: size, depth: size, diffuseColor: color, emissiveColor: color }, p, ttl);
    st(s).proj.push({ kind, owner: pl.pid, pos: p, vel: [d[0] * speed, d[1] * speed, d[2] * speed], speed, gravity, mesh, head, traveled: 0, range, target: target || null });
  }

  function projTick(s, ms) {
    const t = st(s);
    const dt = ms / 1000;
    const keep = [];
    for (const pr of t.proj) {
      let hit = null;
      // ホーミング：ロックオンした相手へ向きを変える
      if (pr.kind === "rocket" && pr.target && s.P[pr.target]) {
        const q = posOf(pr.target);
        if (q) {
          const want = [q[0] - pr.pos[0], q[1] + 0.9 - pr.pos[1], q[2] - pr.pos[2]];
          const wl = Math.sqrt(want[0] ** 2 + want[1] ** 2 + want[2] ** 2) || 1;
          const turn = Math.min(1, F.ROCKET_TURN * dt);
          for (let k = 0; k < 3; k++) pr.vel[k] = pr.vel[k] * (1 - turn) + want[k] / wl * pr.speed * turn;
          const vl = Math.sqrt(pr.vel[0] ** 2 + pr.vel[1] ** 2 + pr.vel[2] ** 2) || 1;
          for (let k = 0; k < 3; k++) pr.vel[k] *= pr.speed / vl;
          // シールドに当たると消える
          const tp = s.P[pr.target];
          if (wl < 2.6 && protectedFrom(tp, "item") === "シールド") { hit = "shield"; }
        }
      }
      const n = Math.max(1, Math.ceil(Math.sqrt(pr.vel[0] ** 2 + pr.vel[1] ** 2 + pr.vel[2] ** 2) * dt / 0.5));
      const h = dt / n;
      for (let k = 0; k < n && !hit; k++) {
        pr.vel[1] -= pr.gravity * h;
        const np = [pr.pos[0] + pr.vel[0] * h, pr.pos[1] + pr.vel[1] * h, pr.pos[2] + pr.vel[2] * h];
        pr.traveled += dist3(np, pr.pos);
        pr.pos = np;
        const i = s.course.idx(np[0], np[2]);
        if (i >= 0) {
          const lv = s.course.level(i, np[1]);
          if (lv.solid || np[1] <= lv.floor || np[1] >= lv.ceil) { hit = "ground"; pr.pos[1] = Math.max(np[1], lv.floor + 0.1); break; }
        }
        if (np[1] < CFG.BASE_Y + CFG.H_MIN - 6) { hit = "void"; break; }
        if (pr.kind === "rocket") {
          for (const pid of enemies(s, pr.owner)) {
            const q = posOf(pid);
            if (q && dist3([q[0], q[1] + 0.9, q[2]], np) < 1.3) { hit = "player"; break; }
          }
        }
      }
      if (!hit && pr.traveled > pr.range) hit = pr.kind === "rocket" ? "air" : "ground";
      MeshMgr.move(pr.mesh, pr.pos);
      if (pr.head !== null && pr.head !== undefined) {
        const vl = Math.sqrt(pr.vel[0] ** 2 + pr.vel[1] ** 2 + pr.vel[2] ** 2) || 1;
        MeshMgr.move(pr.head, [pr.pos[0] + pr.vel[0] / vl * 0.45, pr.pos[1] + pr.vel[1] / vl * 0.45, pr.pos[2] + pr.vel[2] / vl * 0.45]);
      }
      if (pr.kind === "rocket") {
        Fx.trail(pr.pos);
        Fx.particles({ texture: "pixel_puff_6", pos1: pr.pos, pos2: pr.pos, life0: 0.2, life1: 0.4, pow0: 0.2, pow1: 0.5, size0: 0.25, size1: 0.45, gravity: [0, 0.5, 0], count: 2,
          colors: [{ timeFraction: 0, minColor: [255, 150, 40, 1], maxColor: [255, 230, 120, 1] }] });
      } else if ((st(s).accFx | 0) % 2 === 0) Fx.dot(pr.pos, pr.kind === "freeze" ? [150, 220, 255] : [230, 230, 240], 0.25);
      if (!hit) { keep.push(pr); continue; }
      MeshMgr.destroy(pr.mesh); MeshMgr.destroy(pr.head);
      if (hit === "void") continue;
      if (hit === "shield") { Fx.burst(pr.pos, [120, 200, 255], 30, 5); UI.flyingThrottled(pr.target, "電磁シールドがロケットを防いだ！"); continue; }
      if (pr.kind === "rocket") explodeAt(s, pr.pos, F.BLAST_R, pr.owner, 14, F.STUN_ROCKET_MS);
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
    MeshMgr.createTemp(fxTag(s), "Box", { width: F.BLAST_R * 1.6, height: 0.15, depth: F.BLAST_R * 1.6, texture: Blocks.get("ice"), diffuseColor: [0.7, 0.9, 1], emissiveColor: [0.4, 0.7, 1] },
      [p[0], meshY(p[1] + 0.08, 0.15), p[2]], F.FREEZE_MS);
    Fx.sound(null, CFG.SFX.freeze, 1, 0.8, p, 50);
    for (const pid of enemies(s, owner)) {
      const q = posOf(pid);
      if (q && dist3([q[0], q[1] + 0.9, q[2]], p) <= F.BLAST_R + 0.5) freeze(s, s.P[pid], owner);
    }
    // 範囲内の転がっているボールも止める
    for (const pid of enemies(s, owner)) {
      const b = s.P[pid].ball;
      if (b.moving && !protectedFrom(s.P[pid], "item") && dist3(b.pos, p) <= F.BLAST_R) { b.vel = [0, Math.min(0, b.vel[1]), 0]; }
    }
  }

  // ---------------- 竜巻 ----------------
  function spawnTornado(s, p, owner) {
    // じょうご形：下が細く上が太い回転する 5 段
    const meshes = [];
    for (let k = 0; k < 5; k++) {
      const w = 0.9 + k * 0.75, h = 2.0, y = p[1] + 1 + k * 2;
      const g = 0.62 + k * 0.06;
      meshes.push(MeshMgr.createTemp(fxTag(s), "Box", { width: w, height: h, depth: w, diffuseColor: [g, g, g + 0.05], emissiveColor: [g * 0.45, g * 0.45, g * 0.5], autoRotate: true },
        [p[0], meshY(y, h), p[2]], F.TORNADO_MS));
    }
    st(s).tornados.push({ pos: p.slice(), owner, until: now() + F.TORNADO_MS, meshes, hitAt: {}, ballAt: {} });
    Fx.sound(null, CFG.SFX.horn, 0.8, 0.6, p, 50);
  }
  function randDir() { const a = Math.random() * Math.PI * 2; return [Math.cos(a), Math.sin(a)]; }
  function tornadoTick(s) {
    const t = st(s);
    const T = now();
    t.tornados = t.tornados.filter((tn) => {
      if (T >= tn.until) { for (const m of tn.meshes) MeshMgr.destroy(m); return false; }
      // 段ごとに少しずつ揺らす
      const wob = (T % 1200) / 1200 * Math.PI * 2;
      for (let k = 0; k < tn.meshes.length; k++) {
        const r = 0.15 + k * 0.12;
        MeshMgr.move(tn.meshes[k], [tn.pos[0] + Math.cos(wob + k) * r, meshY(tn.pos[1] + 1 + k * 2, 2), tn.pos[2] + Math.sin(wob + k) * r]);
      }
      const p = tn.pos;
      if ((t.accFx | 0) === 0) {
        for (let k = 0; k < 3; k++) {
          const a = Math.random() * Math.PI * 2, r = U.rand(0.5, F.TORNADO_R * 0.6), y = U.rand(0, 7);
          Fx.particles({ texture: "pixel_puff_6", pos1: [p[0] + Math.cos(a) * r, p[1] + y, p[2] + Math.sin(a) * r], pos2: [p[0] + Math.cos(a) * r, p[1] + y, p[2] + Math.sin(a) * r],
            life0: 0.4, life1: 0.8, pow0: 1, pow1: 2, size0: 0.4, size1: 0.8, gravity: [0, 3, 0], count: 3,
            colors: [{ timeFraction: 0, minColor: [180, 180, 190, 0.9], maxColor: [230, 230, 240, 0.9] }] });
        }
      }
      for (const pid of enemies(s, tn.owner)) {
        const pl = s.P[pid];
        const q = posOf(pid);
        if (q && hdist(q, p) <= F.TORNADO_R && T - (tn.hitAt[pid] || 0) > 450 && !protectedFrom(pl, "item")) {
          tn.hitAt[pid] = T;
          const r = randDir(); // ランダムな方向へ吹き飛ばす
          A.quiet("applyImpulse", pid, r[0] * 10, 10, r[1] * 10);
          if (pl.shot.state !== "idle") Core.cancelShot(s, pl, "竜巻に巻き込まれた！");
        }
        const b = pl.ball;
        if (!pl.holed && hdist(b.pos, p) <= F.TORNADO_R && T - (tn.ballAt[pid] || 0) > 900) {
          tn.ballAt[pid] = T;
          const r = randDir();
          pushBall(s, pl, [r[0] * 8, 10, r[1] * 8]);
        }
      }
      return true;
    });
  }

  // ---------------- 地雷（しゃがみ歩きで近づくと解除できる） ----------------
  function mineTick(s) {
    const t = st(s);
    const T = now();
    t.mines = t.mines.filter((m) => {
      if (m.mesh !== null && !MeshMgr.exists(m.mesh)) { killMine(m); return false; }
      if (T > m.expire) { killMine(m); return false; }
      if (T < m.armAt) return true;
      // 起動中：赤いランプが点滅（1 秒周期）＋小さな火花
      const blink = Math.floor((T - m.armAt) / 500) % 2 === 0;
      if (blink !== m.blink) {
        m.blink = blink;
        MeshMgr.update(m.lamp, "Box", { width: 0.2, height: 0.12, depth: 0.2, diffuseColor: blink ? [1, 0.1, 0.1] : [0.3, 0.05, 0.05], emissiveColor: blink ? [1, 0, 0] : [0.1, 0, 0] });
        if (blink && (t.accFx | 0) % 3 === 0) Fx.dot([m.pos[0], m.pos[1] + 0.55, m.pos[2]], [255, 40, 40], 0.25);
      }
      for (const pid of enemies(s, m.owner)) {
        const pl = s.P[pid];
        const q = posOf(pid);
        if (!q || Math.abs(q[1] - m.pos[1]) > 1.8) continue;
        const d = hdist(q, m.pos);
        if (d <= F.MINE_DISARM_R && A.quiet("isPlayerCrouching", pid) === true) {
          killMine(m);
          Fx.burst([m.pos[0], m.pos[1] + 0.3, m.pos[2]], [200, 200, 200], 15, 2);
          UI.big(pid, "🔧 地雷を解除した！", 1200, "#aaffaa");
          return false;
        }
        if (d > F.MINE_R || ghost(pl)) continue;
        killMine(m);
        Fx.explosion([m.pos[0], m.pos[1] + 0.3, m.pos[2]], 2.5, fxTag(s));
        if (!protectedFrom(pl, "item")) {
          A.quiet("setVelocity", pid, U.rand(-2, 2), 24, U.rand(-2, 2));
          A.quiet("shakePlayerCamera", pid, 0.6, 500);
          stun(s, pl, F.STUN_MINE_MS, m.owner, "item");
          UI.big(pid, "💥 地雷！", 1200, "#ff6644");
        } else blockedFx(s, pl, protectedFrom(pl, "item"));
        blastBalls(s, m.pos, 2.5, 8, m.owner);
        return false;
      }
      return true;
    });
  }

  // ---------------- 軌道レーザー（指定地点へ上空から爆撃） ----------------
  function laserTick(s) {
    const t = st(s);
    const T = now();
    t.lasers = t.lasers.filter((lz) => {
      if (T < lz.at) {
        if ((t.accFx | 0) % 2 === 0) Fx.ring(lz.pos, [255, 60, 60], F.LASER_R);
        return true;
      }
      MeshMgr.destroy(lz.warn);
      const p = lz.pos;
      MeshMgr.createTemp(fxTag(s), "Box", { width: F.LASER_R * 2, height: 40, depth: F.LASER_R * 2, diffuseColor: [1, 0.2, 0.9], emissiveColor: [1, 0.3, 1] },
        [p[0], meshY(p[1] + 20, 40), p[2]], 600);
      MeshMgr.createTemp(fxTag(s), "Box", { width: F.LASER_R * 0.8, height: 40.5, depth: F.LASER_R * 0.8, diffuseColor: [1, 1, 1], emissiveColor: [1, 1, 1] },
        [p[0], meshY(p[1] + 20, 40.5), p[2]], 600);
      Fx.burst([p[0], p[1] + 0.5, p[2]], [255, 80, 255], 70, 9);
      Fx.sound(null, CFG.SFX.laser, 1, 0.8, p, 70);
      Fx.sound(null, CFG.SFX.boom, 1, 0.7, p, 70);
      for (const pid of enemies(s, lz.owner)) {
        const pl = s.P[pid];
        const q = posOf(pid);
        if (!q || hdist(q, p) > F.LASER_R + 0.6) continue;
        if (stun(s, pl, F.STUN_LASER_MS, lz.owner, "item")) knock(s, pl, p, 10, 12, "item");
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
      if ((f.cartUntil || 0) > T) speed = Math.max(speed, f.cartVehicle ? F.CART_SPEED_VEHICLE : F.CART_SPEED);
      if ((f.coffeeUntil || 0) > T) speed = Math.max(speed, F.COFFEE_SPEED);
      if ((f.boostUntil || 0) > T) speed = Math.max(speed, B.CLUB_BOOST);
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
      // カート：メッシュを追従させ、近くの敵に体当たり（スタン）
      if ((f.cartUntil || 0) > T) {
        const p = posOf(pid);
        if (p) {
          if (f.cartMeshes) {
            // 進行方向：前回位置からの移動方向（止まっている時は向きを保つ）
            const lp = f.cartLast || p;
            const dx = p[0] - lp[0], dz = p[2] - lp[2], dl = Math.hypot(dx, dz);
            if (dl > 0.05) f.cartDir = [dx / dl, dz / dl];
            f.cartLast = p;
            moveCart(f.cartMeshes, p, f.cartDir || [0, 1]);
            if ((t.accFx | 0) % 2 === 0 && dl > 0.1) Fx.particles({ texture: "pixel_puff_6", pos1: [p[0] - 0.3, p[1] + 0.1, p[2] - 0.3], pos2: [p[0] + 0.3, p[1] + 0.3, p[2] + 0.3],
              life0: 0.3, life1: 0.6, pow0: 0.2, pow1: 0.6, size0: 0.25, size1: 0.4, gravity: [0, 1, 0], count: 3,
              colors: [{ timeFraction: 0, minColor: [200, 200, 200, 0.7], maxColor: [240, 240, 240, 0.7] }] });
          }
          for (const qid of enemies(s, pid)) {
            const q = posOf(qid);
            const key = pid + ">" + qid;
            if (q && hdist(p, q) < 1.8 && Math.abs(p[1] - q[1]) < 1.5 && T - (t.ramCd[key] || 0) > 900) {
              t.ramCd[key] = T;
              const v = s.P[qid];
              if (protectedFrom(v, "melee")) continue;
              stun(s, v, F.STUN_CART_MS, pid, "melee");
              if (knock(s, v, p, 16, 8, "melee")) { Fx.burst([q[0], q[1] + 1, q[2]], [255, 255, 255], 20, 5); Fx.sound(null, CFG.SFX.land, 1, 0.6, q, 30); }
            }
          }
        }
      } else if (f.cartMeshes || (f.cartVehicle !== undefined && f.cartVehicle !== null)) endCart(pl);
      if (f.att) detachAll(pl, true);
      // ダイブ中：ぶつかった敵からアイテムを奪う
      if (diving(pl) && !f.stoleThisDive) {
        const p = posOf(pid);
        if (p) for (const qid of enemies(s, pid)) {
          const q = posOf(qid);
          if (!q || dist3(p, q) > 1.7) continue;
          f.stoleThisDive = true;
          steal(s, pl, s.P[qid]);
          break;
        }
      }
      if ((t.accFx | 0) === 0) {
        const p = (stunned(pl) || (f.coffeeUntil || 0) > T || ghost(pl) || shielded(pl) || (f.boostUntil || 0) > T) ? posOf(pid) : null;
        if (p && stunned(pl)) Fx.ring([p[0], p[1] + 1.8, p[2]], [255, 240, 80], 0.5);
        if (p && shielded(pl)) Fx.ring([p[0], p[1] + 1, p[2]], [120, 200, 255], 1.3);
        if (p && ((f.coffeeUntil || 0) > T || (f.boostUntil || 0) > T) && !stunned(pl)) Fx.dot([p[0], p[1] + 0.2, p[2]], [255, 200, 80], 0.5);
      }
    }
  }

  function steal(s, pl, victim) {
    if (protectedFrom(victim, "melee")) { blockedFx(s, victim, protectedFrom(victim, "melee")); return false; }
    const ks = [];
    for (let k = 0; k < NSLOT; k++) if (victim.items[k]) ks.push(k);
    const free = freeSlot(pl);
    if (!ks.length || free < 0) { knock(s, victim, posOf(pl.pid) || victim.ball.pos, 7, 4, "melee"); return false; }
    const k = ks[U.randInt(0, ks.length - 1)];
    const id = victim.items[k], uses = (victim.itemUses && victim.itemUses[k]) || 1;
    victim.items[k] = null; setSlotItem(victim, k);
    pl.items[free] = id; if (!pl.itemUses) pl.itemUses = []; pl.itemUses[free] = uses; setSlotItem(pl, free);
    UI.big(pl.pid, "🤸 ダイブで " + DEF[id].name + " を奪った！", 1400, "#d28cff");
    UI.big(victim.pid, "🤸 " + pl.name + " に " + DEF[id].name + " を奪われた！", 1400, "#ff8888");
    return true;
  }

  // ---------------- アクション：ダイブ（V キー） ----------------
  function dive(s, pl) {
    if (s.phase !== "play" || pl.holed) return false;
    const f = fxOf(pl), T = now();
    if (frozen(pl) || stunned(pl)) { UI.flyingThrottled(pl.pid, "今はダイブできない！"); return false; }
    if ((f.diveCdUntil || 0) > T) { UI.flyingThrottled(pl.pid, "ダイブはあと " + Math.ceil((f.diveCdUntil - T) / 1000) + " 秒"); return false; }
    const e = eyeAndDir(pl.pid);
    const h = heading(e.dir);
    if (pl.shot.state !== "idle") Core.cancelShot(s, pl);
    A.quiet("setVelocity", pl.pid, h[0] * B.DIVE_SPEED, B.DIVE_UP, h[1] * B.DIVE_SPEED);
    f.diveUntil = T + B.DIVE_IFRAME_MS;
    f.diveCdUntil = T + B.DIVE_CD_MS;
    f.stoleThisDive = false;
    Fx.particles({ texture: "pixel_puff_6", pos1: [e.pos[0] - 0.3, e.pos[1], e.pos[2] - 0.3], pos2: [e.pos[0] + 0.3, e.pos[1] + 0.5, e.pos[2] + 0.3],
      life0: 0.3, life1: 0.6, pow0: 0.5, pow1: 1.5, size0: 0.3, size1: 0.5, gravity: [0, 1, 0], count: 10,
      colors: [{ timeFraction: 0, minColor: [230, 230, 230, 0.8], maxColor: [255, 255, 255, 0.8] }] });
    UI.flying(pl.pid, "ダイブ！", 600);
    return true;
  }

  // ---------------- アクション：クラブ殴り（相手をスタン＋自分にスピードブースト） ----------------
  function clubHit(s, att, vic) {
    if (s.phase !== "play" || !att || !vic || att === vic) return false;
    const f = fxOf(att), T = now();
    if ((f.clubCdUntil || 0) > T || frozen(att) || stunned(att)) return false;
    f.clubCdUntil = T + B.CLUB_CD_MS;
    const pr = protectedFrom(vic, "melee");
    if (pr) { blockedFx(s, vic, pr); return false; }
    const ap = posOf(att.pid) || att.ball.pos;
    stun(s, vic, B.CLUB_STUN_MS, att.pid, "melee");
    knock(s, vic, ap, 8, 5, "melee");
    f.boostUntil = T + B.CLUB_BOOST_MS;
    applyMove(att, true);
    const q = posOf(vic.pid);
    if (q) Fx.burst([q[0], q[1] + 1.2, q[2]], [255, 230, 120], 18, 4);
    Fx.sound(null, CFG.SFX.shot, 1, 0.7, q || ap, 40);
    UI.big(att.pid, "💥 クラブヒット！ スピード UP", 1100, "#ffd84a");
    UI.big(vic.pid, "💫 " + att.name + " に殴られた！", 1200, "#ffee66");
    return true;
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
      const y0 = Math.floor(i >= 0 ? s.course.standY(x + 0.5, z + 0.5, p[1]) : p[1]);
      for (let y = y0; y < y0 + 3; y++) {
        const b = A.quiet("getBlock", x, y, z);
        if (b !== "Air") continue;
        A.call("setBlock", x, y, z, blk);
        placed.push([x, y, z]);
      }
      if (i >= 0 && !s.course.hasDeck(i)) { s.course.setDyn(i, y0 + 3); cells.push(i); }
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

  // ヒットスキャン（ピストル・エレファントガン）
  function hitscan(s, pl, range, maxDeg) {
    const e = eyeAndDir(pl.pid);
    const tgt = aimedEnemy(s, pl, maxDeg, range);
    if (!tgt) {
      Fx.line(e.eye, [e.eye[0] + e.dir[0] * 20, e.eye[1] + e.dir[1] * 20, e.eye[2] + e.dir[2] * 20], [255, 255, 150], 12);
      return { e, tgt: null };
    }
    const q = posOf(tgt.pid);
    Fx.line(e.eye, [q[0], q[1] + 1.2, q[2]], [255, 255, 150], 14);
    return { e, tgt, q };
  }

  // ---------------- 全 17 種の効果 ----------------
  const USE = {
    // 1. ロケットランチャー：照準の近く（いなければ最寄り）の敵をロックオンして追尾ミサイル
    rocket(s, pl) {
      const tgt = aimedEnemy(s, pl, F.ROCKET_LOCK_DEG, F.ROCKET_RANGE) || nearestEnemy(s, pl, 50);
      launchProj(s, pl, "rocket", F.ROCKET_SPEED, 0, 0, [1, 0.25, 0.1], 0.45, F.ROCKET_RANGE, tgt ? tgt.pid : null);
      Fx.sound(null, CFG.SFX.boom, 0.5, 1.6, posOf(pl.pid) || undefined, 40);
      if (tgt) { UI.flying(pl.pid, "🎯 " + tgt.name + " をロックオン！"); UI.big(tgt.pid, "⚠ ロケットに狙われている！ ダイブで避けろ！", 1500, "#ff5544"); }
    },
    // 2. エアホーン：構えている敵はパワー暴走で打ちすぎ。構えていない敵は集中を乱す
    airhorn(s, pl) {
      const p = posOf(pl.pid);
      Fx.ring(p, [255, 255, 255], 2); Fx.ring(p, [255, 220, 120], F.AIRHORN_R * 0.6); Fx.ring(p, [255, 180, 80], F.AIRHORN_R);
      Fx.sound(null, CFG.SFX.horn, 1, 1, p, 60);
      for (const pid of enemies(s, pl.pid)) {
        const q = posOf(pid);
        const o = s.P[pid];
        if (!q || dist3(p, q) > F.AIRHORN_R) continue;
        const pr = protectedFrom(o, "item");
        if (pr) { blockedFx(s, o, pr); continue; }
        if (!o.ball.moving && !o.holed && (o.shot.state === "aim" || o.shot.state === "power")) {
          Core.forceFire(s, o, F.AIRHORN_OVERSHOOT);
          UI.flying(pl.pid, o.name + " のパワーを暴走させた！");
        } else {
          fxOf(o).jamUntil = now() + F.JAM_MS;
          knock(s, o, p, 9, 4, "item");
          UI.big(pid, "📯 エアホーン！ 集中できない…", 1300, "#ffcc66");
        }
      }
    },
    // 3. 地雷：足元に設置（同時に最大 3 個。3 回使える）
    mine(s, pl) {
      const p = posOf(pl.pid);
      const t = st(s);
      const mine = t.mines.filter((m) => m.owner === pl.pid);
      if (mine.length >= F.MINE_MAX) { const old = mine[0]; killMine(old); t.mines = t.mines.filter((m) => m !== old); }
      // 地面に置かれた爆弾ブロック（小さめ）＋上に点滅ランプ。ブロックが出せなければ赤い円盤
      let mesh = MeshMgr.createTemp(fxTag(s), "BloxdBlock", { blockName: Blocks.get("mineBlk"), size: 0.42 }, [p[0], meshY(p[1] + 0.21, 0.42), p[2]], F.MINE_TTL_MS);
      if (mesh === null) mesh = MeshMgr.createTemp(fxTag(s), "Box", { width: 0.7, height: 0.18, depth: 0.7, diffuseColor: [0.25, 0.25, 0.25], emissiveColor: [0.1, 0.1, 0.1] },
        [p[0], meshY(p[1] + 0.09, 0.18), p[2]], F.MINE_TTL_MS);
      const lamp = MeshMgr.createTemp(fxTag(s), "Box", { width: 0.2, height: 0.12, depth: 0.2, diffuseColor: [1, 0.8, 0.1], emissiveColor: [1, 0.7, 0] },
        [p[0], meshY(p[1] + 0.48, 0.12), p[2]], F.MINE_TTL_MS);
      t.mines.push({ owner: pl.pid, pos: p, armAt: now() + F.MINE_ARM_MS, mesh, lamp, blink: null, expire: now() + F.MINE_TTL_MS });
      Fx.sound(null, CFG.SFX.land, 0.7, 0.7, p, 20);
      UI.flying(pl.pid, "地雷を設置（" + (F.MINE_ARM_MS / 1000) + " 秒後に起動）");
    },
    // 4. ゴルフカート：超高速の突進。体当たりで敵をスタン
    cart(s, pl) {
      const f = fxOf(pl);
      f.cartUntil = now() + F.CART_MS;
      const p = posOf(pl.pid) || pl.ball.pos;
      endCart(pl);
      // 人：本物のカート（乗り物）を出して運転席に乗せる。CPU・出せない時：組み立てたゴルフカートが追従
      if (!pl.isCpu) {
        const v = MeshMgr.vehicle(fxTag(s), F.CART_VEHICLES, [p[0], p[1] + 0.2, p[2]], pl.pid);
        if (v !== null) {
          f.cartVehicle = v;
          MeshMgr.setTtl(v, F.CART_MS + 500);
          if (A.quiet("setPlayerVehicle", pl.pid, v, 0) === false) { /* 戻り値なし */ }
        }
      }
      if (f.cartVehicle === null || f.cartVehicle === undefined) { f.cartMeshes = buildCart(s, p, F.CART_MS + 500); f.cartDir = [0, 1]; }
      Fx.burst([p[0], p[1] + 0.6, p[2]], [140, 255, 140], 25, 4);
      Fx.sound(null, CFG.SFX.horn, 0.7, 1.5, p, 40);
      applyMove(pl, true);
      UI.big(pl.pid, "🚗 ゴルフカート！ 体当たりでスタンさせろ", 1500, "#aaffaa");
    },
    // 5. 軌道レーザー：見ている地点（ブロック）に上空から極太レーザー。地点が無ければ狙った敵 → 1 位
    laser(s, pl) {
      let q = null;
      const ti = A.quiet("getPlayerTargetInfo", pl.pid);
      const me = posOf(pl.pid) || pl.ball.pos;
      if (ti && ti.position && s.course.idx(ti.position[0] + 0.5, ti.position[2] + 0.5) >= 0 && hdist(ti.position, me) <= F.LASER_RANGE) {
        q = [ti.position[0] + 0.5, ti.position[1] + 1, ti.position[2] + 0.5];
      }
      if (!q) {
        const tgt = aimedEnemy(s, pl, 14, F.LASER_RANGE) || leaderOtherThan(s, pl.pid, false);
        if (!tgt) { UI.flying(pl.pid, "標的がいない…"); return false; }
        q = posOf(tgt.pid) || tgt.ball.pos.slice();
      }
      const warn = MeshMgr.createTemp(fxTag(s), "Box", { width: 0.3, height: 30, depth: 0.3, diffuseColor: [1, 0.1, 0.1], emissiveColor: [1, 0, 0] },
        [q[0], meshY(q[1] + 15, 30), q[2]], F.LASER_WARN_MS + 800);
      st(s).lasers.push({ owner: pl.pid, pos: q.slice(), at: now() + F.LASER_WARN_MS, warn });
      for (const pid of enemies(s, pl.pid)) {
        const o = posOf(pid);
        if (o && hdist(o, q) < F.LASER_R + 8) UI.big(pid, "⚠ 軌道レーザーが降ってくる！ 赤い輪から逃げろ！", F.LASER_WARN_MS, "#ff4444");
      }
      UI.flying(pl.pid, "軌道レーザー照射！");
      Fx.sound(null, CFG.SFX.laser, 0.8, 1.4, q, 60);
    },
    // 6. スプリングブーツ：前方へ大ジャンプ
    boots(s, pl) {
      const e = eyeAndDir(pl.pid); const h = heading(e.dir);
      A.quiet("setVelocity", pl.pid, h[0] * F.BOOTS_H, F.BOOTS_V, h[1] * F.BOOTS_H);
      Fx.burst([e.pos[0], e.pos[1] + 0.2, e.pos[2]], [160, 255, 160], 18, 3);
      // 足にバネ（緑のコイル）を付ける
      for (const leg of ["LegLeftMesh", "LegRightMesh"]) attach(pl, leg, "Box", { width: 0.32, height: 0.35, depth: 0.32, diffuseColor: [0.3, 1, 0.4], emissiveColor: [0.1, 0.6, 0.2] }, [0, -0.75, 0], 2500);
      UI.big(pl.pid, "🦘 スプリングジャンプ！", 1000, "#aaffaa");
    },
    // 7. 決闘ピストル：単発の高速弾。照準先の敵をスタン
    pistol(s, pl) {
      const r = hitscan(s, pl, F.PISTOL_RANGE, 8);
      Fx.sound(null, CFG.SFX.shot, 1, 1.8, r.e.pos, 60);
      if (!r.tgt) { UI.flying(pl.pid, "外れた！（敵に照準を合わせて撃とう）"); return; }
      if (stun(s, r.tgt, F.STUN_PISTOL_MS, pl.pid, "item")) { knock(s, r.tgt, r.e.pos, 12, 5, "item"); Fx.burst([r.q[0], r.q[1] + 1.2, r.q[2]], [255, 255, 120], 20, 4); UI.flying(pl.pid, "命中！ " + r.tgt.name + " をスタン"); }
      else UI.flying(pl.pid, r.tgt.name + " に防がれた");
    },
    // 8. コーヒー：10 秒間 移動速度＆パワー溜め速度 UP
    coffee(s, pl) {
      fxOf(pl).coffeeUntil = now() + F.COFFEE_MS; applyMove(pl, true);
      attach(pl, "ArmLeftMesh", "Box", { width: 0.28, height: 0.34, depth: 0.28, diffuseColor: [0.95, 0.95, 0.9], emissiveColor: [0.45, 0.3, 0.15] }, [0, -0.7, 0.15], F.COFFEE_MS); // 手にカップ
      UI.big(pl.pid, "☕ カフェイン全開！", 1200, "#ffcc88");
    },
    // 9. エレファントガン（2 発）：強烈な一撃＋自分に大反動。下を向いて撃つと前方へ吹っ飛ぶ
    egun(s, pl) {
      const r = hitscan(s, pl, F.EGUN_RANGE, 10);
      Fx.sound(null, CFG.SFX.boom, 1, 1.3, r.e.pos, 70);
      A.quiet("shakePlayerCamera", pl.pid, 0.6, 350);
      const h = heading(r.e.dir);
      if (r.e.dir[1] < -0.55) {
        // 下向き発射 → 反動で前方へ大ジャンプ（高速移動テクニック）
        A.quiet("setVelocity", pl.pid, h[0] * F.EGUN_LEAP_H, F.EGUN_LEAP_V, h[1] * F.EGUN_LEAP_H);
        Fx.burst([r.e.pos[0], r.e.pos[1], r.e.pos[2]], [255, 200, 120], 25, 5);
        UI.flying(pl.pid, "反動ジャンプ！", 700);
      } else {
        A.quiet("setVelocity", pl.pid, -r.e.dir[0] * F.EGUN_RECOIL, 4 - r.e.dir[1] * F.EGUN_RECOIL * 0.5, -r.e.dir[2] * F.EGUN_RECOIL);
      }
      if (r.tgt) {
        if (stun(s, r.tgt, F.STUN_EGUN_MS, pl.pid, "item")) { knock(s, r.tgt, r.e.pos, 20, 9, "item"); Fx.burst([r.q[0], r.q[1] + 1.2, r.q[2]], [255, 160, 80], 30, 6); UI.flying(pl.pid, "命中！ " + r.tgt.name + " を吹き飛ばした"); }
        else UI.flying(pl.pid, r.tgt.name + " に防がれた");
      }
    },
    // 10. 電磁シールド：飛び道具・アイテム攻撃を完全ブロック
    shield(s, pl) {
      fxOf(pl).shieldUntil = now() + F.SHIELD_MS;
      attach(pl, "HeadMesh", "Box", { width: 0.9, height: 0.06, depth: 0.9, diffuseColor: [0.5, 0.85, 1], emissiveColor: [0.3, 0.75, 1] }, [0, 0.75, 0], F.SHIELD_MS); // 頭上の光輪
      attach(pl, "TorsoNode", "Box", { width: 1.0, height: 0.08, depth: 0.7, diffuseColor: [0.5, 0.85, 1], emissiveColor: [0.3, 0.75, 1] }, [0, 0, 0], F.SHIELD_MS); // 胴のリング
      const p = posOf(pl.pid);
      if (p) Fx.ring([p[0], p[1] + 1, p[2]], [120, 200, 255], 1.4);
      UI.big(pl.pid, "🛡 電磁シールド展開（" + (F.SHIELD_MS / 1000) + " 秒）", 1400, "#88ccff");
    },
    // 11. フリーズボム：投げて着弾範囲の敵を氷漬け
    freeze(s, pl) { launchProj(s, pl, "freeze", F.THROW_SPEED, F.THROW_UP, F.THROW_GRAVITY, [0.6, 0.9, 1], 0.5, 80); },
    // 12. ロケットドライバー：次の 1 打が超飛距離＋着弾地点で爆発
    rdriver(s, pl) { fxOf(pl).rdriver = true; UI.big(pl.pid, "🚀 次のショットが超強化！", 1500, "#ffaa44"); },
    // 13. トルネードボム：着弾地点に竜巻。敵とボールをランダムな方向へ吹き飛ばす
    tornado(s, pl) { launchProj(s, pl, "tornado", F.THROW_SPEED, F.THROW_UP, F.THROW_GRAVITY, [0.8, 0.8, 0.85], 0.5, 80); },
    // 14. カップマグネット：10 秒間、カップ 3 ブロック以内の自分のボールを吸い込む
    magnet(s, pl) {
      fxOf(pl).magnetUntil = now() + F.MAGNET_MS;
      const c = s.course.cupPos();
      Fx.ring(c, [255, 80, 80], F.MAGNET_R);
      // カップの上に浮かぶ U 字磁石（赤い本体＋銀の先端）
      const U3 = [[-0.6, 3.2, 0, 0.35, 1.2, 0.35, [0.9, 0.1, 0.1]], [0.6, 3.2, 0, 0.35, 1.2, 0.35, [0.9, 0.1, 0.1]], [0, 3.95, 0, 1.55, 0.35, 0.35, [0.9, 0.1, 0.1]],
        [-0.6, 2.45, 0, 0.36, 0.3, 0.36, [0.85, 0.85, 0.9]], [0.6, 2.45, 0, 0.36, 0.3, 0.36, [0.85, 0.85, 0.9]]];
      for (const u of U3) MeshMgr.createTemp(fxTag(s), "Box", { width: u[3], height: u[4], depth: u[5], diffuseColor: u[6], emissiveColor: [u[6][0] * 0.5, u[6][1] * 0.5, u[6][2] * 0.5] },
        [c[0] + u[0], meshY(c[1] + u[1], u[4]), c[2] + u[2]], F.MAGNET_MS);
      UI.big(pl.pid, "🧲 カップマグネット ON（" + (F.MAGNET_MS / 1000) + " 秒）", 1500, "#ff8888");
    },
    // 15. バリアウォール：背後に 3×3 の壁を一時的に出す
    wall(s, pl) {
      if (!placeWall(s, pl)) { UI.flying(pl.pid, "ここには壁を置けない"); return false; }
      UI.flying(pl.pid, "背後にバリアウォール！（" + (F.WALL_MS / 1000) + " 秒）");
    },
    // 16. スワップオーブ：1 位のプレイヤーと立ち位置を入れ替える（ボールはそのまま）
    swap(s, pl) {
      const tgt = leaderOtherThan(s, pl.pid, true);
      if (!tgt || pl.holed) { UI.flying(pl.pid, "入れ替える相手がいない"); return false; }
      const r = MODES.battle.ranking(s);
      if (r.indexOf(pl.pid) < r.indexOf(tgt.pid)) { UI.flying(pl.pid, "あなたがトップです！（使用せず保持）"); return false; }
      const pr = protectedFrom(tgt, "item");
      if (pr) { UI.flying(pl.pid, tgt.name + " は" + pr + "中で入れ替えられない"); return false; }
      const a = posOf(pl.pid), b = posOf(tgt.pid);
      if (!a || !b) return false;
      Core.cancelShot(s, tgt, "スワップされた！");
      A.call("setPosition", pl.pid, b[0], b[1], b[2]); A.call("setPosition", tgt.pid, a[0], a[1], a[2]);
      for (const q of [a, b]) Fx.burst([q[0], q[1] + 1, q[2]], [190, 80, 255], 40, 5);
      UI.big(pl.pid, "🔄 " + tgt.name + " と入れ替わった！", 1500, "#cc88ff");
      UI.big(tgt.pid, "🔄 " + pl.name + " と位置を入れ替えられた！", 1500, "#cc88ff");
    },
    // 17. ゴーストマント：透明化＋全妨害無効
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
    explodeAt(s, pl.ball.pos.slice(), F.BLAST_R + 1, pl.pid, 12, F.STUN_RDRIVER_MS);
  }
  function magnet(s, pl) { return (fxOf(pl).magnetUntil || 0) > now(); }

  function hudLines(s, pl) {
    const out = [];
    const T = now();
    const f = fxOf(pl);
    const items = pl.items || [];
    for (let k = 0; k < NSLOT; k++) {
      const id = items[k];
      const uses = id && DEF[id].uses ? "（" + ((pl.itemUses && pl.itemUses[k]) || 1) + "）" : "";
      out.push([(B.ITEM_SLOTS[k] + 1) + ". ", id ? "★" + DEF[id].name.replace(/×\d+$/, "") + uses : "―", id ? "#d28cff" : "#666666"]);
    }
    const eff = [];
    const add = (until, label) => { if ((until || 0) > T) eff.push(label + Math.ceil((until - T) / 1000) + "s"); };
    add(f.cartUntil, "🚗"); add(f.coffeeUntil, "☕"); add(f.boostUntil, "⚡"); add(f.magnetUntil, "🧲"); add(f.ghostUntil, "👻"); add(f.shieldUntil, "🛡");
    add(f.freezeUntil, "❄"); add(f.stunUntil, "💫"); add(f.jamUntil, "📯");
    if (f.rdriver) eff.push("🚀次打");
    if (eff.length) out.push(["効果 ", eff.join(" "), "#aaffff"]);
    const dcd = (f.diveCdUntil || 0) - T;
    out.push(["ダイブ ", dcd > 0 ? "あと " + Math.ceil(dcd / 1000) + "s" : "OK（V）", dcd > 0 ? "#888888" : "#aaffaa"]);
    return out;
  }

  return {
    initSession, clearHole, endSession, resetAllFx, onLeave, spawnBoxes, tick, tryUse, useSlot, onSelectSlot, blocked,
    gaugeMul, modifyShot, onShot, onLand, magnet, hudLines, give, discard, draw, count, freeSlot, dive, clubHit, stun,
    protectedFrom, DEF, USE, NSLOT,
    // CPU が周りを見るための読み取り用（アイテムボックス・地雷・飛んでくる弾）
    boxes: (s) => st(s).boxes, mines: (s) => st(s).mines, projs: (s) => st(s).proj,
  };
})();
