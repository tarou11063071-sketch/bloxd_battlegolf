// =====================================================================
// courses_battle/05_sky.js  ―  STAGE 5「空中島」：浮島を細い橋でつなぐ。島の外は奈落（OB）
//   （1 ホール収録 / 5 予定）  ※ void で全面を空にしてから島を塗る。obBorder: 0
// =====================================================================

const STAGE_SKY = {
  id: "sky", name: "スカイアイランズ", theme: "空中島", themeId: "sky", planned: 5,
  holes: [
    {
      name: "浮島めぐり", par: 4, desc: "島から島へ。橋から落ちないように走れ！",
      size: [70, 130], wind: [3, 8], tee: [20, 10], cup: [50, 116], obBorder: 0,
      paint: [
        { s: "void", rect: [0, 0, 69, 129] },
        { s: "rough", circle: [20, 12, 9] },
        { s: "fairway", circle: [20, 12, 6] },
        { s: "rough", path: [[20, 18], [26, 44]], w: 3 },
        { s: "rough", circle: [28, 52, 11] },
        { s: "fairway", circle: [28, 52, 8] },
        { s: "rough", path: [[34, 60], [46, 84]], w: 3 },
        { s: "rough", circle: [48, 90, 9] },
        { s: "fairway", circle: [48, 90, 6] },
        { s: "rough", path: [[48, 98], [50, 108]], w: 3 },
        { s: "rough", circle: [50, 116, 9] },
        { s: "green", circle: [50, 116, 6] },
        { s: "bunker", circle: [28, 60, 2.5] },
      ],
      trees: [[14, 48], [56, 86]],
      items: [[24, 16], [24, 30], [30, 52], [40, 72], [48, 90], [46, 112]],
    },
  ],
};
