#!/usr/bin/env node
// =====================================================================
// build.js ― src/*.js をファイル名順に連結して Bloxd.io にそのまま貼れる
//            dist_world_code.js を出力し、構文チェック + 起動チェックを行う。
//   使い方:  node build.js          （ビルド + チェック）
//            node build.js --smoke  （さらにモック API で 5 ホール自動プレイ）
// =====================================================================
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = __dirname;
const SRC = path.join(ROOT, "src");
const OUT = path.join(ROOT, "dist_world_code.js");

// src/*.js（ファイル名順）→ src/courses_battle/*.js（ファイル名順）の順に連結
const SUBDIRS = ["courses_battle"];
const files = fs.readdirSync(SRC).filter((f) => f.endsWith(".js")).sort();
for (const d of SUBDIRS) {
  const dir = path.join(SRC, d);
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".js")).sort()) files.push(d + "/" + f);
}
if (!files.length) { console.error("src/ に .js がありません"); process.exit(1); }

const pkgVersion = (() => {
  const m = fs.readFileSync(path.join(SRC, "01_config.js"), "utf8").match(/VERSION:\s*"([^"]+)"/);
  return m ? m[1] : "dev";
})();

let out = "";
out += "// =====================================================================\n";
out += "// Bloxd Golf  World Code  (version " + pkgVersion + ")\n";
out += "// 自動生成ファイル：直接編集せず src/ を編集して `node build.js` を実行してください。\n";
out += "// 使い方：Bloxd.io のワールドで F8 → World Code にこのファイルの中身を全部貼り付けて保存。\n";
out += "// files: " + files.join(", ") + "\n";
out += "// =====================================================================\n\n";
for (const f of files) {
  const code = fs.readFileSync(path.join(SRC, f), "utf8").replace(/\r\n/g, "\n");
  out += "// ----- " + f + " " + "-".repeat(Math.max(3, 60 - f.length)) + "\n";
  out += code.trimEnd() + "\n\n";
}
fs.writeFileSync(OUT, out);
const kb = (Buffer.byteLength(out) / 1024).toFixed(1);
console.log("✔ wrote " + path.relative(ROOT, OUT) + " (" + kb + " KB, " + files.length + " files)");

// ---- 1) 構文チェック ----
try {
  new vm.Script(out, { filename: "dist_world_code.js" });
  console.log("✔ syntax OK");
} catch (e) {
  console.error("✘ syntax error:\n" + e.stack);
  process.exit(1);
}

// Bloxd のエンジンに無いもの（使うと "… is not available" で起動しない）
{
  const banned = out.match(/\b(Uint8Array|Uint8ClampedArray|Int8Array|Uint16Array|Int16Array|Uint32Array|Int32Array|Float32Array|Float64Array|ArrayBuffer|DataView)\b/);
  if (banned) { console.error("✘ " + banned[1] + " is not available in the Bloxd world code engine"); process.exit(1); }
}

// ---- 2) 起動チェック（モック api 上でトップレベル実行 → コールバックが定義されるか） ----
const { createMockApi } = require("./test/mock_api.js");
const mock = createMockApi({ quiet: true });
const ctx = mock.context;
vm.createContext(ctx);
try {
  vm.runInContext(out, ctx, { filename: "dist_world_code.js" });
} catch (e) {
  console.error("✘ top-level runtime error:\n" + e.stack);
  process.exit(1);
}
const required = ["tick", "onPlayerJoin", "onPlayerLeave", "onPlayerAltAction", "onPlayerChat", "onPlayerSelectInventorySlot",
  "onPlayerPressedButton", "onPlayerReleasedButton", "onBlockStandStart"];
const missing = required.filter((n) => typeof ctx[n] !== "function");
if (missing.length) { console.error("✘ callbacks not defined: " + missing.join(", ")); process.exit(1); }
console.log("✔ callbacks defined: " + required.join(", "));

// ---- 3) 設計図チェック（全ホールがコンパイルできるか：通常 5 + バトル 6 ステージ × 5 ホール） ----
//   バトル：アイテムボックス 3〜8 個・ティーからカップまで歩いて行けるか・チェックポイントあり・動くバンパーのメッシュ数、
//           さらに CPU のショット計画 AI（CpuPlanner）で実際に 1 ホール回ってみて「クリアできる」ことを確認する
const check = vm.runInContext(`(() => {
  const r = [];
  const one = (d, arena) => {
    const g = CourseGen.compile(d);
    const c = Course(g, arena);
    const t = c.teePos(), p = c.cupPos();
    return { g, c, line: d.id + " PAR" + d.par + " " + g.W + "x" + g.L + " " + Math.round(Math.hypot(p[0]-t[0], p[2]-t[2]) * CFG.YARDS_PER_BLOCK) + "y" };
  };
  for (const d of COURSES_NORMAL) r.push(one(d, CFG.ARENAS.normal).line);
  const stages = [], errors = [];
  for (const st of BattleCourses.all()) {
    if (!CFG.THEMES[st.themeId]) throw new Error("unknown theme " + st.themeId);
    if (st.holes.length !== st.planned) errors.push("STAGE" + st.no + " has " + st.holes.length + "/" + st.planned + " holes");
    const hs = [];
    for (const d of st.holes) {
      const o = one(d, CFG.ARENAS.battle);
      const g = o.g;
      if (g.items.length < 3 || g.items.length > 8) errors.push(d.id + ": item boxes " + g.items.length + " (3-8)");
      if (!g.cps.length) errors.push(d.id + ": no checkpoints");
      if (!d.route) errors.push(d.id + ": route (safe / risky) missing");
      const cubes = o.c.updateMovers(0).length;
      if (cubes > 40) errors.push(d.id + ": too many mover cubes " + cubes);
      const sol = CpuPlanner.solve(o.c, d.par + 6);
      if (!sol.holed) errors.push(d.id + ": CPU could not hole out [" + sol.log.join(" ") + "]");
      // 人（と CPU）がティーからカップまで歩いて行けるか（橋・坂・ジャンプ台・ワープを使って）
      const gr = CpuWalk.graph(o.c), cp = o.c.cupPos(), tp = o.c.teePos();
      const wf = CpuWalk.field(o.c, CpuWalk.nodeAt(o.c, gr, cp[0], cp[2], cp[1] + 0.2), -1);
      const walk = wf.dist[CpuWalk.nodeAt(o.c, gr, tp[0], tp[2], tp[1] + 0.2)];
      if (!(walk < 1e9)) errors.push(d.id + ": no walking route from tee to cup");
      for (const c of g.cps) {
        const q = o.c.cellTopCenter(c[0], c[1]);
        if (!(wf.dist[CpuWalk.nodeAt(o.c, gr, q[0], q[2], q[1] + 0.2)] < 1e9)) errors.push(d.id + ": checkpoint " + c + " cannot reach the cup on foot");
      }
      const gim = [];
      const np = (f) => g.pads.filter(f).length;
      if (np((p) => p.v)) gim.push("jump" + np((p) => p.v));
      if (np((p) => p.boost)) gim.push("boost" + np((p) => p.boost));
      if (g.warps.length) gim.push("warp" + g.warps.length);
      if (g.s.some((v) => v === SURF.ICE)) gim.push("ice");
      if (g.obstKind.some((v) => v === OBST.BUMPER)) gim.push("bumper");
      if (g.deckH.some((v) => v !== NO_DECK)) gim.push("deck");
      if (g.s.some((v) => v === SURF.LAVA)) gim.push("lava");
      if (g.s.some((v) => v === SURF.WATER)) gim.push("water");
      if (g.s.some((v) => v === SURF.VOID)) gim.push("void");
      if (g.movers.length) gim.push("mover" + g.movers.length);
      let hmin = 99, hmax = -99;
      for (let i = 0; i < g.N; i++) if (g.s[i] !== SURF.VOID) { hmin = Math.min(hmin, g.h[i]); hmax = Math.max(hmax, g.h[i]); }
      if (hmax - hmin >= 5) gim.push("h" + hmin + ".." + hmax);
      hs.push(o.line + " walk" + Math.round(walk) + " box" + g.items.length + " cp" + g.cps.length + " [" + gim.join(",") + "] CPU " + sol.strokes + "打 「" + d.name + "」");
    }
    stages.push({ head: "STAGE" + st.no + " " + st.name + " (" + st.holes.length + "/" + st.planned + ")", hs });
  }
  return { normal: r, stages, errors };
})()`, ctx);
console.log("✔ courses(normal): " + check.normal.join(" | "));
for (const st of check.stages) {
  console.log("✔ courses(battle) " + st.head);
  for (const l of st.hs) console.log("    " + l);
}
if (check.errors.length) { console.error("✘ course check:\n  " + check.errors.join("\n  ")); process.exit(1); }

if (process.argv.includes("--smoke")) {
  const { runSmoke } = require("./test/smoke.js");
  const ok = runSmoke(out, { verbose: process.argv.includes("--verbose") });
  if (!ok) process.exit(1);
}
