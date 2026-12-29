// 所有的声音。没有音频文件：每种声响用算式算出一小段波形，进场之后趁空闲先算好，播的时候只是拿来放。
// game.js 和 toy.js 只说发生了什么（hear），响不响、响成什么样都在这里。这里也不知道画面长什么样。
//
// 声音都像这个塑料玩具自己发出来的：平时轻而短，过关才放开。楼梯是一架琴，越高的级音越高。

// ---- 多响，想调就改这里：每一下的峰值，1 是满格 ----
const LOUD = {
  all: 1,                    // 总音量
  tread: 0.15, home: 0.075,  // 走一级；踩上自己颜色那级时多出来的余音
  bump: 0.24, jam: 0.3,      // 一个人被挡住；所有人都走不动
  back: 0.075,               // 重来时一路小跑
  press: 0.13,               // 按钮
  plate: 0.16, door: 0.15,   // 地上的圆按钮，门
  fall: 0.07,                // 往洞里掉的哨音
  wake: 0.12,                // 灰人被撞醒，泡泡破掉
  shove: 0.24, drop: 0.075,  // 换关：旧楼梯弹出去，新台阶一级级落定
  land: 0.15, thud: 0.3,     // 人从空中落地；转盘落到桌上
  climb: 0.15, lamp: 0.24,   // 过关：那股劲往上传，灯亮
  rock: 0.3,                 // 转盘摇晃时磕桌子，第一下
  stomp: 0.16, push: 0.42,   // 结局：被吵醒的人走路和跺脚；他撞上去那一下
  crash: 0.2,                // 台阶和人摔下来，磕得最重的一下
  band: 0.62,                // 跳舞的音乐，里面各样乐器再分：
  kick: 0.42, clap: 0.16, hat: 0.05, shake: 0.09, bass: 0.26, tune: 0.13, chord: 0.06,
};

// ---- 音高 ----
// 第 1 级是 sol，往上每级高一个音。只用五声音阶（sol la si re mi），几个人同时落脚怎么叠都不刺耳
const LOW = 196, SCALE = [0, 2, 4, 7, 9];
const hz = half => LOW * 2 ** (half / 12);   // 比最低的 sol 高几个半音
const note = k => hz(12 * Math.floor((k - 1) / 5) + SCALE[((k - 1) % 5 + 5) % 5]);

// ---- 跳舞的音乐 ----
// 和舞步一样八拍一段，两段一轮。每拍四格，数字是楼梯的第几级，点是歇着。
// 舞步的第 5、6 拍原地摇摆，这里沙锤跟着摇；第 7 拍高高跳起来转一圈，这里一串音往上跑，第 8 拍落地
const TUNE = `
  10 .  .  11   .  .  12 .    13 .  .  12   .  .  11 .
  10 .  11 .    10 .  11 .    11 12 13 14   15 .  .  .
  9  .  .  11   .  .  12 .    13 .  .  12   .  .  14 .
  12 .  9  .    12 .  9  .    10 11 12 13   14 .  .  .`.trim().split(/\s+/).map(Number);
// 每四拍换一个和弦：mi 小、do、sol、re。第一个数是低音，后面是和弦，都是比最低的 sol 高几个半音
const CHORDS = [[-15, 12, 16, 21], [-19, 12, 17, 21], [-12, 12, 16, 19], [-17, 11, 14, 19]];

// ---- 算波形 ----
const RATE = 48000, TAU = Math.PI * 2;
const now = (x, t) => typeof x === 'function' ? x(t) : x;
const glide = (a, b, fade) => t => b + (a - b) * Math.exp(-t / fade);   // 从 a 很快滑到 b
// 一个正弦波：freq 赫兹，amp 多响，每过 fade 秒弱到三分之一，rise 秒内响起来，从第 at 秒开始。弱到听不见就不往下算
const ping = (freq, amp, fade, { rise = 0.0008, at = 0 } = {}) => out => {
  const from = Math.round(at * RATE), end = Math.min(out.length, from + Math.ceil(9 * fade * RATE)), still = 9 * rise * RATE;
  const less = Math.exp(-1 / (fade * RATE)), grow = Math.exp(-1 / (rise * RATE)), bend = typeof freq === 'function', w = bend ? 0 : TAU * freq / RATE;
  const c1 = 2 * less * Math.cos(w), c2 = less * less;
  let a = -Math.sin(w) / less, b = 0, loud = 1, late = 1, turn = 0;   // 音高不变的用递推，一个点只要两次乘法：b 是这一点，a 是上一点
  for (let i = from, j = 0; i < end; i++, j++) {
    let x = b;
    if (bend) { x = loud * Math.sin(turn); turn += TAU * freq(j / RATE) / RATE; loud *= less; }
    else { const next = c1 * b - c2 * a; a = b; b = next; }
    if (j < still) { x *= 1 - late; late *= grow; }
    out[i] += amp * x;
  }
};
// 一阵沙沙声，只留 low 到 high 赫兹之间的
const hiss = (amp, fade, low, high, { rise = 0.0004, at = 0 } = {}) => out => {
  const cut = f => 1 - Math.exp(-TAU * f / RATE);
  let a = 0, b = 0, c = 0, d = 0, lo, hi;
  const from = Math.round(at * RATE), end = Math.min(out.length, from + Math.ceil((9 * fade + rise) * RATE));
  for (let i = from, j = 0; i < end; i++, j++) {
    const t = j / RATE; if (j % 32 === 0) { lo = cut(now(low, t)); hi = cut(now(high, t)); }
    let x = Math.random() * 2 - 1;
    a += hi * (x - a); b += hi * (a - b); c += lo * (b - c); x = b - c; d += lo * (x - d);
    out[i] += amp * 2 * (x - d) * (1 - Math.exp(-t / rise)) * Math.exp(-t / fade);
  }
};
// 把几样叠在一起，加一点小房间的回声（几毫秒后几声轻的），再把最响的地方定成 1
const ROOM = [[0.009, 0.15], [0.0143, 0.12], [0.0227, 0.09], [0.0331, 0.06], [0.0479, 0.035]];
function wave(seconds, ...parts) {
  const out = new Float32Array(Math.ceil((seconds + 0.05) * RATE)); parts.forEach(p => p(out));
  const dull = new Float32Array(out.length); for (let i = 1; i < out.length; i++) dull[i] = dull[i - 1] + 0.33 * (out[i] - dull[i - 1]);
  for (const [late, amp] of ROOM) for (let i = Math.round(late * RATE), j = 0; i < out.length; i++, j++) out[i] += amp * dull[j];
  const top = out.reduce((m, x) => Math.max(m, Math.abs(x)), 1e-6), tail = 0.02 * RATE;
  return out.map((x, i) => x / top * Math.min(1, (out.length - 1 - i) / tail));
}

// 有音高的按八度各算一份（base 是那一份的音高），中间的音靠放快一点得到。放得太快，音色会变
const OCTAVES = [0, 1, 2, 3], base = o => note(3 + 5 * o);
const SOUNDS = {
  // 塑料琴键：一声短短的“嗒”，越高越短。4 倍和 9 倍的泛音是木琴的，敲着才像有空腔的硬东西。
  // 最低那份的泛音重一点：手机喇叭放不出 400 赫兹以下的声音，全靠它们听见
  bar: OCTAVES.map(o => () => { const f = base(o), long = 0.042 * (450 / f) ** 0.5; return wave(7 * long, ping(f, 1, long), ping(2 * f, 0.12, long * 0.6), ping(3.93 * f, o ? 0.24 : 0.5, long * 0.35), ping(9.2 * f, f < 1900 ? 0.05 : 0, long * 0.12), hiss(0.16, 0.0025, 1500, 6000)); }),
  // 同一个音的余音，像小钟琴
  ring: OCTAVES.map(o => () => { const f = base(o), long = 0.3 * (600 / f) ** 0.4; return wave(5 * long, ping(f, 1, long, { rise: 0.004 }), ping(2.001 * f, 0.2, long * 0.45, { rise: 0.003 }), ping(4 * f, 0.05, long * 0.2)); }),
  // 脚跟：人的分量。没有它，走路就只剩琴声
  sole: () => wave(0.14, ping(205, 0.7, 0.02), ping(330, 1, 0.018), ping(545, 0.55, 0.012), hiss(0.45, 0.005, 300, 2600)),
  // 闷闷的一撞，没有高音
  bump: () => wave(0.25, ping(158, 1, 0.036, { rise: 0.002 }), ping(243, 0.75, 0.028, { rise: 0.002 }), ping(428, 0.5, 0.017, { rise: 0.002 }), ping(640, 0.25, 0.011, { rise: 0.002 }), hiss(0.5, 0.012, 100, 750)),
  click: () => wave(0.09, ping(610, 0.8, 0.012), ping(1430, 0.6, 0.007), ping(2350, 0.35, 0.005), hiss(0.35, 0.002, 2000, 8000)),
  // 门沉下去：空筒子滑进台阶，音越来越低，到底轻轻一碰。升起来反过来
  sink: () => wave(0.36, ping(glide(620, 240, 0.07), 0.8, 0.08, { rise: 0.015 }), hiss(0.5, 0.07, 350, glide(2600, 700, 0.07), { rise: 0.02 }), ping(240, 0.7, 0.025, { at: 0.17 }), ping(520, 0.5, 0.014, { at: 0.17 })),
  lift: () => wave(0.36, ping(glide(240, 640, 0.09), 0.8, 0.08, { rise: 0.02 }), hiss(0.5, 0.07, 350, glide(700, 2600, 0.09), { rise: 0.03 }), ping(700, 0.6, 0.014, { at: 0.18 }), ping(1250, 0.25, 0.007, { at: 0.18 })),
  // 泡泡破掉
  pop: () => wave(0.12, ping(glide(420, 1500, 0.016), 1, 0.018, { rise: 0.001 }), hiss(0.25, 0.003, 1500, 7000)),
  // 掉进洞里，半秒
  fall: () => wave(0.6, ping(t => 1250 * (0.24 ** Math.min(1, t / 0.5)), 0.8, 0.5, { rise: 0.04 }), hiss(0.25, 0.3, 500, 2600, { rise: 0.15 })),
  // 旧楼梯弹出去：像拔掉一个塞子，后面跟着一阵风
  shove: () => wave(0.55, ping(glide(130, 600, 0.04), 1, 0.05, { rise: 0.003 }), hiss(0.8, 0.012, 400, 3000), hiss(0.5, 0.13, t => 300 + 5000 * t, t => 1000 + 12000 * t, { rise: 0.07 })),
  thud: () => wave(0.5, ping(96, 1, 0.08, { rise: 0.0015 }), ping(149, 0.8, 0.065, { rise: 0.0015 }), ping(236, 0.8, 0.045), ping(412, 0.7, 0.032), ping(690, 0.45, 0.018), hiss(0.7, 0.01, 150, 2000)),
  // 灯亮：sol 和 re 两个小铃。差一点点的两个音叠在一起，铃声才会微微颤
  bell: () => wave(2.4, ping(1568, 1, 0.6), ping(1573, 0.5, 0.5), ping(4327, 0.35, 0.3), ping(8467, 0.12, 0.09), ping(2349, 0.6, 0.45, { at: 0.055 }), ping(2355, 0.3, 0.4, { at: 0.055 }), ping(6483, 0.15, 0.2, { at: 0.055 })),
  kick: () => wave(0.4, ping(glide(180, 56, 0.026), 1, 0.095), ping(glide(760, 230, 0.016), 0.6, 0.028), hiss(0.3, 0.004, 900, 5000)),
  clap: () => wave(0.3, ...[0, 0.009, 0.019].map(at => hiss(0.8, 0.004, 900, 3400, { at })), hiss(1, 0.04, 900, 3000, { at: 0.028 })),
  hat: () => wave(0.12, hiss(1, 0.02, 5000, 9000)),
  shake: () => wave(0.12, hiss(1, 0.022, 2800, 6500, { rise: 0.008 })),
  bass: () => wave(0.7, ...[1, 2, 3, 4, 5, 6, 7].map(n => ping(98 * n, n ** -0.6, 0.15 / n ** 0.5, { rise: 0.002 }))),
};

export function createSound() {
  const kept = new Map();
  // 要一种声响，还没算过就现算。o 是第几个八度，没有音高的不用给
  function get(name, o) {
    const key = name + (o ?? '');
    if (!kept.has(key)) {
      const data = (SOUNDS[name][o] ?? SOUNDS[name])(), buffer = new AudioBuffer({ length: data.length, sampleRate: RATE, numberOfChannels: 1 });
      buffer.copyToChannel(data, 0); kept.set(key, buffer);
    }
    return kept.get(key);
  }
  // 进场演完以后一样一样地算，每样一两毫秒，中间都让开，画面不会卡
  const todo = Object.entries(SOUNDS).flatMap(([name, make]) => Array.isArray(make) ? make.map((_, o) => [name, o]) : [[name]]);
  const ahead = () => { if (todo.length) { get(...todo.shift()); setTimeout(ahead, 30); } };
  if (window.AudioContext) setTimeout(ahead, 2500);

  // ---- 出声 ----
  // 浏览器要等玩家碰过页面才准出声，所以第一次碰的时候才打开。iPhone 只认点一下或者短短一滑，长长一滑不算，
  // 也没有办法绕过去（WebKit 的 248265 号问题）：没点过就一直是静的。开头的演示要点 ✓ 才结束，正好就是这一下
  let ctx = null, out = null, asked = -1e9;
  let stale = false;   // 去过后台，或者被电话、Siri 打断过
  function open() {
    if (navigator.audioSession) navigator.audioSession.type = 'ambient';   // iPhone：静音开关管得住，也不打断正在放的音乐
    ctx?.close().catch(() => {}); ctx = null; stale = false;
    band = null; gap = NaN; free = spill = 0;   // 新的那只钟从 0 走起，照旧钟记下的时刻都不能再用
    try { ctx = new AudioContext({ latencyHint: 'interactive' }); } catch { return; }
    ctx.onstatechange = e => { if (e.target === ctx && ctx.state === 'interrupted') stale = true; };
    const guard = new DynamicsCompressorNode(ctx, { threshold: -9, knee: 6, ratio: 12, attack: 0.002, release: 0.12 });   // 很多声响撞在一起时压住，不会破音
    out = new GainNode(ctx, { gain: LOUD.all }); out.connect(guard).connect(ctx.destination);
  }
  function wake() {
    if (!window.AudioContext) return;
    if ((!ctx || stale) && navigator.userActivation?.isActive !== false) open();
    if (!ctx || ctx.state === 'running') return;
    asked = performance.now(); ctx.resume().catch(() => {});
  }
  for (const e of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) addEventListener(e, wake, { capture: true, passive: true });

  // iPhone 刚从后台回来时，声音设备常常还打不开（Failed to start the audio device），过半秒多再开就好，所以要多试几次。
  // 别人还遇到过更糟的：说自己在响，钟却停了，或者钟照走，就是没有声音（WebKit 的 276016 和 243727 号问题）。
  // 停了的钟看得出来，停一下再开。没有声音的查不出来，所以回来以后第一次点，不管好坏都换一个新的（wake）；
  // 没点之前不准开新的，而长长一滑又不算点，只能先这样救旧的
  let nurse = 0;
  function revive(tries) {
    const t = ctx.currentTime; ctx.resume().catch(() => {});
    nurse = setTimeout(() => {
      if (!stale || !tries || ctx.state === 'running' && ctx.currentTime > t) return;
      ctx.suspend().catch(() => {}); nurse = setTimeout(() => { if (stale) revive(tries - 1); }, 250);
    }, 400);
  }
  document.addEventListener('visibilitychange', () => {
    clearTimeout(nurse); if (!ctx) return;
    if (document.hidden) { stale = true; ctx.suspend().catch(() => {}); } else revive(5);
  });

  // 画面的时刻换成声音的时刻。两只钟一样快，只差一个常数；声音的钟是一格一格跳的，所以取见过的最大的差，节奏才不抖，
  // 再让它极慢地往回落，偶尔取大了会自己改过来。wait 是从这一帧算起再过几秒，不给就是现在
  let gap = NaN;
  function when(wait = 0) {
    if (!wait || ctx.state !== 'running') { if (wait) gap = NaN; return ctx.currentTime + Math.max(0, wait); }
    const seen = ctx.currentTime - performance.now() / 1000;
    gap = seen > gap || !(gap - seen < 0.06) ? seen : gap - 0.0001;
    return Math.max(ctx.currentTime, document.timeline.currentTime / 1000 + gap + wait);
  }

  function play(name, gain, at, { o, rate = 1, to = out } = {}) {
    const src = new AudioBufferSourceNode(ctx, { buffer: get(name, o), playbackRate: rate });
    src.connect(new GainNode(ctx, { gain })).connect(to); src.start(at);
  }
  // 有音高的：挑最近的那个八度。耳朵对高音更灵，所以越高放得越轻
  function tone(name, f, gain, at, to) {
    const o = Math.min(3, Math.max(0, Math.round(Math.log2(f / base(0)))));
    play(name, gain * (500 / f) ** 0.3, at, { o, rate: f / base(o), to });
  }
  const loose = by => 1 + by * (Math.random() - 0.5);   // 每一下都差一点点，才不像机器
  function foot(k, gain, at) { gain *= loose(0.3); tone('bar', note(k), gain, at); play('sole', gain * 0.8, at, { rate: loose(0.12) }); }

  // ---- 发生了什么，怎么响 ----
  let free = 0;       // 滑得很快时一帧里走好几级，错开来才听得出是一级一级的
  let spill = 0;      // 倒塌时一下子磕很多处，也错开一点
  let band = null;    // 正在放的音乐
  // 从 at 起，fade 秒里把音乐收掉
  function hush(at, fade) {
    if (!band) return;
    const b = band; band = null;
    b.gain.setValueAtTime(LOUD.band, at); b.gain.linearRampToValueAtTime(0, at + fade); setTimeout(() => b.disconnect(), (at - ctx.currentTime + fade) * 1000 + 150);
  }
  const HEAR = {
    // 所有人一起走了一级。feet 是每个人：在第几级，是不是被挡住了，是不是到了自己那级
    walk(feet, at) {
      const t = Math.max(at, free); if (t > at + 0.1) return;
      free = t + 0.028;
      const each = feet.length ** -0.35;
      for (const { k, stuck, home } of feet) {
        if (stuck) play('bump', LOUD.bump * each * loose(0.2), t, { rate: loose(0.1) });
        else { foot(k, LOUD.tread * each, t); if (home) tone('ring', note(k), LOUD.home, t); }
      }
    },
    jam(_, at) { play('bump', LOUD.jam, at, { rate: 0.72 }); },
    back(k, at) { foot(k, LOUD.back, at); },
    press(_, at) { play('click', LOUD.press, at); },
    plate(down, at) { play('click', LOUD.plate * (down ? 1 : 0.6), at, { rate: down ? 0.55 : 0.7 }); },
    // 往洞里掉，long 秒以后落地
    fall(long, at) { play('fall', LOUD.fall, at, { rate: 0.5 / long }); },
    wake(_, at) { play('pop', LOUD.wake, at); },
    door(open, at) { play(open ? 'sink' : 'lift', LOUD.door, at); },
    shove(_, at) { play('shove', LOUD.shove, at); },
    drop(k, at) { tone('bar', note(k), LOUD.drop * loose(0.2), at); },
    land(how, at) {
      const { k = how, hard, home } = how; foot(k, LOUD.land, at);
      if (hard) play('bump', LOUD.bump * 0.8, at);
      if (home) tone('ring', note(k), LOUD.home, at);
    },
    thud(_, at) { play('thud', LOUD.thud, at); },
    climb(k, at) { tone('bar', note(k), LOUD.climb, at); tone('ring', note(k), LOUD.climb * 0.35, at); },
    rock(force, at) { play('thud', LOUD.rock * force, at, { rate: 1.25 }); },
    lamp(_, at) { play('bell', LOUD.lamp, at); },
    // 第 n 拍，一拍 long 秒。负数是跳舞之前的齐步跳，只有鼓。drums：跳舞时也只有鼓
    beat({ n, long, drums }, at) {
      if (!band) { band = new GainNode(ctx, { gain: LOUD.band }); band.connect(out); }
      const i = (n % 8 + 8) % 8, bar = Math.floor(n / 4) % 4, cell = long / 4, hit = (name, gain, c = 0, rate = loose(0.04)) => play(name, gain, at + c * cell, { rate, to: band });
      hit('kick', LOUD.kick, 0, 1);
      if (n < 0 || n % 2) hit('clap', LOUD.clap);
      hit('hat', LOUD.hat, 2);
      if (n >= 0 && (i === 4 || i === 5)) [1, 0.5, 0.8, 0.5].forEach((v, c) => hit('shake', LOUD.shake * v, c));
      if (n < 0 || drums) return;
      const [low, ...chord] = CHORDS[bar], up = i === 6;   // up：大家跳在半空，低音歇一拍
      if (!up) { hit('bass', LOUD.bass, 0, hz(low) / 98); hit('bass', LOUD.bass * 0.6, 2, hz(low + 12) / 98); chord.forEach(h => tone('bar', hz(h), LOUD.chord, at + 2 * cell, band)); }
      if (Math.floor(n / 16) % 2 === 0 || up || i === 7) for (let c = 0; c < 4; c++) {   // 旋律隔一轮歇一轮，只留跳起来的那一串，听久了不腻
        const k = TUNE[n % 16 * 4 + c]; if (!k) continue;
        tone('bar', note(k), LOUD.tune, at + c * cell, band); tone('ring', note(k), LOUD.tune * 0.5, at + c * cell, band);
      }
    },
    stomp(force, at) { play('bump', LOUD.stomp * force * loose(0.2), at, { rate: 1.25 * loose(0.1) }); play('sole', LOUD.stomp * 0.5 * force, at, { rate: 0.8 }); },
    // 楼梯挨了一下，音乐当场断掉
    push(_, at) { play('thud', LOUD.push, at, { rate: 0.8 }); play('bump', LOUD.push * 0.8, at, { rate: 0.8 }); hush(at, 0.02); },
    // 倒塌时磕了一下。台阶还是琴键，各响各的音，所以听着是一架琴散了一地。墙和人只有闷响，灯球是一声小铃
    crash({ what, k, force }, at) {
      const t = Math.max(at, spill); if (t > at + 0.05) return;
      spill = t + 0.012;
      const gain = LOUD.crash * Math.min(1, force / 24) ** 0.7 * loose(0.3);
      if (what === 'step') { tone('bar', note(k), gain, t); play('sole', gain * 0.7, t, { rate: loose(0.3) }); }
      else if (what === 'wall') play('thud', gain * 1.2, t, { rate: 1.5 * loose(0.2) });
      else if (what === 'ball') { play('bell', gain * 0.35, t, { rate: 0.75 }); play('sole', gain, t, { rate: 1.3 }); }
      else play(what === 'hat' ? 'click' : 'bump', gain * (what === 'hat' ? 0.5 : 1), t, { rate: (what === 'hat' ? 0.8 : 1.3) * loose(0.2) });
    },
    // 换关或者重来，音乐很快收掉
    hush() { hush(ctx.currentTime, 0.25); },
  };

  return {
    // what 是什么声响，how 是第几级或者别的细节，wait 是这一帧以后再过几秒。
    // 还没打开时直接丢掉，不然会攒到一起响；刚刚在打开就留着，那是玩家按的第一下
    hear(what, how, wait) { if (ctx && (ctx.state === 'running' || performance.now() - asked < 300)) HEAR[what](how, when(wait)); },
  };
}
