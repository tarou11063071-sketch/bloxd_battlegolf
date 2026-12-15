// =====================================================================
// test/mock_api.js ― Bloxd.io の api をメモリ上で真似るモック（node でのテスト用）
// 本物と同じく「存在しないブロック名・アイテム名」は例外にする。
// 呼ばれた api 名を記録し、未実装（=実在確認していない）メソッドの使用を検出する。
// =====================================================================
"use strict";

// 公式リスト（https://github.com/Bloxdy/code-api の BLOCK_NAMES.txt / ITEM_NAMES.txt）をそのまま使う
// → ここに無い名前を使うと本物と同じく例外になる
const fs = require("fs");
const path = require("path");
function loadNames(file) {
  return fs.readFileSync(path.join(__dirname, "data", file), "utf8").split("\n")
    .filter((l) => l && !l.startsWith("#")).map((l) => l.replace(/\s*\[.*\]\s*$/, "").trim()).filter(Boolean);
}
const KNOWN_BLOCKS = new Set(["Air"].concat(loadNames("BLOCK_NAMES.txt")));
const KNOWN_ITEMS = new Set(loadNames("ITEM_NAMES.txt"));

function createMockApi(opts) {
  opts = opts || {};
  const state = {
    time: 1700000000000,
    blocks: new Map(),
    players: {},        // id -> { pos, name, slot, facing, opts:{}, items:{} }
    meshes: {},         // id -> { type, opts, pos, name }
    db: opts.db || {},  // pid -> { key: value }（シナリオ間で共有すると永続化のテストになる）
    impulses: 0,
    entitySettings: {},
    otherSettings: {},
    meshSeq: 1000,
    maxMeshes: 0,
    logs: [],
    messages: [],
    calls: {},
    loadRadius: opts.loadRadius || 160,
    setBlockCount: 0,
    created: {},        // メッシュ種別ごとの作成数（Person = CPU の NPC など）
    animations: 0, vehicles: 0, rides: 0, attachments: 0,
  };
  const key = (x, y, z) => Math.floor(x) + "," + Math.floor(y) + "," + Math.floor(z);
  const checkBlock = (name) => { if (!KNOWN_BLOCKS.has(name)) throw new Error("Invalid block name: " + name); };
  const loaded = (x, z) => {
    for (const id in state.players) {
      const p = state.players[id].pos;
      if (Math.abs(p[0] - x) <= state.loadRadius && Math.abs(p[2] - z) <= state.loadRadius) return true;
    }
    return false;
  };
  const ent = (id) => state.players[id] || state.meshes[id];

  const impl = {
    now: () => state.time,
    log: (...a) => state.logs.push(a.join(" ")),
    getPlayerIds: () => Object.keys(state.players),
    getEntityName: (id) => (state.players[id] ? state.players[id].name : ""),
    getPosition: (id) => { const e = ent(id); if (!e) throw new Error("no entity " + id); return e.pos.slice(); },
    setPosition: (id, x, y, z) => {
      if (Array.isArray(x)) { z = x[2]; y = x[1]; x = x[0]; }
      const e = ent(id); if (!e) throw new Error("no entity " + id);
      if (![x, y, z].every(Number.isFinite)) throw new Error("bad position " + [x, y, z]);
      e.pos = [x, y, z];
    },
    getBlock: (x, y, z) => {
      if (Array.isArray(x)) { z = x[2]; y = x[1]; x = x[0]; }
      if (!loaded(x, z)) return "Unloaded";
      return state.blocks.get(key(x, y, z)) || "Air";
    },
    isBlockInLoadedChunk: (x, y, z) => loaded(x, z),
    setBlock: (x, y, z, name) => {
      if (Array.isArray(x)) { name = y; z = x[2]; y = x[1]; x = x[0]; }
      checkBlock(name);
      if (![x, y, z].every(Number.isFinite)) throw new Error("bad setBlock pos");
      state.setBlockCount++;
      if (name === "Air") state.blocks.delete(key(x, y, z)); else state.blocks.set(key(x, y, z), name);
    },
    setBlockRect: (p1, p2, name) => {
      checkBlock(name);
      const vol = (Math.abs(p1[0] - p2[0]) + 1) * (Math.abs(p1[1] - p2[1]) + 1) * (Math.abs(p1[2] - p2[2]) + 1);
      if (vol > 360) throw new Error("ApiError: setBlockRect region contains " + vol + " blocks, but 360 is the max");
      for (let x = Math.min(p1[0], p2[0]); x <= Math.max(p1[0], p2[0]); x++)
        for (let y = Math.min(p1[1], p2[1]); y <= Math.max(p1[1], p2[1]); y++)
          for (let z = Math.min(p1[2], p2[2]); z <= Math.max(p1[2], p2[2]); z++) {
            state.setBlockCount++;
            if (name === "Air") state.blocks.delete(key(x, y, z)); else state.blocks.set(key(x, y, z), name);
          }
    },
    blockNameToBlockId: (name, allowInvalid) => {
      if (KNOWN_BLOCKS.has(name)) return [...KNOWN_BLOCKS].indexOf(name);
      if (allowInvalid) return null;
      throw new Error("Invalid block " + name);
    },
    getInitialItemMetadata: (name) => {
      if (KNOWN_ITEMS.has(name) || KNOWN_BLOCKS.has(name)) return { stackable: false };
      return {};
    },
    setItemSlot: (pid, idx, item, amt, attrs) => {
      if (!KNOWN_ITEMS.has(item) && !KNOWN_BLOCKS.has(item)) throw new Error("Invalid item " + item);
      state.players[pid].items[idx] = { item, attrs };
    },
    getSelectedInventorySlotI: (pid) => state.players[pid].slot,
    setSelectedInventorySlotI: (pid, i) => { state.players[pid].slot = i; },
    getPlayerFacingInfo: (pid) => {
      const p = state.players[pid];
      return { camPos: p.pos.slice(), dir: p.facing.slice(), angleDir: { theta: 0, phi: 0 }, moveHeading: 0 };
    },
    setCameraDirection: (pid, d) => {
      const l = Math.hypot(d[0], d[1], d[2]) || 1;
      state.players[pid].facing = [d[0] / l, d[1] / l, d[2] / l];
    },
    setClientOption: (pid, k, v) => { state.players[pid].opts[k] = v; },
    setClientOptions: (pid, o) => { Object.assign(state.players[pid].opts, o); },
    sendMessage: (pid, m) => state.messages.push([pid, typeof m === "string" ? m : JSON.stringify(m)]),
    broadcastMessage: (m) => state.messages.push(["*", typeof m === "string" ? m : JSON.stringify(m)]),
    queueMiddleTextUpper: (pid, t, ms) => 1,
    sendFlyingMiddleMessage: () => undefined,
    playSound: () => undefined,
    broadcastSound: () => undefined,
    playParticleEffect: (o) => {
      for (const k of ["texture", "pos1", "pos2", "colorGradients", "manualEmitCount"]) if (o[k] === undefined) throw new Error("particle missing " + k);
    },
    attemptCreateMeshEntity: (type, o, name, phys) => {
      if (Object.keys(state.meshes).length >= 400) return null;
      if (!["Box", "BloxdBlock", "Person", "ParticleEmitter", "Leaderboard"].includes(type)) throw new Error("bad mesh type");
      const id = ++state.meshSeq;
      if (type === "BloxdBlock" && !KNOWN_BLOCKS.has(o.blockName)) throw new Error("bad blockName " + o.blockName);
      state.meshes[id] = { type, opts: o, pos: [0, 0, 0], name };
      state.created[type] = (state.created[type] || 0) + 1;
      state.maxMeshes = Math.max(state.maxMeshes, Object.keys(state.meshes).length);
      return id;
    },
    // --- 人型メッシュ / アニメーション / 乗り物（API_REFERENCE.md・MESH_ENTITY_DOCS.md・VEHICLE_SETTINGS.md で確認）---
    animateEntity: (eId, anim, t0, speed) => {
      if (!ent(eId)) throw new Error("no entity " + eId);
      if (anim === null) return;
      if (typeof anim === "string") { if (anim.length < 1 || anim.length > 128) throw new Error("bad clip name"); return; }
      if (!(anim.animationDurationMs > 0)) throw new Error("animation needs animationDurationMs");
      const NODES = ["TorsoNode", "HeadMesh", "ArmRightMesh", "ArmLeftMesh", "LegLeftMesh", "LegRightMesh"];
      for (const n in anim.nodeAnimations || {}) {
        if (!NODES.includes(n)) throw new Error("bad node " + n);
        for (const k of anim.nodeAnimations[n].timeline) if (!(k.timeFraction >= 0 && k.timeFraction <= 1)) throw new Error("bad timeFraction");
      }
      state.animations++;
    },
    updateEntityNodeMeshAttachment: (eId, node, type, o, offset, rot) => {
      if (!ent(eId)) throw new Error("no entity " + eId);
      if (!["TorsoNode", "HeadMesh", "ArmRightMesh", "ArmLeftMesh", "LegLeftMesh", "LegRightMesh"].includes(node)) throw new Error("bad node " + node);
      if (type !== null && !["Box", "BloxdBlock"].includes(type)) throw new Error("bad attach type " + type);
      if (type === "BloxdBlock" && !KNOWN_BLOCKS.has(o.blockName)) throw new Error("bad blockName " + o.blockName);
      const e = ent(eId); e.attach = e.attach || {};
      if (type !== null) state.attachments++;
      if (type === null) delete e.attach[node]; else e.attach[node] = type;
    },
    setEntityRotation: (eId, x, y, z) => { if (!ent(eId)) throw new Error("no entity " + eId); if (![x, y, z].every(Number.isFinite)) throw new Error("bad rotation"); },
    setEntityHeading: (eId, h) => { if (!ent(eId)) throw new Error("no entity " + eId); if (!Number.isFinite(h)) throw new Error("bad heading"); },
    attemptSpawnVehicle: (type, x, y, z, o) => {
      const KARTS = ["Yellow Kart", "White Kart", "Red Kart", "Purple Kart", "Pink Kart", "Orange Kart", "Magenta Kart", "Lime Kart", "Light Gray Kart", "Light Blue Kart", "Green Kart", "Gray Kart", "Cyan Kart", "Brown Kart", "Blue Kart", "Black Kart", "F1 Racer", "Motorcycle"];
      if (!KARTS.includes(type)) throw new Error("bad vehicle type " + type);
      if (![x, y, z].every(Number.isFinite)) throw new Error("bad vehicle pos");
      const id = ++state.meshSeq;
      state.meshes[id] = { type: "Vehicle", opts: { type }, pos: [x, y, z], name: type, vehicle: true };
      state.vehicles++;
      return id;
    },
    setPlayerVehicle: (pid, vId, seat) => {
      if (!state.players[pid]) throw new Error("no player " + pid);
      if (!state.meshes[vId] || !state.meshes[vId].vehicle) throw new Error("not a vehicle " + vId);
      state.players[pid].vehicle = vId;
      state.rides++;
    },
    exitPlayerVehicle: (pid) => { if (state.players[pid]) delete state.players[pid].vehicle; },
    despawnVehicle: (vId) => { delete state.meshes[vId]; },
    getEntitiesInRect: (a, b) => {
      const out = [];
      const inside = (p) => p[0] >= a[0] && p[0] <= b[0] && p[1] >= a[1] && p[1] <= b[1] && p[2] >= a[2] && p[2] <= b[2];
      for (const id in state.players) if (inside(state.players[id].pos)) out.push(id);
      for (const id in state.meshes) if (inside(state.meshes[id].pos)) out.push(+id);
      return out;
    },
    getEntityType: (id) => (state.players[id] ? "Player" : state.meshes[id] ? "MeshEntity" : null),
    deleteEntity: (id) => { const had = !!state.meshes[id]; delete state.meshes[id]; return had; },
    deleteMeshEntity: (id) => { const had = !!state.meshes[id]; delete state.meshes[id]; return had; },
    updateMeshEntity: () => undefined,
    isNearInterrupt: () => false,
    setTargetedPlayerSettingForEveryone: (eId, k, v) => { (state.entitySettings[eId] = state.entitySettings[eId] || {})[k] = v; },
    setOtherEntitySetting: (pid, eId, k, v) => {
      if (!state.players[pid]) throw new Error("no player " + pid);
      if (!ent(eId)) throw new Error("no entity " + eId);
      ((state.otherSettings[pid] = state.otherSettings[pid] || {})[eId] = state.otherSettings[pid][eId] || {})[k] = v;
    },
    setOtherEntitySettingToDefault: (pid, eId, k) => { const o = state.otherSettings[pid]; if (o && o[eId]) delete o[eId][k]; },
    isPlayerCrouching: (pid) => { if (!state.players[pid]) throw new Error("no player"); return !!state.players[pid].crouch; },
    getPlayerTargetInfo: (pid) => {
      const p = state.players[pid]; if (!p) throw new Error("no player");
      if (!p.target) return { position: undefined, normal: undefined, adjacent: undefined };
      return { position: p.target.slice(), normal: [0, 1, 0], adjacent: [p.target[0], p.target[1] + 1, p.target[2]] };
    },
    applyImpulse: (eId, x, y, z) => {
      if (![x, y, z].every(Number.isFinite)) throw new Error("bad impulse");
      if (!ent(eId)) throw new Error("no entity " + eId);
      state.impulses++;
    },
    setVelocity: (eId, x, y, z) => {
      if (![x, y, z].every(Number.isFinite)) throw new Error("bad velocity");
      if (!ent(eId)) throw new Error("no entity " + eId);
    },
    setPlayerOpacity: (pid, o) => { if (!state.players[pid]) throw new Error("no player"); state.players[pid].opacity = o; },
    getPlayerDbValue: (pid, key) => { const d = state.db[pid]; return d && key in d ? d[key] : null; },
    setPlayerDbValue: (pid, key, v) => {
      if (typeof v !== "string" && typeof v !== "number") throw new Error("db value must be string|number");
      (state.db[pid] = state.db[pid] || {})[key] = v;
    },
    setDirectionArrow: () => undefined,
    clearDirectionArrow: () => undefined,
    shakePlayerCamera: () => undefined,
    setCurrency: (pid, id, info) => { state.players[pid].currency = state.players[pid].currency || {}; state.players[pid].currency[id] = info.amount; },
    getCurrencyAmount: (pid, id) => { const c = state.players[pid] && state.players[pid].currency; return c && id in c ? c[id] : null; },
    giveCurrencyAmount: (pid, id, n) => {
      const c = state.players[pid].currency; if (!c || !(id in c)) throw new Error("currency not defined");
      c[id] += n;
    },
  };

  const api = new Proxy(impl, {
    get(t, p) {
      if (typeof p === "string") state.calls[p] = (state.calls[p] || 0) + 1;
      return t[p];
    },
  });

  const context = {
    api,
    console: { log: (...a) => { state.logs.push(a.join(" ")); if (!opts.quiet) console.log(...a); } },
    Math, Date, JSON, Object, Array, String, Number, Boolean, Error, Map, Set, Infinity, NaN, isNaN, parseInt, parseFloat,

    // Bloxd のワールドコードのエンジンには型付き配列が無い（"Uint8Array is not available" で起動失敗する）→ モックでも使えなくする
    Uint8Array: undefined, Uint8ClampedArray: undefined, Int8Array: undefined, Uint16Array: undefined, Int16Array: undefined,
    Uint32Array: undefined, Int32Array: undefined, Float32Array: undefined, Float64Array: undefined, ArrayBuffer: undefined, DataView: undefined,
  };

  function addPlayer(id, name) {
    state.players[id] = { pos: [0, 80, 0], name: name || id, slot: 0, facing: [0, 0, 1], opts: {}, items: {} };
  }
  function removePlayer(id) { delete state.players[id]; }

  return { api, impl, state, context, addPlayer, removePlayer };
}

module.exports = { createMockApi, KNOWN_BLOCKS, KNOWN_ITEMS };
