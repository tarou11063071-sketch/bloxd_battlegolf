// =====================================================================
// 08_main.js  ―  Bloxd.io コールバック登録（エントリポイント）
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

tick = (ms) => {
  guard("tick", () => {
    golfBoot();
    Golf.tick(ms || 50);
  });
};

onPlayerJoin = (playerId) => {
  guard("onPlayerJoin", () => {
    golfBoot();
    A.quiet("setClientOptions", playerId, {
      invincible: true,
      fallDamage: false,
      customButtons: [{ id: "golf_shot", icon: "flag", keycode: "KeyF", description: "ショット（右クリックと同じ）" }],
    });
    Golf.onJoin(playerId);
  });
};

onPlayerLeave = (playerId) => {
  guard("onPlayerLeave", () => Golf.onLeave(playerId));
};

// 右クリック / E / タップ：長押し中は 50〜150ms ごとに繰り返し呼ばれるので Golf 側で押下判定する
onPlayerAltAction = (playerId, x, y, z, block, targetEId) => {
  guard("onPlayerAltAction", () => Golf.onAltAction(playerId));
};

// 予備：右クリックが onPlayerClick 側にだけ届く環境向け（AltAction と同時に来ても押下判定で 1 回にまとまる）
// ※ onPlayerAttemptAltAction で "preventAction" を返すと onPlayerAltAction 自体が止まる恐れがあるので使わない
onPlayerClick = (playerId, wasAltClick) => {
  if (!wasAltClick) return;
  guard("onPlayerClick", () => Golf.onAltAction(playerId));
};

onPlayerPressedButton = (playerId, buttonId) => {
  guard("onPlayerPressedButton", () => { if (buttonId === "golf_shot") Golf.onAltAction(playerId); });
};

onPlayerSelectInventorySlot = (playerId, slotIndex) => {
  guard("onPlayerSelectInventorySlot", () => Golf.onSelectSlot(playerId, slotIndex));
};

onPlayerChat = (playerId, chatMessage) => {
  let r;
  guard("onPlayerChat", () => { r = Golf.onChat(playerId, chatMessage); });
  return r;
};

onBlockStandStart = (playerId, x, y, z, blockName) => {
  guard("onBlockStandStart", () => Golf.onStandStart(playerId, x, y, z, blockName));
};

// コース・ロビーのブロックは壊させない（それ以外の場所はワールド主が自由に編集できる）
onPlayerAttemptChangeBlock = (playerId, x, y, z) => {
  let r;
  guard("onPlayerAttemptChangeBlock", () => { if (Golf.inSession(playerId) || Golf.isProtected(x, y, z)) r = "preventChange"; });
  return r;
};

// ラウンド中はクラブを捨てられない
onPlayerDropItem = (playerId) => (Golf.inSession(playerId) ? "preventDrop" : undefined);

onRespawnRequest = (playerId) => {
  let pos;
  guard("onRespawnRequest", () => { pos = Golf.Lobby.spawn(); });
  return pos;
};
