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

// ---- 3) 設計図チェック（全ホールがコンパイルできるか：通常 5 + バトル全ステージ） ----
const check = vm.runInContext(`(() => {
  const r = [];
  const one = (d, arena) => {
    const g = CourseGen.compile(d);
    const c = Course(g, arena);
    const t = c.teePos(), p = c.cupPos();
    let items = 0;
    if (g.items) items = g.items.length;
    return d.id + " PAR" + d.par + " " + g.W + "x" + g.L + " " + Math.round(Math.hypot(p[0]-t[0], p[2]-t[2]) * CFG.YARDS_PER_BLOCK) + "y" + (items ? " box" + items : "");
  };
  for (const d of COURSES_NORMAL) r.push(one(d, CFG.ARENAS.normal));
  const stages = [];
  for (const st of BattleCourses.all()) {
    if (!CFG.THEMES[st.themeId]) throw new Error("unknown theme " + st.themeId);
    const hs = st.holes.map((d) => one(d, CFG.ARENAS.battle));
    stages.push("STAGE" + st.no + " " + st.theme + " (" + st.holes.length + "/" + st.planned + "): " + hs.join(", "));
  }
  return { normal: r, stages };
})()`, ctx);
console.log("✔ courses(normal): " + check.normal.join(" | "));
for (const l of check.stages) console.log("✔ courses(battle) " + l);

if (process.argv.includes("--smoke")) {
  const { runSmoke } = require("./test/smoke.js");
  const ok = runSmoke(out, { verbose: process.argv.includes("--verbose") });
  if (!ok) process.exit(1);
}
