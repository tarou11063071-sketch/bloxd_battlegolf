// =====================================================================
// courses_battle/00_index.js  ―  バトルゴルフのステージ登録（6 ステージ × 5 ホール = 30 ホール）
//
//  各ステージファイル（01_meadow.js 〜 06_neon.js）は純粋なデータ（設計図）だけを持つ。
//  形式は 03_courses_normal.js と同じ + 以下：
//    theme : CFG.THEMES のキー（ブロック・地面挙動の上書き）
//    items : [[x, z], ...]  アイテムボックスの位置（void / 水の上は自動で除外）
//  ステージ定義： { no, id, name, theme(表示名), themeId, planned(予定ホール数), holes:[設計図...] }
//  まだ 5 ホール揃っていないステージは planned との差を「予定」として表示する（遊べるのは収録分だけ）。
// =====================================================================

const BattleCourses = (() => {
  let cache = null;
  function list() {
    if (cache) return cache;
    const raw = [STAGE_MEADOW, STAGE_DESERT, STAGE_ICE, STAGE_LAVA, STAGE_SKY, STAGE_NEON];
    cache = raw.map((st, k) => {
      const holes = st.holes.map((h, i) => Object.assign({ theme: st.themeId, id: "B" + (k + 1) + "-" + (i + 1) }, h));
      return Object.assign({}, st, { no: k + 1, holes });
    });
    return cache;
  }
  function stage(n) { const l = list(); return l[(n | 0) - 1] || l[0]; }
  function count() { return list().length; }
  function all() { return list(); }
  return { stage, count, all };
})();
