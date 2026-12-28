// 状态、手感和每一帧的推进。不含任何画面和声音：每帧把要画的东西整理成 view 交给 draw，有声响的事告诉 hear。
import { LEVELS, start, won, doorOpen, step } from './rules.js';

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
export const TALLEST = Math.max(...LEVELS.map(l => l.top));
const TAU = Math.PI * 2;
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), soft = u => u * u * (3 - 2 * u);
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const along = (track, t) => {   // 演示的一条线在第 t 秒是多少
  const i = track.findIndex(([at]) => t < at); if (i < 1) return track.at(i)[1];
  const [[t0, a], [t1, b]] = [track[i - 1], track[i]];
  return a + (b - a) * soft((t - t0) / (t1 - t0));
};

// pad：接收手指的元素。draw(view)：画一帧，返回 true 表示自己的动画还没完。
// radius()：楼梯外沿在屏幕上的半径（像素），决定手指和楼梯的比例。
// rail：转视角的滑杆，travel() 是滑块从正中到一头有多少像素。
// hear(what, how)：发生了一件有声响的事，有哪些见 sound.js 里的 HEAR。
export function createGame({ pad, draw, radius, rail, travel, onLevel, onWin, hear }) {
  // pos 是每个人所在的级（整数），n 是楼梯一共转过几级，raw 是手指想要的位置（小数）。
  // 走到 FEEL.commit 才结算一次规则，要退回去也得走这么多，所以在一级附近来回抖不会有后果。
  // way 是大家正往哪走：1 往上，-1 往下，0 还没动过。停下后保持不变。
  // 一级算数以后，画面还差一点才走完。came 是这一级走之前大家在哪，走完了就是 null：差的这一点里谁在动，看的是它。
  // 过关后没有人再走，拖动转的是整个场景：orbit 是转过的角度，whirl 是松手后每秒还转多少。
  let level = 0, lv, pos, n, raw, theta0, goal, drag, still, wonAt, door, way, came, orbit, whirl;
  // 重来：规则马上回到开局，画面从原来的样子慢慢走回去，所以不用等，随时可以接着滑。
  // home.from 是每个人从哪级往回走，home.turn 是楼梯还差多少角度，没在走就是 null。
  // home.feet 是每个人刚踩过哪级，只用来出声。
  let home = null;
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
    const was = !fresh && lv === LEVELS[i] && !calm.matches ? { ...view(last, 0), solved: !!wonAt } : null;
    level = i; lv = LEVELS[i];
    pos = start(lv); n = raw = goal = way = orbit = whirl = 0; drag = came = null; still = 0; wonAt = 0;
    // 开局把大家尽量转到正面：取所有人方向的平均。关卡可以用 turn 再转开几级
    theta0 = (lv.turn ?? 0) * D - Math.atan2(pos.reduce((v, k) => v + Math.sin(k * D), 0), pos.reduce((v, k) => v + Math.cos(k * D), 0));
    home = was && comeBack(was); if (fresh) pan = 0;
    grip = null; rollTo(0, home?.time ?? 0.9);
    if (!was) { pressed = doorOpen(lv, pos); door = open = pressed ? 1 : 0; }
    jammed = false; guide = null;
    onLevel(level, lv);
    wake();
  }

  function comeBack(was) {
    let turn = was.theta - theta0 - pan;   // 视角自己会回到正中，不算在里面
    if (was.solved) turn -= Math.round(turn / TAU) * TAU;   // 过关后可能转着玩了好几圈，挑近的方向回去
    const off = was.people.map((p, i) => p.s - pos[i]), far = Math.max(Math.abs(turn) / D, Math.abs(pan) / D, ...off.map(Math.abs));
    return far > 0.01 ? { from: was.people.map(p => p.s), feet: [], turn, age: 0, time: clamp(0.3 + far * FEEL.home, 0.4, 1.3) } : null;
  }
  // 还剩多少没走完，1 到 0
  const rest = () => { if (!home) return 0; const x = home.age / home.time; return 1 - x * x * (3 - 2 * x); };
  // 每个人这一刻画在哪：here 是按规则走到了哪（小数），off 是离那里还有多远，重来的路上才有。
  // off 总是把人放在从前和现在的位置之间，所以路上接着滑也不会走出楼梯
  function places() {
    const t = shown(), dir = Math.sign(t), after = came ?? (dir ? step(lv, pos, dir) : pos), behind = rest();   // after 和 pos 不一样的人在动
    return pos.map((k, i) => { const moves = after[i] !== k, here = k + (moves ? t : 0); return { moves, here, off: home ? (home.from[i] - here) * behind : 0 }; });
  }
  // 有人站在门的位置，或者回去的路上要过门，门就等他走开再升起来。只是画面，别人能不能进仍然看规则
  const passing = () => !!lv.door && places().some(({ here, off }, i) => { const k = pos[i], s = here + off, at = lv.door.at; return Math.min(k, s) < at + 0.5 && Math.max(k, s) > at - 0.5; });

  const stuck = dir => step(lv, pos, dir).every((k, i) => k === pos[i]);

  // 把 raw 走过的整级逐级结算；走不动了就停在原地
  function settleSteps() {
    while (Math.abs(raw - n) >= FEEL.commit) {
      const dir = Math.sign(raw - n);
      if (stuck(dir)) { raw = n + dir * (FEEL.commit - 0.001); break; }
      came = pos; pos = step(lv, pos, dir); n += dir; way = dir;
      if (guide) continue;   // 演示是一张会动的画，不出声
      navigator.vibrate?.(4);
      hear('walk', pos.map((k, i) => ({ k, stuck: k === came[i], home: k === lv.people[i].to })));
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
    drag = { id: e.pointerId, x: e.clientX, trail: [[e.timeStamp, wonAt ? orbit : raw]] };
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
    goal = Math.round(raw + clamp(v * FEEL.glide, -FEEL.glideMax, FEEL.glideMax));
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
    if (e.key === 'r' && !(wonAt && level === LEVELS.length - 1)) load(level);   // 最后一关过了就是结局，从头开始有它自己的按钮
  });

  // ---- 每一帧 ----
  function wake() { if (!running) { running = true; last = 0; requestAnimationFrame(frame); } }

  function frame(now) {
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
    last = now;
    if (guide) perform(dt);
    else if (!drag || wonAt) {
      raw += (goal - raw) * (1 - Math.exp(-dt * FEEL.settle));
      if (Math.abs(goal - raw) < 0.004) raw = goal;
      settleSteps();
      if (raw !== goal && Math.sign(goal - n) && stuck(Math.sign(goal - n))) { if ((raw - n) * (goal - n) > 0) jam(); goal = n; }
    }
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
      lv.people.forEach(({ at }, i) => {   // 往回走时每踩到一级
        const from = home.from[i], s = at + (from - at) * rest(), k = at < from ? Math.ceil(s - 0.06) : Math.floor(s + 0.06);
        if ((home.feet[i] ??= k) !== k) hear('back', home.feet[i] = k);
      });
      if (home.age === home.time) home = null;
    }
    // 所有人都站对，并且停稳了一小会儿才算过关，路过不算
    still = !wonAt && !home && won(lv, pos) && Math.abs(raw - n) < 0.12 ? still + dt : 0;
    if (still > 0.18) { wonAt = now; still = 0; goal = n; if (drag) drag.trail = [[now, 0]]; navigator.vibrate?.([12, 60, 12, 60, 40]); onWin(level); }

    const down = doorOpen(lv, pos), want = down || passing() ? 1 : 0;
    if (down !== pressed) hear('plate', pressed = down);
    if (want !== open) hear('door', !!(open = want));
    door += (want - door) * (1 - Math.exp(-dt * 16));
    if (Math.abs(want - door) < 0.01) door = want;
    if (lv.door) for (const { here, off } of places()) door = Math.max(door, clamp((0.95 - Math.abs(here + off - lv.door.at)) / 0.3, 0, 1));   // 走得再快，门也在碰到人之前让开

    const busy = draw(view(now, dt));
    running = busy || !!guide || !!drag || raw !== goal || door !== want || still > 0 || whirl !== 0 || !!home || !!grip || !!roll;
    if (running) requestAnimationFrame(frame);
  }

  // 角度都是世界角度：0 正对镜头，往右为正；高度以“级”为单位
  function view(now, dt) {
    // 一级走到 commit 就结算，剩下的一点是往前补齐，不是往回走；超过这一点才算真的掉头
    if (Math.abs(raw - n) > 1 - FEEL.commit + 0.08) way = Math.sign(raw - n);
    const t = shown(), dir = Math.sign(t), behind = rest(), theta = theta0 - (n + t) * D + orbit + pan + (home ? home.turn * behind : 0);
    const spots = places();
    const since = wonAt ? (now - wonAt) / 1000 : -1;   // 过关后几秒
    const people = lv.people.map((p, i) => {
      const { moves, here, off } = spots[i], s = here + off, k = Math.floor(s), f = s - k;
      const q = clamp((f - 0.05) / 0.26, 0, 1);   // 身子有半级宽，前脚碰到上一级的边之前就要抬到位，下来时后脚离开了才落
      const y = k + q * q * (3 - 2 * q) + 0.16 * Math.sin(Math.PI * f);
      return {
        who: p.who, to: p.to, s, y, a: s * D + theta,
        way: Math.abs(off) > 0.05 ? -Math.sign(off) : way,   // 他自己正往哪走
        push: !moves && dir ? dir * soft(clamp(Math.min(Math.abs(t), 1 - Math.abs(t)) / FEEL.jam, 0, 1)) : 0,   // 被挡住时往前顶的力气
        left: p.to - Math.round(s),
        home: pos[i] === p.to && Math.abs(t) <= 0.3,
      };
    });
    return { lv, level, theta, t, way, door, dt, since, calm: calm.matches, people, slide: pan / Math.PI, guide: guide && hand() };
  }

  return { load, show, wake, get level() { return level; } };
}
