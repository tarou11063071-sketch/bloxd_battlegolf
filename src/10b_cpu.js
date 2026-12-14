// =====================================================================
// 10b_cpu.js  ―  CPU ライバル（バトルゴルフを 1 人で始めた時に参戦）とショット計画 AI
//
//  CpuPlanner（純粋な計算。api を呼ばない）
//    ・コースの「カップまでの道のり距離」マップ（壁を回り込む最短距離）を作り、
//      方向 × クラブ × パワーの候補を BallPhysics.predict で試して一番カップに近づく（池・OB を避ける）ショットを選ぶ
//    ・ジャンプ台・バンパー・橋もすべて物理で予測するので、ギミックを使ったルートも自然に見つける
//    ・build.js はこれで全 30 ホールを自動で回り「クリア可能か」を検査する
//
//  Cpu（仮想プレイヤー "cpu:N"）
//    ・Virt（00_util.js）経由で getPosition / applyImpulse / setClientOptions などを受け取るので、
//      アイテム・スタン・ノックバックなどのゲームロジックは人間と同じコードがそのまま効く
//    ・見た目は Box メッシュ（名札付き）。走ってボールへ → 考える → 打つ。アイテムも使い、近くの人をクラブで殴る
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
    const ci = g.cup[1] * W + g.cup[0];
    dist[ci] = 0; push(0, ci);
    const NB = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];
    while (heap.length) {
      const [d, i] = pop();
      if (d > dist[i]) continue;
      const x = i % W, z = (i / W) | 0;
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
    return { course, pos: pos.slice(), wind, lie, cands, k: 0, best: null, bestScore: 1e12, refined: false, done: false };
  }

  function evalOne(job, c) {
    const o = BallPhysics.withTraj(BallPhysics.shotOpts(c.club, c.power, lieMul(job.course, job.lie, c.club), 0), CFG.TRAJ[c.traj || 0]);
    const pred = BallPhysics.predict(job.pos, c.dir, o, job.course, job.wind);
    const sc = score(job.course, pred, job.pos) + (c.power > 0.97 ? 0.5 : 0);
    if (sc < job.bestScore) { job.bestScore = sc; job.best = Object.assign({ pred }, c); }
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

const Cpu = (() => {
  const B = CFG.BATTLE;
  const bots = {}; // id -> state
  let seq = 0;
  const now = () => U.nowMs();

  // ---- Virt ハンドラ：api 呼び出しを CPU の状態に置き換える ----
  Virt.setHandler((name, args) => {
    const c = bots[args[0]];
    if (!c) return undefined;
    switch (name) {
      case "getPosition": return c.pos.slice();
      case "setPosition": {
        const p = Array.isArray(args[1]) ? args[1] : [args[1], args[2], args[3]];
        if (p.every((v) => typeof v === "number" && isFinite(v))) { c.pos = p.slice(); c.vel = [0, 0, 0]; c.air = false; }
        return undefined;
      }
      case "applyImpulse": c.vel[0] += args[1] * 0.8; c.vel[1] += args[2] * 0.8; c.vel[2] += args[3] * 0.8; c.air = true; return undefined;
      case "setVelocity": c.vel = [args[1], args[2], args[3]]; c.air = true; return undefined;
      case "getPlayerFacingInfo": return { camPos: [c.pos[0], c.pos[1] + 1.6, c.pos[2]], dir: c.facing.slice(), angleDir: { theta: 0, phi: 0 }, moveHeading: 0 };
      case "setClientOptions": if (args[1] && typeof args[1].speedMultiplier === "number") c.speedMul = args[1].speedMultiplier; return undefined;
      case "setClientOption": if (args[1] === "speedMultiplier") c.speedMul = args[2]; return undefined;
      case "getEntityName": return c.name;
      case "getSelectedInventorySlotI": return c.slot;
      case "setSelectedInventorySlotI": c.slot = args[1]; return undefined;
      case "isPlayerCrouching": return false;
      case "setPlayerOpacity": return undefined;
      default: return undefined;
    }
  });

  function create(s) {
    const id = "cpu:" + (++seq);
    bots[id] = {
      id, sid: s.id, name: B.CPU_NAME, pos: [0, CFG.BASE_Y + 2, 0], vel: [0, 0, 0], air: false, facing: [0, 0, 1], speedMul: 1, slot: 0,
      mesh: null, job: null, thinkUntil: 0, nextItemAt: 0, swingAt: 0, meshTag: Core.tag(s, "cpu"),
    };
    Virt.add(id);
    return id;
  }
  function isCpuMesh(eId) { for (const id in bots) if (bots[id].mesh === eId) return id; return null; }

  // 見た目：人型の NPC（Person メッシュ＋NPC スキン）。作れなければ従来の Box にフォールバック
  const SKINS = ["general", "trader_blue", "monster_hunter_lorenzo", "farmer", "chef", "painter_spencer", "wizard", "trader"];
  function spawnMesh(c) {
    const skin = SKINS[(+c.id.split(":")[1] || 1) % SKINS.length];
    c.person = true;
    c.mesh = MeshMgr.create(c.meshTag, "Person", { size: 1, pose: "standing", textures: { head: skin } }, c.pos, "🤖 " + c.name);
    if (c.mesh === null) {
      c.person = false;
      c.mesh = MeshMgr.create(c.meshTag, "Box", { width: 0.6, height: 1.8, depth: 0.6, diffuseColor: [0.55, 0.35, 0.95], emissiveColor: [0.3, 0.15, 0.6] },
        [c.pos[0], c.pos[1] + (CFG.MESH_ORIGIN_CENTER ? 0.9 : 0), c.pos[2]], c.name);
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
      c.job = null; c.pending = null; c.vel = [0, 0, 0]; c.air = false; c.nextItemAt = now() + 4000;
      if (c.mesh === null || !MeshMgr.exists(c.mesh)) spawnMesh(c);
      syncMesh(c);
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
    if (kind === "walk") Anim.walk(c.mesh, U.clamp(c.speedMul || 1, 0.6, 2.2));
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

  // ---- 移動：走る・吹き飛ばされる・落下 ----
  function move(s, c, pl, dt) {
    const course = s.course;
    if (c.air) {
      c.vel[1] -= 26 * dt;
      c.vel[0] *= 1 - 0.6 * dt; c.vel[2] *= 1 - 0.6 * dt;
      const np = [c.pos[0] + c.vel[0] * dt, c.pos[1] + c.vel[1] * dt, c.pos[2] + c.vel[2] * dt];
      const i = course.idx(np[0], np[2]);
      const floor = i >= 0 ? course.standY(np[0], np[2], c.pos[1]) : -1e9;
      if (np[1] <= floor && c.vel[1] <= 0) { np[1] = floor; c.air = false; c.vel = [0, 0, 0]; }
      c.pos = np;
    } else {
      const T = now();
      const stopped = (pl.fx.stunUntil || 0) > T || (pl.fx.freezeUntil || 0) > T;
      let target = null;
      let walking = false;
      if (!pl.holed) target = pl.ball.pos;
      if (target && !stopped && !c.pending) {
        const dx = target[0] - c.pos[0], dz = target[2] - c.pos[2];
        const d = Math.hypot(dx, dz);
        const want = pl.ball.moving ? 0.8 : 1.4;
        if (d > want) {
          const sp = Math.min(d - want, B.CPU_SPEED * (c.speedMul || 1) * dt);
          const nx = c.pos[0] + dx / d * sp, nz = c.pos[2] + dz / d * sp;
          const i = course.idx(nx, nz);
          const ny = i >= 0 ? course.standY(nx, nz, Math.max(c.pos[1], target[1] - 0.2)) : c.pos[1]; // 奈落の上はホバーして渡る（ロボットなので）
          c.pos = [nx, ny, nz];
          c.facing = [dx / d, 0, dz / d];
          walking = sp > 0.02;
        }
      }
      if (!c.pending) setAnim(c, walking ? "walk" : "idle");
    }
    if (c.pos[1] < CFG.BASE_Y + B.VOID_Y) {
      const r = MODES.battle.respawnPos(s, pl) || course.teePos();
      c.pos = [r[0], r[1], r[2]]; c.vel = [0, 0, 0]; c.air = false;
    }
    syncMesh(c);
  }

  // ---- ショット ----
  function shotTick(s, c, pl) {
    if (pl.holed || pl.ball.moving || c.air) { c.job = null; c.pending = null; return; }
    if (MODES.battle.distPlayerBall(pl) > B.REACH - 0.2) { c.job = null; c.pending = null; return; }
    if (BItems.blocked(s, pl)) { if (c.pending) { c.pending = null; setAnim(c, "idle"); } return; }
    // 構え → テークバック（トップで止まる）→ 打つ（ダウンスイングは Core.fire 側で再生）
    if (c.pending) {
      if (now() < c.pending.at) return;
      const pd = c.pending;
      c.pending = null;
      c.anim = "swing"; c.swingAnimUntil = now() + 1000;
      Core.cpuShoot(s, pl, pd.club, pd.dir, pd.gauge, pd.traj);
      return;
    }
    if (!c.job) { c.job = CpuPlanner.start(s.course, pl.ball.pos, s.wind); c.thinkUntil = now() + B.CPU_THINK_MS; return; }
    if (!CpuPlanner.step(c.job, 45)) return;
    if (now() < c.thinkUntil) return;
    const b = c.job.best;
    c.job = null;
    if (!b) return;
    // ロケットドライバーは長い距離の時に使う
    const rk = pl.items.indexOf("rdriver");
    if (rk >= 0 && !b.club.putter && Core.distToCup(s, pl) > 70) BItems.useSlot(s, pl, rk);
    const dir = Core.rotate(b.dir, U.randn() * B.CPU_AIM_ERR_DEG);
    const power = U.clamp(b.power * (1 + U.randn() * B.CPU_POWER_ERR), 0.03, 1);
    const gauge = Math.pow(power, 1 / (b.club.gaugeCurve || 1));
    // ボールの横（打つ方向に対して左側）に立って構える
    const bp = pl.ball.pos;
    const side = [dir[1], -dir[0]];
    const st = [bp[0] - side[0] * 0.9 - dir[0] * 0.15, bp[2] - side[1] * 0.9 - dir[1] * 0.15];
    if (s.course.idx(st[0], st[1]) >= 0) c.pos = [st[0], s.course.standY(st[0], st[1], bp[1]), st[1]];
    face(c, [c.pos[0] + side[0] * 10, c.pos[1] + 1, c.pos[2] + side[1] * 10]);
    c.pending = { club: b.club, dir, gauge, traj: b.traj || 0, at: now() + (b.club.putter ? 650 : 900) };
    if (c.person) {
      Anim.holdClub(c.mesh, b.club.id);
      c.anim = "swing"; c.swingAnimUntil = now() + 3000;
      Anim.backswing(c.mesh, b.club.putter, 1);
    }
    syncMesh(c);
  }

  // ---- アイテム・クラブ殴り ----
  const RANGE = { rocket: 55, pistol: 40, egun: 30, freeze: 14, tornado: 14, airhorn: 7, laser: 90 };
  function itemTick(s, c, pl) {
    const T = now();
    if (T < c.nextItemAt || pl.holed) return;
    c.nextItemAt = T + U.rand(1200, 3000);
    const hum = s.order.filter((p) => p !== pl.pid && s.P[p] && !s.P[p].isCpu);
    let near = null, nd = 1e9;
    for (const h of hum) { const q = A.quiet("getPosition", h); if (!q) continue; const d = Math.hypot(q[0] - c.pos[0], q[1] - c.pos[1], q[2] - c.pos[2]); if (d < nd) { nd = d; near = { pid: h, q }; } }
    for (let k = 0; k < BItems.NSLOT; k++) {
      const id = pl.items[k];
      if (!id) continue;
      let use = false;
      if (RANGE[id]) { if (near && nd <= RANGE[id]) { face(c, near.q); use = true; } }
      else if (id === "coffee" || id === "cart") use = MODES.battle.distPlayerBall(pl) > 12;
      else if (id === "boots") use = MODES.battle.distPlayerBall(pl) > 20;
      else if (id === "ghost" || id === "shield") use = !!near && nd < 12;
      else if (id === "magnet") use = Core.distToCup(s, pl) < 25;
      else if (id === "mine") use = !!near && nd < 20;
      else if (id === "wall") use = !!near && nd < 10;
      else if (id === "swap") use = MODES.battle.rankRatio(s, pl.pid) > 0.5;
      if (use && BItems.useSlot(s, pl, k)) break;
    }
    // 近くの人をクラブで殴る
    if (near && nd < 1.7 && T >= c.swingAt && Math.random() < 0.6) {
      c.swingAt = T + B.CLUB_CD_MS * 2;
      face(c, near.q);
      if (c.person) { Anim.holdClub(c.mesh, "iron"); Anim.smash(c.mesh); c.anim = "swing"; c.swingAnimUntil = now() + 450; }
      MODES.battle.clubHit(s, pl.pid, near.pid);
    }
  }

  function tick(s, ms) {
    const dt = ms / 1000;
    for (const pid of s.order) {
      const c = bots[pid];
      const pl = s.P[pid];
      if (!c || !pl) continue;
      guard("cpu", () => {
        move(s, c, pl, dt);
        shotTick(s, c, pl);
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

  return { create, onHoleBuilt, tick, endSession, onMeshHit, isCpuMesh, meshOf, bots };
})();
