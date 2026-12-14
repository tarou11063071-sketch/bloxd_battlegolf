// =====================================================================
// 13_main.js  ―  Bloxd.io コールバック登録（エントリポイント）
// すべての callback は guard() で包み、例外でワールドコードが止まらないようにする。
// =====================================================================

let __golfBooted = false;
function golfBoot() {
  if (__golfBooted) return;
  __golfBooted = true;
  guard("resolveBlocks", () => Blocks.resolveAll());
  // 距離テーブルを先に計算しておく（初回ショット時のカクつき防止）
  guard("distTable", () => { for (const c of CFG.CLUBS) BallPhysics.estimate(c, 1); });
  Log.info(CFG.TITLE + " " + CFG.VERSION + " booted");
}

const Main = (() => {
  let hudAcc = 0, slowAcc = 0, orphanAcc = CFG.ORPHAN_SWEEP_MS; // 起動直後に 1 回掃除する
  const joined = {};

  // 管理外メッシュの掃除範囲：3 つのアリーナ全体（レーザー等の高さ込み）+ ホーム・待機部屋
  function sweepRects() {
    const out = Hub.regions();
    for (const k in CFG.ARENAS) {
      const a = CFG.ARENAS[k];
      const e = BuilderStatic.extent();
      out.push([[a.x + e.x0 - 4, BuilderStatic.floorY() - 4, a.z + e.z0 - 4], [a.x + e.x1 + 4, BuilderStatic.clearTop() + 45, a.z + e.z1 + 4]]);
    }
    return out;
  }

  function tick(ms) {
    golfBoot();
    Timers.run();
    MeshMgr.sweep();          // 寿命切れの演出メッシュを必ず削除
    Hub.tick(ms);
    Core.tick(ms);
    hudAcc += ms; slowAcc += ms; orphanAcc += ms;
    if (hudAcc >= CFG.HUD_INTERVAL_MS) { hudAcc = 0; guard("hud", () => UI.refreshAll()); }
    if (slowAcc >= 1000) {
      slowAcc = 0;
      // ワールドコードの再起動直後など、onPlayerJoin が来ないまま居るプレイヤーも迎え入れる
      for (const pid of A.quiet("getPlayerIds") || []) if (!joined[pid]) guard("lateJoin", () => onJoin(pid));
      guard("rescue", () => Hub.rescue());
    }
    // 再起動前に作られた旗・ボール・端末など、記録に無いメッシュを消す
    if (orphanAcc >= CFG.ORPHAN_SWEEP_MS) { orphanAcc = 0; guard("orphans", () => MeshMgr.sweepOrphans(sweepRects())); }
  }

  const BUTTONS = [
    { id: "golf_shot", icon: "flag", keycode: "KeyF", description: "ショット（右クリックと同じ）" },
    { id: "aim_left", icon: "arrow-left", keycode: "ArrowLeft", description: "方向を左へ" },
    { id: "aim_right", icon: "arrow-right", keycode: "ArrowRight", description: "方向を右へ" },
    { id: "aim_cancel", icon: "xmark", keycode: "KeyX", description: "ショットをキャンセル" },
    { id: "retry", icon: "rotate-left", keycode: "KeyR", description: "スコアアタック：即リトライ" },
    { id: "traj", icon: "arrows-up-down", keycode: "KeyT", description: "弾道切替（標準 / 高弾道 / 低弾道）" },
    { id: "dive", icon: "person-running", keycode: "KeyV", description: "バトル：ダイブ（回避・アイテム奪取）" },
    { id: "aim_view", icon: "map", keycode: "KeyM", description: "構えの視点切替（ボールの後ろ / マップ）" },
  ];

  function onJoin(pid) {
    if (joined[pid]) return;
    joined[pid] = true;
    golfBoot();
    A.quiet("setClientOptions", pid, { invincible: true, fallDamage: false, customButtons: BUTTONS });
    Core.giveClubs(pid);
    Core.clearExtraSlots(pid);
    Coins.init(pid);
    Hub.onJoin(pid);
    UI.msg(pid, "⛳ " + CFG.TITLE + " へようこそ！ ホームの端末（バトルゴルフ / ゴルフ / スコアアタック）を右クリックして待機部屋へ（!help で操作説明）", "#aaffaa");
  }

  function onLeave(pid) {
    delete joined[pid];
    Core.leave(pid);
    Hub.onLeave(pid);
    UI.forget(pid);
  }

  function onChat(pid, raw) {
    const m = String(raw || "").trim().toLowerCase();
    const s = Core.sessionOf(pid);
    const parts = m.split(/\s+/);
    switch (parts[0]) {
      case "!help": UI.help(pid); return false;
      case "!score":
      case "!card": if (s) { UI.scorecard(pid); return false; } if (parts[0] === "!score") { Hub.goRoom(pid, "score"); } return false;
      case "!home": case "!lobby": if (!s) Hub.sendHome(pid); else UI.msg(pid, "ラウンド中です（!quit で抜ける）", "#ffcc66"); return false;
      case "!golf": case "!normal": if (!s) Hub.goRoom(pid, "normal"); return false;
      case "!battle": if (!s) Hub.goRoom(pid, "battle"); return false;
      case "!sa": case "!scoreattack": if (!s) Hub.goRoom(pid, "score"); return false;
      case "!join": case "!start": case "!solo": {
        if (s) return false;
        const w = Hub.info(pid).where;
        if (w === "hub") { UI.msg(pid, "先に端末から待機部屋へ移動してください（!golf / !score / !battle）", "#ffcc66"); return false; }
        Hub.entry(pid, w, parts[0] !== "!join");
        return false;
      }
      case "!stage": Hub.setStage(pid, parts[1]); return false;
      case "!cpu": Hub.cpuCommand(pid, parts.slice(1)); return false;
      case "!retry": if (s && s.rules.onRetry) s.rules.onRetry(s, s.P[pid]); return false;
      case "!restart": if (s && s.rules.restart) s.rules.restart(s); return false;
      case "!end": case "!quit":
        if (s) {
          if (s.order.length <= 1) { Core.end(s, false); }
          else { UI.broadcastIn(s.order, Core.pname(pid) + " がラウンドを抜けました", "#ffaaaa"); Core.leave(pid); Core.clearExtraSlots(pid); Hub.sendToRoom(pid, s.mode); }
        }
        return false;
      default: return undefined;
    }
  }

  return { tick, onJoin, onLeave, onChat };
})();

tick = (ms) => { guard("tick", () => Main.tick(ms || 50)); };

onPlayerJoin = (playerId) => { guard("onPlayerJoin", () => Main.onJoin(playerId)); };

onPlayerLeave = (playerId) => { guard("onPlayerLeave", () => Main.onLeave(playerId)); };

// 右クリック / E / タップ：長押し中は 50〜150ms ごとに繰り返し呼ばれるので Core 側で押下判定する
onPlayerAltAction = (playerId, x, y, z, block, targetEId) => {
  guard("onPlayerAltAction", () => {
    if (Hub.onAltAction(playerId, x, y, z, targetEId)) return;
    Core.onAltAction(playerId);
  });
};

// 予備：右クリックが onPlayerClick 側にだけ届く環境向け（AltAction と同時に来ても押下判定で 1 回にまとまる）
// ※ onPlayerAttemptAltAction で "preventAction" を返すと onPlayerAltAction 自体が止まる恐れがあるので使わない
onPlayerClick = (playerId, wasAltClick) => {
  if (!wasAltClick) return;
  guard("onPlayerClick", () => Core.onAltAction(playerId));
};

onPlayerPressedButton = (playerId, buttonId) => {
  guard("onPlayerPressedButton", () => {
    if (buttonId === "golf_shot") Core.onAltAction(playerId);
    else Core.onButton(playerId, buttonId, true);
  });
};

onPlayerReleasedButton = (playerId, buttonId) => {
  guard("onPlayerReleasedButton", () => Core.onButton(playerId, buttonId, false));
};

onPlayerSelectInventorySlot = (playerId, slotIndex) => {
  guard("onPlayerSelectInventorySlot", () => Core.onSelectSlot(playerId, slotIndex));
};

onPlayerChat = (playerId, chatMessage) => {
  let r;
  guard("onPlayerChat", () => { r = Main.onChat(playerId, chatMessage); });
  return r;
};

onBlockStandStart = (playerId, x, y, z, blockName) => {
  guard("onBlockStandStart", () => Hub.onStandStart(playerId, x, y, z, blockName));
};

// コース・ホーム・待機部屋のブロックは壊させない（それ以外の場所はワールド主が自由に編集できる）
onPlayerAttemptChangeBlock = (playerId, x, y, z) => {
  let r;
  guard("onPlayerAttemptChangeBlock", () => { if (Core.sessionOf(playerId) || Hub.isProtected(x, y, z)) r = "preventChange"; });
  return r;
};

// クラブは捨てられない。バトルのアイテム（6〜8 番）は Q で「捨てる」（地面には落とさない）
onPlayerDropItem = (playerId, x, y, z, itemName, itemAmount, fromIdx) => {
  let r = "preventDrop";
  guard("onPlayerDropItem", () => {
    const s = Core.sessionOf(playerId);
    if (s && s.rules.onDrop && s.P[playerId] && s.rules.onDrop(s, s.P[playerId], fromIdx)) r = "allowButNoDroppedItemCreated";
  });
  return r;
};

// バトル中のクラブ殴り：ダメージの代わりにスタン＋スピードブースト。それ以外の PvP ダメージは無効
onPlayerDamagingOtherPlayer = (attackingPlayer, damagedPlayer) => {
  guard("onPlayerDamagingOtherPlayer", () => {
    const s = Core.sessionOf(attackingPlayer);
    if (s && s.mode === "battle" && Core.sessionOf(damagedPlayer) === s && s.rules.clubHit) s.rules.clubHit(s, attackingPlayer, damagedPlayer);
  });
  return "preventDamage";
};
// CPU ライバル（メッシュ）を殴った
onPlayerDamagingMeshEntity = (playerId, damagedId) => {
  guard("onPlayerDamagingMeshEntity", () => { Cpu.onMeshHit(playerId, damagedId); });
};
// ゲーム中は倒れない
onAttemptKillPlayer = (killedPlayer) => {
  let r;
  guard("onAttemptKillPlayer", () => { if (Core.sessionOf(killedPlayer) || Hub.known(killedPlayer)) r = "preventDeath"; });
  return r;
};

onRespawnRequest = (playerId) => {
  let pos;
  guard("onRespawnRequest", () => { pos = Core.rescuePos(playerId) || Hub.hubSpawn(); });
  return pos;
};
