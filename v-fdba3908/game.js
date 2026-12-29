// 状态、手感和每一帧的推进。不含任何画面和声音：每帧把要画的东西整理成 view 交给 draw，有声响的事告诉 hear。
import { TURN, crowd, start, won, wakes, doorOpen, step } from './rules.js';

// ---- 手感，想调就改这里 ----
export const FEEL = {
  follow: 0.85,   // 手指走多远算一级：1 = 楼梯外沿正好跟着手指，越小转得越快
  notch: 0.6,     // 每一级的“咔哒”吸附感，0 = 完全顺滑，不要超过 0.9
  glide: 0.13,    // 松手后按当时的速度再滑多少秒
  glideMax: 5,    // 一甩最多多走几级
  settle: 14,     // 停下来的快慢，越大越干脆
  commit: 0.88,   // 一级走到多少就算数：太接近 1，看着到了却没算
  jam: 0.22,      // 所有人都走不动时，楼梯还能拽动多少级
  thump: 0.35,    // 走不动时手指拖到多少级，才听见撞上去的那一声
  home: 0.09,     // 重来时走回起点，最远的那个人每级走几秒
  near: 5,        // 滑杆松手时离正中不到几个像素，就自己落回正中
  coast: 2.4,     // 过关后随便转着玩，松手后停下来的快慢，越小滑得越久
  coastMax: 14,   // 最快一秒转多少弧度
};

// ---- 掉进洞里 ----
// 他像平时一样走出去，好像那里还有一级，走到了才发现脚下是空的：轻轻一蹦，直直掉下一整圈，正好 12 级，落地蹲一下。
// 规则马上就把人放到下面那级，画面随后追上。这时候要是楼梯又转了几级，他落地以后再快走几步赶上。
export const FALL = {
  hop: 0.3,       // 掉下去以前往上蹦多高
  pull: 120,      // 越落越快的劲头
  dent: 0.16,     // 落地蹲多久
  hurry: 16,      // 落地以后一秒走几级去赶上
  wait: 0.2,      // 下一步会撞上正在掉的人时，楼梯最多先转多少级
};
const FLING = Math.sqrt(2 * FALL.hop * FALL.pull), AIRTIME = (FLING + Math.sqrt(FLING ** 2 + 2 * FALL.pull * TURN)) / FALL.pull;   // 起跳多快，几秒落地
const SHORT = 1 - FEEL.commit + FEEL.notch * Math.sin(2 * Math.PI * FEEL.commit) / (2 * Math.PI);   // 一级算数的时候，画面上还差多少没走到

// ---- 重来时跳回去 ----
// 先往外跳出楼梯，再转到自己那级的外面，跳进去站好。先换高度再转。
// 几个人一起跳，算一下路上谁和谁会碰到，会碰到的就让一个人走外面一条跑道。平时都贴着楼梯，免得在手机上飞出画面。
// 每一样是从路上的几成开始，到几成做完
const LEAP = { far: 2.6, lane: 1, leave: [0, 0.25], rise: [0.19, 0.5], turn: [0.32, 0.78], enter: [0.74, 1], hop: 0.6, over: 0.3, least: 0.85 };   // far 是跳出去多远，刚好离开台阶的外沿；lane 是外面一条跑道再远多少，要比 BODY 宽；over 是往上跳的人每高一级，半路再多跳高多少；least 是最快几秒
const ease = (x, [a, b]) => soft(clamp((x - a) / (b - a), 0, 1));
// 跳到路上的几成时在哪：s 是在哪级的方向，y 是多高，out 是离他平时走的地方多远。leap 是从哪起跳，here 是落到哪级
function soar({ s, y, out, far }, here, x) {
  const { leave, rise, turn, enter, hop, over } = LEAP, up = ease(x, rise), goal = footing(here), arch = clamp((goal - y) * over, 0, 2) * Math.sin(Math.PI * clamp((x - rise[0]) / (enter[0] - rise[0]), 0, 1));
  return {
    s: s + (here - s) * ease(x, turn),
    y: y * (1 - up) + goal * up + arch + hop * (Math.sin(Math.PI * clamp(x / leave[1], 0, 1)) + Math.sin(Math.PI * clamp((x - enter[0]) / (1 - enter[0]), 0, 1))),
    out: x < enter[0] ? out + (far - out) * ease(x, leave) : far * (1 - ease(x, enter)),
  };
}
// 两个人跳回去的路上，从几成开始往后会不会碰到。BODY 是身子连帽子多高、多宽，都留了一点余地；PATH 是平时走的地方离柱子多远
const BODY = [2.6, 0.98], PATH = 3.7;
function meet(a, toA, b, toB, since = 0) {
  for (let x = since; x <= 1; x += 1 / 120) {
    const p = soar(a, toA, x), q = soar(b, toB, x), f = PATH + p.out, g = PATH + q.out;
    if (Math.abs(p.y - q.y) < BODY[0] && f * f + g * g - 2 * f * g * Math.cos((p.s - q.s) * D) < BODY[1] ** 2) return true;
  }
  return false;
}
// 走到小数的一级 s 时，脚有多高
function footing(s) {
  const k = Math.floor(s), f = s - k;
  const q = clamp((f - 0.05) / 0.26, 0, 1);   // 身子有半级宽，前脚碰到上一级的边之前就要抬到位，下来时后脚离开了才落
  return k + q * q * (3 - 2 * q) + 0.16 * Math.sin(Math.PI * f);
}

// ---- 开头的演示 ----
// 在弹窗里循环播放，到玩家点了 ✓ 为止：一只手先在楼梯上左右滑一次，再到底下的滑杆上左右滑一次。两次动作一样，只有位置不同，看得出来区别在哪。
// 每一行是 [第几秒, 多少]，中间慢起慢收。steps 是楼梯转到第几级，pan 是视角转了半圈的几成，down 是手从楼梯（0）挪到了滑杆（1），
// press 是按下去几成，seen 是看得见几成。long 是一遍多长
const GUIDE = {
  steps: [[0.6, 0], [1.8, 2], [2.2, 2], [3.4, 0]],
  pan: [[4.6, 0], [5.8, 0.5], [6.1, 0.5], [7.3, 0]],
  down: [[3.6, 0], [4.25, 1]],
  press: [[0.35, 0], [0.55, 1], [3.4, 1], [3.6, 0], [4.25, 0], [4.45, 1], [7.3, 1], [7.5, 0]],
  seen: [[0, 0], [0.3, 1], [7.6, 1], [7.9, 0]],
  long: 9.2,
  aside: 1.85,   // 手在楼梯上从正中往右几级的地方开始滑。小人站在左前方，偏右才不会盖住他头顶的步数
};

export const D = Math.PI * 2 / 12;   // 一圈 12 级
const TAU = Math.PI * 2;
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), soft = u => u * u * (3 - 2 * u);
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const along = (track, t) => {   // 演示的一条线在第 t 秒是多少
  const i = track.findIndex(([at]) => t < at); if (i < 1) return track.at(i)[1];
  const [[t0, a], [t1, b]] = [track[i - 1], track[i]];
  return a + (b - a) * soft((t - t0) / (t1 - t0));
};

// levels：关卡表，网页版和 App 版各给各的。
// pad：接收手指的元素。draw(view)：画一帧，返回 2 表示自己的动画还没完，1 是只有灰人在打瞌睡，0 是停住了。
// radius()：楼梯外沿在屏幕上的半径（像素），决定手指和楼梯的比例。
// rail：转视角的滑杆，travel() 是滑块从正中到一头有多少像素。
// hear(what, how)：发生了一件有声响的事，有哪些见 sound.js 里的 HEAR。
export function createGame({ levels, pad, draw, radius, rail, travel, onLevel, hear }) {
  // pos 是每个人所在的级（整数），n 是楼梯一共转过几级，raw 是手指想要的位置（小数）。
  // 走到 FEEL.commit 才结算一次规则，要退回去也得走这么多，所以在一级附近来回抖不会有后果。
  // way 是大家正往哪走：1 往上，-1 往下，0 还没动过。停下后保持不变。
  // 一级算数以后，画面还差一点才走完。came 是这一级走之前大家在哪，走完了就是 null：差的这一点里谁在动，看的是它。
  // 过关后没有人再走，拖动转的是整个场景：orbit 是转过的角度，whirl 是松手后每秒还转多少。
  // all 是楼梯上的所有人，有灰人的关他是最后一个，asleep 是他还睡着
  let level = 0, lv, all, asleep, pos, n, raw, theta0, goal, drag, still, wonAt, door, way, came, orbit, whirl;
  const final = () => level === levels.length - 1, pushed = () => final() || !!lv.pushed;   // 是不是最后一关；过关后楼梯会不会被推倒
  // 重来：规则马上回到开局，画面从原来的样子慢慢走回去，所以不用等，随时可以接着滑。
  // home.from 是每个人从哪级往回走，home.turn 是楼梯还差多少角度，没在走就是 null。
  // home.feet 是每个人刚踩过哪级，只用来出声。home.up 是灰人本来醒着，走回去才睡下。
  let home = null;
  let lag = 0;   // 楼梯落在手指后面几级，见 hold
  // 正在往洞里掉的人，按人的顺序，没在掉就是空的。dir 是往哪边走进去的，to 是落到哪级，age 是掉了几秒，
  // s 是落地以后走到了哪
  let falls = [];
  // 重来时谁不能沿着台阶走回去：掉下去过的人，回去的路上有洞、有墙，还可能和别人换过了位置。他从楼梯外面跳回去（见 LEAP）
  let fell = [];
  // 视角：滑杆的滑块拖到哪，整个场景连人带楼梯就转到哪，没有人走，和规则无关。
  // pan 是转了多少角度，正中 0 是开局的朝向，两头各是半圈。grip 是按着滑杆的手指，slip 是滑块离手指还有多少像素，
  // hold 是一开始就按在滑块上。roll 是滑块自己在走：重来和换关时回正中，或者按了键盘
  let pan = 0, grip = null, roll = null;
  const rollTo = (to, time) => { roll = calm.matches || to === pan ? null : { from: pan, to, age: 0, time }; if (!roll) pan = to; };
  let last = 0, running = false;   // 上一帧的时刻，帧循环是不是在转
  let jammed = false, pressed, open;   // 已经告诉 hear 的：撞过了，圆按钮踩着没有，门开着没有。变了才再说

  // 演示：age 是演到第几秒，从负数开始，等弹窗弹出来。rounds 是演完了几遍。没在演就是 null
  let guide = null;
  function show() { guide = { age: -0.5, rounds: 0 }; wake(); }
  function perform(dt) {
    guide.age += dt; if (guide.age > GUIDE.long) { guide.age -= GUIDE.long; guide.rounds++; }
    raw = goal = along(GUIDE.steps, guide.age); settleSteps();
    pan = along(GUIDE.pan, guide.age) * Math.PI;
  }
  // 手这一刻在哪，按得多深。x 是离正中多少像素：在楼梯上和真的手指走得一样远，在滑杆上正好按着滑块
  function hand() {
    const { age, rounds } = guide, [down, press, seen] = ['down', 'press', 'seen'].map(k => along(GUIDE[k], age));
    const x = (GUIDE.aside - raw) * D * radius() * FEEL.follow * (1 - down) + pan / Math.PI * travel() * down;
    return { x, down, press, seen, rounds };
  }

  // fresh：从头开始，不管画面原来是什么样，不用走回去
  function load(i, fresh) {
    const was = !fresh && lv === levels[i] && !calm.matches ? { ...view(last, 0), solved: !!wonAt } : null;
    level = i; lv = levels[i]; all = crowd(lv); asleep = !!lv.asleep;
    pos = start(lv); n = raw = goal = way = orbit = whirl = 0; drag = came = null; still = 0; wonAt = 0;
    // 开局把大家尽量转到正面：取所有人方向的平均。关卡可以用 turn 再转开几级
    theta0 = (lv.turn ?? 0) * D - Math.atan2(pos.reduce((v, k) => v + Math.sin(k * D), 0), pos.reduce((v, k) => v + Math.cos(k * D), 0));
    home = was && comeBack(was); if (fresh) pan = 0;
    falls = []; fell = []; lag = 0;
    grip = null; rollTo(0, home?.time ?? 0.9);
    if (!was) { pressed = doorOpen(lv, pos); door = open = pressed ? 1 : 0; }
    jammed = false; guide = null;
    onLevel(level, lv);
    wake();
  }

  function comeBack(was) {
    const off = was.people.map((p, i) => p.s - pos[i]), jumps = was.people.map((_, i) => !!(fell[i] || home?.leap[i]));
    // 掉进洞里再往上走，可以一直绕下去，所以楼梯不能照走过的级数倒着转，只转到同一个朝向，不满一圈。
    // 往左往右都到得了，挑让走回去的人在画面上绕得少的那边；朝向本来就对，就不转。视角自己会回到正中，不算在里面
    const all = was.theta - theta0 - pan, near = all - Math.round(all / TAU) * TAU, other = near - Math.sign(near) * TAU;
    const cost = turn => Math.max(Math.abs(turn), ...off.map((o, i) => jumps[i] ? 0 : Math.abs(turn + o * D)));
    const turn = Math.abs(near) > D / 2 && cost(other) < cost(near) - 0.01 ? other : near;
    // 跳回去的人在楼梯外面，也走近的那边：s 是他从哪个角度起跳，按级算，和他在第几级差整圈
    const leap = was.people.map((p, i) => jumps[i] && { y: p.y, out: p.out, far: LEAP.far, s: p.s - Math.round((turn / D + off[i]) / TURN) * TURN });
    // 跑道：在画面两侧待得久的人先挑，后面的人和谁会碰到，就让到外面去。跳到半路又重来，本来就在外面的人后挑，免得两个人对换
    const side = i => { let sum = 0; for (let k = 0; k <= 8; k++) sum += Math.abs(Math.sin(was.people[i].a + ((pos[i] - leap[i].s) * D - turn) * k / 8)); return sum; };
    const order = pos.map((_, i) => i).filter(i => leap[i]).sort((i, j) => leap[i].out - leap[j].out || side(j) - side(i)), lanes = order.map((_, k) => LEAP.far + LEAP.lane * k);
    order.forEach((i, a) => { leap[i].far = lanes.find(far => !order.slice(0, a).some(j => meet({ ...leap[i], far }, pos[i], leap[j], pos[j]))) ?? lanes.at(-1); });
    const far = Math.max(Math.abs(turn) / D, Math.abs(pan) / D, ...off.map((o, i) => Math.abs(leap[i] ? turn / D + leap[i].s - pos[i] : o)));
    return far > 0.01 || jumps.some(j => j) ? { up: !was.people.at(-1).asleep, from: was.people.map(p => p.seat), leap, feet: [], turn, age: 0, time: clamp(0.3 + far * FEEL.home, jumps.some(j => j) ? LEAP.least : 0.4, 1.3) } : null;
  }
  // 还剩多少没走完，1 到 0
  const rest = () => { if (!home) return 0; const x = home.age / home.time; return 1 - x * x * (3 - 2 * x); };
  // 每个人这一刻画在哪：here 是按规则走到了哪（小数），off 是离那里还有多远，重来的路上才有。
  // off 总是把人放在从前和现在的位置之间，所以路上接着滑也不会走出楼梯
  function places() {
    const t = shown(), dir = Math.sign(t), after = came ?? (dir ? walk(dir) : pos), behind = rest();   // after 和 pos 不一样的人在动
    return pos.map((k, i) => {
      const f = falls[i], leap = home?.leap[i], moves = after[i] !== k;
      const here = k + (moves && !(came && Math.abs(after[i] - k) > 1) ? t : 0), off = home ? (home.from[i] - here) * behind : 0;
      if (leap) {
        const x = home.age / home.time, { s, y, out } = soar(leap, here, x);
        return { moves, here, off: s - here, by: x < LEAP.leave[1] ? home.from[i] : here, seat: home.from[i] + (here - home.from[i]) * ease(x, LEAP.turn), high: y - footing(s), out };
      }
      if (!f) return { moves, here, off };
      // 掉的时候用下面那一圈的级数，角度是一样的；high 是离脚下的台阶还有多高
      const x = f.age, u = Math.max(0, 1 - x / 0.1), s = x < AIRTIME ? f.to - f.dir * SHORT * u : f.s;
      return { moves, here, off: s - here, fall: f, high: x < AIRTIME ? f.to + TURN + FLING * x - FALL.pull * x * x / 2 - footing(s) : 0 };
    });
  }
  // 有人站在门的位置，或者回去的路上要过门，门就等他走开再升起来。只是画面，别人能不能进仍然看规则
  // by：正在外面跳的人，只看他从哪级离开、要落到哪级
  const passing = () => !!lv.door && places().some(({ here, off, high, by }, i) => { const k = by ?? pos[i], s = by ?? here + off, at = lv.door.at; return !(high > 2 && by === undefined) && Math.min(k, s) < at + 0.5 && Math.max(k, s) > at - 0.5; });

  const walk = dir => step(lv, pos, dir, asleep), rouse = dir => asleep && wakes(pos, dir);   // 往 dir 走一级，大家到哪；会不会撞醒灰人
  const stuck = dir => !rouse(dir) && walk(dir).every((k, i) => k === pos[i]);   // 撞醒灰人的那一步，就算谁也没动，楼梯也照样转过去

  // 下一步先等一等：有人正往下掉，别人要走到他底下，或者也要跳进同一个洞；或者重来还没走完就又到了洞边，
  // 或者落点一变，正在外面跳的两个人就要碰到。最多半秒多
  function waits(dir) {
    if (!home && !falls.some(f => f)) return false;
    const next = walk(dir);
    return next.some((k, i) => Math.abs(k - pos[i]) > 1 || falls.some((f, j) => j !== i && k === f.to)
      || home?.leap[i] && home.leap.some((l, j) => l && j < i && meet(home.leap[i], k, l, next[j], home.age / home.time)));
  }

  // 要等的时候楼梯转不动，手指多走的记在 lag 里，等完了再赶上
  function hold(dir) {
    const over = raw - n - dir * FALL.wait; if (over * dir <= 0 || !waits(dir)) return false;
    raw -= over; if (drag) lag += over;
    return true;
  }

  // 把 raw 走过的整级逐级结算；走不动了就停在原地
  function settleSteps() {
    for (let dir; dir = Math.sign(raw - n), !hold(dir) && Math.abs(raw - n) >= FEEL.commit;) {
      if (stuck(dir)) { raw = n + dir * (FEEL.commit - 0.001); break; }
      const nap = asleep, woken = rouse(dir);
      came = pos; pos = walk(dir); n += dir; way = dir; if (woken) asleep = false;
      if (guide) continue;   // 演示是一张会动的画，不出声
      navigator.vibrate?.(4);
      const drops = pos.map((k, i) => Math.abs(k - came[i]) > 1);
      hear('walk', pos.map((k, i) => ({ k, stuck: k === came[i], home: k === all[i].to })).filter((_, i) => (calm.matches || !drops[i]) && !(nap && i === all.length - 1)));   // 睡着的人不出声
      if (woken) hear('wake');
      drops.forEach((yes, i) => {
        if (!yes) return;
        fell[i] = true; if (calm.matches) return;
        falls[i] = { dir, to: pos[i], age: 0, s: pos[i] }; hear('fall', AIRTIME);
      });
    }
    if ((raw - n) * way >= 0 || Math.abs(raw - n) > 1.001 - FEEL.commit) came = null;   // 走完了，或者掉头了
    if (Math.abs(raw - n) < 0.05) jammed = false; else if (Math.abs(raw - n) > FEEL.thump && !came && stuck(Math.sign(raw - n))) jam();
  }
  // 所有人都走不动，楼梯也拽不动了。退回来以前只响一次
  function jam() { if (!jammed) { jammed = true; hear('jam'); } }

  // 画面上的小数部分：正常时带吸附感，走不动时像拽橡皮筋
  function shown() {
    const t = raw - n;
    if (!t) return 0;
    if (!came && stuck(Math.sign(t))) return Math.sign(t) * FEEL.jam * Math.sin(Math.min(1, Math.abs(t)) * Math.PI / 2);
    return t - FEEL.notch * Math.sin(2 * Math.PI * t) / (2 * Math.PI);
  }

  // ---- 手指 ----
  pad.addEventListener('pointerdown', e => {
    if (drag) return;
    pad.setPointerCapture(e.pointerId);
    lag = 0; drag = { id: e.pointerId, x: e.clientX, trail: [[e.timeStamp, wonAt ? orbit : raw]] };
    whirl = 0;
    wake();
  });
  pad.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const turn = (e.clientX - drag.x) / (radius() * FEEL.follow);
    drag.x = e.clientX;
    if (wonAt) orbit += turn;
    else { raw -= turn / D; settleSteps(); }   // 往左滑，前面的台阶往左走，人就往上
    drag.trail.push([e.timeStamp, wonAt ? orbit : raw]);
    while (drag.trail.length > 2 && e.timeStamp - drag.trail[0][0] > 80) drag.trail.shift();
    wake();
  });
  function release(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const [t0, r0] = drag.trail[0], [t1, r1] = drag.trail.at(-1);
    const fresh = e.timeStamp - t1 < 60 && t1 > t0;
    const v = fresh ? (r1 - r0) / (t1 - t0) * 1000 : 0;
    if (wonAt) { whirl = clamp(v, -FEEL.coastMax, FEEL.coastMax); drag = null; wake(); return; }
    goal = Math.round(raw + lag + clamp(v * FEEL.glide, -FEEL.glideMax, FEEL.glideMax));
    if (goal === n && Math.abs(v) > 2 && Math.sign(raw - n) === Math.sign(v)) goal = n + Math.sign(v);  // 轻轻一弹也算一级
    drag = null;
    wake();
  }
  pad.addEventListener('pointerup', release);
  pad.addEventListener('pointercancel', release);
  document.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
  for (const el of [pad, rail]) el.addEventListener('contextmenu', e => e.preventDefault());   // 弹出菜单会吞掉松手，楼梯就粘在鼠标上了

  // ---- 滑杆 ----
  const fromMiddle = e => { const b = rail.getBoundingClientRect(); return e.clientX - b.x - b.width / 2; };
  rail.addEventListener('pointerdown', e => {
    if (grip) return;
    rail.setPointerCapture(e.pointerId);
    const x = fromMiddle(e), slip = pan / Math.PI * travel() - x;
    grip = { id: e.pointerId, x, slip, hold: Math.abs(slip) < 26 }; roll = null;
    wake();
  });
  rail.addEventListener('pointermove', e => { if (grip?.id === e.pointerId) { grip.x = fromMiddle(e); wake(); } });
  const letGo = e => {
    if (grip?.id !== e.pointerId) return;
    const x = clamp(grip.x + (grip.hold ? grip.slip : 0), -travel(), travel());   // 点一下就松手，滑块也要接着走到手指那里
    grip = null; rollTo(Math.abs(x) < FEEL.near ? 0 : x / travel() * Math.PI, 0.2); wake();
  };
  rail.addEventListener('pointerup', letGo);
  rail.addEventListener('pointercancel', letGo);
  rail.addEventListener('mousedown', e => e.preventDefault());   // 鼠标点过以后不留焦点，方向键还是走楼梯
  const shortcut = e => e.metaKey || e.ctrlKey || e.altKey;   // 浏览器自己的快捷键，不去抢
  rail.addEventListener('keydown', e => {
    if (shortcut(e)) return;
    const at = roll ? roll.to : pan, d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
    const to = d ? at + d * D / 2 : { Home: -Math.PI, End: Math.PI }[e.key];
    if (to === undefined) return;
    e.preventDefault(); e.stopPropagation();
    if (!grip) { rollTo(clamp(to, -Math.PI, Math.PI), 0.2); wake(); }
  });

  addEventListener('keydown', e => {
    if (shortcut(e) || guide) return;
    const d = { ArrowLeft: 1, ArrowUp: 1, ArrowRight: -1, ArrowDown: -1 }[e.key];
    if (d && !drag) { if (wonAt) whirl -= d * D * FEEL.coast; else goal += d; e.preventDefault(); wake(); }   // 过关后按一下也正好转一级
    if (e.key === 'r' && !(wonAt && pushed())) load(level);   // 楼梯要被推倒的关，过了就只能往前走，等按钮出来
  });

  // ---- 每一帧 ----
  // 画面返回 1 是只有灰人在打瞌睡：动得很慢，一秒画三十来次就够，省电
  let slow = false;
  function wake() { slow = false; if (!running) { running = true; last = 0; requestAnimationFrame(frame); } }

  function frame(now) {
    if (slow && now - last < 30) { requestAnimationFrame(frame); return; }
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
    last = now;
    if (guide) perform(dt);
    else if (!drag || wonAt) {
      raw += (goal - raw) * (1 - Math.exp(-dt * FEEL.settle));
      if (Math.abs(goal - raw) < 0.004) raw = goal;
      settleSteps();
      if (raw !== goal && Math.sign(goal - n) && stuck(Math.sign(goal - n))) { if ((raw - n) * (goal - n) > 0) jam(); goal = n; }
    }
    if (drag && lag && !wonAt) { const more = Math.abs(lag) < 0.01 ? lag : lag * (1 - Math.exp(-dt * FEEL.settle)); lag -= more; raw += more; settleSteps(); }
    if (whirl) {
      const slow = Math.exp(-dt * FEEL.coast);
      orbit += whirl * (1 - slow) / FEEL.coast; whirl *= slow;
      if (Math.abs(whirl) < 0.01) whirl = 0;
    }
    if (grip) {   // 没按在滑块上，滑块就很快滑到手指下面
      if (!grip.hold) grip.slip = calm.matches || Math.abs(grip.slip) < 0.5 ? 0 : grip.slip * Math.exp(-dt * 9);
      pan = clamp((grip.x + grip.slip) / travel(), -1, 1) * Math.PI;
    } else if (roll) {
      const x = Math.min(1, (roll.age += dt) / roll.time);
      pan = roll.from + (roll.to - roll.from) * x * x * (3 - 2 * x);
      if (x === 1) roll = null;
    }
    if (home) {
      home.age = Math.min(home.time, home.age + dt);
      all.forEach(({ at }, i) => {   // 往回走时每踩到一级
        if (home.leap[i]) return;
        const from = home.from[i], s = at + (from - at) * rest(), k = at < from ? Math.ceil(s - 0.06) : Math.floor(s + 0.06);
        if ((home.feet[i] ??= k) !== k) hear('back', home.feet[i] = k);
      });
      if (home.age === home.time) { pos.forEach((k, i) => { if (home.leap[i]) hear('land', { k }); }); home = null; }
    }
    places().forEach(({ here }, i) => {
      const f = falls[i]; if (!f) return;
      if (f.age < AIRTIME && f.age + dt >= AIRTIME) hear('land', { k: f.to, hard: true, home: f.to === all[i].to });
      f.age += dt;
      if (f.age < AIRTIME) return;
      const go = Math.max(FALL.hurry, 10 * Math.abs(here - f.s)) * dt; f.s += clamp(here - f.s, -go, go);
      if (f.age > AIRTIME + FALL.dent && Math.abs(here - f.s) < 1e-6) delete falls[i];
    });
    const falling = falls.some(f => f);
    // 所有人都站对，并且停稳了一小会儿才算过关，路过不算
    still = !wonAt && !home && !falling && won(lv, pos) && Math.abs(raw - n) < 0.12 ? still + dt : 0;
    if (still > 0.18) { wonAt = now; still = 0; goal = n; if (drag) drag.trail = [[now, 0]]; navigator.vibrate?.([12, 60, 12, 60, 40]); }

    const down = doorOpen(lv, pos), want = down || passing() ? 1 : 0;
    if (down !== pressed) hear('plate', pressed = down);
    if (want !== open) hear('door', !!(open = want));
    door += (want - door) * (1 - Math.exp(-dt * 16));
    if (Math.abs(want - door) < 0.01) door = want;
    if (lv.door) for (const { here, off, high, by } of places()) if (!(high > 2) || by !== undefined) door = Math.max(door, clamp((0.95 - Math.abs((by ?? here + off) - lv.door.at)) / 0.3, 0, 1));   // 走得再快，门也在碰到人之前让开

    const busy = draw(view(now, dt)), moving = busy > 1 || !!guide || !!drag || raw !== goal || door !== want || still > 0 || !!lag && !!drag || whirl !== 0 || !!home || !!grip || !!roll || falling;
    slow = !moving; running = moving || busy > 0;
    if (running) requestAnimationFrame(frame);
  }

  // 角度都是世界角度：0 正对镜头，往右为正；高度以“级”为单位
  function view(now, dt) {
    // 一级走到 commit 就结算，剩下的一点是往前补齐，不是往回走；超过这一点才算真的掉头
    if (Math.abs(raw - n) > 1 - FEEL.commit + 0.08) way = Math.sign(raw - n);
    const t = shown(), dir = Math.sign(t), behind = rest(), theta = theta0 - (n + t) * D + orbit + pan + (home ? home.turn * behind : 0);
    const spots = places();
    const since = wonAt ? (now - wonAt) / 1000 : -1;   // 过关后几秒
    const people = all.map((p, i) => {
      const nap = asleep && i === all.length - 1, nudge = nap && !came && dir && rouse(dir) ? Math.abs(t) : 0;
      const { moves, here, off, fall, high = 0, out = 0, seat = here + off } = spots[i], s = here + off, y = footing(s) + high;
      return {
        who: p.who, to: p.to ?? pos[i], s, y,   // 灰人没有要去的那级，算他站着的那级
        asleep: nap && !home?.up, nudge,   // nudge：有人正在撞睡着的他，这一步走了几成
        a: s * D + theta, air: out || high, out, seat,   // seat 是算数字用的级数，在外面跳的时候和角度不是一回事
        way: nap && !home?.up ? 0 : fall && fall.age < AIRTIME ? fall.dir : Math.abs(off) > 0.05 ? -Math.sign(off) : way,   // 他自己正往哪走
        dent: fall?.age > AIRTIME ? Math.sin(Math.PI * clamp((fall.age - AIRTIME) / FALL.dent, 0, 1)) : 0,   // 落地蹲下去几成
        push: !moves && dir && !(nap && !nudge) ? (nap ? soft(nudge) : 1) * dir * soft(clamp(Math.min(Math.abs(t), 1 - Math.abs(t)) / FEEL.jam, 0, 1)) : 0,   // 被挡住时往前顶的力气
        left: p.to ? p.to - Math.round(fall && high ? y : seat) : 0,   // 往下掉时数字跟着高度飞快地变，落地正好差一圈
        home: pos[i] === p.to && Math.abs(t) <= 0.3,
      };
    });
    return { lv, level, last: final(), pushed: pushed(), theta, t, way, door, dt, since, calm: calm.matches, people, slide: pan / Math.PI, guide: guide && hand() };
  }

  return { load, show, wake, get level() { return level; } };
}
