// =====================================================================
// 10b_cpu.js  ―  CPU ライバル（バトルゴルフを 1 人で始めた時に参戦）とショット計画 AI
//
//  CpuPlanner（純粋な計算。api を呼ばない）
//    ・コースの「カップまでの道のり距離」マップ（壁を回り込む最短距離）を作り、
//      方向 × クラブ × パワーの候補を BallPhysics.predict で試して一番カップに近づく（池・OB を避ける）ショットを選ぶ
//    ・ジャンプ台・バンパー・橋もすべて物理で予測するので、ギミックを使ったルートも自然に見つける
//    ・build.js はこれで全 30 ホールを自動で回り「クリア可能か」を検査する
//
//  CpuWalk（純粋な計算）
//    ・人が歩ける場所のグラフ（地面の層＋橋・上層の層。1 段までは跳び上がれる・飛び降りは自由）を作り、
//      目的地からの歩行距離マップで道を探す。ジャンプ台（飛ぶ先は CPU の体の物理で予測）・ワープも道として使う
//
//  Cpu（仮想プレイヤー "cpu:N"）
//    ・Virt（00_util.js）経由で getPosition / applyImpulse / setClientOptions などを受け取るので、
//      アイテム・スタン・ノックバックなどのゲームロジックは人間と同じコードがそのまま効く
//    ・見た目は人型 NPC（名札に名前と強さ）。キャラクターごとに性格（足の速さ・正確さ・アイテム好き・乱暴さ・ひとこと）がある
//    ・橋や坂を通って走り、段差は跳び、奈落には落ちる。近くのアイテムボックスに寄り道し、地雷はしゃがんで解除、
//      飛んでくる弾はダイブで避ける。ボールの横に回り込んで構え→テークバック→スイング。打った球を目で追う
// =====================================================================

const CpuPlanner = (() => {
  // ---- カップまでの道のり距離（ダイクストラ。壁・木・バンパーは通れない、奈落・池は少し割高で通れる＝ボールは飛び越えられる）----
  function field(course) {
    if (course._field) return course._field;
    const g = course.grid, W = g.W, L = g.L, N = W * L;
    const dist = new Array(N).fill(1e9);
    const blocked = (i) => {
      const k = g.obstKind[i];
      return (k === OBST.WALL || k === OBST.TRUNK || k === OBST.BUMPER) && g.deckH[i] === NO_DECK && g.obstTop[i] - (CFG.BASE_Y + g.h[i]) >= 2;
    };
    // 上り段差（ボールが転がって登れない崖）は割高：カップ側が 2 段以上高いと「飛ばして乗せる」必要がある
    const H = (i) => (g.deckH[i] !== NO_DECK ? g.deckH[i] : g.h[i]);
    const climbCost = (from, to) => { const c = H(to) - H(from); return c >= 2 ? c * 2.5 : 0; };
    const costMul = (i) => ((g.s[i] === SURF.VOID && g.deckH[i] === NO_DECK) || isHazard(g.s[i]) ? 1.25 : g.s[i] === SURF.OB ? 1.6 : 1);
    // 二分ヒープ
    const heap = [];
    const push = (d, i) => {
      heap.push([d, i]);
      let c = heap.length - 1;
      while (c > 0) { const p = (c - 1) >> 1; if (heap[p][0] <= heap[c][0]) break; const t = heap[p]; heap[p] = heap[c]; heap[c] = t; c = p; }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let c = 0;
        for (;;) {
          const l = c * 2 + 1, r = l + 1;
          let m = c;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === c) break;
          const t = heap[m]; heap[m] = heap[c]; heap[c] = t; c = m;
        }
      }
      return top;
    };
    // ワープ：出口セル → 入口セル（逆向きにたどる）
    const warpRev = {};
    for (const w of g.warps || []) {
      const e = w.to[1] * W + w.to[0];
      (warpRev[e] = warpRev[e] || []).push(...w.cells);
    }
    const ci = g.cup[1] * W + g.cup[0];
    dist[ci] = 0; push(0, ci);
    const NB = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];
    while (heap.length) {
      const [d, i] = pop();
      if (d > dist[i]) continue;
      const x = i % W, z = (i / W) | 0;
      const wr = warpRev[i];
      if (wr) for (const j of wr) { const nd = d + 2; if (nd < dist[j]) { dist[j] = nd; push(nd, j); } }
      for (const nb of NB) {
        const xx = x + nb[0], zz = z + nb[1];
        if (xx < 0 || zz < 0 || xx >= W || zz >= L) continue;
        const j = zz * W + xx;
        if (blocked(j)) continue;
        const nd = d + nb[2] * costMul(j) + climbCost(j, i);
        if (nd < dist[j]) { dist[j] = nd; push(nd, j); }
      }
    }
    course._field = dist;
    return dist;
  }

  function lieOf(course, pos) {
    const i = course.idx(pos[0], pos[2]);
    if (i < 0) return SURF.ROUGH;
    const lv = course.level(i, pos[1] - CFG.PHYS.BALL_R);
    return lv.surf || SURF.ROUGH;
  }
  function lieMul(course, lie, club) {
    const l = course.surfDef(lie).lie;
    return club.putter ? 1 : club.id === "wedge" ? l.wedgePower : l.power;
  }

  // 予測結果の点数（小さいほど良い）
  function score(course, pred, fromPos) {
    if (pred.end === "cup") return -1000;
    if (pred.end === "water" || pred.end === "ob") return 1e6;
    const f = field(course);
    const i = course.idx(pred.rest[0], pred.rest[2]);
    if (i < 0) return 1e6;
    let d = f[i];
    const cup = course.cupPos();
    // 道のり距離 + 直線距離（同じ道のりなら近い方）+ ライの悪さ
    d += 0.15 * U.hyp2(pred.rest[0] - cup[0], pred.rest[2] - cup[2]);
    const lie = course.level(i, pred.rest[1] - CFG.PHYS.BALL_R).surf;
    if (lie === SURF.BUNKER) d += 5;
    else if (lie === SURF.ROUGH) d += 1.5;
    if (Math.abs(pred.rest[1] - cup[1]) > 3) d += 2;
    return d;
  }

  // 下り方向（道のり距離が一番減る向き）
  function flowDirs(course, pos) {
    const f = field(course);
    const out = [];
    for (const r of [5, 12, 24]) {
      let best = 1e12, bd = null;
      for (let k = 0; k < 32; k++) {
        const a = k / 32 * Math.PI * 2;
        const i = course.idx(pos[0] + Math.cos(a) * r, pos[2] + Math.sin(a) * r);
        if (i < 0) continue;
        if (f[i] < best) { best = f[i]; bd = [Math.cos(a), Math.sin(a)]; }
      }
      if (bd) out.push(bd);
    }
    return out;
  }

  // 計画ジョブ（数 tick に分けて評価できる）
  function start(course, pos, wind, opts) {
    opts = opts || {};
    const cup = course.cupPos();
    const dx = cup[0] - pos[0], dz = cup[2] - pos[2];
    const dl = Math.hypot(dx, dz) || 1;
    const bases = [[dx / dl, dz / dl]].concat(flowDirs(course, pos));
    const dirs = [];
    const addDir = (d) => { for (const e of dirs) if (e[0] * d[0] + e[1] * d[1] > 0.9994) return; dirs.push(d); };
    const offs = [0, 6, -6, 14, -14, 26, -26, 42, -42, 65, -65, 95, -95];
    for (const b of bases) for (const o of offs) addDir(Core.rotate(b, o));
    const lie = lieOf(course, pos);
    let clubs;
    const putterClub = CFG.CLUBS.find((c) => c.putter);
    if (lie === SURF.GREEN && dl < 30) clubs = [putterClub];
    else {
      clubs = CFG.CLUBS.filter((c) => !c.putter);
      if (dl < 22 && lie !== SURF.BUNKER) clubs.push(putterClub);
    }
    const powers = (c) => (c.putter ? [0.12, 0.22, 0.34, 0.48, 0.62, 0.8, 1] : [0.3, 0.45, 0.6, 0.75, 0.88, 1]);
    // 弾道：0 標準 / 1 高弾道（ウェッジ・アイアン：崖の上・池越え）/ 2 低弾道（アイアン：トンネル・強風）
    const trajs = (c) => (c.putter ? [0] : c.id === "wedge" ? [0, 1] : c.id === "driver" ? [0] : [0, 1, 2]);
    const cands = [];
    for (const c of clubs) for (const t of trajs(c)) for (const d of dirs) for (const p of powers(c)) cands.push({ club: c, dir: d, power: p, traj: t });
    return { course, pos: pos.slice(), wind, lie, cands, k: 0, best: null, bestScore: 1e12, top: [], refined: false, done: false, caution: opts.caution || 0 };
  }

  function predictOf(job, c, dirOff, powMul) {
    const o = BallPhysics.withTraj(BallPhysics.shotOpts(c.club, U.clamp(c.power * (powMul || 1), 0.02, 1), lieMul(job.course, job.lie, c.club), 0), CFG.TRAJ[c.traj || 0]);
    return BallPhysics.predict(job.pos, dirOff ? Core.rotate(c.dir, dirOff) : c.dir, o, job.course, job.wind);
  }
  function evalOne(job, c) {
    const pred = predictOf(job, c);
    const sc = score(job.course, pred, job.pos) + (c.power > 0.97 ? 0.5 : 0);
    if (sc < job.bestScore) { job.bestScore = sc; job.best = Object.assign({ pred }, c); }
    // 上位候補を残しておく（あとで「少しずれても大丈夫か」を確かめる）
    if (sc < 1e5) {
      const top = job.top;
      const n = 8 + 8 * Math.min(3, job.caution);
      if (top.length < n || sc < top[top.length - 1].sc) {
        top.push(Object.assign({ pred, sc }, c));
        top.sort((a, b) => a.sc - b.sc);
        if (top.length > n) top.pop();
      }
    }
  }
  // 方向 ±3° / パワー ±6% でずれた時に池・OB に入るならその分だけ減点（実際の CPU・人はブレるので）
  const RISK = [[-3.5, 1], [3.5, 1], [0, 0.93], [0, 1.07]];
  //   caution（同じ所から池・OB に入った回数）が増えるほどブレ幅を広く・罰を重く見る → 刻んで安全に
  function robust(job) {
    let best = null, bs = 1e12;
    const cw = 1 + Math.min(3, job.caution) * 0.7, cp = 14 * (1 + Math.min(3, job.caution));
    for (const c of job.top) {
      let pen = 0, cup = c.pred.end === "cup";
      for (const r of RISK) {
        const p = predictOf(job, c, r[0] * cw, 1 + (r[1] - 1) * cw);
        if (p.end === "water" || p.end === "ob") pen += cp;
        else if (cup && p.end !== "cup") pen += 3;
      }
      const sc = (cup ? Math.max(c.sc, -40) : c.sc) + pen;
      if (sc < bs) { bs = sc; best = c; }
    }
    return best;
  }

  // budget 個だけ評価を進める。終わったら true
  function step(job, budget) {
    if (job.done) return true;
    let n = 0;
    while (job.k < job.cands.length && n < budget) { evalOne(job, job.cands[job.k++]); n++; }
    if (job.k < job.cands.length) return false;
    if (!job.refined && job.best) {
      // 一番良かった候補の周りを細かく探す
      job.refined = true;
      const b = job.best;
      for (const da of [-3, 3, -1.5, 1.5]) job.cands.push({ club: b.club, dir: Core.rotate(b.dir, da), power: b.power, traj: b.traj });
      for (const dp of [-0.07, 0.07, -0.035, 0.035]) job.cands.push({ club: b.club, dir: b.dir, power: U.clamp(b.power + dp, 0.05, 1), traj: b.traj });
      return false;
    }
    if (job.top.length) { const r = robust(job); if (r) job.best = r; }
    job.done = true;
    return true;
  }

  // 同期で最後まで（build のクリア検査用）
  function plan(course, pos, wind) {
    const job = start(course, pos, wind);
    while (!step(job, 1e9));
    return job.best;
  }

  // ホールを CPU が回ってみる（風なし）。戻り値 { strokes, holed, log }
  function solve(course, maxStrokes) {
    const tee = course.teePos();
    let pos = [tee[0], tee[1] + CFG.PHYS.BALL_R, tee[2]];
    let strokes = 0;
    const log = [];
    while (strokes < maxStrokes) {
      const b = plan(course, pos, [0, 0]);
      if (!b) break;
      strokes++;
      const ball = BallPhysics.create(pos);
      BallPhysics.launch(ball, b.dir, BallPhysics.withTraj(BallPhysics.shotOpts(b.club, b.power, lieMul(course, lieOf(course, pos), b.club), 0), CFG.TRAJ[b.traj || 0]));
      let end = "stop";
      for (let i = 0; i < 800 && ball.moving; i++) {
        for (const e of BallPhysics.advance(ball, course, [0, 0], 50)) if (end === "stop" && (e.type === "water" || e.type === "ob" || e.type === "cup")) { end = e.type; ball.moving = false; }
      }
      log.push(b.club.id[0] + Math.round(b.power * 100) + ["", "^", "_"][b.traj || 0] + (end !== "stop" ? ":" + end : ""));
      if (end === "cup") return { strokes, holed: true, log };
      if (end === "water" || end === "ob") { strokes++; continue; }
      pos = ball.pos.slice();
    }
    return { strokes, holed: false, log };
  }

  return { field, start, step, plan, solve, lieMul, lieOf };
})();

// ---------------------------------------------------------------------
// CpuWalk：CPU の歩行マップ（純粋な計算）
//   ノード = セル × 層（0 = 地面 / 1 = 橋・上層の上）。H = 立つ高さ（絶対 y、NaN = 立てない）
//   1 段（CLIMB）までは跳び上がれる・飛び降りは自由・水は泳ぐ（割高）・溶岩と奈落は通れない
//   ジャンプ台（CPU の体の物理で着地点を予測）とワープは「特別な道」として逆向きに登録する
// ---------------------------------------------------------------------
const CpuWalk = (() => {
  const CLIMB = 1.05;
  const NB = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];
  const grav = () => CFG.BATTLE.CPU_GRAVITY;

  // 足元の床（y は今の足の高さ。少し上までは「登れる床」として返す）
  function floorAt(course, x, z, y) {
    const i = course.idx(x, z);
    if (i < 0) return { floor: -1e9, surf: SURF.VOID, deck: false, i: -1, kind: 0 };
    const lv = course.level(i, y + 0.6);
    if (lv.solid) return { floor: course.deckTop(i), surf: lv.surf, deck: true, i, kind: 0 };
    return { floor: lv.floor < -9000 ? -1e9 : lv.floor, surf: lv.surf, deck: lv.deck, i, kind: lv.kind };
  }

  // 空中の 1 ステップ（CPU 本体とジャンプ台の着地予測で共通）。着地したら true
  function airStep(course, pos, vel, dt) {
    vel[1] -= grav() * dt;
    const k = 1 - 0.6 * dt;
    vel[0] *= k; vel[2] *= k;
    let nx = pos[0] + vel[0] * dt, nz = pos[2] + vel[2] * dt;
    const ny = pos[1] + vel[1] * dt;
    let f = floorAt(course, nx, nz, pos[1]);
    if (f.floor > pos[1] + 0.05 && f.floor > ny) {
      // 横から壁にぶつかった：水平方向は止まる
      nx = pos[0]; nz = pos[2]; vel[0] *= -0.15; vel[2] *= -0.15;
      f = floorAt(course, nx, nz, pos[1]);
    }
    pos[0] = nx; pos[2] = nz;
    if (ny <= f.floor && vel[1] <= 0) { pos[1] = f.floor; vel[0] = vel[1] = vel[2] = 0; return true; }
    pos[1] = ny;
    return false;
  }
  // ジャンプ台・ノックバックの着地点（null = 奈落）
  function landing(course, p, v) {
    const pos = p.slice(), vel = v.slice();
    for (let t = 0; t < 120; t++) {
      if (airStep(course, pos, vel, 0.05)) return pos;
      if (pos[1] < CFG.BASE_Y + CFG.H_MIN - 2) return null;
    }
    return null;
  }

  function graph(course) {
    if (course._walkG) return course._walkG;
    const g = course.grid, W = g.W, L = g.L, N = W * L;
    const H = new Float32Array(2 * N).fill(NaN);
    const cost = new Float32Array(2 * N).fill(1);
    for (let i = 0; i < N; i++) {
      const sc = g.s[i];
      const hasDeck = g.deckH[i] !== NO_DECK;
      if (sc !== SURF.VOID && sc !== SURF.LAVA) {
        const top = course.top(i), ot = g.obstTop[i];
        let h = top, ok = true;
        if (ot > -9999 && ot > top) { if (g.obstKind[i] === OBST.BUMPER || ot - top > 1.01) ok = false; else h = ot; }
        if (hasDeck && course.deckBottom(i) - h < 1.9) ok = false;
        if (ok) { H[i] = h; cost[i] = sc === SURF.WATER ? 3.5 : sc === SURF.BUNKER ? 1.3 : sc === SURF.OB ? 1.4 : 1; }
      }
      if (hasDeck) H[N + i] = course.deckTop(i);
    }
    const self = { W, L, N, H, cost, rev: {} };
    const addRev = (from, to, c) => { if (from < 0 || to < 0 || from === to) return; (self.rev[to] = self.rev[to] || []).push([from, c]); };
    // ジャンプ台：飛ぶ先を予測
    const G2 = CFG.GIMMICK;
    for (let i = 0; i < N; i++) {
      if (g.s[i] !== SURF.JUMP || isNaN(H[i])) continue;
      const pd = course.pad(i);
      if (!pd || !pd.v) continue;
      const v = pd.keep ? [0, pd.v[1], 0] : pd.v;
      const c = course.cellCenter(i % W, Math.floor(i / W));
      const land = landing(course, [c[0], H[i], c[2]], [v[0] * G2.PLAYER_PAD_H, v[1] * G2.PLAYER_PAD_V, v[2] * G2.PLAYER_PAD_H]);
      if (land) addRev(i, nodeAt(course, self, land[0], land[2], land[1] + 0.2), 3);
    }
    // ワープ
    for (const w of g.warps || []) {
      const ex = course.cellTopCenter(w.to[0], w.to[1]);
      const to = nodeAt(course, self, ex[0], ex[2], ex[1] + 0.2);
      for (const i of w.cells) if (!isNaN(H[i])) addRev(i, to, 2);
    }
    course._walkG = self;
    return self;
  }

  // 位置 → ノード（足の高さ y に一番合う層）
  function nodeAt(course, gr, x, z, y) {
    const i = course.idx(x, z);
    if (i < 0) return -1;
    const a = gr.H[i], b = gr.H[gr.N + i];
    const okA = !isNaN(a), okB = !isNaN(b);
    if (okA && okB) {
      const ua = a <= y + 0.7, ub = b <= y + 0.7;
      if (ua && ub) return b >= a ? gr.N + i : i;
      if (ua) return i;
      if (ub) return gr.N + i;
      return Math.abs(a - y) < Math.abs(b - y) ? i : gr.N + i;
    }
    if (okA) return i;
    if (okB) return gr.N + i;
    return -1;
  }

  // 隣のノードへ歩いて行けるか（a → b）
  function canStep(gr, a, b) {
    const ha = gr.H[a], hb = gr.H[b];
    return !isNaN(ha) && !isNaN(hb) && hb - ha <= CLIMB;
  }
  function cellOk(gr, i, h) {
    const a = gr.H[i], b = gr.H[gr.N + i];
    return (!isNaN(a) && Math.abs(a - h) <= CLIMB) || (!isNaN(b) && Math.abs(b - h) <= CLIMB);
  }

  // 目的地 target からの歩行距離（逆向きダイクストラ）。from に届いたら少し先で打ち切る
  function field(course, target, from) {
    const gr = graph(course);
    const W = gr.W, L = gr.L, N = gr.N;
    const dist = new Float64Array(2 * N).fill(1e9);
    const heap = [];
    const push = (d, i) => {
      heap.push([d, i]);
      let c = heap.length - 1;
      while (c > 0) { const p = (c - 1) >> 1; if (heap[p][0] <= heap[c][0]) break; const t = heap[p]; heap[p] = heap[c]; heap[c] = t; c = p; }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        let c = 0;
        for (;;) {
          const l = c * 2 + 1, r = l + 1;
          let m = c;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === c) break;
          const t = heap[m]; heap[m] = heap[c]; heap[c] = t; c = m;
        }
      }
      return top;
    };
    if (target < 0) return { dist, target, complete: true };
    dist[target] = 0; push(0, target);
    let stopAt = 1e9, complete = true;
    while (heap.length) {
      const [d, b] = pop();
      if (d > dist[b]) continue;
      if (d > stopAt) { complete = false; break; }
      if (b === from) stopAt = d + 40;
      const j = b % N, lb = b >= N ? 1 : 0;
      const x = j % W, z = (j / W) | 0;
      const hb = gr.H[b];
      for (const nb of NB) {
        const xx = x + nb[0], zz = z + nb[1];
        if (xx < 0 || zz < 0 || xx >= W || zz >= L) continue;
        const i = zz * W + xx;
        if (nb[2] > 1 && !cellOk(gr, z * W + xx, hb) && !cellOk(gr, zz * W + x, hb)) continue; // 斜めは片側が通れる時だけ
        for (let la = 0; la < 2; la++) {
          const a = la * N + i;
          if (!canStep(gr, a, b)) continue;
          const nd = d + nb[2] * gr.cost[b] + (hb - gr.H[a] > 0.3 ? 0.6 : 0) + (la !== lb ? 0.2 : 0);
          if (nd < dist[a]) { dist[a] = nd; push(nd, a); }
        }
      }
      const rv = gr.rev[b];
      if (rv) for (const e of rv) { const nd = d + e[1]; if (nd < dist[e[0]]) { dist[e[0]] = nd; push(nd, e[0]); } }
    }
    return { dist, target, complete };
  }

  // 今いる場所から次に向かう地点（ワールド座標 [x, z]）。null = 道が無い
  function nextPoint(course, f, pos) {
    const gr = graph(course);
    const W = gr.W, N = gr.N;
    let n = nodeAt(course, gr, pos[0], pos[2], pos[1]);
    if (n < 0 || f.dist[n] >= 1e9) return null;
    if (n === f.target) return { x: pos[0], z: pos[2], arrived: true };
    const chain = [];
    let cur = n;
    for (let step = 0; step < 6; step++) {
      const j = cur % N, x = j % W, z = (j / W) | 0;
      let best = cur, bd = f.dist[cur];
      for (const nb of NB) {
        const xx = x + nb[0], zz = z + nb[1];
        if (xx < 0 || zz < 0 || xx >= W || zz >= gr.L) continue;
        const i = zz * W + xx;
        if (nb[2] > 1 && !cellOk(gr, z * W + xx, gr.H[cur]) && !cellOk(gr, zz * W + x, gr.H[cur])) continue;
        for (let la = 0; la < 2; la++) {
          const b = la * N + i;
          if (f.dist[b] < bd && canStep(gr, cur, b)) { bd = f.dist[b]; best = b; }
        }
      }
      if (best === cur) break; // ジャンプ台・ワープの上（特別な道）か目的地
      chain.push(best);
      cur = best;
      if (cur === f.target) break;
    }
    if (!chain.length) return { x: pos[0], z: pos[2], special: true };
    // 見通しの良い一番先の点へ（角は回り込む）
    let pick = chain[0];
    for (let k = chain.length - 1; k > 0; k--) {
      if (clearLine(course, gr, pos, chain[k])) { pick = chain[k]; break; }
    }
    const j = pick % N;
    return { x: course.ox + (j % W) + 0.5, z: course.oz + Math.floor(j / W) + 0.5, h: gr.H[pick] };
  }
  function clearLine(course, gr, pos, node) {
    const j = node % gr.N;
    const tx = course.ox + (j % gr.W) + 0.5, tz = course.oz + Math.floor(j / gr.W) + 0.5;
    const d = Math.hypot(tx - pos[0], tz - pos[2]);
    const n = Math.ceil(d / 0.5);
    let h = pos[1];
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const m = nodeAt(course, gr, pos[0] + (tx - pos[0]) * t, pos[2] + (tz - pos[2]) * t, h);
      if (m < 0) return false;
      const hm = gr.H[m];
      if (hm - h > CLIMB || h - hm > 1.5) return false; // 段差の上り下りが大きい所は 1 歩ずつ
      const sc = course.grid.s[m % gr.N];
      if (m < gr.N && (sc === SURF.WATER || sc === SURF.JUMP || sc === SURF.WARP || sc === SURF.BOOST)) return false;
      h = hm;
    }
    return true;
  }

  return { graph, field, nextPoint, nodeAt, floorAt, airStep, landing, CLIMB };
})();

const Cpu = (() => {
  const B = CFG.BATTLE;
  const bots = {}; // id -> state
  let seq = 0;
  let lastChat = 0;
  const now = () => U.nowMs();

  // ---- Virt ハンドラ：api 呼び出しを CPU の状態に置き換える ----
  Virt.setHandler((name, args) => {
    const c = bots[args[0]];
    if (!c) return undefined;
    switch (name) {
      case "getPosition": return c.pos.slice();
      case "setPosition": {
        const p = Array.isArray(args[1]) ? args[1] : [args[1], args[2], args[3]];
        if (p.every((v) => typeof v === "number" && isFinite(v))) { c.pos = p.slice(); c.vel = [0, 0, 0]; c.air = false; c.field = null; }
        return undefined;
      }
      case "applyImpulse": c.vel[0] += args[1] * 0.8; c.vel[1] += Math.max(0, args[2]) * 0.8 + 2; c.vel[2] += args[3] * 0.8; c.air = true; return undefined;
      case "setVelocity": c.vel = [args[1], args[2], args[3]]; c.air = true; return undefined;
      case "getPlayerFacingInfo": return { camPos: [c.pos[0], c.pos[1] + 1.6, c.pos[2]], dir: c.facing.slice(), angleDir: { theta: 0, phi: 0 }, moveHeading: 0 };
      case "setClientOptions": if (args[1] && typeof args[1].speedMultiplier === "number") c.speedMul = args[1].speedMultiplier; return undefined;
      case "setClientOption": if (args[1] === "speedMultiplier") c.speedMul = args[2]; return undefined;
      case "getEntityName": return c.name;
      case "getSelectedInventorySlotI": return c.slot;
      case "setSelectedInventorySlotI": c.slot = args[1]; return undefined;
      case "isPlayerCrouching": return !!c.crouch;
      case "setPlayerOpacity": return undefined;
      default: return undefined;
    }
  });

  function levelOf(key, k) {
    if (key === "mix") key = ["easy", "normal", "hard"][k % 3];
    return { key: B.CPU_LEVELS[key] ? key : "normal", L: B.CPU_LEVELS[key] || B.CPU_LEVELS.normal };
  }

  // k = 何人目の CPU か（キャラクターの順番）/ level = easy | normal | hard | mix
  function create(s, k, level) {
    const id = "cpu:" + (++seq);
    const ro = B.CPU_ROSTER[(k || 0) % B.CPU_ROSTER.length];
    const lv = levelOf(level || B.CPU_LEVEL_DEFAULT, k || 0);
    bots[id] = {
      id, sid: s.id, ro, lvKey: lv.key, lv: lv.L, name: "🤖" + ro.name,
      pos: [0, CFG.BASE_Y + 2, 0], vel: [0, 0, 0], air: false, facing: [0, 0, 1], speedMul: 1, slot: 0,
      mesh: null, job: null, thinkUntil: 0, nextItemAt: 0, swingAt: 0, meshTag: Core.tag(s, "cpu"),
      field: null, fieldKey: -2, goal: null, stuck: 0, lastProgress: 0, bestD: 1e9, crouch: false,
      pending: null, stance: null, waitUntil: 0, padCd: 0, warpCd: 0, boostCd: 0, lastStun: 0, chatAt: 0, said: {},
    };
    Virt.add(id);
    return id;
  }
  function isCpuMesh(eId) { for (const id in bots) if (bots[id].mesh === eId) return id; return null; }

  // ---- ひとこと（チャット） ----
  function say(s, c, kind, prob) {
    if (!B.CPU_CHAT || !c.ro.lines || !c.ro.lines[kind]) return;
    const T = now();
    if (Math.random() > (prob === undefined ? 1 : prob)) return;
    if (T - lastChat < B.CPU_CHAT_GAP_MS || T < c.chatAt) return;
    const list = c.ro.lines[kind];
    const line = list[Math.floor(Math.random() * list.length)];
    lastChat = T; c.chatAt = T + 9000;
    const hum = s.order.filter((p) => s.P[p] && !s.P[p].isCpu);
    UI.broadcastIn(hum, c.name + "「" + line + "」", "#c8b4ff");
  }

  // 見た目：人型の NPC（Person メッシュ＋NPC スキン）。作れなければ Box にフォールバック
  function spawnMesh(c) {
    const tagName = "🤖 " + c.ro.name + " " + c.lv.stars;
    c.person = true;
    c.mesh = MeshMgr.create(c.meshTag, "Person", { size: 1, pose: "standing", textures: { head: c.ro.skin } }, c.pos, tagName);
    if (c.mesh === null) {
      c.person = false;
      c.mesh = MeshMgr.create(c.meshTag, "Box", { width: 0.6, height: 1.8, depth: 0.6, diffuseColor: [0.55, 0.35, 0.95], emissiveColor: [0.3, 0.15, 0.6] },
        [c.pos[0], c.pos[1] + (CFG.MESH_ORIGIN_CENTER ? 0.9 : 0), c.pos[2]], tagName);
    }
    if (c.mesh === null) return;
    // クラブで殴れるように（onPlayerDamagingMeshEntity でスタンに置き換える）
    A.quiet("setTargetedPlayerSettingForEveryone", c.mesh, "canAttack", true, true);
    if (c.person) {
      A.quiet("setTargetedPlayerSettingForEveryone", c.mesh, "lockHeadToBody", true, true); // 体ごと向きを変える
      c.anim = ""; c.yaw = null;
      Anim.holdClub(c.mesh, "iron");
    }
  }
  function meshOf(id) { const c = bots[id]; return c && c.person && c.mesh !== null ? c.mesh : null; }

  function onHoleBuilt(s) {
    for (const pid of s.order) {
      const c = bots[pid];
      if (!c) continue;
      c.job = null; c.pending = null; c.stance = null; c.vel = [0, 0, 0]; c.air = false; c.field = null; c.fieldKey = -2; c.goal = null;
      c.nextItemAt = now() + 4000; c.waitUntil = 0; c.crouch = false; c.hunt = null; c.watch = null;
      if (c.mesh === null || !MeshMgr.exists(c.mesh)) spawnMesh(c);
      syncMesh(c);
    }
  }
  // ホール開始（GO!）：少しずつ間をあけて走り出す
  function onPlay(s) {
    let k = 0;
    for (const pid of s.order) {
      const c = bots[pid];
      if (!c) continue;
      c.waitUntil = now() + 300 + c.lv.react * U.rand(200, 700) + (k++) * 120;
      if (s.holeIdx === 0) say(s, c, "start", 0.7);
    }
  }
  function syncMesh(c) {
    if (c.mesh === null) return;
    if (!c.person) { MeshMgr.move(c.mesh, [c.pos[0], c.pos[1] + (CFG.MESH_ORIGIN_CENTER ? 0.9 : 0), c.pos[2]]); return; }
    MeshMgr.move(c.mesh, c.pos);
    const yaw = Math.atan2(c.facing[0], c.facing[2]);
    if (c.yaw === null || Math.abs(yaw - c.yaw) > 0.04) { c.yaw = yaw; A.quiet("setEntityRotation", c.mesh, 0, yaw, 0); }
  }
  // 体の動き：walk / idle / swing（スイング中は他のアニメで上書きしない）
  function setAnim(c, kind) {
    if (!c.person || c.mesh === null || c.anim === kind) return;
    if (c.anim === "swing" && now() < c.swingAnimUntil && kind !== "swing") return;
    c.anim = kind;
    if (kind === "walk") Anim.walk(c.mesh, U.clamp((c.speedMul || 1) * (c.crouch ? 0.5 : 1), 0.5, 2.2));
    else if (kind === "idle") Anim.stop(c.mesh);
  }

  function endSession(s) {
    for (const id of Object.keys(bots)) {
      if (bots[id].sid !== s.id) continue;
      Anim.forget(bots[id].mesh);
      MeshMgr.destroy(bots[id].mesh);
      delete bots[id];
      Virt.remove(id);
    }
  }

  function face(c, target) {
    const dx = target[0] - c.pos[0], dy = target[1] + 1 - (c.pos[1] + 1.6), dz = target[2] - c.pos[2];
    const l = Math.hypot(dx, dy, dz) || 1;
    c.facing = [dx / l, dy / l, dz / l];
  }
  function faceFlat(c, dx, dz) { const l = Math.hypot(dx, dz) || 1; c.facing = [dx / l, 0, dz / l]; }

  function respawn(s, c, pl) {
    const r = MODES.battle.respawnPos(s, pl) || s.course.teePos();
    c.pos = [r[0], r[1], r[2]]; c.vel = [0, 0, 0]; c.air = false; c.field = null;
    Fx.burst([r[0], r[1] + 1, r[2]], [200, 200, 255], 14, 3);
  }

  // ---- 行き先：自分のボール（ボールが飛んでいる間は落ちそうな所）・寄り道のアイテムボックス・殴りに行く相手 ----
  function chooseGoal(s, c, pl) {
    const T = now();
    if (pl.holed) return null;
    if (c.stance) return { p: c.stance, near: 0.12, kind: "stance" };
    if (c.hunt && T < c.hunt.until && s.P[c.hunt.pid] && !s.P[c.hunt.pid].holed) {
      const q = A.quiet("getPosition", c.hunt.pid);
      if (q) return { p: q, near: 1.2, kind: "hunt" };
    }
    c.hunt = null;
    const bp = pl.ball.moving ? (c.watch && c.watch.rest) || null : pl.ball.pos;
    if (!bp) return null;
    // 近くのアイテムボックスへ寄り道（空きスロットがある時）
    if (c.box && (T > c.box.until || c.box.b.mesh === null)) c.box = null;
    if (!c.box && BItems.freeSlot(pl) >= 0 && T >= (c.boxCheckAt || 0)) {
      c.boxCheckAt = T + 500;
      const dBall = U.hyp2(bp[0] - c.pos[0], bp[2] - c.pos[2]);
      let best = null, bs = 1e9;
      for (const b of BItems.boxes(s)) {
        if (b.mesh === null) continue;
        const d1 = U.hyp2(b.pos[0] - c.pos[0], b.pos[2] - c.pos[2]);
        if (d1 > c.ro.box || Math.abs(b.pos[1] - 1.3 - c.pos[1]) > 3) continue;
        const extra = d1 + U.hyp2(bp[0] - b.pos[0], bp[2] - b.pos[2]) - dBall;
        if (extra > c.ro.box * 1.2) continue;
        if (extra < bs) { bs = extra; best = b; }
      }
      if (best) c.box = { b: best, until: T + 6000 };
    }
    if (c.box) return { p: [c.box.b.pos[0], c.box.b.pos[1] - 1.3, c.box.b.pos[2]], near: 0.5, kind: "box" };
    return { p: bp, near: pl.ball.moving ? 3 : B.REACH - 0.7, kind: "ball" };
  }

  // ---- 移動：道を探して走る・段差を跳ぶ・吹き飛ばされる・落下・地形ギミック ----
  function move(s, c, pl, dt) {
    const course = s.course;
    const T = now();
    const G2 = CFG.GIMMICK;
    if (c.air) {
      if (CpuWalk.airStep(course, c.pos, c.vel, dt)) { c.air = false; c.vel = [0, 0, 0]; }
    } else {
      const stopped = (pl.fx.stunUntil || 0) > T || (pl.fx.freezeUntil || 0) > T;
      const goal = T >= c.waitUntil && (!c.pending || c.pending.phase === "walk") ? chooseGoal(s, c, pl) : null;
      let walking = false;
      let want = [0, 0];
      if (goal && !stopped) {
        const dx = goal.p[0] - c.pos[0], dz = goal.p[2] - c.pos[2];
        const d = Math.hypot(dx, dz);
        if (d > goal.near) {
          let tx = goal.p[0], tz = goal.p[2];
          if (d > 1.6 && goal.kind !== "stance") {
            // 道を探す（目的地のセルが変わったら距離マップを作り直す）
            const gr = CpuWalk.graph(course);
            const tn = CpuWalk.nodeAt(course, gr, goal.p[0], goal.p[2], goal.p[1] + 0.2);
            if (tn !== c.fieldKey || !c.field) { c.fieldKey = tn; c.field = getField(course, tn, CpuWalk.nodeAt(course, gr, c.pos[0], c.pos[2], c.pos[1])); }
            let np = CpuWalk.nextPoint(course, c.field, c.pos);
            if (!np && !c.field.complete) { c.field = CpuWalk.field(course, tn, -1); np = CpuWalk.nextPoint(course, c.field, c.pos); }
            if (np && !np.arrived && !np.special) { tx = np.x; tz = np.z; }
            else if (!np) c.noPath = (c.noPath || 0) + dt; // 道が無い：まっすぐ（最後は救済ワープ）
          }
          const ex = tx - c.pos[0], ez = tz - c.pos[2], el = Math.hypot(ex, ez) || 1;
          let sp = B.CPU_SPEED * c.lv.speed * c.ro.speed * (c.speedMul || 1);
          if (c.crouch) sp *= 0.35;
          if (goal.kind === "stance") sp = Math.min(sp, 2.2);
          sp = Math.min(sp, (d - goal.near) / dt + 0.01);
          want = [ex / el * sp, ez / el * sp];
          faceFlat(c, ex, ez);
          walking = sp > 0.05;
        } else if (goal.kind === "box") c.box = null;
      }
      // 地面を歩く（氷の上は滑る）
      const here = CpuWalk.floorAt(course, c.pos[0], c.pos[2], c.pos[1]);
      const acc = here.surf === SURF.ICE && !here.deck ? 4 : 40;
      for (const k of [0, 1]) {
        const vi = k === 0 ? 0 : 2;
        const dv = want[k] - c.vel[vi], lim = acc * dt;
        c.vel[vi] += U.clamp(dv, -lim, lim);
      }
      const swim = here.surf === SURF.WATER && !here.deck;
      const mul = swim ? 0.55 : 1;
      const nx = c.pos[0] + c.vel[0] * dt * mul, nz = c.pos[2] + c.vel[2] * dt * mul;
      const f = CpuWalk.floorAt(course, nx, nz, c.pos[1]);
      if (f.floor - c.pos[1] > CpuWalk.CLIMB + 0.1 || (f.floor - c.pos[1] > 0.3 && f.kind === OBST.BUMPER)) {
        // 壁：止まる（バンパーなら弾かれる）
        if (f.kind === OBST.BUMPER && T >= (c.bumpCd || 0)) {
          c.bumpCd = T + G2.BUMPER_CD_MS;
          const l = Math.hypot(c.vel[0], c.vel[2]) || 1;
          c.vel = [-c.vel[0] / l * G2.BUMPER_KNOCK * 0.8, 5, -c.vel[2] / l * G2.BUMPER_KNOCK * 0.8]; c.air = true;
          Fx.sound(null, CFG.SFX.bumper, 0.6, 1.4, c.pos, 30);
        } else { c.vel[0] = 0; c.vel[2] = 0; }
      } else if (f.floor - c.pos[1] > 0.3) {
        // 1 段の段差：ぴょんと跳ぶ
        c.vel[1] = B.CPU_JUMP_V; c.air = true;
        c.pos[0] = nx; c.pos[2] = nz; c.pos[1] += 0.05;
      } else if (f.floor < c.pos[1] - 0.6) {
        // 段差を降りる・崖から落ちる
        c.pos[0] = nx; c.pos[2] = nz; c.air = true; c.vel[1] = 0;
      } else {
        c.pos = [nx, f.floor, nz];
      }
      if (!c.air) {
        const lv = CpuWalk.floorAt(course, c.pos[0], c.pos[2], c.pos[1]);
        if (lv.surf === SURF.LAVA && !lv.deck) { respawn(s, c, pl); say(s, c, "bad", 0.5); }
        else if (lv.surf === SURF.JUMP && !lv.deck && T >= c.padCd) {
          const pd = course.pad(lv.i);
          if (pd && pd.v) {
            c.padCd = T + G2.PLAYER_PAD_CD_MS;
            const v = pd.keep ? [0, pd.v[1], 0] : pd.v;
            c.vel = [v[0] * G2.PLAYER_PAD_H, v[1] * G2.PLAYER_PAD_V, v[2] * G2.PLAYER_PAD_H]; c.air = true;
            Fx.burst([c.pos[0], c.pos[1] + 0.3, c.pos[2]], [255, 170, 40], 16, 4);
            Fx.sound(null, CFG.SFX.pad, 0.8, 1, c.pos, 30);
          }
        } else if (lv.surf === SURF.BOOST && !lv.deck && T >= c.boostCd) {
          const pd = course.pad(lv.i);
          if (pd && pd.boost) {
            c.boostCd = T + G2.BOOST_CD_MS;
            const l = Math.hypot(pd.boost[0], pd.boost[1]) || 1;
            c.vel = [c.vel[0] + pd.boost[0] / l * G2.BOOST_PLAYER * 0.8, 2.5, c.vel[2] + pd.boost[1] / l * G2.BOOST_PLAYER * 0.8]; c.air = true;
          }
        } else if (lv.surf === SURF.WARP && !lv.deck && T >= c.warpCd) {
          const pd = course.pad(lv.i);
          if (pd && pd.warp) {
            c.warpCd = T + G2.WARP_CD_MS;
            const ex = course.cellTopCenter(pd.to[0], pd.to[1]);
            Fx.burst([c.pos[0], c.pos[1] + 1, c.pos[2]], [200, 90, 255], 20, 4);
            c.pos = [ex[0], ex[1] + 0.2, ex[2]];
            c.vel = [pd.v[0] * 0.6, Math.max(4, pd.v[1] * 0.7), pd.v[2] * 0.6]; c.air = true;
            Fx.burst([ex[0], ex[1] + 1, ex[2]], [200, 90, 255], 20, 4);
          }
        }
      }
      // 動けているか（引っかかったらジャンプ → それでもダメなら道を作り直す → 最後は救済ワープ）
      if (goal && walking) {
        const d = U.hyp2(goal.p[0] - c.pos[0], goal.p[2] - c.pos[2]);
        if (d < c.bestD - 0.8) { c.bestD = d; c.lastProgress = T; }
        else if (T - c.lastProgress > 2500 && !c.air) {
          if (!c.jumpedAt || T - c.jumpedAt > 2500) { c.vel[1] = B.CPU_JUMP_V; c.air = true; c.jumpedAt = T; }
          if (T - c.lastProgress > 6000) c.field = null;
          if (T - c.lastProgress > 11000 || (c.noPath || 0) > 4) rescue(s, c, pl, goal);
        }
      } else { c.bestD = 1e9; c.lastProgress = T; }
      if (!c.pending) setAnim(c, walking ? "walk" : "idle");
    }
    if (c.pos[1] < CFG.BASE_Y + B.VOID_Y) { respawn(s, c, pl); say(s, c, "bad", 0.4); }
    syncMesh(c);
  }
  // どうしても行けない時：ボールの近くへ（チェックポイント復帰と同じ演出）
  function rescue(s, c, pl, goal) {
    const p = goal.kind === "ball" || goal.kind === "stance" ? pl.ball.pos : goal.p;
    const y = s.course.standY(p[0] + 0.8, p[2], p[1]);
    Fx.burst([c.pos[0], c.pos[1] + 1, c.pos[2]], [200, 200, 255], 14, 3);
    c.pos = [p[0] + 0.8, y, p[2]]; c.vel = [0, 0, 0]; c.air = false; c.field = null; c.noPath = 0;
    c.bestD = 1e9; c.lastProgress = now(); c.box = null; c.hunt = null;
    Fx.burst([c.pos[0], c.pos[1] + 1, c.pos[2]], [200, 200, 255], 14, 3);
  }
  // 距離マップのキャッシュ（同じ目的地は CPU 同士で共有）
  function getField(course, target, from) {
    const cache = course._wf || (course._wf = { keys: [], map: {} });
    const hit = cache.map[target];
    if (hit && (hit.complete || (from >= 0 && hit.dist[from] < 1e9))) return hit;
    const f = CpuWalk.field(course, target, from);
    if (!cache.map[target]) cache.keys.push(target);
    cache.map[target] = f;
    while (cache.keys.length > 12) delete cache.map[cache.keys.shift()];
    return f;
  }

  // ---- ショット：考える → ボールの横に回り込む → 構え → テークバック → 打つ ----
  function planShared(course, pos, wind, caution) {
    const key = Math.round(pos[0] * 4) + "," + Math.round(pos[1] * 4) + "," + Math.round(pos[2] * 4) + "|" + wind[0].toFixed(2) + "," + wind[1].toFixed(2) + "|" + (caution | 0);
    const cache = course._plans || (course._plans = {});
    if (!cache[key]) cache[key] = CpuPlanner.start(course, pos, wind, { caution });
    return cache[key];
  }
  function shotTick(s, c, pl, budget) {
    const T = now();
    if (pl.holed || pl.ball.moving || c.air) { c.job = null; c.pending = null; c.stance = null; return; }
    if (MODES.battle.distPlayerBall(pl) > B.REACH - 0.2 && !c.stance) { c.job = null; c.pending = null; return; }
    if (BItems.blocked(s, pl)) { if (c.pending) { c.pending = null; c.stance = null; setAnim(c, "idle"); } return; }
    if (c.pending) {
      if (c.pending.phase === "walk") {
        // 構える位置に着いたら構え（アドレス）→ テークバック
        if (U.hyp2(c.stance[0] - c.pos[0], c.stance[2] - c.pos[2]) > 0.2 && T < c.pending.walkUntil) return;
        const pd = c.pending;
        const side = [pd.dir[1], -pd.dir[0]];
        face(c, [c.pos[0] + side[0] * 10, c.pos[1] + 1, c.pos[2] + side[1] * 10]);
        if (c.person) {
          Anim.holdClub(c.mesh, pd.club.id);
          c.anim = "swing"; c.swingAnimUntil = T + 4000;
          Anim.address(c.mesh);
        }
        pd.phase = "address";
        pd.at = T + (pd.club.putter ? 500 : 700) * c.lv.think;
        return;
      }
      if (c.pending.phase === "address") {
        if (T < c.pending.at) return;
        c.pending.phase = "top";
        c.pending.at = T + (c.pending.club.putter ? 650 : 900);
        if (c.person) Anim.backswing(c.mesh, c.pending.club.putter, 1);
        return;
      }
      if (T < c.pending.at) return;
      const pd = c.pending;
      c.pending = null; c.stance = null;
      c.anim = "swing"; c.swingAnimUntil = T + 1000;
      if (Core.cpuShoot(s, pl, pd.club, pd.dir, pd.gauge, pd.traj, !pd.mishit, c.lv.disp * c.ro.aim)) {
        c.watch = { rest: pd.rest, from: T, reactAt: T + 500 + 500 * c.lv.react };
        c.waitUntil = c.watch.reactAt;
      }
      return;
    }
    if (!c.job) {
      c.job = planShared(s.course, pl.ball.pos, s.wind, Math.min(3, c.fails | 0));
      c.thinkUntil = T + B.CPU_THINK_MS * c.lv.think * U.rand(0.8, 1.3) * (Core.distToCup(s, pl) < 12 ? 1.2 : 1);
      setAnim(c, "idle");
      face(c, s.course.cupPos());
      return;
    }
    if (!CpuPlanner.step(c.job, budget)) return;
    if (T < c.thinkUntil) return;
    const b = c.job.best;
    c.job = null;
    if (!b) return;
    // ロケットドライバーは長い距離の時に使う
    const rk = pl.items.indexOf("rdriver");
    if (rk >= 0 && !b.club.putter && Core.distToCup(s, pl) > 70) BItems.useSlot(s, pl, rk);
    const lv = c.lv, ro = c.ro;
    const dir = Core.rotate(b.dir, U.randn() * lv.aim * ro.aim * (b.club.putter ? 0.5 : 1));
    const power = U.clamp(b.power * (1 + U.randn() * lv.power * ro.power), 0.03, 1);
    let gauge = Math.pow(power, 1 / (b.club.gaugeCurve || 1));
    // ジャストゾーン（+5%・曲がらない）に入るなら、その分だけ弱めに止める
    const GG = CFG.GAUGE;
    if (!b.club.putter && gauge / GG.JUST_BONUS >= GG.JUST_LO && gauge / GG.JUST_BONUS <= GG.JUST_HI) gauge /= GG.JUST_BONUS;
    const mishit = !b.club.putter && Math.random() < lv.mishit;
    // ボールの横（打つ方向に対して左側）に回り込んで構える
    const bp = pl.ball.pos;
    const side = [dir[1], -dir[0]];
    const stx = bp[0] - side[0] * 0.9 - dir[0] * 0.15, stz = bp[2] - side[1] * 0.9 - dir[1] * 0.15;
    if (s.course.idx(stx, stz) >= 0) c.stance = [stx, s.course.standY(stx, stz, bp[1]), stz];
    else c.stance = [c.pos[0], c.pos[1], c.pos[2]];
    c.pending = { phase: "walk", walkUntil: now() + 1500, club: b.club, dir, gauge, traj: b.traj || 0, mishit, rest: b.pred ? b.pred.rest : null };
  }

  // ---- アイテム・クラブ殴り・ダイブで回避・地雷の解除 ----
  const RANGE = { rocket: 55, pistol: 40, egun: 30, freeze: 14, tornado: 14, airhorn: 7, laser: 90 };
  function enemiesNear(s, c, pl) {
    const out = [];
    for (const p of s.order) {
      if (p === pl.pid || !s.P[p] || s.P[p].holed) continue;
      const q = A.quiet("getPosition", p);
      if (!q) continue;
      out.push({ pid: p, q, d: Math.hypot(q[0] - c.pos[0], q[1] - c.pos[1], q[2] - c.pos[2]), rank: MODES.battle.rankRatio(s, p) });
    }
    out.sort((a, b) => a.d - b.d);
    return out;
  }
  function itemTick(s, c, pl) {
    const T = now();
    if (pl.holed) return;
    // 飛んでくる弾をダイブで避ける
    for (const pr of BItems.projs(s)) {
      if (pr.owner === pl.pid || pr["seen_" + c.id]) continue;
      const dx = c.pos[0] - pr.pos[0], dy = c.pos[1] + 1 - pr.pos[1], dz = c.pos[2] - pr.pos[2];
      const d = Math.hypot(dx, dy, dz);
      if (d > 9 || pr.vel[0] * dx + pr.vel[1] * dy + pr.vel[2] * dz <= 0) continue;
      pr["seen_" + c.id] = true;
      if (Math.random() < c.lv.dodge && !c.air) {
        const l = Math.hypot(pr.vel[0], pr.vel[2]) || 1;
        const sgn = Math.random() < 0.5 ? 1 : -1;
        c.facing = [-pr.vel[2] / l * sgn, 0, pr.vel[0] / l * sgn];
        if (BItems.dive(s, pl)) { c.pending = null; c.stance = null; }
      }
    }
    // 地雷：近づいたらしゃがんで解除（強いほど気づく）
    c.crouch = false;
    for (const m of BItems.mines(s)) {
      if (m.owner === pl.pid || T < m.armAt) continue;
      const d = U.hyp2(m.pos[0] - c.pos[0], m.pos[2] - c.pos[2]);
      if (d > 3.2) continue;
      if (m["seen_" + c.id] === undefined) m["seen_" + c.id] = Math.random() < c.lv.mine;
      if (m["seen_" + c.id]) c.crouch = true;
    }
    // 殴られた・スタンした
    const st = pl.fx.stunUntil || 0;
    if (st > T && st !== c.lastStun) {
      c.lastStun = st; say(s, c, "hit", 0.45);
      if (c.pending) { c.pending = null; c.stance = null; }
    }
    if (T < c.nextItemAt) return;
    c.nextItemAt = T + U.rand(900, 2400) * c.lv.react;
    const ens = enemiesNear(s, c, pl);
    const near = ens[0] || null, nd = near ? near.d : 1e9;
    const eager = c.lv.item * c.ro.item;
    // アイテム（リーダーや近い相手を狙う）
    for (let k = 0; k < BItems.NSLOT; k++) {
      const id = pl.items[k];
      if (!id || Math.random() > Math.min(1, eager)) continue;
      let use = false;
      if (RANGE[id]) {
        const tgt = ens.filter((e) => e.d <= RANGE[id]).sort((a, b) => (a.rank - b.rank) * 6 + (a.d - b.d) * 0.1)[0];
        if (tgt) { face(c, tgt.q); use = true; }
      }
      else if (id === "coffee" || id === "cart") use = MODES.battle.distPlayerBall(pl) > 14 && !pl.ball.moving;
      else if (id === "boots") use = MODES.battle.distPlayerBall(pl) > 22 && !pl.ball.moving;
      else if (id === "ghost" || id === "shield") use = !!near && nd < 10;
      else if (id === "magnet") use = Core.distToCup(s, pl) < 25 && Core.distToCup(s, pl) > 2;
      else if (id === "mine") use = !!near && nd < 20 && nd > 3;
      else if (id === "wall") use = !!near && nd < 10;
      else if (id === "swap") use = MODES.battle.rankRatio(s, pl.pid) > 0.5;
      if (use && BItems.useSlot(s, pl, k)) { say(s, c, "item", 0.35); break; }
    }
    // 近くの相手をクラブで殴る / 乱暴なキャラは殴りに行く
    const aggro = c.lv.punch * c.ro.punch;
    if (near && nd < 1.7 && T >= c.swingAt && Math.random() < Math.min(0.95, aggro) && !c.pending) {
      c.swingAt = T + B.CLUB_CD_MS * (2.2 - Math.min(1.2, aggro));
      face(c, near.q);
      if (c.person) { Anim.holdClub(c.mesh, "iron"); Anim.smash(c.mesh); c.anim = "swing"; c.swingAnimUntil = now() + 450; }
      if (MODES.battle.clubHit(s, pl.pid, near.pid)) say(s, c, "attack", 0.35);
      c.hunt = null;
    } else if (near && nd < 7 && aggro > 0.8 && !c.hunt && !c.pending && T >= (c.huntCd || 0) && pl.ball.moving === false && Math.random() < 0.25) {
      c.hunt = { pid: near.pid, until: T + 3000 };
      c.huntCd = T + 14000;
    }
  }

  // 打った球の行方を目で追う
  function watchTick(s, c, pl) {
    if (!pl.ball.moving || c.air) return;
    const b = pl.ball.pos;
    if (now() < c.waitUntil) face(c, [b[0], b[1] - 1, b[2]]);
  }

  // 自分のショットの結果
  function onShotEnd(s, pl, kind) {
    const c = bots[pl.pid];
    if (!c) return;
    c.watch = null;
    if (kind === "cup") {
      say(s, c, "cup", s.data.finished === 1 ? 0.9 : 0.5);
      setAnim(c, "idle");
    } else if (kind === "penalty" || kind === "penalty-pending") {
      // 池・OB・溶岩が続いたら次は慎重に（planShared の caution）。1 打で 2 回来ても 1 回と数える
      if (c.failShot !== pl.strokes) { c.failShot = pl.strokes; c.fails = (c.fails | 0) + 1; }
      say(s, c, "bad", 0.5);
    }
    if (kind === "stop" || kind === "cup" || kind === "giveup") c.fails = 0;
    else if (kind === "stop" && Core.distToCup(s, pl) < 5 && pl.lastShot && !pl.lastShot.club.putter) say(s, c, "nice", 0.6);
  }

  function tick(s, ms) {
    const dt = Math.min(0.1, ms / 1000);
    const list = s.order.filter((p) => bots[p] && s.P[p]);
    const thinking = list.filter((p) => bots[p].job && !bots[p].job.done).length || 1;
    const per = Math.max(12, Math.floor(B.CPU_EVAL_PER_TICK / thinking));
    for (const pid of list) {
      const c = bots[pid];
      const pl = s.P[pid];
      guard("cpu", () => {
        move(s, c, pl, dt);
        shotTick(s, c, pl, per);
        watchTick(s, c, pl);
        itemTick(s, c, pl);
      });
    }
  }

  // 人間が CPU のメッシュを殴った
  function onMeshHit(attacker, eId) {
    const id = isCpuMesh(eId);
    if (!id) return false;
    const s = Core.sessionOf(attacker);
    if (!s || !s.P[id] || s.mode !== "battle") return false;
    MODES.battle.clubHit(s, attacker, id);
    return true;
  }

  return { create, onHoleBuilt, onPlay, onShotEnd, tick, endSession, onMeshHit, isCpuMesh, meshOf, bots, levelOf };
})();
