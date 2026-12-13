// =====================================================================
// 00_util.js  ―  共通ユーティリティ / 安全な API 呼び出し / ログ
// Bloxd.io World Code は 1 つのスクリプトとして連結されて実行される。
// どの callback でも例外を外に漏らさないことが最重要（1回の例外で全体が止まるため）。
// =====================================================================

const U = (() => {
  const nowMs = () => {
    try { if (typeof api !== "undefined" && api.now) return api.now(); } catch (e) { /* ignore */ }
    return Date.now();
  };
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const hyp2 = (x, z) => Math.sqrt(x * x + z * z);
  const rand = (a, b) => a + Math.random() * (b - a);
  const randInt = (a, b) => Math.floor(rand(a, b + 1));
  // おおよそ正規分布（-1..1 付近に集中）
  const randn = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;
  const round1 = (v) => Math.round(v * 10) / 10;
  const yards = (blocks) => Math.max(0, Math.round(blocks * CFG.YARDS_PER_BLOCK));
  const pad = (s, n) => { s = String(s); while (s.length < n) s = " " + s; return s; };
  const toPar = (n) => (n === 0 ? "E" : n > 0 ? "+" + n : String(n));
  const shuffle = (arr) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  };
  return { nowMs, clamp, lerp, hyp2, rand, randInt, randn, round1, yards, pad, toPar, shuffle };
})();

const Log = (() => {
  const last = {};
  // 同じラベルのエラーは 5 秒に 1 回だけ出す（チャットが埋まらないように）
  function err(label, e) {
    const t = U.nowMs();
    if (last[label] && t - last[label] < 5000) return;
    last[label] = t;
    const msg = "[Golf] " + label + ": " + (e && e.stack ? String(e.stack).split("\n").slice(0, 3).join(" | ") : String(e));
    try { console.log(msg); } catch (x) { /* ignore */ }
  }
  function info(msg) {
    try { console.log("[Golf] " + msg); } catch (x) { /* ignore */ }
  }
  return { err, info };
})();

// ---------------------------------------------------------------------
// 仮想プレイヤー（CPU ライバル）。id は "cpu:" で始まる文字列。
// A.call / A.quiet の第 1 引数が仮想プレイヤーなら api を呼ばずに handler（Cpu モジュール）へ回す
// → ゲームロジック側はプレイヤーと CPU を区別せずに getPosition / applyImpulse などを呼べる
// ---------------------------------------------------------------------
const Virt = (() => {
  const ents = {};
  let handler = null;
  function has(id) { return typeof id === "string" && id.indexOf("cpu:") === 0 && !!ents[id]; }
  function add(id) { ents[id] = true; }
  function remove(id) { delete ents[id]; }
  function setHandler(fn) { handler = fn; }
  function handle(name, args) { return handler ? handler(name, args) : undefined; }
  return { has, add, remove, setHandler, handle };
})();

// api.xxx を「存在すれば・例外を握りつぶして」呼ぶ
const A = (() => {
  function has(name) {
    try { return typeof api !== "undefined" && typeof api[name] === "function"; } catch (e) { return false; }
  }
  function call(name, ...args) {
    if (Virt.has(args[0])) { try { return Virt.handle(name, args); } catch (e) { Log.err("virt." + name, e); return undefined; } }
    if (!has(name)) return undefined;
    try { return api[name](...args); } catch (e) { Log.err("api." + name, e); return undefined; }
  }
  // 失敗を静かに無視する版（効果音など、無くても困らないもの）
  function quiet(name, ...args) {
    if (Virt.has(args[0])) { try { return Virt.handle(name, args); } catch (e) { return undefined; } }
    if (!has(name)) return undefined;
    try { return api[name](...args); } catch (e) { return undefined; }
  }
  return { has, call, quiet };
})();

// 例外を外に出さずに関数を実行
function guard(label, fn) {
  try { return fn(); } catch (e) { Log.err(label, e); return undefined; }
}

// ---------------------------------------------------------------------
// ブロック名リゾルバ：CFG.BLOCKS の候補から、このワールドで実在するものを選ぶ
// ---------------------------------------------------------------------
const Blocks = (() => {
  const resolved = {};
  function valid(name) {
    if (!A.has("blockNameToBlockId")) return true; // 検証手段がなければ候補先頭を信じる
    try { return api.blockNameToBlockId(name, true) !== null && api.blockNameToBlockId(name, true) !== undefined; }
    catch (e) { return false; }
  }
  function pick(key, avoid) {
    const list = CFG.BLOCKS[key] || ["Dirt"];
    let fallback = null;
    for (const n of list) {
      if (!valid(n)) continue;
      if (fallback === null) fallback = n;
      if (!avoid || avoid.indexOf(n) < 0) return n;
    }
    return fallback || "Dirt";
  }
  function resolveAll() {
    for (const key in CFG.BLOCKS) resolved[key] = pick(key);
    // 見た目の区別：グリーン≠フェアウェイ、ラフ≠両者 になるよう候補をずらす
    resolved.green = pick("green", [resolved.fairway]);
    resolved.rough = pick("rough", [resolved.fairway, resolved.green]);
    resolved.ob = pick("ob", [resolved.fairway, resolved.green]);
    Log.info("blocks: " + JSON.stringify(resolved));
  }
  function get(key) {
    if (!resolved[key]) resolved[key] = pick(key);
    return resolved[key];
  }
  function isValidName(name) { return valid(name); }
  // テーマ別のブロック：CFG.THEMES[theme].blocks[key] があればそちらの候補から選ぶ
  const themeCache = {};
  function theme(themeId, key) {
    const t = CFG.THEMES && CFG.THEMES[themeId];
    if (!t || !t.blocks || !t.blocks[key]) return get(key);
    const ck = themeId + ":" + key;
    if (!themeCache[ck]) {
      let found = null;
      for (const n of t.blocks[key]) if (valid(n)) { found = n; break; }
      themeCache[ck] = found || get(key);
    }
    return themeCache[ck];
  }
  return { resolveAll, get, theme, isValidName };
})();

// ---------------------------------------------------------------------
// アイテム名の検証（実在しないアイテムを渡すと例外になるため）
// ---------------------------------------------------------------------
const Items = (() => {
  const cache = {};
  function valid(name) {
    if (name in cache) return cache[name];
    let ok = true;
    if (A.has("getInitialItemMetadata")) {
      try {
        const m = api.getInitialItemMetadata(name);
        ok = !!m && typeof m === "object" && Object.keys(m).length > 0;
      } catch (e) { ok = false; }
    }
    cache[name] = ok;
    return ok;
  }
  function pick(list) {
    for (const n of list) if (valid(n)) return n;
    return list[list.length - 1];
  }
  return { valid, pick };
})();

// ---------------------------------------------------------------------
// プレイヤー DB（永続保存）：スコアアタックのベスト記録など
// ---------------------------------------------------------------------
const Db = (() => {
  function get(pid, key) {
    const v = A.quiet("getPlayerDbValue", pid, key);
    return v === undefined ? null : v;
  }
  function getNum(pid, key) {
    const v = get(pid, key);
    const n = typeof v === "number" ? v : v === null ? NaN : parseFloat(v);
    return isFinite(n) ? n : null;
  }
  function set(pid, key, value) { A.call("setPlayerDbValue", pid, key, value); }
  return { get, getNum, set };
})();
