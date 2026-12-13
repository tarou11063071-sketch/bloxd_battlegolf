// =====================================================================
// 05_mesh_fx.js  ―  メッシュ一元管理 / パーティクル演出 / 効果音 / タイマー
//
// メッシュ上限（物理なし 400 個）対策：
//   すべてのメッシュは MeshMgr.create(tag, ...) 経由で作り、タグ単位で必ず deleteEntity する。
//   - "ball:<playerId>"  各プレイヤーのボール
//   - "hole"             旗など、ホール中だけ存在するもの
//   ホール終了・プレイヤー退出・ゲーム終了時に destroyTag / destroyAll を呼ぶ。
// 軌跡・花火・水しぶきはパーティクル（エンティティを作らない）なので上限を消費しない。
// =====================================================================

const MeshMgr = (() => {
  const ents = {}; // eId -> { tag, type, expireAt }

  // name: 名札に出す文字（"" で非表示）
  function create(tag, type, opts, pos, name) {
    if (!A.has("attemptCreateMeshEntity")) return null;
    let id = null;
    try { id = api.attemptCreateMeshEntity(type, opts, name || "", { doPhysics: false }); }
    catch (e) { Log.err("createMesh " + type, e); id = null; }
    if (id === null || id === undefined) return null;
    ents[id] = { tag, type };
    if (pos) move(id, pos);
    return id;
  }

  function move(id, pos) {
    if (id === null || id === undefined || !ents[id]) return;
    try { api.setPosition(id, pos[0], pos[1], pos[2]); } catch (e) { Log.err("meshMove", e); }
  }

  function update(id, type, opts) {
    if (id === null || id === undefined || !ents[id]) return;
    A.quiet("updateMeshEntity", id, type, opts);
  }

  function destroy(id) {
    if (id === null || id === undefined) return;
    const known = !!ents[id];
    delete ents[id];
    if (!known) return;
    let ok = false;
    if (A.has("deleteEntity")) { try { ok = api.deleteEntity(id); } catch (e) { ok = false; } }
    if (!ok && A.has("deleteMeshEntity")) { try { api.deleteMeshEntity(id); } catch (e) { /* 既に消えている */ } }
  }

  function destroyTag(tag) {
    for (const id of Object.keys(ents)) if (ents[id] && ents[id].tag === tag) destroy(isNaN(+id) ? id : +id);
  }
  function destroyPrefix(prefix) {
    for (const id of Object.keys(ents)) if (ents[id] && ents[id].tag.indexOf(prefix) === 0) destroy(isNaN(+id) ? id : +id);
  }
  function destroyAll() {
    for (const id of Object.keys(ents)) destroy(isNaN(+id) ? id : +id);
  }
  function count() { return Object.keys(ents).length; }
  function countTag(tag) { let n = 0; for (const id in ents) if (ents[id].tag === tag) n++; return n; }

  // 寿命付きメッシュ（爆発・レーザー・氷など）：ttlMs 後に必ず deleteEntity される
  function createTemp(tag, type, opts, pos, ttlMs, name) {
    const id = create(tag, type, opts, pos, name);
    if (id !== null) ents[id].expireAt = U.nowMs() + (ttlMs || 1000);
    return id;
  }
  function setTtl(id, ttlMs) { if (id !== null && ents[id]) ents[id].expireAt = U.nowMs() + ttlMs; }
  function exists(id) { return id !== null && id !== undefined && !!ents[id]; }
  // tick ごとに期限切れを削除
  function sweep() {
    const now = U.nowMs();
    for (const id of Object.keys(ents)) {
      const e = ents[id];
      if (e && e.expireAt && e.expireAt <= now) destroy(isNaN(+id) ? id : +id);
    }
  }

  // 管理外の残骸を掃除：ワールドコードの再保存・再起動で MeshMgr の記録が消えても、
  // 前回作った旗・ボール・端末などのメッシュはワールドに残る。ゲーム用の範囲（rects）にある
  // 「プレイヤー以外 & この MeshMgr が知らない」エンティティを deleteEntity する。
  // rects: [[minX,minY,minZ],[maxX,maxY,maxZ]] の配列。戻り値 = 削除数
  function sweepOrphans(rects) {
    if (!A.has("getEntitiesInRect")) return 0;
    const players = {};
    for (const p of A.quiet("getPlayerIds") || []) players[p] = true;
    let n = 0;
    for (const r of rects) {
      const list = A.quiet("getEntitiesInRect", r[0], r[1]) || [];
      for (const id of list) {
        if (players[id] || ents[id]) continue;
        if (A.quiet("getEntityType", id) === "Player") continue;
        let ok = false;
        if (A.has("deleteEntity")) { try { ok = api.deleteEntity(id); } catch (e) { ok = false; } }
        if (!ok && A.has("deleteMeshEntity")) { try { api.deleteMeshEntity(id); } catch (e) { /* 既に消えている */ } }
        n++;
      }
    }
    if (n) Log.info("removed " + n + " orphan entities");
    return n;
  }

  return { create, createTemp, setTtl, exists, sweep, sweepOrphans, move, update, destroy, destroyTag, destroyPrefix, destroyAll, count, countTag };
})();

// ---------------------------------------------------------------------
// タイマー（tick 駆動。setTimeout が無い環境用）
// ---------------------------------------------------------------------
const Timers = (() => {
  let list = [];
  let seq = 1;
  function after(ms, fn, group) {
    const id = seq++;
    list.push({ id, at: U.nowMs() + ms, fn, group: group || "" });
    return id;
  }
  function cancelGroup(group) { list = list.filter((t) => t.group !== group); }
  function run() {
    if (!list.length) return;
    const now = U.nowMs();
    const due = [];
    const keep = [];
    for (const t of list) (t.at <= now ? due : keep).push(t);
    list = keep;
    for (const t of due) guard("timer", t.fn);
  }
  return { after, cancelGroup, run };
})();

// ---------------------------------------------------------------------
// 演出：パーティクル・効果音
// ---------------------------------------------------------------------
const Fx = (() => {
  function particles(o) {
    const opts = {
      texture: o.texture || "square_particle",
      minLifeTime: o.life0 || 0.3, maxLifeTime: o.life1 || 0.7,
      minEmitPower: o.pow0 || 1, maxEmitPower: o.pow1 || 2,
      minSize: o.size0 || 0.1, maxSize: o.size1 || 0.2,
      gravity: o.gravity || [0, -6, 0],
      velocityGradients: [{ timeFraction: 0, factor: 1, factor2: 1 }],
      colorGradients: o.colors || [{ timeFraction: 0, minColor: [255, 255, 255, 1], maxColor: [255, 255, 255, 1] }],
      blendMode: o.blend === undefined ? 1 : o.blend,
      dir1: o.dir1 || [-1, -1, -1], dir2: o.dir2 || [1, 1, 1],
      pos1: o.pos1, pos2: o.pos2 || o.pos1,
      manualEmitCount: o.count || 10,
      hideDist: o.hideDist || 160,
    };
    A.quiet("playParticleEffect", opts);
  }

  // 飛翔中の残像（白く光る粒）
  function trail(p) {
    particles({
      texture: "glint", pos1: [p[0] - 0.05, p[1] - 0.05, p[2] - 0.05], pos2: [p[0] + 0.05, p[1] + 0.05, p[2] + 0.05],
      life0: 0.45, life1: 0.7, pow0: 0, pow1: 0.15, size0: 0.16, size1: 0.24, gravity: [0, 0, 0], count: 2, blend: 0,
      colors: [
        { timeFraction: 0, minColor: [255, 255, 255, 1], maxColor: [255, 255, 230, 1] },
        { timeFraction: 1, minColor: [180, 220, 255, 0], maxColor: [255, 255, 255, 0] },
      ],
    });
  }

  function burst(p, rgb, count, power) {
    particles({
      texture: "square_particle", pos1: p, pos2: p, life0: 0.6, life1: 1.3,
      pow0: (power || 6) * 0.6, pow1: power || 6, size0: 0.18, size1: 0.32, gravity: [0, -4, 0], count: count || 40, blend: 0,
      colors: [
        { timeFraction: 0, minColor: [rgb[0], rgb[1], rgb[2], 1], maxColor: [255, 255, 255, 1] },
        { timeFraction: 1, minColor: [rgb[0], rgb[1], rgb[2], 0], maxColor: [rgb[0], rgb[1], rgb[2], 0] },
      ],
    });
  }

  const FW_COLORS = [[255, 60, 60], [255, 200, 40], [60, 200, 255], [120, 255, 120], [255, 100, 255], [255, 255, 255]];
  // 花火：カップ上空で時間差に何発か打ち上げ
  function fireworks(p, shots) {
    const n = shots || 6;
    for (let k = 0; k < n; k++) {
      Timers.after(k * 280, () => {
        const q = [p[0] + U.rand(-3, 3), p[1] + U.rand(5, 9), p[2] + U.rand(-3, 3)];
        // 打ち上げの尾
        particles({ texture: "glint", pos1: [p[0], p[1] + 0.5, p[2]], pos2: [q[0], q[1] - 1, q[2]], life0: 0.3, life1: 0.5,
          pow0: 0, pow1: 0.2, size0: 0.12, size1: 0.2, gravity: [0, 0, 0], count: 14, blend: 0 });
        burst(q, FW_COLORS[(k + U.randInt(0, 5)) % FW_COLORS.length], 55, 7);
        sound(null, CFG.SFX.cup, 0.5, U.rand(0.8, 1.3), q, 60);
      }, "fx");
    }
  }

  function splash(p) {
    particles({ texture: "bubble", pos1: [p[0] - 0.4, p[1], p[2] - 0.4], pos2: [p[0] + 0.4, p[1] + 0.3, p[2] + 0.4],
      life0: 0.4, life1: 0.9, pow0: 2, pow1: 4, size0: 0.15, size1: 0.3, gravity: [0, -9, 0], count: 30,
      dir1: [-0.6, 1, -0.6], dir2: [0.6, 2, 0.6],
      colors: [{ timeFraction: 0, minColor: [80, 140, 255, 1], maxColor: [200, 230, 255, 1] }] });
  }

  function sandPuff(p) {
    particles({ texture: "pixel_puff_6", pos1: [p[0] - 0.3, p[1], p[2] - 0.3], pos2: [p[0] + 0.3, p[1] + 0.2, p[2] + 0.3],
      life0: 0.4, life1: 0.8, pow0: 1, pow1: 2.5, size0: 0.2, size1: 0.35, gravity: [0, -5, 0], count: 18,
      dir1: [-1, 0.5, -1], dir2: [1, 1.5, 1],
      colors: [{ timeFraction: 0, minColor: [230, 210, 150, 1], maxColor: [250, 235, 180, 1] }] });
  }

  function turfPuff(p) {
    particles({ texture: "square_particle", pos1: p, pos2: p, life0: 0.25, life1: 0.5, pow0: 1, pow1: 2.5,
      size0: 0.08, size1: 0.14, gravity: [0, -9, 0], count: 8, dir1: [-1, 1, -1], dir2: [1, 2, 1],
      colors: [{ timeFraction: 0, minColor: [70, 160, 60, 1], maxColor: [140, 220, 90, 1] }] });
  }

  function niceShot(p) {
    particles({ texture: "glint", pos1: [p[0] - 0.4, p[1], p[2] - 0.4], pos2: [p[0] + 0.4, p[1] + 0.6, p[2] + 0.4],
      life0: 0.5, life1: 1.0, pow0: 2, pow1: 4, size0: 0.2, size1: 0.35, gravity: [0, -2, 0], count: 30, blend: 0,
      colors: [{ timeFraction: 0, minColor: [255, 210, 60, 1], maxColor: [255, 255, 200, 1] },
               { timeFraction: 1, minColor: [255, 210, 60, 0], maxColor: [255, 255, 200, 0] }] });
  }

  // 効果音：pid=null なら全員へ。名前が無くても静かに無視
  function sound(pid, name, vol, rate, pos, dist) {
    if (!name) return;
    const ps = pos ? { playerIdOrPos: pos, maxHearDist: dist || 40, refDistance: 6 } : undefined;
    if (pid === null || pid === undefined) A.quiet("broadcastSound", name, vol || 1, rate || 1, ps, null);
    else A.quiet("playSound", pid, name, vol || 1, rate || 1, ps);
  }

  function explosion(p, r, tag) {
    burst(p, [255, 140, 40], 70, 9);
    burst(p, [255, 230, 120], 40, 5);
    particles({ texture: "pixel_puff_6", pos1: [p[0] - 1, p[1], p[2] - 1], pos2: [p[0] + 1, p[1] + 1.5, p[2] + 1],
      life0: 0.6, life1: 1.2, pow0: 1, pow1: 3, size0: 0.6, size1: 1.1, gravity: [0, 2, 0], count: 25,
      colors: [{ timeFraction: 0, minColor: [90, 90, 90, 1], maxColor: [160, 160, 160, 1] }] });
    // 一瞬だけ光る火球メッシュ（寿命付き）
    const s = Math.max(1, (r || 4) * 0.7);
    MeshMgr.createTemp(tag || "fx", "Box", { width: s, height: s, depth: s, diffuseColor: [1, 0.5, 0.1], emissiveColor: [1, 0.45, 0.05] },
      [p[0], CFG.MESH_ORIGIN_CENTER ? p[1] + s / 2 : p[1], p[2]], 260);
    sound(null, CFG.SFX.boom, 1, U.rand(0.8, 1.1), p, 60);
  }
  function ring(p, rgb, r) {
    for (let k = 0; k < 10; k++) {
      const a = k / 10 * Math.PI * 2;
      const q = [p[0] + Math.cos(a) * r, p[1] + 0.3, p[2] + Math.sin(a) * r];
      particles({ texture: "square_particle", pos1: q, pos2: q, life0: 0.3, life1: 0.6, pow0: 0.3, pow1: 1, size0: 0.2, size1: 0.3,
        gravity: [0, 1, 0], count: 4, blend: 0, colors: [{ timeFraction: 0, minColor: [rgb[0], rgb[1], rgb[2], 1], maxColor: [255, 255, 255, 1] }] });
    }
  }
  function line(a, b, rgb, n) {
    const k = n || 8;
    for (let i = 0; i <= k; i++) {
      const t = i / k;
      const q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      particles({ texture: "glint", pos1: q, pos2: q, life0: 0.15, life1: 0.3, pow0: 0, pow1: 0.1, size0: 0.15, size1: 0.22,
        gravity: [0, 0, 0], count: 1, blend: 0, colors: [{ timeFraction: 0, minColor: [rgb[0], rgb[1], rgb[2], 1], maxColor: [255, 255, 255, 1] }] });
    }
  }
  function dot(p, rgb, life) {
    particles({ texture: "glint", pos1: p, pos2: p, life0: life || 0.4, life1: life || 0.4, pow0: 0, pow1: 0, size0: 0.25, size1: 0.25,
      gravity: [0, 0, 0], count: 1, blend: 0, colors: [{ timeFraction: 0, minColor: [rgb[0], rgb[1], rgb[2], 1], maxColor: [rgb[0], rgb[1], rgb[2], 1] }] });
  }

  return { particles, trail, burst, fireworks, splash, sandPuff, turfPuff, niceShot, sound, explosion, ring, line, dot };
})();
