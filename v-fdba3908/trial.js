// 网页版的 10 关。App 版的关卡表 app/levels.js 也引用它们，所以这里改了，两版一起变。
// 每一关怎么写见 rules.js 开头。每样新东西先单独出现一关，再用一关，最后混在一起。解法用 node check.mjs 看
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
