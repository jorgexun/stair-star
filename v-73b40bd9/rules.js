// 「各就各位」的规则，不含任何画面。游戏和 check.mjs 共用这一份。
//
// 楼梯有 top 级（1..top），第 0 级和第 top+1 级是两头的墙。
// 转动楼梯时所有人同时走一级，dir = 1 往上，-1 往下。
// 被墙、关着的门、或前面走不动的人挡住，就留在原来那级，跟着楼梯转走。
// 机关：plate 那级有人站着，door 那级的门才开。

// who 是人的样子（0 红色光头，1 蓝色礼帽，2 绿色尖帽），at 是起点，to 是要站的那级。
// turn 只管开局的朝向，和规则无关：整座楼梯再往右转开几级，负数往左。
// pushed 也和规则无关：过关后有人被吵醒，来把楼梯推倒。最后一关总是这样，不用写
export const LEVELS = [
  { top: 12, turn: -1, people: [{ who: 0, at: 3, to: 9 }] },
  { top: 14, people: [{ who: 0, at: 3, to: 10 }, { who: 1, at: 7, to: 12 }] },
  { top: 16, walls: [6], people: [{ who: 0, at: 4, to: 1 }, { who: 1, at: 8, to: 10 }] },
  { top: 16, pushed: true, door: { plate: 8, at: 10 }, people: [{ who: 0, at: 4, to: 7 }, { who: 1, at: 6, to: 15 }] },
  // 从这里开始三个人
  { top: 16, door: { plate: 5, at: 3 }, people: [{ who: 0, at: 1, to: 6 }, { who: 1, at: 4, to: 8 }, { who: 2, at: 14, to: 11 }] },
  { top: 16, door: { plate: 6, at: 4 }, people: [{ who: 0, at: 5, to: 3 }, { who: 1, at: 7, to: 11 }, { who: 2, at: 9, to: 13 }] },
  { top: 18, walls: [11], door: { plate: 14, at: 4 }, people: [{ who: 0, at: 1, to: 8 }, { who: 1, at: 3, to: 10 }, { who: 2, at: 13, to: 17 }] },
  { top: 16, walls: [8], door: { plate: 14, at: 6 }, people: [{ who: 0, at: 5, to: 1 }, { who: 1, at: 7, to: 3 }, { who: 2, at: 10, to: 12 }] },
];

export const pushed = i => i === LEVELS.length - 1 || !!LEVELS[i].pushed;
export const start = lv => lv.people.map(p => p.at);
export const won = (lv, pos) => pos.every((k, i) => k === lv.people[i].to);
export const isWall = (lv, k) => k <= 0 || k > lv.top || (lv.walls ?? []).includes(k);
export const doorOpen = (lv, pos) => !!lv.door && pos.includes(lv.door.plate);

export function step(lv, pos, dir) {
  const next = pos.slice();
  const open = doorOpen(lv, pos);
  // 走在最前面的人先动，后面的人才知道前面有没有让开
  const order = pos.map((_, i) => i).sort((a, b) => (pos[b] - pos[a]) * dir);
  let ahead = null;
  for (const i of order) {
    const k = pos[i] + dir;
    const shut = isWall(lv, k) || (lv.door?.at === k && !open);
    if (!shut && k !== ahead) next[i] = k;
    ahead = next[i];
  }
  return next;
}
