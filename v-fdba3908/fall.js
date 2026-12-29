// 倒塌：一堆硬东西怎么掉下来、互相磕碰、最后躺成什么样。不含任何画面和声音：
// toy.js 把每样东西的形状和开头的位置交进来，这里算出每 1/60 秒各在哪、朝哪，还有什么时候磕了多重的一下。
// 一边放一边算，只比画面早一点点，所以不用等。
//
// 每样东西是几个凸块拼成的，棱上撒了一些点。一样东西的点钻进了另一样的凸块里，就算碰上了，把两边推开。
// 每 1/60 秒分成 STEPS 小步，步子小，薄薄的台阶才不会互相穿过去。

const STEPS = 8, RATE = 60, H = 1 / RATE / STEPS;
const SKIN = 0.03;       // 离多近就算碰上，画出来就看不到穿插
const PULL = 62;         // 往下掉的劲头，每秒每秒多少级
const BOUNCE = 0.22;     // 磕一下弹回来几成
const GRIP = 0.5;        // 有多涩
const ROLL = 3;          // 碰着桌面的东西转得慢下来的快慢：圆的才不会一路滚出画面
const CALM = 2;          // 原来就挤在一起的，每秒最多推开这么多，不会炸开

// ---- 形状：凸块 { planes, box } 或者球 { orb }，和棱上的点 [x, y, z, 点有多粗] ----
const planesBox = (planes, points) => ({ planes, box: [0, 1, 2].flatMap(i => [Math.min(...points.map(p => p[i])), Math.max(...points.map(p => p[i]))]) });
const along = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + (b - a) * i / n);
// 扇形块：尖角在原点，朝着 +z，左右各张开 half 弧度，从 r0 到 r1，从 y0 到 y1
export function sector(half, r0, r1, y0, y1) {
  const planes = [[0, 1, 0, y1], [0, -1, 0, -y0], [0, 0, -1, -r0], ...[1, -1].map(s => [s * Math.cos(half), 0, -Math.sin(half), 0]), ...[-0.6, 0, 0.6].map(u => [Math.sin(u * half), 0, Math.cos(u * half), r1 * Math.cos(0.3 * half)])];
  const at = (a, r, y) => [r * Math.sin(a), y, r * Math.cos(a), 0], points = [], high = along(y0, y1, Math.max(1, Math.round((y1 - y0) / 0.9)));
  for (const y of high) {
    for (const s of [-1, 1]) for (const r of along(r0, r1 - 0.06, 6)) points.push(at(s * half * (r > r1 - 0.1 ? 0.97 : 1), r, y));
    for (const u of [-0.5, 0, 0.5]) points.push(at(u * half, r1, y));
  }
  return { hull: planesBox(planes, points), points };
}
// 圆柱或者圆台：竖着，底下半径 r0，顶上 r1，往 +z 挪开 out。n 是一圈几个面，rows 是从下到上几排点
export function drum(r0, r1, y0, y1, { n = 10, rows = 1, out = 0 } = {}) {
  const tall = y1 - y0, slope = (r0 - r1) / tall, len = Math.hypot(1, slope), planes = [[0, 1, 0, y1], [0, -1, 0, -y0]], points = [];
  for (let i = 0; i < n; i++) {
    const a = i / n * 2 * Math.PI, s = Math.sin(a), c = Math.cos(a);
    planes.push([s / len, slope / len, c / len, (r0 + slope * y0 + c * out) / len]);
    for (const y of along(y0, y1, rows)) { const r = r0 - slope * (y - y0); points.push([r * s, y, r * c + out, 0]); }
  }
  return { hull: planesBox(planes, points), points };
}
export const orb = (r, y = 0, x = 0) => ({ hull: { orb: [x, y, 0, r], box: [x - r, x + r, y - r, y + r, -r, r] }, points: [[x, y, 0, r]] });

// 几块拼成一样东西，算出重心、多重、转起来多费劲。heavy 是比别的重几倍
export function solid(parts, heavy = 1) {
  const hulls = parts.map(p => p.hull), gap = 0.2, box = [0, 1, 2].map(i => [Math.min(...hulls.map(h => h.box[2 * i])), Math.max(...hulls.map(h => h.box[2 * i + 1]))]);
  const inside = (h, x, y, z) => h.orb ? Math.hypot(x - h.orb[0], y - h.orb[1], z - h.orb[2]) < h.orb[3] : h.planes.every(([a, b, c, d]) => a * x + b * y + c * z < d);
  const grid = box.map(([a, b]) => { const n = Math.max(2, Math.round((b - a) / gap)); return Array.from({ length: n }, (_, i) => a + (b - a) * (i + 0.5) / n); });
  const cell = grid.reduce((v, g, i) => v * (box[i][1] - box[i][0]) / g.length, 1), got = [];
  for (const x of grid[0]) for (const y of grid[1]) for (const z of grid[2]) if (hulls.some(h => inside(h, x, y, z))) got.push([x, y, z]);
  const mass = got.length * cell * heavy, mid = [0, 1, 2].map(i => got.reduce((v, p) => v + p[i], 0) / got.length);
  let xx = 0, yy = 0, zz = 0, xy = 0, xz = 0, yz = 0;
  for (const p of got) { const [x, y, z] = p.map((v, i) => v - mid[i]); xx += y * y + z * z; yy += x * x + z * z; zz += x * x + y * y; xy -= x * y; xz -= x * z; yz -= y * z; }
  const k = cell * heavy, [a, b, c, d, e, f] = [xx, yy, zz, xy, xz, yz].map((v, i) => v * k + (i < 3 ? mass * 0.01 : 0));
  const det = a * (b * c - f * f) - d * (d * c - f * e) + e * (d * f - b * e);
  const spin = [(b * c - f * f) / det, (a * c - e * e) / det, (a * b - d * d) / det, (e * f - d * c) / det, (d * f - e * b) / det, (d * e - a * f) / det];   // 反过来的转动惯量：xx yy zz xy xz yz
  const shift = h => h.orb ? { orb: [h.orb[0] - mid[0], h.orb[1] - mid[1], h.orb[2] - mid[2], h.orb[3]] } : { planes: Float64Array.from(h.planes.flatMap(([x, y, z, w]) => [x, y, z, w - x * mid[0] - y * mid[1] - z * mid[2]])) };
  const points = Float64Array.from(parts.flatMap(p => p.points).flatMap(([x, y, z, r]) => [x - mid[0], y - mid[1], z - mid[2], Math.max(SKIN, r)]));
  let reach = 0; for (let i = 0; i < points.length; i += 4) reach = Math.max(reach, Math.hypot(points[i], points[i + 1], points[i + 2]) + points[i + 3]);
  return { mid, light: 1 / mass, spin, points, reach, hulls: hulls.map(h => ({ ...shift(h), box: h.box.map((v, i) => v - mid[i >> 1] + (i % 2 ? SKIN : -SKIN)) })) };
}

// ---- 算 ----
const matrix = (q, m) => {
  const [x, y, z, w] = q;
  m[0] = 1 - 2 * (y * y + z * z); m[1] = 2 * (x * y - z * w); m[2] = 2 * (x * z + y * w);
  m[3] = 2 * (x * y + z * w); m[4] = 1 - 2 * (x * x + z * z); m[5] = 2 * (y * z - x * w);
  m[6] = 2 * (x * z - y * w); m[7] = 2 * (y * z + x * w); m[8] = 1 - 2 * (x * x + y * y);
};
// 转一点点：r 是绕哪根轴转多少
function turn(q, x, y, z) {
  const [a, b, c, d] = q;
  q[0] += 0.5 * (x * d + y * c - z * b); q[1] += 0.5 * (y * d + z * a - x * c); q[2] += 0.5 * (z * d + x * b - y * a); q[3] -= 0.5 * (x * a + y * b + z * c);
  const l = 1 / Math.hypot(...q); q[0] *= l; q[1] *= l; q[2] *= l; q[3] *= l;
}

// things 是每样东西：shape 是 solid 做出来的，x、q 是它自己的原点在哪、朝哪，v、w 是开头多快、转得多快，pal 是和谁不算碰（帽子和戴它的人）。
// floor 是桌面多高。plate 是底下那个会动的圆盘：r 多大，top 多厚，at(t) 说它第 t 秒的 [x, q]，原点在它底面正中；
// 圆盘中间立着一根柱子，r 是 pole，tall(t) 是它第 t 秒从圆盘底面算起有多高。
// lane 是桌上要空出来的一条路，从 x 往左一直到头：[x, z, 半宽, 多高]，有人站在那里，等会儿还要走出去。
// 返回 { frames, hits, count, done, next }：next() 往后算 1/60 秒；frames 里每样 7 个数，是原点和四元数；
// hits 是 [第几秒, 第几样东西, 多重]；都停下来以后 done 是 true
export function topple({ things, floor, plate, lane, seconds }) {
  const bodies = things.map(({ shape, x, q, v, w, pal }, id) => {
    const b = { id, shape, pal, x: [0, 0, 0], q: [...q], v: [0, 0, 0], w: [...w], m: new Float64Array(9), i: new Float64Array(6), at: new Float64Array(shape.points.length), dx: 0, dy: 0, dz: 0, rx: 0, ry: 0, rz: 0, heard: -1, light: shape.light };
    matrix(b.q, b.m); const [a, c, d] = arm(b.m, shape.mid); b.x = [x[0] + a, x[1] + c, x[2] + d];
    b.v = [v[0] + w[1] * d - w[2] * c, v[1] + w[2] * a - w[0] * d, v[2] + w[0] * c - w[1] * a];
    return b;
  });
  const n = bodies.length, touch = [], out = { frames: [], hits: [], count: 1, done: false, next }, { frames, hits } = out;
  // 圆盘也当成一样东西，只是谁也推不动它
  const drag = Math.exp(-H * ROLL), edge = 48, disc = { id: n, x: [0, 0, 0], q: [0, 0, 0, 1], v: [0, 0, 0], w: [0, 0, 0], m: new Float64Array(9), i: new Float64Array(6), dx: 0, dy: 0, dz: 0, rx: 0, ry: 0, rz: 0, light: 0, at: new Float64Array(edge * 4) };
  let tall = plate.tall(0);
  const rim = Array.from({ length: edge }, (_, i) => [(plate.r - 0.05) * Math.sin(i / edge * 2 * Math.PI), plate.top - SKIN, (plate.r - 0.05) * Math.cos(i / edge * 2 * Math.PI)]);

  const push = (a, b, px, py, pz, nx, ny, nz, deep) => {
    const ax = px - a.x[0], ay = py - a.x[1], az = pz - a.x[2], bx = b ? px - b.x[0] : 0, by = b ? py - b.x[1] : 0, bz = b ? pz - b.x[2] : 0;
    let u = a.v[0] + a.w[1] * az - a.w[2] * ay, v = a.v[1] + a.w[2] * ax - a.w[0] * az, w = a.v[2] + a.w[0] * ay - a.w[1] * ax;
    if (b) { u -= b.v[0] + b.w[1] * bz - b.w[2] * by; v -= b.v[1] + b.w[2] * bx - b.w[0] * bz; w -= b.v[2] + b.w[0] * by - b.w[1] * bx; }
    const speed = u * nx + v * ny + w * nz;
    touch.push({ a, b, ax, ay, az, bx, by, bz, nx, ny, nz, deep: Math.min(deep, (Math.max(0, -speed) + CALM) * H), speed, load: 0, ka: give(a, ax, ay, az, nx, ny, nz), kb: b ? give(b, bx, by, bz, nx, ny, nz) : 0 });
  };
  // a 的点有没有钻进 b 里
  const probe = (a, b) => {
    const { at } = a, m = b.m, [bx, by, bz] = b.x;
    for (let i = 0; i < at.length; i += 4) {
      const dx = at[i] - bx, dy = at[i + 1] - by, dz = at[i + 2] - bz, fat = at[i + 3], more = fat - SKIN;
      const x = m[0] * dx + m[3] * dy + m[6] * dz, y = m[1] * dx + m[4] * dy + m[7] * dz, z = m[2] * dx + m[5] * dy + m[8] * dz;
      for (const h of b.shape.hulls) {
        const o = h.box; if (x < o[0] - more || x > o[1] + more || y < o[2] - more || y > o[3] + more || z < o[4] - more || z > o[5] + more) continue;
        let far = -1e9, nx = 0, ny = 0, nz = 0;
        if (h.orb) { nx = x - h.orb[0]; ny = y - h.orb[1]; nz = z - h.orb[2]; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l; far = l - h.orb[3]; }
        else { const p = h.planes; for (let j = 0; j < p.length; j += 4) { const d = p[j] * x + p[j + 1] * y + p[j + 2] * z - p[j + 3]; if (d > far) { far = d; if (d >= fat) break; nx = p[j]; ny = p[j + 1]; nz = p[j + 2]; } } }
        if (far >= fat) continue;
        const X = m[0] * nx + m[1] * ny + m[2] * nz, Y = m[3] * nx + m[4] * ny + m[5] * nz, Z = m[6] * nx + m[7] * ny + m[8] * nz;
        push(a, b, at[i] - X * fat, at[i + 1] - Y * fat, at[i + 2] - Z * fat, X, Y, Z, fat - far);
      }
    }
  };
  const inDisc = a => {
    const { at } = a, m = disc.m, [bx, by, bz] = disc.x;
    for (let i = 0; i < at.length; i += 4) {
      const dx = at[i] - bx, dy = at[i + 1] - by, dz = at[i + 2] - bz, fat = at[i + 3];
      const y = m[1] * dx + m[4] * dy + m[7] * dz; if (y < 0) continue;
      const x = m[0] * dx + m[3] * dy + m[6] * dz, z = m[2] * dx + m[5] * dy + m[8] * dz, r = Math.hypot(x, z) || 1e-6;
      let side = r - plate.r, up = y - plate.top; if (side > fat || up > fat) { side = r - plate.pole; up = y - tall; if (side > fat || up > fat) continue; }   // 没碰到圆盘，再看柱子
      let nx = 0, ny = 1, nz = 0, far = up; if (side > up) { nx = x / r; ny = 0; nz = z / r; far = side; }
      const X = m[0] * nx + m[1] * ny + m[2] * nz, Y = m[3] * nx + m[4] * ny + m[5] * nz, Z = m[6] * nx + m[7] * ny + m[8] * nz;
      push(a, disc, at[i] - X * fat, at[i + 1] - Y * fat, at[i + 2] - Z * fat, X, Y, Z, fat - far);
    }
  };
  const inLane = a => {
    const { at } = a, [x0, z0, wide, high] = lane;
    for (let i = 0; i < at.length; i += 4) {
      const x = at[i], z = at[i + 2] - z0, fat = at[i + 3], out = x - x0 - fat, side = Math.abs(z) - wide - fat; if (out > 0 || side > 0 || at[i + 1] > floor + high) continue;
      if (out > side) push(a, null, x - fat, at[i + 1], at[i + 2], 1, 0, 0, -out); else { const d = Math.sign(z) || 1; push(a, null, x, at[i + 1], at[i + 2] - d * fat, 0, 0, d, -side); }
    }
  };
  const spread = (b, points) => { const { at, m, x } = b; for (let i = 0; i < points.length; i += 4) { const [p, q, r] = [points[i], points[i + 1], points[i + 2]]; at[i] = x[0] + m[0] * p + m[1] * q + m[2] * r; at[i + 1] = x[1] + m[3] * p + m[4] * q + m[5] * r; at[i + 2] = x[2] + m[6] * p + m[7] * q + m[8] * r; at[i + 3] = points[i + 3]; } };
  const rims = Float64Array.from(rim.flatMap(p => [...p, SKIN]));
  const save = () => { for (const b of bodies) { const [a, c, d] = arm(b.m, b.shape.mid); frames.push(b.x[0] - a, b.x[1] - c, b.x[2] - d, ...b.q); } };

  let quiet = 0, f = 0; save();
  function next() {
    for (let s = 0; s < STEPS; s++) {
      const t = (f * STEPS + s + 1) * H, slow = Math.exp(-H * (t > 2 ? 0.3 + 3 * (t - 2) : 0.3)), still = Math.exp(-H * (t > 2 ? 1 + 4 * (t - 2) : 1));   // 后来越来越涩，都会停下来
      const [px, pq] = plate.at(t), [ox, oq] = plate.at(t - H); tall = plate.tall(t);
      disc.v = px.map((v, i) => (v - ox[i]) / H); disc.x = px; disc.q = pq; matrix(pq, disc.m);
      disc.w = [2 * (pq[0] * oq[3] - pq[3] * oq[0]) / H, 2 * (pq[1] * oq[3] - pq[3] * oq[1]) / H, 2 * (pq[2] * oq[3] - pq[3] * oq[2]) / H];   // 只绕一根躺着的轴转，这样就够准
      spread(disc, rims); touch.length = 0;
      for (const b of bodies) {
        b.v[1] -= PULL * H; for (let i = 0; i < 3; i++) { b.v[i] *= b.low ? slow * drag : slow; b.w[i] *= b.low ? still * drag : still; b.x[i] += b.v[i] * H; }
        turn(b.q, b.w[0] * H, b.w[1] * H, b.w[2] * H); matrix(b.q, b.m); world(b.shape.spin, b.m, b.i); spread(b, b.shape.points);
        b.dx = b.dy = b.dz = b.rx = b.ry = b.rz = 0; b.low = false;
        if (b.x[1] - b.shape.reach < floor) for (let i = 0; i < b.at.length; i += 4) { const deep = floor + b.at[i + 3] - b.at[i + 1]; if (deep > 0) { b.low = true; push(b, null, b.at[i], floor, b.at[i + 2], 0, 1, 0, deep); } }
        inDisc(b); if (b.x[1] - b.shape.reach < plate.r) probe(disc, b);
        if (b.x[0] - b.shape.reach < lane[0]) inLane(b);
      }
      for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) {
        const a = bodies[i], b = bodies[j], r = a.shape.reach + b.shape.reach, x = a.x[0] - b.x[0], y = a.x[1] - b.x[1], z = a.x[2] - b.x[2];
        if (x * x + y * y + z * z > r * r || a.pal === j || b.pal === i) continue;
        probe(a, b); probe(b, a);
      }
      // 先把钻进去的推出来，两遍
      for (let pass = 0; pass < 2; pass++) for (const c of touch) {
        const { a, b, ax, ay, az, bx, by, bz, nx, ny, nz } = c;
        let deep = c.deep - nx * (a.dx + a.ry * az - a.rz * ay) - ny * (a.dy + a.rz * ax - a.rx * az) - nz * (a.dz + a.rx * ay - a.ry * ax);
        if (b) deep += nx * (b.dx + b.ry * bz - b.rz * by) + ny * (b.dy + b.rz * bx - b.rx * bz) + nz * (b.dz + b.rx * by - b.ry * bx);
        const k = Math.max(-c.load, deep / (c.ka + c.kb)); if (!k) continue;
        c.load += k; shove(a, ax, ay, az, k * nx, k * ny, k * nz); if (b) shove(b, bx, by, bz, -k * nx, -k * ny, -k * nz);
      }
      for (const b of bodies) {
        b.x[0] += b.dx; b.x[1] += b.dy; b.x[2] += b.dz; turn(b.q, b.rx, b.ry, b.rz);
        b.v[0] += b.dx / H; b.v[1] += b.dy / H; b.v[2] += b.dz / H; b.w[0] += b.rx / H; b.w[1] += b.ry / H; b.w[2] += b.rz / H;
      }
      // 再管弹起来和蹭着走：直接改速度
      for (const c of touch) {
        if (!c.load) continue;
        const { a, b, ax, ay, az, bx, by, bz, nx, ny, nz } = c;
        let u = a.v[0] + a.w[1] * az - a.w[2] * ay, v = a.v[1] + a.w[2] * ax - a.w[0] * az, w = a.v[2] + a.w[0] * ay - a.w[1] * ax;
        if (b) { u -= b.v[0] + b.w[1] * bz - b.w[2] * by; v -= b.v[1] + b.w[2] * bx - b.w[0] * bz; w -= b.v[2] + b.w[0] * by - b.w[1] * bx; }
        const away = u * nx + v * ny + w * nz; u -= away * nx; v -= away * ny; w -= away * nz;
        const drift = Math.hypot(u, v, w), want = c.speed < -1.2 ? Math.max(0, -BOUNCE * c.speed - away) : 0;
        let x = 0, y = 0, z = 0;
        if (want) { const k = want / (c.ka + c.kb); x += k * nx; y += k * ny; z += k * nz; }
        if (drift > 1e-6) { const k = Math.min(GRIP * c.load / H, drift / (give(a, ax, ay, az, u / drift, v / drift, w / drift) + (b ? give(b, bx, by, bz, u / drift, v / drift, w / drift) : 0))) / drift; x -= k * u; y -= k * v; z -= k * w; }
        kick(a, ax, ay, az, x, y, z); if (b) kick(b, bx, by, bz, -x, -y, -z);
        if (c.speed < -4) for (const o of [a, b]) if (o?.light && t - o.heard > 0.09) { o.heard = t; hits.push([t, o.id, -c.speed]); }
      }
    }
    for (const b of bodies) matrix(b.q, b.m);
    save(); out.count++; f++;
    quiet = f > 60 && bodies.every(b => Math.hypot(...b.v) < 0.25 && Math.hypot(...b.w) < 0.25) ? quiet + 1 : 0;
    out.done = quiet > 11 || f >= seconds * RATE;
  }
  return out;
}
const arm = (m, [x, y, z]) => [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
// 形状自己的转动惯量换到世界里：m · i · mᵀ
function world([a, b, c, d, e, f], m, out) {
  const row = (x, y, z) => [a * x + d * y + e * z, d * x + b * y + f * z, e * x + f * y + c * z];
  const p = row(m[0], m[1], m[2]), q = row(m[3], m[4], m[5]), r = row(m[6], m[7], m[8]);
  out[0] = p[0] * m[0] + p[1] * m[1] + p[2] * m[2]; out[1] = q[0] * m[3] + q[1] * m[4] + q[2] * m[5]; out[2] = r[0] * m[6] + r[1] * m[7] + r[2] * m[8];
  out[3] = p[0] * m[3] + p[1] * m[4] + p[2] * m[5]; out[4] = p[0] * m[6] + p[1] * m[7] + p[2] * m[8]; out[5] = q[0] * m[6] + q[1] * m[7] + q[2] * m[8];
}
// 在 (x, y, z) 这里朝 n 推一下，它有多容易动
function give(b, x, y, z, nx, ny, nz) {
  if (!b.light) return 0;
  const p = y * nz - z * ny, q = z * nx - x * nz, r = x * ny - y * nx, i = b.i;
  return b.light + p * (i[0] * p + i[3] * q + i[4] * r) + q * (i[3] * p + i[1] * q + i[5] * r) + r * (i[4] * p + i[5] * q + i[2] * r);
}
function shove(b, x, y, z, px, py, pz) {
  if (!b.light) return;
  const p = y * pz - z * py, q = z * px - x * pz, r = x * py - y * px, i = b.i;
  b.dx += px * b.light; b.dy += py * b.light; b.dz += pz * b.light;
  b.rx += i[0] * p + i[3] * q + i[4] * r; b.ry += i[3] * p + i[1] * q + i[5] * r; b.rz += i[4] * p + i[5] * q + i[2] * r;
}
function kick(b, x, y, z, px, py, pz) {
  if (!b.light) return;
  const p = y * pz - z * py, q = z * px - x * pz, r = x * py - y * px, i = b.i;
  b.v[0] += px * b.light; b.v[1] += py * b.light; b.v[2] += pz * b.light;
  b.w[0] += i[0] * p + i[3] * q + i[4] * r; b.w[1] += i[3] * p + i[1] * q + i[5] * r; b.w[2] += i[4] * p + i[5] * q + i[2] * r;
}
