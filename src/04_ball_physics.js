// =====================================================================
// 04_ball_physics.js  ―  ボール物理（重力・風・空気抵抗・バウンド・転がり・段差・木・カップ）
//
// 純粋な計算モジュール。api を呼ばないので node 上でもテストできる。
// 地形は Course（02_course_gen.js）経由で設計図格子を参照する。
// =====================================================================

const BallPhysics = (() => {
  const P = CFG.PHYS;

  function surfDef(code, course) {
    if (course && course.surfDef) return course.surfDef(code);
    return CFG.SURFACES[code] || CFG.SURFACES[1];
  }

  // 新しいボール状態
  function create(pos) {
    return {
      pos: [pos[0], pos[1], pos[2]],
      vel: [0, 0, 0],
      moving: false,
      onGround: true,
      t: 0,
      bounces: 0,
      curve: [0, 0],     // サイドスピンによる横加速度（ブロック/秒²）
      club: null,
      lipCd: 0,
      padCd: 0,
      maxY: pos[1],
      carry: null,       // 最初の着地点までの水平距離
      startPos: [pos[0], pos[1], pos[2]],
      inLeaves: false,
    };
  }

  // 打撃：dir = 水平単位ベクトル [x,z]
  // opts: { speed, loftDeg, putter, curveAccel, landKeep, bounceMul }
  function launch(ball, dir, opts) {
    const loft = (opts.loftDeg || 0) * Math.PI / 180;
    const v = opts.speed;
    ball.vel = [dir[0] * v * Math.cos(loft), v * Math.sin(loft), dir[1] * v * Math.cos(loft)];
    ball.moving = true;
    ball.onGround = !!opts.putter;
    ball.t = 0;
    ball.bounces = 0;
    ball.curve = [-dir[1] * (opts.curveAccel || 0), dir[0] * (opts.curveAccel || 0)]; // 右方向 = (-dz, dx)
    ball.club = opts;
    ball.lipCd = 0;
    ball.maxY = ball.pos[1];
    ball.carry = null;
    ball.startPos = ball.pos.slice();
    if (!opts.putter) ball.pos[1] += 0.05;
  }

  // dt 秒だけ進める。戻り値 = null | {type:'stop'|'water'|'ob'|'cup'|'land'|'wall'|'bumper'|'pad'|'leaf'|'lip', ...}
  // 'land' 'wall' 'bumper' 'pad' は演出用の通知（続行）
  const lvC = { floor: 0, ceil: 0, surf: 0, deck: false, kind: 0, solid: false, obst: false };
  const lvN = { floor: 0, ceil: 0, surf: 0, deck: false, kind: 0, solid: false, obst: false };
  function step(ball, course, wind, dt) {
    if (!ball.moving) return null;
    const g = P.GRAVITY;
    const R = P.BALL_R;
    const pos = ball.pos, vel = ball.vel;
    let note = null;
    ball.t += dt;
    if (ball.lipCd > 0) ball.lipCd -= dt;
    if (ball.padCd > 0) ball.padCd -= dt;

    if (!ball.onGround) {
      vel[1] -= g * dt;
      vel[0] += (wind[0] * P.WIND_ACCEL + ball.curve[0]) * dt;
      vel[2] += (wind[1] * P.WIND_ACCEL + ball.curve[1]) * dt;
      const k = 1 - P.AIR_DRAG * dt;
      vel[0] *= k; vel[1] *= k; vel[2] *= k;
    }

    let nx = pos[0] + vel[0] * dt, ny = pos[1] + vel[1] * dt, nz = pos[2] + vel[2] * dt;
    const ci = course.idx(pos[0], pos[2]);
    const ni = course.idx(nx, nz);

    // ---- 範囲外（島の外・奈落） → 地表高さより下へ落ちたら OB ----
    if (ni < 0) {
      pos[0] = nx; pos[1] = ny; pos[2] = nz;
      if (ball.onGround) ball.onGround = false;
      if (ny < CFG.BASE_Y + CFG.H_MIN - 1 || ball.t > P.MAX_SIM_SEC) { ball.moving = false; return { type: "ob" }; }
      return null;
    }

    // ---- 葉：大きく減速 + ランダムに散らす ----
    const inLeaf = ny >= course.leafLo(ni) && ny < course.leafHi(ni);
    if (inLeaf) {
      const k = Math.max(0, 1 - P.LEAF_DRAG * dt);
      vel[0] *= k; vel[1] *= k; vel[2] *= k;
      vel[0] += (Math.random() - 0.5) * 6 * dt; vel[2] += (Math.random() - 0.5) * 6 * dt;
      if (!ball.inLeaves) { ball.inLeaves = true; note = { type: "leaf" }; }
    } else ball.inLeaves = false;

    // 今いる層（橋の上 / 下）を基準に、移動先セルの床・天井を求める
    course.level(ni, pos[1] - R, lvN);
    if (ci >= 0) course.level(ci, pos[1] - R, lvC); else { lvC.floor = lvN.floor; lvC.ceil = 1e9; lvC.deck = false; }

    // 橋の側面・上層の縁に横から当たった
    if (lvN.solid && ni !== ci) {
      reflectXZ(ball, nx, nz, P.WALL_E);
      return note || { type: "wall" };
    }
    // 天井（トンネル・橋の下）
    if (ny + R > lvN.ceil) {
      ny = lvN.ceil - R - 0.01;
      if (vel[1] > 0) vel[1] = -vel[1] * 0.3;
    }

    const sNew = lvN.surf;
    const topNew = lvN.floor;
    const groundNew = topNew + R;
    if (topNew < -9000) { // 奈落（橋の下の void）を落下中
      pos[0] = nx; pos[1] = ny; pos[2] = nz;
      if (ball.onGround) ball.onGround = false;
      if (ny < CFG.BASE_Y + CFG.H_MIN - 1 || ball.t > P.MAX_SIM_SEC) { ball.moving = false; return { type: "ob" }; }
      return null;
    }

    // ---- カップマグネット（アイテム）：カップ周辺の転がるボールを強く引き寄せる ----
    if (ball.magnet && ball.onGround && !lvN.deck) {
      const cp = course.cupPos();
      const dx = nx - cp[0], dz = nz - cp[2];
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d < CFG.ITEM_FX.MAGNET_R && d > 0.05 && Math.abs(ny - cp[1]) < 1.5) {
        vel[0] -= dx / d * 9 * dt; vel[2] -= dz / d * 9 * dt;
        const hs = Math.sqrt(vel[0] * vel[0] + vel[2] * vel[2]);
        if (hs > 4) { vel[0] *= 4 / hs; vel[2] *= 4 / hs; }
      }
    }

    // ---- カップ判定 ----
    if (ni === course.cupIdx() && !lvN.deck) {
      const cp = course.cupPos();
      const dx = nx - cp[0], dz = nz - cp[2];
      const d = Math.sqrt(dx * dx + dz * dz);
      const hs = Math.sqrt(vel[0] * vel[0] + vel[2] * vel[2]);
      if (d < P.CUP_PULL_R && ny < groundNew + 0.08 && ball.onGround && hs < 3.2 && d > 0.02) {
        // 縁に寄ったボールを吸い込む（気持ちよく入るように）
        vel[0] -= dx / d * P.CUP_PULL * dt;
        vel[2] -= dz / d * P.CUP_PULL * dt;
      }
      if (d < P.CUP_R && ny < groundNew + 0.6) {
        const sp = Math.sqrt(hs * hs + vel[1] * vel[1]);
        const descending = vel[1] <= 0.5;
        if ((ball.onGround && hs <= P.CUP_ROLL_MAX) || (!ball.onGround && descending && sp <= P.CUP_DUNK_MAX) || (ball.magnet && hs <= P.CUP_ROLL_MAX * 1.6)) {
          pos[0] = cp[0]; pos[1] = cp[1] - 0.45; pos[2] = cp[2];
          ball.moving = false;
          return { type: "cup", dunk: !ball.onGround && ball.bounces === 0 };
        }
        if (ball.onGround && ball.lipCd <= 0) {
          // リップアウト：少し曲がって減速
          const ang = (Math.random() < 0.5 ? -1 : 1) * (0.25 + Math.random() * 0.35);
          const c = Math.cos(ang), s = Math.sin(ang);
          const vx = vel[0] * c - vel[2] * s, vz = vel[0] * s + vel[2] * c;
          vel[0] = vx * 0.72; vel[2] = vz * 0.72;
          ball.lipCd = 0.3;
          note = { type: "lip" };
        }
      }
    }

    // ---- 地面との接触 ----
    if (ny < groundNew) {
      const stepUp = topNew - lvC.floor;
      const cameFromAbove = pos[1] >= groundNew - 0.02;
      if (!cameFromAbove && ni !== ci && stepUp > 0.5) {
        // 段差・壁・バンパー（横から当たった）
        const hs2 = vel[0] * vel[0] + vel[2] * vel[2];
        if (lvN.kind === OBST.BUMPER) {
          reflectXZ(ball, nx, nz, P.BUMPER_E);
          const mv = course.moverVel && course.moverVel(ni);
          if (mv) { vel[0] += mv[0] * 0.8; vel[2] += mv[1] * 0.8; }
          const hs = Math.sqrt(vel[0] * vel[0] + vel[2] * vel[2]);
          // 加速は反発係数だけ（最低速度は動くバンパーに叩かれた時のみ。止まりかけの球が永久に往復しないように）
          const want = mv ? U.clamp(hs, P.BUMPER_MIN, P.BUMPER_MAX) : Math.min(hs, P.BUMPER_MAX);
          if (hs > 0.01) { vel[0] *= want / hs; vel[2] *= want / hs; }
          return { type: "bumper" };
        }
        if (ball.onGround && !lvN.obst && stepUp <= 1.01 && hs2 > 2 * g * stepUp * P.STEP_CLIMB_MARGIN) {
          // 勢いがあれば 1 段乗り上げる（エネルギーを失う）
          const k = Math.sqrt((hs2 - 2 * g * stepUp * P.STEP_CLIMB_MARGIN) / hs2);
          vel[0] *= k; vel[2] *= k;
          ny = groundNew;
        } else {
          reflectXZ(ball, nx, nz, P.WALL_E);
          return note || { type: "wall" };
        }
      } else if (isHazard(sNew)) {
        pos[0] = nx; pos[1] = groundNew - 0.3; pos[2] = nz;
        ball.moving = false;
        return { type: "water", lava: sNew === SURF.LAVA };
      } else {
        const sd = surfDef(sNew, course);
        const vy = -vel[1];
        if (!ball.onGround) {
          // 着地
          if (ball.carry === null) ball.carry = Math.sqrt((nx - ball.startPos[0]) ** 2 + (nz - ball.startPos[2]) ** 2);
          const first = ball.bounces === 0;
          const club = ball.club || {};
          if (vy > P.BOUNCE_MIN_VY) {
            let e = sd.e * (first ? (club.bounceMul || 1) : 1);
            let keep = sd.keep * (first ? (club.landKeep || 1) : 1);
            if (keep > 0.99) keep = 0.99;
            vel[1] = vy * e;
            vel[0] *= keep; vel[2] *= keep;
            ball.bounces++;
            if (vel[1] < P.BOUNCE_MIN_VY * 0.8) { vel[1] = 0; ball.onGround = true; }
            note = { type: "land", surf: sNew, first, impact: vy };
          } else {
            vel[1] = 0;
            ball.onGround = true;
            note = { type: "land", surf: sNew, first, impact: vy };
          }
          if (sNew === SURF.OB) { pos[0] = nx; pos[1] = groundNew; pos[2] = nz; ball.moving = false; return { type: "ob" }; }
        }
        ny = groundNew;
      }
    }

    // ---- ワープホール：触れたら出口へ（出口で速度 v）----
    if (sNew === SURF.WARP && !lvN.deck && ny <= groundNew + 0.05 && ball.padCd <= 0 && course.cellTopCenter) {
      const pd = course.pad(ni);
      if (pd && pd.warp) {
        const ex = course.cellTopCenter(pd.to[0], pd.to[1]);
        pos[0] = ex[0]; pos[1] = ex[1] + R + 0.3; pos[2] = ex[2];
        vel[0] = pd.v[0]; vel[1] = pd.v[1]; vel[2] = pd.v[2];
        ball.onGround = false;
        ball.padCd = 0.8;
        ball.curve = [0, 0];
        return { type: "warp", k: pd.k };
      }
    }
    // ---- ジャンプ台：触れたら打ち出す ----
    if (sNew === SURF.JUMP && !lvN.deck && ny <= groundNew + 0.05 && ball.padCd <= 0) {
      const pd = course.pad(ni);
      if (pd) {
        if (pd.keep) vel[1] = pd.v[1];
        else { vel[0] = pd.v[0]; vel[1] = pd.v[1]; vel[2] = pd.v[2]; }
        ball.onGround = false;
        ball.padCd = P.PAD_CD;
        ball.curve = [0, 0];
        pos[0] = nx; pos[1] = groundNew + 0.05; pos[2] = nz;
        return { type: "pad" };
      }
    }

    // ---- 転がり ----
    if (ball.onGround) {
      // 足元が無くなった（段差を下りる / 池へ転がり落ちる）
      if (ny > groundNew + 0.05) {
        ball.onGround = false;
      } else {
        ny = groundNew;
        vel[1] = 0;
        const sd = surfDef(sNew, course);
        // 斜面：下り方向へ加速（橋の上・障害物の上は平ら）
        let slopeA = 0;
        if (!lvN.deck && !lvN.obst && course.slope) {
          const sl = course.slope(ni);
          if (sl[0] || sl[1]) {
            vel[0] -= sl[0] * P.SLOPE_ACCEL * dt;
            vel[2] -= sl[1] * P.SLOPE_ACCEL * dt;
            slopeA = Math.sqrt(sl[0] * sl[0] + sl[1] * sl[1]) * P.SLOPE_ACCEL;
          }
        }
        // ダッシュパネル：進行方向へ加速（横ずれは減衰）
        if (sNew === SURF.BOOST && !lvN.deck) {
          const pd = course.pad(ni);
          if (pd && pd.boost) {
            const bl = Math.hypot(pd.boost[0], pd.boost[1]) || 1, ux = pd.boost[0] / bl, uz = pd.boost[1] / bl;
            const along = vel[0] * ux + vel[2] * uz;
            const lat = [vel[0] - ux * along, vel[2] - uz * along];
            const k = Math.max(0, 1 - P.BOOST_LAT_DAMP * dt);
            const na = Math.max(along, bl);
            vel[0] = ux * na + lat[0] * k; vel[2] = uz * na + lat[1] * k;
            if (!(ball.boostCd > 0)) { ball.boostCd = 0.6; note = note || { type: "boost" }; }
          }
        }
        if (ball.boostCd > 0) ball.boostCd -= dt;
        const hs = Math.sqrt(vel[0] * vel[0] + vel[2] * vel[2]);
        if (hs > 0) {
          let ns = hs - sd.roll * dt;
          ns *= Math.max(0, 1 - sd.lin * dt);
          if (ns < 0) ns = 0;
          const k = ns / hs;
          vel[0] *= k; vel[2] *= k;
        }
        if (sNew === SURF.OB) { pos[0] = nx; pos[1] = ny; pos[2] = nz; ball.moving = false; return { type: "ob" }; }
        if (Math.sqrt(vel[0] * vel[0] + vel[2] * vel[2]) < P.STOP_SPEED && slopeA < sd.roll * 0.9) {
          pos[0] = nx; pos[1] = ny; pos[2] = nz;
          vel[0] = vel[1] = vel[2] = 0;
          ball.moving = false;
          return { type: "stop" };
        }
      }
    }

    pos[0] = nx; pos[1] = ny; pos[2] = nz;
    if (ny > ball.maxY) ball.maxY = ny;
    if (ball.t > P.MAX_SIM_SEC) {
      ball.moving = false;
      vel[0] = vel[1] = vel[2] = 0;
      const i = course.idx(pos[0], pos[2]);
      if (i < 0) return { type: "ob" };
      const lv = course.level(i, pos[1] - R, lvN);
      if (lv.floor < -9000) return { type: "ob" };
      if (isHazard(lv.surf)) return { type: "water", lava: lv.surf === SURF.LAVA };
      pos[1] = lv.floor + R;
      return { type: "stop" };
    }
    return note;
  }

  // 壁反射：どの軸のセル境界をまたいだかで反転する軸を決める
  function reflectXZ(ball, nx, nz, e) {
    const pos = ball.pos, vel = ball.vel;
    const crossX = Math.floor(nx) !== Math.floor(pos[0]);
    const crossZ = Math.floor(nz) !== Math.floor(pos[2]);
    if (crossX) vel[0] = -vel[0] * e;
    if (crossZ) vel[2] = -vel[2] * e;
    if (!crossX && !crossZ) { vel[0] = -vel[0] * e; vel[2] = -vel[2] * e; }
    vel[1] *= 0.8;
    // y だけは進める（落下は続く）
    pos[1] += vel[1] * 0.001;
  }

  // tick（ms）ぶん進める。サブステップで細かく刻む。発生したイベントを配列で返す
  function advance(ball, course, wind, ms) {
    const events = [];
    if (!ball.moving) return events;
    const total = ms / 1000;
    const sp = Math.sqrt(ball.vel[0] ** 2 + ball.vel[1] ** 2 + ball.vel[2] ** 2);
    const n = Math.max(3, Math.min(40, Math.ceil(sp * total / P.SUBSTEP_MAX_MOVE)));
    const dt = total / n;
    for (let i = 0; i < n && ball.moving; i++) {
      const ev = step(ball, course, wind, dt);
      if (ev) {
        events.push(ev);
        if (ev.type === "stop" || ev.type === "water" || ev.type === "ob" || ev.type === "cup") break;
      }
    }
    return events;
  }

  // 平らなフェアウェイでの到達距離（HUD の目安表示用）。起動時に一度だけ計算してキャッシュ
  const distTable = {};
  function flatCourse(surfCode) {
    return {
      idx: (x, z) => 0, surf: () => surfCode, top: () => 0, obstTop: () => -9999,
      leafLo: () => 9999, leafHi: () => -9999, cupIdx: () => -1, cupPos: () => [0, 0, 0],
      level: (i, y, o) => { o.floor = 0; o.ceil = 1e9; o.surf = surfCode; o.deck = false; o.kind = 0; o.solid = false; o.obst = false; return o; },
      pad: () => null, slope: null,
    };
  }
  function simulateDistance(club, power, surfCode) {
    const ball = create([0, P.BALL_R, 0]);
    launch(ball, [0, 1], shotOpts(club, power, 1, 0));
    const c = flatCourse(surfCode || (club.putter ? SURF.GREEN : SURF.FAIRWAY));
    for (let i = 0; i < 1000 && ball.moving; i++) advance(ball, c, [0, 0], 50);
    return { total: ball.pos[2], carry: ball.carry === null ? ball.pos[2] : ball.carry };
  }
  function estimate(club, power) {
    if (!distTable[club.id]) {
      const arr = [];
      for (let k = 0; k <= 10; k++) arr.push(simulateDistance(club, k / 10));
      distTable[club.id] = arr;
    }
    const arr = distTable[club.id];
    const f = U.clamp(power, 0, 1) * 10;
    const i0 = Math.floor(f), i1 = Math.min(10, i0 + 1), t = f - i0;
    return {
      total: U.lerp(arr[i0].total, arr[i1].total, t),
      carry: U.lerp(arr[i0].carry, arr[i1].carry, t),
    };
  }

  // クラブ・パワー・ライ補正から launch 用パラメータを作る
  function shotOpts(club, power, powerMul, curveAccel) {
    return {
      speed: club.vmax * Math.sqrt(U.clamp(power, 0, 1.2)) * powerMul,
      loftDeg: club.loft,
      putter: club.putter,
      curveAccel: curveAccel || 0,
      landKeep: club.landKeep,
      bounceMul: club.bounceMul,
    };
  }

  // 外から力を加える（爆発・竜巻など）。止まっているボールも飛ぶ
  function push(ball, v) {
    if (!ball.moving) {
      ball.t = 0; ball.bounces = 0; ball.curve = [0, 0]; ball.club = null; ball.lipCd = 0;
      ball.carry = null; ball.startPos = ball.pos.slice(); ball.maxY = ball.pos[1];
    }
    ball.vel[0] += v[0]; ball.vel[1] += v[1]; ball.vel[2] += v[2];
    if (v[1] > 0.5) { ball.onGround = false; ball.pos[1] += 0.05; }
    ball.moving = true;
  }

  // 落下予測（曲がり・ランダムなし）。{ carry:[x,y,z], rest:[x,y,z], path:[[x,y,z]...], end:'stop'|'water'|'ob'|'cup' }
  function predict(fromPos, dir, opts, course, wind) {
    const b = create(fromPos);
    const o = Object.assign({}, opts, { curveAccel: 0 });
    launch(b, dir, o);
    const path = [b.pos.slice()];
    let carry = null, end = "stop", acc = 0;
    for (let i = 0; i < 700 && b.moving; i++) {
      const evs = advance(b, course, wind, 50);
      acc += 50;
      if (!b.onGround && acc >= 150) { acc = 0; path.push(b.pos.slice()); }
      for (const e of evs) {
        if (e.type === "land" && carry === null) carry = b.pos.slice();
        if (end === "stop" && (e.type === "water" || e.type === "ob" || e.type === "cup")) { end = e.type; b.moving = false; }
      }
    }
    path.push(b.pos.slice());
    return { carry: carry || b.pos.slice(), rest: b.pos.slice(), path, end };
  }

  // 弾道（CFG.TRAJ の 1 つ）をショット設定に反映。パターと標準はそのまま
  function withTraj(opts, t) {
    if (!t || opts.putter || t.id === "mid") return opts;
    return Object.assign({}, opts, {
      loftDeg: Math.min(70, opts.loftDeg * t.loftMul + t.loftAdd), speed: opts.speed * t.speedMul,
      landKeep: (opts.landKeep || 1) * t.keepMul, bounceMul: (opts.bounceMul || 1) * t.bounceMul,
    });
  }

  return { create, launch, step, advance, estimate, shotOpts, simulateDistance, push, predict, withTraj };
})();
