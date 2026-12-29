// 「各就各位」的规则，不含任何画面，也不含关卡。游戏和 check.mjs 共用这一份。
//
// 楼梯有 top 级（1..top），第 0 级和第 top+1 级是两头的墙。
// 转动楼梯时所有人同时走一级，dir = 1 往上，-1 往下。
// 被墙、关着的门、或前面走不动的人挡住，就留在原来那级，跟着楼梯转走。
// 机关：plate 那级有人站着，door 那级的门才开；hole 那级没有台阶，走到那里就掉下去（见 step）；asleep 那级睡着灰人。

// 关卡有两份：网页版的在 trial.js，App 版的在 app/levels.js。一关这样写，用不到的不写：
//   { top: 16, walls: [7], hole: 15, door: { plate: 8, at: 4 }, asleep: 5, people: [{ who: 0, at: 2, to: 9 }, …] }
// who 是人的样子（0 红色光头，1 蓝色礼帽，2 绿色尖帽），at 是起点，to 是要站的那级。
// 还有两样和规则无关。turn 管开局的朝向：整座楼梯再往右转开几级，负数往左。灰人歪着睡，开局要让他在正面附近，在侧面看不出来他歪着。
// pushed：过关后有人被吵醒，来把楼梯推倒。最后一关总是这样，不用写。

// 灰人：asleep 是他睡在哪级。他没有自己的台阶，停在哪里都不影响过关。
// 睡着不走。有人撞到他，他就醒：撞的这一步两个人都不动，从下一步起他和大家一起走，规矩也和大家一样。醒了就不再睡。
export const GREY = 3;   // 他的样子，接在红蓝绿后面
export const crowd = lv => lv.asleep ? [...lv.people, { who: GREY, at: lv.asleep }] : lv.people;   // 楼梯上的所有人，他总是最后一个

export const start = lv => crowd(lv).map(p => p.at);
export const won = (lv, pos) => lv.people.every((p, i) => pos[i] === p.to);
export const wakes = (pos, dir) => pos.includes(pos.at(-1) - dir);   // 他睡着的时候，这一步会不会有人撞到他
export const isWall = (lv, k) => k <= 0 || k > lv.top || (lv.walls ?? []).includes(k);
export const doorOpen = (lv, pos) => !!lv.door && pos.includes(lv.door.plate);

// 洞：hole 那级没有台阶，正下方一整圈是第 hole - TURN 级，中间什么也没有。走到那里的人直直掉到下面那级，头顶的数字正好变 12。
// 下面那级要是有人，或者刚好有人走上去，就没地方落，他留在洞边，和被挡住一样。
export const TURN = 12;
// asleep：灰人还睡着。kept 是留在洞边的那个人，外面不用给
export function step(lv, pos, dir, asleep, kept) {
  const next = pos.slice();
  const open = doorOpen(lv, pos), shut = k => isWall(lv, k) || (lv.door?.at === k && !open);
  // 走在最前面的人先动，后面的人才知道前面有没有让开
  const order = pos.map((_, i) => i).sort((a, b) => (pos[b] - pos[a]) * dir);
  let ahead = null;
  for (const i of order) {
    const k = pos[i] + dir;
    if (i !== kept && !(asleep && i === pos.length - 1) && !shut(k) && k !== ahead) next[i] = k;
    ahead = next[i];
  }
  const i = next.indexOf(lv.hole), under = lv.hole - TURN;
  if (i < 0) return next;
  if (shut(under) || next.includes(under)) return step(lv, pos, dir, asleep, i);
  next[i] = under;
  return next;
}
