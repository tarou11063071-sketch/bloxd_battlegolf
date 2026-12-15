// =====================================================================
// 11c_cleanup.js  ―  使わなくなった場所（旧モードのコース・待機部屋・景色）を Air にして片付ける
//   CFG.CLEANUP.BOXES を列ごとに setBlockRect で消す。tick ごとに少しずつ（実行時間の上限対策）。
//   全部終わったら CFG.CLEANUP.MARK に目印を置き、以後の起動では何もしない。
// =====================================================================

const Cleanup = (() => {
  let state = "idle"; // idle → check → run → done
  let bi = 0, x = 0, z = 0, startedAt = 0;
  const AIR = "Air";

  function markBlock() { return Blocks.get("goldTrim"); }
  function start() {
    const C = CFG.CLEANUP;
    if (!C || !C.ON || !C.BOXES.length) { state = "done"; return; }
    const m = A.quiet("getBlock", C.MARK[0], C.MARK[1], C.MARK[2]);
    if (m === "Unloaded" || m === undefined || m === null) {
      // 目印のチャンクが読めない → しばらく待ってから（読めなければ）片付けを始める
      if (!startedAt) startedAt = U.nowMs();
      if (U.nowMs() - startedAt < 8000) return;
    } else if (m === markBlock()) { state = "done"; return; }
    state = "run"; bi = 0; x = C.BOXES[0][0]; z = C.BOXES[0][2];
    Log.info("cleanup: removing old courses / rooms");
  }

  // 1 tick 分：箱の列を z → x の順に Air にする（x 方向に何列かまとめて 1 回の setBlockRect）
  function step() {
    const C = CFG.CLEANUP;
    const tEnd = Date.now() + C.MS_PER_TICK;
    let n = 0;
    while (n < C.RECTS_PER_TICK) {
      if (bi >= C.BOXES.length) { finish(); return; }
      if (Date.now() > tEnd || (A.has("isNearInterrupt") && api.isNearInterrupt())) return;
      const b = C.BOXES[bi];
      const h = b[4] - b[1] + 1;
      const MAX = CFG.RECT_MAX || 360;
      const w = Math.max(1, Math.floor(MAX / h));
      const x2 = Math.min(b[3], x + w - 1);
      if (h <= MAX) api.setBlockRect([x, b[1], z], [x2, b[4], z], AIR);
      else for (let y = b[1]; y <= b[4]; y += MAX) api.setBlockRect([x, y, z], [x, Math.min(b[4], y + MAX - 1), z], AIR);
      n++;
      x = x2 + 1;
      if (x > b[3]) { x = b[0]; z++; }
      if (z > b[5]) { bi++; if (bi < C.BOXES.length) { x = C.BOXES[bi][0]; z = C.BOXES[bi][2]; } }
    }
  }
  function finish() {
    const C = CFG.CLEANUP;
    A.quiet("setBlock", C.MARK[0], C.MARK[1], C.MARK[2], markBlock());
    state = "done";
    Log.info("cleanup: done");
  }

  function tick() {
    if (state === "done") return;
    if (state === "idle" || state === "check") { state = "check"; start(); return; }
    step();
  }
  function rects() {
    const C = CFG.CLEANUP;
    if (!C || !C.ON) return [];
    return C.BOXES.map((b) => [[b[0], b[1], b[2]], [b[3], b[4], b[5]]]);
  }
  return { tick, rects, done: () => state === "done" };
})();
