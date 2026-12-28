// 「各就各位」的规则，不含任何画面。游戏和 check.mjs 共用这一份。
//
// 楼梯有 top 级（1..top），第 0 级和第 top+1 级是两头的墙。
// 转动楼梯时所有人同时走一级，dir = 1 往上，-1 往下。
// 被墙、关着的门、或前面走不动的人挡住，就留在原来那级，跟着楼梯转走。
// 机关：plate 那级有人站着，door 那级的门才开；hole 那级没有台阶，走到那里就掉下去（见 step）。

// who 是人的样子（0 红色光头，1 蓝色礼帽，2 绿色尖帽），at 是起点，to 是要站的那级。
// turn 只管开局的朝向，和规则无关：整座楼梯再往右转开几级，负数往左。
// pushed 也和规则无关：过关后有人被吵醒，来把楼梯推倒。最后一关总是这样，不用写
// 每样新东西先单独出现一关，再用一关，最后混在一起。解法用 node check.mjs 看
export const LEVELS = [
  // 走
  { top: 12, turn: -1, people: [{ who: 0, at: 3, to: 9 }] },
  // 走到头会停，两个人的距离就变了
  { top: 14, people: [{ who: 0, at: 3, to: 10 }, { who: 1, at: 7, to: 12 }] },
  // 墙。过关后楼梯被推倒，重新拼起来就少了一级，后面开始有洞
  { top: 16, pushed: true, walls: [6], people: [{ who: 0, at: 4, to: 1 }, { who: 1, at: 8, to: 10 }] },
  // 洞。往下有墙，只能往上走，掉下去绕过它
  { top: 16, walls: [7], hole: 14, people: [{ who: 0, at: 10, to: 4 }] },
  // 两个人用洞换位置
  { top: 16, hole: 14, people: [{ who: 0, at: 4, to: 9 }, { who: 1, at: 10, to: 5 }] },
  // 门
  { top: 16, door: { plate: 8, at: 10 }, people: [{ who: 0, at: 4, to: 7 }, { who: 1, at: 6, to: 15 }] },
  // 洞和门：先蓝给红开门，掉下去以后红再给蓝开门
  { top: 16, hole: 15, door: { plate: 8, at: 4 }, people: [{ who: 0, at: 2, to: 9 }, { who: 1, at: 7, to: 5 }] },
  // 从这里开始三个人。门
  { top: 16, door: { plate: 5, at: 3 }, people: [{ who: 0, at: 1, to: 6 }, { who: 1, at: 4, to: 8 }, { who: 2, at: 14, to: 11 }] },
  // 洞。红和蓝挨着走，只有蓝该掉下去
  { top: 16, hole: 14, people: [{ who: 0, at: 6, to: 11 }, { who: 1, at: 7, to: 1 }, { who: 2, at: 15, to: 6 }] },
  // 洞和门
  { top: 16, hole: 14, door: { plate: 5, at: 6 }, people: [{ who: 0, at: 1, to: 7 }, { who: 1, at: 4, to: 1 }, { who: 2, at: 9, to: 4 }] },
];

export const pushed = i => i === LEVELS.length - 1 || !!LEVELS[i].pushed;
export const start = lv => lv.people.map(p => p.at);
export const won = (lv, pos) => pos.every((k, i) => k === lv.people[i].to);
export const isWall = (lv, k) => k <= 0 || k > lv.top || (lv.walls ?? []).includes(k);
export const doorOpen = (lv, pos) => !!lv.door && pos.includes(lv.door.plate);

// 洞：hole 那级没有台阶，正下方一整圈是第 hole - TURN 级，中间什么也没有。走到那里的人直直掉到下面那级，头顶的数字正好变 12。
// 下面那级要是有人，或者刚好有人走上去，就没地方落，他留在洞边，和被挡住一样。
export const TURN = 12;
// kept 是留在洞边的那个人，外面不用给
export function step(lv, pos, dir, kept) {
  const next = pos.slice();
  const open = doorOpen(lv, pos), shut = k => isWall(lv, k) || (lv.door?.at === k && !open);
  // 走在最前面的人先动，后面的人才知道前面有没有让开
  const order = pos.map((_, i) => i).sort((a, b) => (pos[b] - pos[a]) * dir);
  let ahead = null;
  for (const i of order) {
    const k = pos[i] + dir;
    if (i !== kept && !shut(k) && k !== ahead) next[i] = k;
    ahead = next[i];
  }
  const i = next.indexOf(lv.hole), under = lv.hole - TURN;
  if (i < 0) return next;
  if (shut(under) || next.includes(under)) return step(lv, pos, dir, i);
  next[i] = under;
  return next;
}
