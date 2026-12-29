// 画面：桌上的一个塑料玩具转盘。颜色和质感像乐高，但不是积木：全部光面，边角圆润，没有凸点。
//
// 颜色有分工：红、蓝、绿是人和他们的家（同色的台阶），灰色是机关（圆点和门），其余都是白的。过关以后换成夜里的灯光，见 LIGHTS。
// 背景的黄色在 index.html 的 --bg 里。
import * as T from './vendor/three.js';
import { GREY, crowd, isWall } from './rules.js';
import { D, clamp, soft } from './game.js';
import { sector, drum as roll, orb, solid, topple } from './fall.js';

const WHO = ['#e3120b', '#0a5fd6', '#10a94a'];
const PLAIN = '#f4f4f0', GEAR = '#6e7c89', SKIN = '#f9c48c';

const RAD = 5.6;                   // 楼梯半径，单位是一级台阶的高度
const WALK = RAD * 0.66;           // 人走在这个半径上
const TILT = 15 * Math.PI / 180, FOV = 16;
const FOOT = 1.8;                  // 第 0 级以下给底座留多高

// ---- 造型零件 ----
const shape = (position, normal, index) => { const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(new Float32Array(position), 3)); g.setAttribute('normal', new T.BufferAttribute(new Float32Array(normal), 3)); g.setIndex(index); return g; };
// 把夹角小的相邻面抹平，倒角上的高光才会连成一条。位置和法线都一样的点只留一个，显卡要算的点就少到五分之一
function smooth(geo, crease = 0.7) {
  const g = geo.index ? geo.toNonIndexed() : geo, p = g.attributes.position, n = p.count, faces = [], at = new Map(), key = [];
  const a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3(), grid = v => Math.round(v * 1e3) + 8192;
  for (let i = 0; i < n; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1).sub(a); c.fromBufferAttribute(p, i + 2).sub(a);
    const f = b.clone().cross(c); f.unit = f.clone().normalize(); faces.push(f);   // 按面积加权
    for (let j = i; j < i + 3; j++) { const k = key[j] = (grid(p.getX(j)) * 16384 + grid(p.getY(j))) * 16384 + grid(p.getZ(j)); at.has(k) ? at.get(k).faces.push(f) : at.set(k, { faces: [f], kept: [] }); }
  }
  const position = [], normal = [], index = [], min = Math.cos(crease);
  for (let j = 0; j < n; j++) {
    const own = faces[j / 3 | 0], { faces: near, kept } = at.get(key[j]);
    a.set(0, 0, 0); for (const f of near) if (f.unit.dot(own.unit) > min) a.add(f);
    a.normalize();
    let same = kept.find(v => v.n.distanceToSquared(a) < 1e-10);
    if (!same) { kept.push(same = { n: a.clone(), i: position.length / 3 }); position.push(p.getX(j), p.getY(j), p.getZ(j)); normal.push(a.x, a.y, a.z); }
    index.push(same.i);
  }
  return shape(position, normal, index);
}
// 几个零件拼成一个，一次画完。每个是 [形状, x, y, z]
function fuse(...parts) {
  const position = [], normal = [], index = [];
  for (const [g, x = 0, y = 0, z = 0] of parts) {
    const { position: p, normal: q } = g.attributes, base = position.length / 3;
    for (let i = 0; i < p.count; i++) { position.push(p.getX(i) + x, p.getY(i) + y, p.getZ(i) + z); normal.push(q.getX(i), q.getY(i), q.getZ(i)); }
    for (const i of g.index.array) index.push(base + i);
  }
  return shape(position, normal, index);
}
// 扇形块，四个角和所有棱都是圆的。顶面在 y=0，往下厚 h
function wedge(half, r0, r1, h, bevel = 0.08, corner = 0.22) {
  const s = new T.Shape(), at = (a, r) => [r * Math.sin(a), r * Math.cos(a)], o = corner / r1, i = Math.min(corner / r0, half * 0.5);
  s.moveTo(...at(-half, r1 - corner));
  s.quadraticCurveTo(...at(-half, r1), ...at(-half + o, r1));
  s.absarc(0, 0, r1, Math.PI / 2 + half - o, Math.PI / 2 - half + o, true);
  s.quadraticCurveTo(...at(half, r1), ...at(half, r1 - corner));
  s.lineTo(...at(half, r0 + corner * 0.5));
  s.quadraticCurveTo(...at(half, r0), ...at(half - i, r0));
  s.lineTo(...at(-half + i, r0));
  s.quadraticCurveTo(...at(-half, r0), ...at(-half, r0 + corner * 0.5));
  s.closePath();
  const geo = new T.ExtrudeGeometry(s, { depth: h - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 3, curveSegments: 12 });
  return smooth(geo.rotateX(Math.PI / 2).translate(0, -bevel, 0));
}
const lathe = (pts, seg = 32) => new T.LatheGeometry(pts.map(([x, y]) => new T.Vector2(x, y)), seg);
// 每个零件都是“一批”，哪怕只有一个：台阶是一批二十个，别的也照这样画，就都用同一份着色器。
// 编译一份着色器在手机上要零点几秒，打开游戏等的主要就是它。用完要 scrap，不然显存里会留着位置和颜色
const WHITE = new T.Color(1, 1, 1);
const batch = (geo, mat, n = 1) => { const m = new T.InstancedMesh(geo, mat, n); m.setColorAt(0, WHITE); m.castShadow = m.receiveShadow = true; return m; };
const mesh = (geo, mat, x = 0, y = 0, z = 0) => { const m = batch(geo, mat); m.position.set(x, y, z); return m; };
const scrap = root => { root.removeFromParent(); root.traverse(o => o.dispose?.()); };

// 方的不会动，圆的会动。墙是整级台阶长高成一块，和台阶一样从 y=-THICK 开始；门是圆柱，圆点是同样粗细的矮圆饼，都能压进台阶里
const THICK = 0.52, HIGH = 1.6;    // 台阶多厚，墙和门比台阶高多少
const STEP = wedge(D * 0.47, 0.34, RAD, THICK), WALL = wedge(D * 0.47, 0.34, RAD, THICK + HIGH, 0.14, 0.3).translate(0, HIGH, 0);
const drum = h => lathe([[0.8, 0], [0.8, h - 0.16], [0.78, h - 0.08], [0.72, h - 0.02], [0.64, h], [0, h]], 56);
const DOOR = drum(HIGH), BUTTON = drum(0.23);
// 压下去的时候，顶上连同圆边原样往下走，沉进台阶里，只有下面的侧面变短
const SKIRT = 0.4, CAP = lathe([[0.8, -SKIRT], [0.8, -0.2], [0.8, -0.16], [0.78, -0.08], [0.72, -0.02], [0.64, 0], [0, 0]], 56), SHAFT = lathe([[0.8, 0], [0.8, 1]], 56);
// 顶面上的白色记号，说明它俩是一对：门上是圆环，圆点上是实心的点，点正好是环中间空着的那块。镜头几乎是平着看过去的，
// 顶面压得很扁，只有圆的还认得出来。PROUD 是比顶面高出多少
const PROUD = 0.012, rim = (r, out) => [[r, -0.03], [r, PROUD - 0.006], [r - out * 0.006, PROUD], [r - out * 0.02, PROUD]];
const RING = lathe([...rim(0.68, 1), ...rim(0.4, -1).reverse()], 56), DOT = lathe([...rim(0.4, 1), [0, PROUD]], 56);
const post = y => lathe([[0.42, -0.52], [0.42, y - 0.2], [0.42, y - 0.16], [0.39, y - 0.06], [0.32, y - 0.01], [0.24, y], [0, y]], 40);
const TABLE = -1.42;              // 桌面在第 0 级下面多少
const POLE = 1 + HIGH + 1;         // 柱子比最上面那级高多少：高过顶上那堵墙，灯座下面还露出小人一个头那么高
const CUP = lathe([[0, -0.3], [0.46, -0.3], [0.5, -0.26], [0.6, 0.02], [0.62, 0.1], [0.58, 0.15], [0, 0.15]], 40);
const DISC = lathe([[0, TABLE], [1.05, TABLE], [1.075, -1.39], [1.08, -1.34], [1.08, -0.6], [1.075, -0.54], [1.05, -0.51], [0, -0.51]].map(([r, y]) => [r * RAD, y]), 96);
const PEG = lathe([[0, 0], [0.4, 0], [0.45, 0.03], [0.47, 0.1], [0.44, 0.55], [0.36, 0.95], [0.27, 1.12], [0.14, 1.21], [0, 1.23]]);
const HEAD = new T.SphereGeometry(0.35, 32, 24), EYE = new T.SphereGeometry(0.058, 16, 12), FACE = [0, 1.49, 0];
const EYES = fuse([EYE, -0.112, 1.517, 0.288], [EYE, 0.112, 1.517, 0.288]), BODIES = fuse([PEG], [HEAD, ...FACE], [EYES]);   // BODIES 是帽子以外的整个人，只用来画轮廓
const BRIM = lathe([[0, -0.04], [0.42, -0.04], [0.44, 0], [0.42, 0.04], [0, 0.04]]), TOP = lathe([[0.25, 0], [0.27, 0.36], [0.24, 0.4], [0, 0.4]]);
const CONE = lathe([[0.38, -0.03], [0.39, 0.02], [0.35, 0.1], [0.06, 0.74], [0.03, 0.78], [0, 0.79]]), HATS = [null, fuse([BRIM], [TOP, 0, 0.01, 0]), CONE];
// 灰人，也是结局里被吵醒的那位：戴着睡帽，皱着眉。睡帽是一顶往一边耷拉下来的尖帽，尖上一个绒球
const NIGHTCAP = (() => {
  const g = lathe([[0.36, -0.05], [0.42, -0.02], [0.43, 0.05], [0.4, 0.1], [0.37, 0.12], [0.34, 0.24], [0.29, 0.38], [0.23, 0.54], [0.17, 0.7], [0.11, 0.86], [0.07, 0.94], [0, 0.95]], 40), p = g.attributes.position, from = 0.2, r = 0.36;
  const bend = (x, y) => { if (y < from) return [x, y]; const a = (y - from) / r; return [r - (r - x) * Math.cos(a), from + (r - x) * Math.sin(a)]; };   // 从 from 往上绕着 r 弯下去
  for (let i = 0; i < p.count; i++) { const [x, y] = bend(p.getX(i), p.getY(i)); p.setXY(i, x, y); }
  return fuse([smooth(g)], [new T.SphereGeometry(0.12, 20, 14), ...bend(0, 1.02), 0]);
})();
const FROWN = fuse(...[-1, 1].map(s => [new T.BoxGeometry(0.17, 0.045, 0.05).rotateZ(0.42 * s).rotateY(0.3 * s), 0.125 * s, 1.612, 0.3]));
HATS[GREY] = NIGHTCAP;
// 他睡着的时候：眼睛闭成两道往下弯的线，鼻子底下一个泡泡，随着呼吸一大一小。BUBBLE 贴在脸上的那一点是原点
const LID = Array.from({ length: 9 }, (_, i) => new T.Vector2(0.075 + 0.021 * Math.cos(i * Math.PI / 4), 0.021 * Math.sin(i * Math.PI / 4)));
const LIDS = fuse(...[-1, 1].map(s => [new T.LatheGeometry(LID, 14, -Math.PI / 2, Math.PI).rotateX(Math.PI / 2).rotateY(0.36 * s), 0.125 * s, 1.53, 0.318]));
const BUBBLE = new T.SphereGeometry(1, 24, 18).translate(0, 0, 0.94), NOSE = [0.05, 1.4, 0.33];

// ---- 灯球 ----
// 柱子顶上的灯是个镜片球。过关后它一直转，往四面八方投彩色光斑。一个地方有没有光斑，只看从球心到它是哪个方向，
// 所以球一转，光斑就扫过台阶、人、底座和桌面。不算遮挡。
// 颜色避开红、蓝、绿，那是人和台阶的。
const DISCO = {
  rows: 21,                 // 光斑从上到下分几行
  mirrors: 11,              // 球上的镜片从上到下几行。比光斑少一半：球在画面里很小，镜片小了就成了一团杂点
  tints: ['#ff4fa0', '#a06bff', '#2ec9ff', '#ffd43a', '#ff8648', '#ffe6a8'],
  turn: 0.3,                // 一秒转多少弧度。再快，远处的光斑就成了闪烁
  pool: '#ff4a9c', wide: 19, deep: 0.92,   // 灯在桌面上照出的一片光：颜色，多大，多浓
};
const BALL = 0.74;          // 球的半径
const SEAT = { r: 0.474, y: 0.15 };   // 球搁在灯座的这一圈上
const perch = size => SEAT.y + Math.sqrt((BALL * size) ** 2 - SEAT.r ** 2);   // 球胀大到 size 倍时，球心比灯座高多少。底下那圈不动，只往上长
// ball 把世界里的位置换算成球自己的坐标，from 是球心，on 是亮了几成
const beams = { uBall: { value: new T.Group().matrix.clone() }, uGlow: { value: 1 }, uNight: { value: 0 }, uFrom: { value: new T.Vector3() }, uOn: { value: 0 }, uTints: { value: DISCO.tints.map(c => new T.Color(c)) }, uPool: { value: new T.Color(DISCO.pool) }, uWide: { value: DISCO.wide }, uDeep: { value: DISCO.deep }, uLift: { value: 0 }, uTip: { value: new T.Vector2() }, uFree: { value: 0 } };
const BEAMS = `
uniform vec3 uPool; uniform float uWide, uDeep; uniform vec3 uFrom, uTints[${DISCO.tints.length}]; uniform float uOn, uGlow, uNight; varying vec3 vBeam;
// 把球面分成 rows 行，p 这个方向上是哪一块：xy 是第几行第几块，zw 是离这块正中多远，一块宽 1
vec4 facet(vec3 p, float rows) {
  vec3 d = normalize(p); float v = (asin(clamp(d.y, -1., 1.)) / PI + .5) * rows, row = min(floor(v), rows - 1.);
  float n = max(3., floor(2. * rows * cos(((row + .5) / rows - .5) * PI) + .5)), u = (atan(d.x, d.z) / PI2 + .5) * n;
  return vec4(row, mod(floor(u), n), fract(u) - .5, v - row - .5);
}
float dice(vec2 cell, float seed) { return fract(sin(dot(cell, vec2(12.9898, 78.233)) + seed) * 43758.5453); }
vec3 tint(vec2 cell) { return uTints[int(dice(cell, 0.) * ${DISCO.tints.length - 0.01})]; }
// p 这里的光斑：颜色和多亮。有的方向没有，大小和位置都有点乱，免得像格子布
vec4 beam(vec3 p) {
  vec4 f = facet(p, ${DISCO.rows}.); if (dice(f.xy, 4.) < .35) return vec4(0.);
  float r = .2 + .14 * dice(f.xy, 3.); vec2 off = (vec2(dice(f.xy, 1.), dice(f.xy, 2.)) * 2. - 1.) * (.5 - r * 1.2);   // 最多挪到贴着这一块的边，不然会被切掉
  float far = length(f.zw - off); if (far >= r * 1.2) return vec4(0.);
  return vec4(tint(f.xy), 1. - smoothstep(r * .35, r * 1.2, far));
}
`;
// three 的着色器里换掉几段，画出来一样，只是不去算结果是零的东西，也不把同一个正弦算好几遍。
// 白天有两盏灯是关着的，台阶又总有一半背着光，原来都照算不误
const VOGEL = 2.399963229728653, digits = x => x.toFixed(9);
function patch(chunk, ...swaps) {
  for (const [from, to] of swaps) {
    if (!T.ShaderChunk[chunk].includes(from)) console.warn(`three.js 的 ${chunk} 变了，toy.js 里的 patch 要跟着改`);
    T.ShaderChunk[chunk] = T.ShaderChunk[chunk].replaceAll(from, to);
  }
}
const facing = info => [info, info + ' directLight.visible = directLight.color != vec3( 0.0 ) && dot( geometryNormal, directLight.direction ) > 0.0;'];
patch('lights_fragment_begin', facing('getDirectionalLightInfo( directionalLight, directLight );'), facing('getPointLightInfo( pointLight, geometryPosition, directLight );'),
  ['RE_Direct( directLight', 'if ( directLight.visible && directLight.color != vec3( 0.0 ) ) RE_Direct( directLight']);
patch('shadowmap_pars_fragment', ['float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;', 'float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2, sine = sin( phi ), cosine = cos( phi ); mat2 spin = mat2( cosine, sine, - sine, cosine );'],
  ...[0, 1, 2, 3, 4].map(i => { const r = Math.sqrt((i + 0.5) / 5), a = i * VOGEL; return [`shadowCoord.xy + vogelDiskSample( ${i}, 5, phi ) * radius`, `shadowCoord.xy + spin * vec2( ${digits(r * Math.cos(a))}, ${digits(r * Math.sin(a))} ) * radius`]; }));

// 边上的像素，法线会插值到背对镜头那边去，清漆在那里映出黑板，白台阶的边上就有一条虚线似的黑点。把它们扳回来一点
const FACING = `{ vec3 toEye = normalize(vViewPosition); normal = nonPerturbedNormal = normalize(normal + toEye * max(0., .2 - dot(normal, toEye))); }\n`;
// 最后像胶片一样定一下影。先减掉清漆上那层均匀的灰白，红、蓝、绿才饱满；再把最亮的一段压弯，白色受光面不会死白一片，脸也不会发黄绿
const FILM = `{ vec3 c = outgoingLight * 1.05; float lo = min(c.r, min(c.g, c.b)); c -= lo < .07 ? lo - lo * lo / .14 : .035;
  outgoingLight = mix(c, 1.03 - .0225 / (max(c, .88) - .73), step(.88, c)); }\n`;
// 给材质加上光斑。code 说光斑怎么改变 outgoingLight，也就是这个点最后的颜色
const under = (m, code, solid) => {
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, beams);
    sh.vertexShader = 'uniform mat4 uBall; varying vec3 vBeam;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n{ vec4 at = vec4(transformed, 1.);\n#ifdef USE_INSTANCING\nat = instanceMatrix * at;\n#endif\nvBeam = (uBall * modelMatrix * at).xyz; }');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + BEAMS).replace('#include <opaque_fragment>', `if (uOn + uNight > 0.) { ${code} }\n${solid ? FILM : ''}#include <opaque_fragment>`)
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n' + (solid ? FACING : ''));
  };
  m.customProgramCacheKey = () => code;
  return m;
};
// 光斑比周围亮，带着自己的颜色。红、蓝、绿的地方染了别的颜色会发黑，就只加亮；它们自己在夜里也微微发光，不然会闷下去
const lit = m => under(m, `vec3 to = normalize((viewMatrix * vec4(uFrom, 1.)).xyz + vViewPosition), c = diffuseColor.rgb;
  float hi = max(c.r, max(c.g, c.b)), vivid = smoothstep(.3, .7, (hi - min(c.r, min(c.g, c.b))) / max(hi, .001)), open = uOn * smoothstep(0., .35, dot(normal, to));
  outgoingLight += c * vivid * uNight * .5;
  if (open > 0.) {
    vec4 b = beam(vBeam);
    if (b.a > 0.) {
      vec3 dyed = c * mix(b.rgb, vec3(1.), .1) * 1.1 + b.rgb * .06, bright = outgoingLight * 1.4 + b.rgb * .1;
      outgoingLight = mix(outgoingLight, mix(dyed, bright, vivid) * uGlow, b.a * open);
    }
  }`, true);
// 球面上一块块镜片，中间留缝，分法和 facet 一样。形状贴着球面弯，轮廓才是圆的；法线整块朝一个方向，看上去还是平的
const MIRRORS = (() => {
  const at = [], face = [], index = [], dir = (v, u) => { const y = (v / DISCO.mirrors - 0.5) * Math.PI, a = (u - 0.5) * Math.PI * 2; return new T.Vector3(Math.sin(a) * Math.cos(y), Math.sin(y), Math.cos(a) * Math.cos(y)); };
  for (let row = 0; row < DISCO.mirrors; row++) {
    const n = Math.max(3, Math.floor(2 * DISCO.mirrors * Math.cos(((row + 0.5) / DISCO.mirrors - 0.5) * Math.PI) + 0.5));
    for (let i = 0; i < n; i++) {
      const out = dir(row + 0.5, (i + 0.5) / n), k = at.length / 3;
      for (let a = 0; a <= 3; a++) for (let b = 0; b <= 3; b++) {
        const p = dir(row + 0.035 + 0.31 * a, (i + 0.035 + 0.31 * b) / n).multiplyScalar(BALL), j = k + 4 * a + b;
        at.push(p.x, p.y, p.z); face.push(out.x, out.y, out.z);
        if (a < 3 && b < 3) index.push(j, j + 1, j + 5, j, j + 5, j + 4);
      }
    }
  }
  return shape(at, face, index);
})(), CORE = new T.SphereGeometry(BALL * 0.98, 64, 44);

// ---- 材质 ----
const plastic = color => lit(new T.MeshPhysicalMaterial({ color, roughness: 0.36, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.1 }));
const M = { step: plastic('#ffffff'), who: WHO.map(plastic), plain: plastic(PLAIN), gear: plastic(GEAR), skin: plastic(SKIN), eye: new T.MeshBasicMaterial({ color: '#1b1b1f' }),
  // 镜片和它们底下的球芯，球芯没有金属感，靠这个分辨。亮的时候全是白的，只有明暗：每块转到不同的角度各闪一下，像镜子照到了光。
  // 暗的那些和缝是夜里台阶的那种粉紫，纯灰的放在中间显得旧
  ...Object.fromEntries(Object.entries({ mirror: { color: '#f6f4ee', roughness: 0.16, metalness: 0.25 }, core: { color: '#d9d5ca', roughness: 0.6 } }).map(([name, look]) => [name, under(new T.MeshPhysicalMaterial(look),
    `vec3 white = vec3(.72, .55, .84);
    if (metalness > 0.) { float flash = .5 + .5 * sin(atan(normal.x, normal.z) * 5. + dice(facet(vBeam, ${DISCO.mirrors}.).xy, 4.) * PI2); white = mix(vec3(.86, .7, .95), vec3(1.05, 1.02, .97), flash); }
    outgoingLight = mix(outgoingLight, white * (.94 + .06 * normal.y) + outgoingLight * .1, uOn);`)])),
  // 桌面上的光：灯照出的一片，上面是光斑，越远越淡。边缘和远处往淡紫色淡出去，不然黄光混着紫底会发褐
  floor: under(new T.MeshBasicMaterial({ transparent: true, depthWrite: false }),
    'float near = 1. - smoothstep(58., 80., length(vBeam)); vec4 b = near > 0. ? beam(vBeam) : vec4(0.); b.a *= .9 * near; outgoingLight = mix(vec3(.55, .22, 1.), b.rgb, smoothstep(0., .8, b.a) * near * near) * uGlow; diffuseColor.a = b.a * uOn;') };

// 灯的光晕：正对镜头的一张圆，画在最上面，不管谁挡着谁。HALO 是从中间到边上，每处有多浓
const HALO = [[0, 0.1], [0.08, 0.2], [0.095, 0.6], [0.14, 0.45], [0.24, 0.28], [0.5, 0.1], [0.75, 0.03], [1, 0]], halo = { uSize: { value: new T.Vector2() } };
const AURA = new T.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false });
AURA.onBeforeCompile = sh => {
  Object.assign(sh.uniforms, halo);
  sh.vertexShader = 'uniform vec2 uSize; varying vec2 vAt;\n' + sh.vertexShader.replace('#include <project_vertex>', 'vAt = position.xy; vec4 mvPosition = modelViewMatrix * vec4(0., 0., 0., 1.); gl_Position = projectionMatrix * mvPosition; gl_Position.xy += vAt * uSize * gl_Position.w;');
  sh.fragmentShader = 'varying vec2 vAt;\n' + sh.fragmentShader.replace('#include <opaque_fragment>', `float d = length(vAt); if (d >= 1.) discard;
    diffuseColor.a *= ${HALO.slice(1).map(([at, a], i) => `d < ${digits(at)} ? mix(${digits(HALO[i][1])}, ${digits(a)}, (d - ${digits(HALO[i][0])}) / ${digits(at - HALO[i][0])}) : `).join('')}0.;
    #include <opaque_fragment>`);
};

const HUSH = new T.Color(GEAR);
// 被挡住的部分补一层平涂。人画完之后才画，模板缓冲保证看得见的地方不补、每个像素只补一次
function veil(object, color, opacity) {
  const mat = new T.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, depthFunc: T.GreaterDepth, toneMapped: false });
  if (color === GEAR) mat.color = HUSH;   // 门和圆点共用一个颜色，天黑了跟着变，见 LIGHTS
  mat.stencilWrite = true; mat.stencilRef = 1; mat.stencilFunc = T.NotEqualStencilFunc; mat.stencilZPass = T.ReplaceStencilOp;
  const out = object.clone(true);
  out.traverse(o => { if (o.isMesh) { o.material = mat; o.renderOrder = 2; o.castShadow = o.receiveShadow = false; } });
  return out;
}
// 门和圆点，h 是多高，mark 是顶上的记号。press(d) 是压下去多少。被挡住时透出来的只是个轮廓，整个压扁就行；略大一点，才不会和真的那个叠在同一个面上闪，
// 还要高过记号，不然会把记号当成挡在前面的东西，给它蒙上一层灰
function gear(geo, h, mark) {
  const g = new T.Group(), cap = mesh(CAP, M.gear), shaft = mesh(SHAFT, M.gear), ghost = veil(mesh(geo), GEAR, 0.5);
  g.position.z = WALK; g.add(cap, shaft, ghost); cap.add(mesh(mark, M.plain)); g.ghost = ghost;
  g.press = d => { const y = h - (g.down = d); cap.position.y = y; shaft.visible = y > SKIRT; shaft.scale.y = Math.max(0.01, y - SKIRT); ghost.scale.set(1.004, (y + PROUD + 0.014) / h, 1.004); };
  g.press(0);
  return g;
}
const seen = m => { const c = m === M.eye ? m.clone() : lit(m.clone()); c.stencilWrite = true; c.stencilRef = 1; c.stencilZPass = T.ReplaceStencilOp; return c; };
const BODY = { who: [...M.who, M.gear].map(seen), skin: seen(M.skin), eye: seen(M.eye), plain: seen(M.plain) };

// 木偶，脚底在原点，脸朝 +z。红的光头，蓝的礼帽，绿的尖帽，灰的睡帽
function doll(who) {
  const g = new T.Group(), c = BODY.who[who], grey = who === GREY;
  const hat = who && mesh(HATS[who], grey ? BODY.plain : c, 0, who === 1 ? 1.74 : 1.68, 0), ghost = new T.Group(), eyes = mesh(EYES, BODY.eye); ghost.add(mesh(BODIES));
  g.add(mesh(PEG, c), mesh(HEAD, BODY.skin, ...FACE), eyes);
  if (who) { hat.name = 'hat'; g.add(hat); ghost.add(hat.clone()); }   // 帽子是单独的，庆祝时会甩起来
  const root = new T.Group(); root.add(g, veil(ghost, grey ? GEAR : WHO[who], 0.45));
  if (grey) { root.look = { up: [eyes, mesh(FROWN, BODY.eye)], down: mesh(LIDS, BODY.eye), bubble: mesh(BUBBLE, BODY.plain, ...NOSE) }; g.add(root.look.up[1], root.look.down, root.look.bubble); }
  g.traverse(o => { if (o.isMesh) o.renderOrder = 1; });
  return root;
}
// 结局里走进来的那位。他不在楼梯上，不用透出轮廓
function grouch() {
  const g = new T.Group();
  g.add(mesh(PEG, M.gear), mesh(HEAD, M.skin, ...FACE), mesh(EYES, M.eye), mesh(FROWN, M.eye), mesh(NIGHTCAP, M.plain, 0, 1.68, 0)); g.rotation.order = 'YXZ';
  return g;
}

// ---- 一座楼梯 ----
// 台阶和墙各是一批，同样形状的一次画完，每级只有一份位置和颜色。steps 里 y 是这一级画在多高，seen 是看不看得见。
// 门和圆点跟着自己那级，单独画
const TURN = [0, 2, 13], ALL = Array.from({ length: 16 }, (_, i) => i);   // 一级的位置和朝向有 16 个数，只是转和上下动的时候，变的就这三个
const INKS = [...WHO, PLAIN].map(c => new T.Color(c));
function flight(lv) {
  const root = new T.Group(), steps = [], parts = {};
  for (let k = 0; k <= lv.top + 1; k++) {
    if (k === lv.hole) continue;   // 洞就是少一级台阶，看得见里面的柱子
    const a = k * D, owner = lv.people.find(p => p.to === k), s = { k, y: k, seen: true, near: 0, wall: isWall(lv, k), color: INKS[owner ? owner.who : WHO.length], g: null };
    s.at = [Math.cos(a), 0, -Math.sin(a), 0, 0, 1, 0, 0, Math.sin(a), 0, Math.cos(a), 0, 0, k, 0, 1]; steps.push(s);   // 转到第 k 级的方向，13 是高度
    for (const [name, on, ...look] of [['gate', lv.door?.at, DOOR, HIGH, RING], ['button', lv.door?.plate, BUTTON, 0.23, DOT]]) if (on === k) {
      s.g = new T.Group(); s.g.rotation.y = a; s.g.add(parts[name] = gear(...look)); root.add(s.g);
    }
  }
  const batches = [[STEP, steps.filter(s => !s.wall)], [WALL, steps.filter(s => s.wall)]].map(([geo, list]) => {
    const m = batch(geo, M.step, list.length); m.instanceMatrix.array.fill(0); m.frustumCulled = false; root.add(m);
    return { m, list };
  });
  return {
    root, steps, gate: null, button: null, ...parts,
    loose: false,   // 散架了：每一级的位置和朝向由别人直接写进 at，不再归 y 和 turn 管
    // 摆好每一级，turn 是整座楼梯转到了哪。近的先画，被它挡住的就不用算颜色了。和上一帧一样的不重新传给显卡
    place(turn) {
      if (!this.loose) for (const s of steps) {
        s.near = Math.cos(s.k % 12 * D + turn);   // 正好隔一圈的两级要一样近，不然谁先谁后每帧都在变
        if (s.g) { s.g.position.y = s.y; s.g.visible = s.seen; }
      }
      for (const { m, list } of batches) {
        const to = m.instanceMatrix.array; let n = 0, moved = false;
        for (const s of list.sort((a, b) => b.near - a.near || b.k - a.k)) {
          if (!s.seen) continue;
          const i = n * 16; if (!this.loose) s.at[13] = s.y;
          if ((this.loose ? ALL : TURN).some(j => to[i + j] !== Math.fround(s.at[j]))) { to.set(s.at, i); m.setColorAt(n, s.color); moved = true; }
          n++;
        }
        m.count = n; if (moved) m.instanceMatrix.needsUpdate = m.instanceColor.needsUpdate = true;
      }
    },
  };
}

// ---- 过关的庆祝 ----
// 一股劲从最下面一级往上传：台阶一级级弹起来，把站在上面的人抛上天，最后把柱子也顶得往上一窜，
// 顶上的灯就亮了，一直亮到换关。整个玩具从一开始就站不稳，左右摇晃，一次比一次小，也一次比一次快，像盘子放歪了慢慢停下来。
// 灯是个镜片球，亮着的时候一直转，往场景里投彩色光斑（见 DISCO）。
// 楼梯同时顺着刚才的方向转一整圈。落地以后大家先齐步高高跳几下，然后开始跳舞（见 DANCE），一直跳到换关。
// 灯球跟着同一个拍子一胀一缩。最后一关转两圈，多跳几下，也多晃一会儿。有的关跳到一半楼梯会被推倒（见 END）。
const PARTY = {
  climb: 0.032,             // 那股劲传上一级要几秒
  kick: 1.4,                // 台阶弹起来的劲头
  leap: 2.7, air: 0.8,      // 抛上天：多高，几秒
  hop: 1, beat: 0.48,       // 齐步跳：多高，几秒一下。灯球和舞步也用这个拍子
  land: 0.12,               // 每一拍开头和末尾各有几成时间脚踩在地上：落地蹲下去，再蹬起来
  swell: 0.24,              // 灯球每一拍胀大几成
  spin: 1.9,                // 楼梯转一圈几秒
  reach: 2.4, sway: 0.68,   // 第一下楼梯顶上往旁边甩出多远，来回这一下几秒。窄屏上不够宽，会自己少甩一点。
                            // 最高的楼梯晃回正中时，柱子正好往上窜；两样叠在一起，灯会冲出画面
  keep: 0.84, last: 0.89,   // 后一下的时间是前一下的几成，last 是最后一关。甩多远按它的平方减小
  lamp: 55, halo: 8,        // 灯照到楼梯上多亮，光晕多大。太亮会把上面几级的光斑冲白
  dusk: 0.8, dawn: 0.5,     // 灯亮以后几秒天黑，换关时几秒天亮
  flash: 0.35,              // 光斑每一拍亮起来几成
};
// 舞步：八拍一段，跳完左右反过来再跳一遍，如此反复。每一列是一拍
const DANCE = {
  hop:   [0.5, 0.5, 0.5, 0.5, 0, 0, 1.25, 0.4],   // 跳多高
  lean:  [1, -1, 1, 0, 0, 0, 0, 0],               // 落地时歪向哪边，脸也转向那边
  shake: [0, 0, 0, 0, 1, 1, 0, 0],                // 这一拍脚不离地，身子快快地左右摆一个来回
  flip:  [0, 0, 0, 0, 0, 0, 1, 0],                // 这一拍在空中转一圈：戴帽子的打转，光头的翻跟头
  tilt: 0.3, turn: 0.4,                           // 歪多少、脸转多少弧度
};
const TAU = Math.PI * 2, arc = u => u > 0 && u < 1 ? 4 * u * (1 - u) : 0;
const spring = u => u > 0 ? Math.exp(-7 * u) * Math.sin(16 * u) : 0;
// 第一下歪 tip 弧度，摇晃了 t 秒，这一刻歪多少。正负是两边
function teeter(t, tip, keep) {
  let time = PARTY.sway;
  while (t > time && Math.abs(tip) > 0.001) { t -= time; time *= keep; tip *= -keep * keep; }
  return tip * arc(t / time);
}
// 转盘哪些时刻磕到桌子：每次晃回正中的那一下。返回 [第几秒, 有多重]，第一下是 1
function knocks(keep) {
  const list = []; let t = 0, time = PARTY.sway, force = 1;
  while (force > 0.04) { t += time; list.push([t, force]); time *= keep; force *= keep ** 3; }
  return list;
}
// 灰人睡觉：斜靠在楼梯上，头枕着上面那级，跟着呼吸慢慢地晃，泡泡一大一小。上面那级有人、有墙或者有门，枕不下去，就在自己这级上歪着。
// 有人撞他，他先被顶直，然后泡泡破掉，吓得蹦一下，睁开眼睛皱着眉头。
// 他也不爱过关的热闹：被抛起来吓醒，落地以后不跳舞，站在那里瞪大家，隔一阵跺两下脚
const NAP = {
  breath: 3.6,              // 一呼一吸几秒
  lean: -0.7, snug: -0.17, sway: 0.03,   // 歪多少弧度，负的是往上面那级歪；上面那级占着时歪多少；呼吸时来回晃多少
  bubble: [0.05, 0.25],     // 泡泡最小和最大
  drop: 0.8, rise: 0.08,    // 重来时走回原处，几秒睡着；醒的时候几秒站直
  hop: 0.5, air: 0.34,      // 醒的时候蹦多高，几秒
  stamp: 0.45, every: 16,   // 过关后跺脚抬多高，隔几拍跺一次
};
const PUSH = { step: 0.14, lean: 0.18 };   // 被挡住时往前挪多少级，歪多少弧度：帽檐正好碰到墙，脚还在自己这级上
const LAUNCH = 0.03;        // 台阶弹得和人飞起来一样快的那一刻，人离开台阶，所以速度接得上
const kick = (c, k) => PARTY.kick * spring(c - k * PARTY.climb);

// 第 b 拍的舞步：先齐步跳 hops 下，再一段段地跳舞
function dance(b, hops) {
  const j = Math.floor(b), f = b - j, n = j - hops, i = n % 8, side = (n < 0 ? j : n >> 3) % 2 ? -1 : 1;
  const a = (f - PARTY.land) / (1 - 2 * PARTY.land), down = Math.max(0, 1 - (Math.min(f, 1 - f) / PARTY.land) ** 2);   // a 是在空中的进度；脚着地的时候才蹲
  if (n < 0) return { y: PARTY.hop * arc(a), lean: side * 0.2 * arc(a), twist: 0, turn: 0, hat: 0, tip: 0, squash: down };
  const { hop, lean, shake, flip, tilt, turn } = DANCE, u = soft(clamp((f - 0.08) / 0.8, 0, 1)), to = side * (lean[(i + 7) % 8] * (1 - u) + lean[i] * u);
  const v = clamp((f - 0.25) / 0.75, 0, 1);   // 帽子比人晚一点飞起来，一起落定
  return { y: hop[i] * arc(a), lean: tilt * (to + 0.8 * side * shake[i] * Math.sin(TAU * f)), twist: turn * to, turn: flip[i] * TAU * soft(clamp(a, 0, 1)), hat: 0.5 * hop[i] * arc(v), tip: -0.3 * to * arc(v), squash: down };
}
// 灯球在第 b 拍胀到几成：踩着拍子一下子鼓起来，再慢慢缩回去
const throb = b => { const f = b - Math.floor(b); return f < 0.14 ? soft(f / 0.14) : (1 - (f - 0.14) / 0.86) ** 2.5; };

// 一个人在第 c 秒的样子，他站在第 k 级，together 是大家开始齐步跳的时刻
function cheer(c, k, together, hops) {
  const up = k * PARTY.climb + LAUNCH, u = (c - up) / PARTY.air, b = (c - together) / PARTY.beat;
  if (b >= 0) return dance(b, hops);
  const out = { y: 0, turn: 0, twist: 0, lean: 0, hat: 0, tip: 0, squash: 0 };
  if (u < 0) { out.y = kick(c, k); return out; }
  const v = clamp((u - 0.12) / 1.02, 0, 1);   // 帽子比人晚一点落下来
  out.hat = 1.7 * arc(v); out.tip = 0.5 * Math.sin(TAU * v) * (1 - v);
  if (u < 1) {
    out.y = PARTY.leap * arc(u) + kick(up, k) * (1 - u);
    out.turn = TAU * u * u * (3 - 2 * u);
  } else out.squash = Math.max(Math.exp(-(u - 1) * PARTY.air * 12), 1 + b / 0.18);   // 落地蹲一下，再蹲下去准备齐步跳
  return out;
}

// 灰人：被抛上天，落地以后就站着，隔一阵跺两下脚
function sulk(c, k, together) {
  const out = cheer(c, k, Infinity, 0), t = ((c - together) / PARTY.beat - 2) % NAP.every * PARTY.beat;
  if (c > together) out.y += NAP.stamp * (arc(t / 0.23) + arc((t - 0.32) / 0.23));
  return out;
}

// ---- 换关 ----
// 台阶、墙、门和人都是硬的：不变形，也不从别的东西里穿过去。只有柱子像活塞一样，能缩进转盘里再伸出来。
// 旧楼梯和柱子先往下一压，柱子往上一顶，把楼梯连同上面的人弹出画面上方，自己缩回转盘，只剩灯搁在上面；
// 新台阶从天上一级级落下来，从最低的排到最高的，柱子同时蹿上去接住它们。人跟在自己那级后面落下，被它弹起来，翻个身站稳。
// 同一个方向上的两级隔着整整一圈，旧的飞出去了新的才进来，所以碰不到一起。
const SWAP = {
  press: 0.1, dip: 0.02,                  // 往下压几秒，压低几成
  leave: 0.36, sweep: 0.006,              // 最低那级飞出画面要几秒，往上每级晚多少
  jolt: 1.8,                              // 弹出去时转盘自己蹦起来多高。它一落地，柱子就重新蹿上来
  sink: 0.05, shove: 0.13, over: 0.05,    // 柱子跟着压低几成，往上顶几秒，顶过头几成
  stub: 0.6, hold: 0.08, shoot: 0.36,     // 柱子缩到只剩多高，第一级开始落以后再等几秒，几秒蹿到顶
  wait: 0.4, climb: 0.018,                // 第一级新台阶过多久开始落，往上每级晚多少
  speed: 40, pull: 150,                   // 落进画面时的速度，和越落越快的劲头
  give: 0.6,                              // 落定时弹的劲头
  lag: 0.05, dent: 0.07,                  // 人比自己那级晚多少，落到以后蹲多久再弹起来
  air: 0.55, high: 1.9,                   // 弹起来几秒，多高
  turn: 1.8, spin: 1.2,                   // 转盘一共往左转多少弧度，几秒
};
// 打开游戏时的进场：先是转盘落到桌上，柱子还缩在里面，灯搁在上面；一落地柱子就蹿上来，后面和换关的后一半一样。
// 哪一关打开都一样。
const ENTER = { wait: 0.34 };             // 第一级台阶比转盘晚多少
const UPRIGHT = new T.Group().quaternion;   // 一点也没转
const fallen = t => t > 0 ? SWAP.speed * t + SWAP.pull * t * t / 2 : 0;   // 落了 t 秒，落下多少
const fallTime = h => (Math.sqrt(SWAP.speed ** 2 + 2 * SWAP.pull * h) - SWAP.speed) / SWAP.pull;   // 落下这么多要几秒
const bounce = t => SWAP.give * spring(1.7 * t);

// ---- 楼梯被推倒 ----
// 最后一关的结局，中间有一关也这样（关卡表里的 pushed），免得只有打通的人才看得到；它的下一关第一次出现洞，像是重新拼起来时少了一级。大家跳到一半，一个被吵醒的灰色小人戴着睡帽从左边走进来，瞪了一会儿，一把把楼梯推倒。
// 音乐一下子没了，整座楼梯斜着停在那里，好像还能站住，然后散架，连人带台阶哗啦啦掉一地（怎么掉见 fall.js）。
// 柱子缩回转盘，灯球摔到桌上就灭了。他看了看，掉头回去睡觉，天还是黑的。
// 时间都从他撞上去的那一刻算起，前面的是负数。
const END = {
  beat: 14,                       // 开始跳舞以后第几拍撞上去：第二段正要跳最高的那一下
  way: [0.92, 0.39],              // 往哪边推，x 和 z：往右，也往镜头这边一点，这样看得见他的脸
  pace: 3.4, least: 1, most: 3.4, // 一秒走多远，最少和最多走几秒：屏幕越宽，走得越久，太宽就走快一点
  stride: 0.72,                   // 一步多大
  glare: 1.5, wind: 0.42,         // 站住瞪几秒，再往后一仰、冲上去一共几秒
  lean: 0.1, tip: 0.32, hang: 0.62,    // 楼梯被推歪多少弧度，几秒，在快倒没倒的地方停几秒
  peak: [0.16, 0.26], heave: 0.34, drop: 0.3,   // 散架时转盘最多掀起来多少弧度，窄屏和宽屏，用几秒，再几秒落回桌上。掀得高，东西就滑得远，窄屏上会掉出画面
  low: 8, right: 13.5, follow: 1.9,    // 散架时镜头跟着往下看，对准多高的楼梯。竖着的手机太窄，还要退远一点，右边至少看得到多远。用几秒
  sink: 0.42,                     // 柱子几秒缩回转盘
  watch: 3, turn: 0.4,            // 散架以后他再看几秒，掉头几秒
  over: 0.5,                      // 他掉头以后几秒，出现接着玩的按钮：最后一关是底下的 Start over，别的关是右上角的“下一关”
};

// 倒塌时每样东西有多大，跟上面的造型零件对得上，只是用平面拼的。靠柱子的那头短一点，一开始才不会和柱子挤在一起
const slab = top => sector(D * 0.47, 0.42, RAD, -THICK, top), MOLDS = {
  step: () => [slab(0)], wall: () => [slab(HIGH)], gate: () => [slab(0), roll(0.8, 0.8, 0, HIGH, { out: WALK })], button: () => [slab(0), roll(0.8, 0.8, 0, 0.23, { out: WALK })],   // 门和圆点跟着自己那级一起掉
  doll: () => [roll(0.46, 0.27, 0, 1.12, { rows: 2 }), orb(0.35, 1.49)], hat1: () => [roll(0.43, 0.43, -0.04, 0.04), roll(0.26, 0.25, 0, 0.41)], hat2: () => [roll(0.39, 0.03, -0.03, 0.78, { rows: 3 })],
  hat3: () => [roll(0.43, 0.4, -0.05, 0.14), orb(0.32, 0.32, 0.06), orb(0.2, 0.53, 0.33), orb(0.12, 0.47, 0.59)], ball: () => [orb(BALL)],
}, molds = {}, mold = name => molds[name] ??= solid(MOLDS[name]());

// ---- 灯光和桌面 ----
// 每样都是白天和夜里两个值。夜里的日光换成一盏粉色的舞台灯，对面再打一盏蓝的，白塑料上就有了两边的颜色
const pair = (a, b) => [new T.Color(a), new T.Color(b)];
const LIGHTS = {
  // 背景从网页的黄色开始，一路经过这几种颜色，像日落。直接从黄混到紫，中间是一片灰褐色
  sky: ['#ff9a4a', '#f2607e', '#b340b8', '#5a2fd0'],
  key: pair('#fffaf2', '#ffb4dc'), bright: [1.75, 2.2],       // 左上来的主光，有影子
  side: new T.Color('#347fff'), rim: [0, 2.6],                 // 右边来的光，白天没有
  above: pair('#ffffff', '#a890ff'), below: pair('#ffdf9a', '#d060ff'), soft: [0.6, 1.15],   // 天光：从上面来的，从桌面反上来的
  room: [0.62, 0.18],                                          // 摄影棚的反光
  hush: pair(GEAR, '#3a2f63'),                                 // 被挡住的门和圆点透出来的颜色
  shade: pair('#b04a00', '#1c0050'), deep: [0.34, 0.4],        // 影子
};
// 桌面上的影子。thrown 是投下来的影子，离转盘越远越虚、越淡；contact 是转盘底下一圈挨着桌面的暗，转盘一离开桌面就淡掉
// 投下来的影子每个点要取 12 次样，是整个画面里最贵的。可影子只会落在从转盘往右后方去的一条带子里：SLANT 是玩具每高 1，影子伸出去多少，
// 带子的半宽是转盘的半径加上影子边上虚的那一圈，再加上玩具摇晃时甩出去的。带子外面不用取样，结果一定是全亮。
// 结局里桌上到处都有东西，影子也就到处都有：uFree 大于 0 就不管带子了。东西躺在桌上，影子又贴着它，不再越远越虚，uFree 是 1 就哪里都一样实
const KEY = [-15, 26, 22], SLANT = `vec2(${digits(-KEY[0] / KEY[1])}, ${digits(KEY[2] / KEY[1])})`;   // KEY 是主光从哪边来
const GROUND = `
varying vec2 vAt; uniform vec3 uPool; uniform vec2 uTip; uniform float uWide, uDeep, uOn, uLift, uFree;
float thrown() {
  vec3 p = vDirectionalShadowCoord[0].xyz; if (p.x < 0. || p.x > 1. || p.y < 0. || p.y > 1.) return 1.;
  float far = max(0., length(vAt) - 6.);
  if (uFree > 0.) far *= dot(vAt, ${SLANT}) < 0. ? 0. : 1. - uFree;
  else if (length(vAt - ${SLANT} * max(0., dot(vAt, ${SLANT}) / dot(${SLANT}, ${SLANT}))) > 6.4 + .09 * far + 28. * length(uTip)) return 1.;
  vec2 r = (5. + 3. * far) / directionalLightShadows[0].shadowMapSize; float turn = interleavedGradientNoise(gl_FragCoord.xy) * PI2, s = 0.;
  vec2 v = vec2(cos(turn), sin(turn)); mat2 next = mat2(${[Math.cos(VOGEL), Math.sin(VOGEL), -Math.sin(VOGEL), Math.cos(VOGEL)].map(digits)});
  for (int i = 0; i < 12; i++) { s += texture(directionalShadowMap[0], vec3(p.xy + v * sqrt((float(i) + .5) / 12.) * r, p.z + directionalLightShadows[0].shadowBias)); v = next * v; }
  return mix(s / 12., 1., min(far * .03, .7));
}
float contact() { float up = 1. + max(0., uLift + dot(uTip, vAt) + length(uTip) * 5.9); return .6 * pow(1. - clamp((length(vAt) - 5.9) / 2.4, 0., 1.), 2.5) / (up * up); }
`;
// w、h 是要有影子的范围，从中间往两边各多远，fine 是影子的精细程度：每 1 有几个像素。范围外面算全亮，所以左右只要包得住摇晃时的玩具就够，
// 再宽只是让手机每帧多写一片空白
function daylight(scene, w, h, fine) {
  const key = new T.DirectionalLight(), side = new T.DirectionalLight(LIGHTS.side), sky = new T.HemisphereLight(), cam = key.shadow.camera;
  key.castShadow = true; key.shadow.mapSize.set(2 * w * fine.x, 2 * h * fine.y); key.shadow.radius = 5; key.shadow.normalBias = 0.05; key.shadow.bias = -0.0004;
  Object.assign(cam, { left: -w, right: w, top: h, bottom: -h, near: 1, far: 90 });
  const ground = new T.Mesh(new T.PlaneGeometry(200, 200), new T.ShadowMaterial());
  ground.material.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, beams);
    sh.vertexShader = 'varying vec2 vAt;\n' + sh.vertexShader.replace('#include <fog_vertex>', 'vAt = position.xy;');
    sh.fragmentShader = sh.fragmentShader.replace('void main() {', GROUND + 'void main() {').replace('gl_FragColor = vec4( color, opacity * ( 1.0 - getShadowMask() ) );', `
      float dark = opacity * max(1. - thrown(), contact()), pool = uDeep * uOn * exp(-dot(vAt, vAt) / (uWide * uWide)), all = dark + pool * (1. - dark);
      gl_FragColor = vec4(mix(uPool, color, dark / max(all, .001)), all);`);
  };
  ground.rotation.x = -Math.PI / 2; ground.position.y = TABLE; ground.receiveShadow = true;
  const spots = new T.Mesh(ground.geometry, M.floor); spots.rotation.x = -Math.PI / 2; spots.position.y = TABLE + 0.01; spots.renderOrder = 0.5;
  scene.add(key, key.target, side, side.target, sky, ground, spots);
  const at = ([a, b], n) => a + (b - a) * n;
  return {
    spots, map: () => key.shadow.map,
    // n 是天黑了几成，0 是白天
    dim(n) {
      key.color.lerpColors(...LIGHTS.key, n); key.intensity = at(LIGHTS.bright, n); side.intensity = at(LIGHTS.rim, n);
      sky.color.lerpColors(...LIGHTS.above, n); sky.groundColor.lerpColors(...LIGHTS.below, n); sky.intensity = at(LIGHTS.soft, n);
      HUSH.lerpColors(...LIGHTS.hush, n);
      scene.environmentIntensity = at(LIGHTS.room, n);
      ground.material.color.lerpColors(...LIGHTS.shade, n); ground.material.opacity = at(LIGHTS.deep, n);
    },
    // 影子的范围往两边放宽到至少 half，精细程度不变
    widen(half) {
      const px = Math.ceil(2 * Math.max(w, half) * fine.x / 64) * 64; if (px === key.shadow.mapSize.x) return;
      const old = key.shadow.map; old?.depthTexture?.dispose(); old?.dispose(); key.shadow.map = null;
      key.shadow.mapSize.x = px; cam.right = px / fine.x / 2; cam.left = -cam.right; cam.updateProjectionMatrix();
    },
    aim(y) { key.position.set(KEY[0], y + KEY[1], KEY[2]); side.position.set(24, y + 6, 6); for (const l of [key, side]) { l.target.position.set(0, y, 0); l.target.updateMatrixWorld(); } },
  };
}

// ---- 舞台 ----
// day 是网页白天的底色，over 是盖在画面上的那层，步数放在里面。
// hear(what, how, wait)：动画里有声响的事，wait 是这一帧以后再过几秒。有哪些见 sound.js 里的 HEAR
const AHEAD = 0.1;   // 声响提前几秒告诉 hear，它才能掐得准，不受一帧一帧的限制
export function createToy(canvas, day, over, hear) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, stencil: true, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFShadowMap;

  const scene = new T.Scene(), camera = new T.PerspectiveCamera(FOV, 1, 20, 400), whole = new T.Group(), stairs = new T.Group();
  scene.add(whole); whole.add(stairs);   // whole 是整个玩具连人带灯，庆祝时一起摇晃
  const sun = daylight(scene, 9.625, 17, { x: 1024 / 14, y: 1024 / 17 }), lamp = new T.PointLight('#ffe0a0', 0);
  const aura = new T.Mesh(new T.PlaneGeometry(2, 2), AURA); aura.frustumCulled = false; aura.renderOrder = 3; lamp.add(aura);
  whole.add(lamp);

  // 摄影棚：一圈柔和的白，加几块灯箱，只用来给塑料照出高光
  const room = new T.Scene(), glow = (v, w, h, x, y, z) => { const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(v, v, v), side: 2 })); m.position.set(x, y, z); m.lookAt(0, 0, 0); room.add(m); };
  room.add(new T.Mesh(new T.BoxGeometry(60, 60, 60), new T.MeshBasicMaterial({ color: new T.Color(0.745, 0.73, 0.705), side: T.BackSide })));
  glow(9, 16, 10, -16, 18, 14); glow(4, 5, 26, 22, 6, 8); glow(0.05, 60, 34, 0, 6, -28);   // 背后一块黑板：台阶顶面是斜着看的，照到白墙就会发灰
  const studio = () => { const pmrem = new T.PMREMGenerator(renderer); scene.environment = pmrem.fromScene(room, 0.02).texture; pmrem.dispose(); };
  studio(); canvas.addEventListener('webglcontextrestored', () => { studio(); warm = false; });   // 反光和着色器只存在显存里，丢了要重新照一遍、重新备一遍

  // three 给影子图配了一张同样大的彩色图，没人看，却每帧白写 16 MB，手机的显存带宽经不起。拆掉它，只留深浅。
  // 显存丢了以后 three 会重新配一张，所以认的是它现在用的那个
  let bared = null;
  function bare() {
    const map = sun.map(); if (!map) return;   // 显存正丢着，这一帧其实没画，影子图也就还没有
    const { __webglFramebuffer: now } = renderer.properties.get(map); if (now === bared) return;
    const gl = renderer.getContext(); bared = now; renderer.setRenderTarget(map);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0); gl.drawBuffers([gl.NONE]); gl.deleteTexture(renderer.properties.get(map.texture).__webglTexture);
    renderer.setRenderTarget(null);
  }

  let warm = false;            // 画过第一遍了，所有材质都已备好
  let opening = true;          // 下一帧开始进场
  let swap = null;             // 正在换关时，旧场景留下的东西和进行了几秒
  let box, W, H, tallest = 0, U = 20, fine = 1, current = null, set = null, gate = null, button = null, actors = [];
  const pole = mesh(post(1), M.plain), bulb = new T.Group(), ball = new T.Group();
  ball.add(mesh(MIRRORS, M.mirror), mesh(CORE, M.core)); bulb.add(mesh(CUP, M.plain), ball); stairs.add(pole, bulb, mesh(DISC, M.plain));
  let face = 0;                // 灯球朝哪边，世界里的角度
  let tilt = 0, jump = 0;      // 整个玩具歪了多少弧度，离桌面多高
  let eye = 0;                 // 镜头正对着多高的楼梯，换关时在两关之间
  let follow = 0;              // 结局里镜头跟着掉下来的东西走了几成
  let party = -1, light = 0;   // 庆祝了几秒，-1 是没在庆祝；灯有多亮，0 到 1
  let night = 0;               // 天黑了几成
  const sky = new T.Color(), skies = [day, ...LIGHTS.sky].map(c => new T.Color(c));
  let swell = 0;               // 灯球胀大了几成，0 到 1
  let end = null;              // 结局：q 是楼梯挨了那一下以后几秒，theta 是那时候转到了哪，wide 是屏幕有多宽（0 是手机竖着拿），out 是灯球摔灭了。还没挨就是 null
  let pile = null;             // 散了架的楼梯和人，都挪到这里面，不再跟着转盘
  let guest = null;            // 被吵醒的那位，q 是离他撞上去还有几秒，负数是还没到
  let toward = null;           // 整个玩具正往哪边歪，x 和 z。平时只会左右摇，是 null
  let agenda = [], beats = 0, bright = 0;   // 换关或庆祝里接下来有哪些声响：[第几秒, what, how]，按先后排好；跳舞说到第几拍了；灯亮着没有
  const plan = list => { agenda = list.sort((a, b) => a[0] - b[0]); };
  const cue = t => { while (agenda.length && agenda[0][0] < t + AHEAD) { const [at, what, how] = agenda.shift(); hear(what, how, at - t); } };
  const mood = { light: 0, night: 0, hop: 0, sky: day, end: 0 };   // 给网页用：灯有多亮，天黑了几成，小人跳到多高，都是 0 到 1；背景的颜色；结局到哪了：1 是楼梯被推倒了，2 是全都结束了
  let joy = 0, dir = 1;        // 庆祝的动作做足几成，中途重来就很快收回到 0；楼梯往哪边转
  // 5 是最上面那级以上留多高：放得下灯，过关时柱子往上一窜也不会出画面
  const scale = () => Math.max(1, Math.min(box.h / ((tallest + 5 + FOOT) * Math.cos(TILT) + 2 * RAD * Math.sin(TILT)), box.w * 0.41 / RAD));

  function build(view) {
    const lv = view.lv, last = current, before = actors, height = last && bulb.position.y;
    current = lv;
    if (swap) { if (pile) tidy(); if (swap.set) scrap(swap.set.root); swap.gone.forEach(a => scrap(a.root)); }
    const was = set, base = stairs.position.y; swap = null; stairs.position.y = pole.position.y = 0;
    set = flight(lv); stairs.add(set.root); gate = set.gate; button = set.button; plan([]); if (party >= 0) hear('hush'); party = -1;
    pole.geometry.dispose(); pole.geometry = post(lv.top + POLE); pole.boundingSphere = null;   // 每一关的柱子不一样高，别的都不用换

    actors = view.people.map(p => before.find(a => a.who === p.who) ?? hire(p.who));
    const gone = before.filter(a => !actors.includes(a));
    gone.forEach(a => a.tag?.remove());
    end = null; mood.end = 0; if (guest) guest.leave = Math.min(guest.leave, guest.q);
    if (!last || view.calm) { if (pile) tidy(); else if (was) scrap(was.root); gone.forEach(a => scrap(a.root)); if (guest) scrap(guest.root); guest = null; sun.widen(0); return; }

    const rot = stairs.rotation.y;
    if (pile) {   // 从结局重新开始：地上那一堆整个抛出画面，灯球等会儿再落回柱子上
      pile.gone = gone; pile.root.quaternion.copy(UPRIGHT); pile.root.position.set(0, 0, 0); swap = { ...cues(SWAP.wait, Math.max(last.top, lv.top)), t: 0, set: null, rot, height, tilt, jump: jump + base, old: [], from: [], gone: [] };
      return;
    }
    swap = {
      ...cues(SWAP.wait, Math.max(last.top, lv.top)), t: 0, set: was, rot, height, tilt, jump: jump + base,   // 转盘正蹦在半空就又换关，整个玩具接着落回桌上
      old: was.steps.filter(s => s.seen).map(s => ({ s, y: s.y })),
      from: before.map(a => {   // 被抛起来之前每个人的样子。这一关没有他的，抛出去就不回来了
        const { x, y, z } = a.root.position;
        return { a, y: y - base, air: a.air, far: Math.hypot(x, z), at: Math.atan2(x, z) - rot, q: a.root.quaternion.clone(), hat: a.hats.length ? a.hats[0].o.position.y - a.hats[0].y : 0 };
      }),
      gone,
    };
  }
  // 进场：没有旧楼梯，也没有人在场上。t 从负数开始，第一帧准备得慢也不会吃掉开头
  function enter() {
    swap = { ...cues(ENTER.wait, current.top, true), t: -0.1, fresh: true, set: null, rot: 0, height: SWAP.stub, old: [], from: [], gone: [] };
  }
  // 新的一关什么时候落什么。sky 是多高才在画面外；start、land、ready 是每个人开始落、落到、翻完身站稳的时刻
  function cues(wait, top, fresh) {
    const sky = above(top), all = crowd(current), start = all.map(p => wait + p.at * SWAP.climb + SWAP.lag);
    const land = start.map((t, i) => t + fallTime(sky - all[i].at)), ready = land.map(t => t + SWAP.dent + SWAP.air);
    plan([
      ...set.steps.map(({ k }) => [wait + k * SWAP.climb + fallTime(sky - k), 'drop', k]),
      ...all.flatMap((p, i) => [[land[i], 'land', p.at], [ready[i], 'land', p.at]]),
      ...fresh ? [[fallTime(sky - TABLE), 'thud']] : [[SWAP.press, 'shove'], [wait + SWAP.hold, 'thud']],
    ]);
    return { wait, sky, eye, follow, start, land, ready, end: Math.max(SWAP.spin, ...ready.map(t => t + 0.45), wait + (current.top + 1) * SWAP.climb + fallTime(sky) + 0.3) };
  }
  function hire(who) {
    const root = doll(who), hats = [], tag = who === GREY ? null : document.createElement('div'); whole.add(root);   // 灰人没有要去的那级，头顶也就没有数字
    if (tag) { tag.append(document.createElement('canvas')); over.append(tag); }
    root.traverse(o => { if (o.name === 'hat') hats.push({ o, y: o.position.y }); });
    return { who, root, hats, tag, face: 0, feet: new T.Vector3(), breath: 0, woke: 9 };   // feet：脚这一刻在哪，翻跟头不算。breath、woke 见 drowse
  }

  // 旧楼梯上 y 那么高的东西，这一刻被抛高了多少
  function tossed(y) {
    const { t, sky } = swap, u = clamp((t - SWAP.press - y * SWAP.sweep) / SWAP.leave, 0, 1.2);
    return sky * u * (1.35 - 0.35 * u) - SWAP.dip * y * soft(clamp(t / SWAP.press, 0, 1));
  }
  // 新楼梯第 k 级在第 t 秒离它的位置还有多高，落到了就是 0
  // 地上那一堆整个往上抛，这一刻抛了多高。比旧楼梯抛得高，靠近镜头的东西也出得去
  function hurled(t) { const u = clamp((t - SWAP.press) / SWAP.leave, 0, 1); return (swap.sky + 6) * u * (1.35 - 0.35 * u); }
  const aloft = (k, t) => Math.max(0, swap.sky - k - fallen(t - swap.wait - k * SWAP.climb));
  // 同上，加上落定以后上下弹的几下。最低那级底下就是转盘，只能往上弹
  function lifted(k) {
    const b = bounce(swap.t - swap.wait - k * SWAP.climb - fallTime(swap.sky - k));
    return aloft(k, swap.t) || (k ? -b : Math.abs(b));
  }

  // 换关时转盘蹦起来，第 t 秒离桌面多高
  const hopped = t => SWAP.jolt * arc((t - SWAP.press) / (swap.wait + SWAP.hold - SWAP.press));
  // 柱子这一刻有多高，full 是它最后的高度
  function pillar(full) {
    const { t, wait, fresh, height } = swap, { press, sink, shove, over, stub, hold, shoot } = SWAP, up = wait + hold, top = up + shoot;
    const beats = [[up, stub], [top, full * (1 + over)], [top + 0.13, full * (1 - over * 0.3)], [top + 0.24, full]];
    if (!fresh && height > stub + 0.1) beats.unshift([0, height], [press, height * (1 - sink)], [press + shove, height * (1 + over) - hopped(press + shove)]);   // 转盘也在往上蹦，扣掉它，灯才不会冲出画面
    const i = beats.findIndex(b => t < b[0]);
    if (i < 1) return i ? full : beats[0][1];
    const [t0, a] = beats[i - 1], [t1, b] = beats[i], u = (t - t0) / (t1 - t0);
    return a + (b - a) * (t0 === press ? u * (2 - u) : soft(u));   // 往上顶是一下子发力，别的都是慢起慢收
  }

  // 把柱子拉长或者缩短到 tall，full 是它本来的高度
  function stretch(tall, full) { pole.scale.y = (tall + 0.52) / (full + 0.52); pole.position.y = 0.52 * (pole.scale.y - 1); return bulb.position.y = tall; }

  // 换关往前走 dt 秒：摆好新旧台阶、转盘和柱子，返回楼梯还差多少角度。theta 是它最后的角度
  function shuffle(dt, theta) {
    const t = swap.t += dt, { sky, old } = swap, full = current.top + POLE; cue(t);
    if (t > swap.end) {
      if (swap.set) scrap(swap.set.root); swap.gone.forEach(a => scrap(a.root));
      for (const s of set.steps) { s.seen = true; s.y = s.k; }
      pole.scale.y = 1; pole.position.y = 0; bulb.position.y = full; stairs.position.y = 0; swap = null; if (!guest) sun.widen(0);
      return 0;
    }
    if (pile) { pile.root.position.y = hurled(t); if (t > SWAP.press + SWAP.leave) tidy(); }
    const deep = sky - TABLE, base = stairs.position.y = swap.fresh
      ? Math.max(0, deep - fallen(t)) || Math.abs(bounce(t - fallTime(deep)))
      : hopped(t) || Math.abs(bounce(t - swap.wait - SWAP.hold));
    for (const { s, y } of old) { const h = y + tossed(y); s.y = h - base; s.seen = h < sky; }
    for (const s of set.steps) { s.y = s.k + lifted(s.k) - base; s.seen = t > swap.wait + s.k * SWAP.climb; }
    // 柱子是一根光杆，拉长和从转盘里伸出来看着一样。拉长时底下那头留在转盘里不动
    const tall = stretch(pillar(full), full);
    if (swap.catch) ball.position.y = perch(1) + Math.max(0, sky - tall - fallen(t - swap.catch));
    lamp.position.y = base + tall + ball.position.y;
    // 新旧两座不会同时在画面里，所以各转各的，不用接上角度
    const u = clamp(t / SWAP.spin, 0, 1), done = u * u * (6 - 8 * u + 3 * u * u), left = SWAP.turn * (1 - done);
    swap.world = swap.rot - SWAP.turn * done;
    if (swap.set) swap.set.root.rotation.y = swap.world - theta - left;
    return left;
  }

  // 换关时被抛起来的人：先跟着台阶蹲下去，再飞得比它高一点，免得翻身时碰到
  function leaving(f) {
    const floor = Math.max(0, f.y - f.air), go = SWAP.press + floor * SWAP.sweep, u = clamp((swap.t - go) / SWAP.leave, 0, 1);   // floor 是他那级台阶多高，go 是它什么时候弹出去
    const drop = Math.min(f.air, 17 * Math.min(swap.t, go) ** 2);   // 正在半空就接着往下落，等台阶把他带走；没有踩着台阶，也就不蹲
    const pose = { y: -drop, turn: Math.PI * u * u, lean: 0, hat: f.hat + 0.6 * u, tip: 0, squash: soft(clamp(swap.t / SWAP.press, 0, 1)) * Math.max(0, 1 - 6 * u) * Math.max(0, 1 - 2 * f.air) };
    return { at: swap.world + f.at, y: f.y + tossed(floor) + 1.5 * soft(u), far: f.far, pose, turned: clamp(swap.t / SWAP.press, 0, 1), was: f };
  }
  // 新的一关第 i 个人落下来，left 是楼梯还差多少角度
  function landing(i, p, left) {
    const t = swap.t, u = (t - swap.land[i] - SWAP.dent) / SWAP.air, v = clamp((u - 0.12) / 1.02, 0, 1);
    // 他比脚下那级晚一点落到，落到以后就踩着它。正走在两级之间，就按走了多少从一级过渡到另一级
    const under = k => aloft(k, t - SWAP.lag) || lifted(k), k = Math.floor(p.s), over = soft(clamp((p.s - k - 0.05) / 0.26, 0, 1));
    const pose = { y: SWAP.high * arc(u), turn: TAU * soft(clamp(u, 0, 1)), lean: 0, hat: 1.2 * arc(v), tip: 0.4 * Math.sin(TAU * v) * (1 - v) };
    pose.squash = u > 1 ? Math.exp(-(u - 1) * SWAP.air * 11) : arc((t - swap.land[i]) / (2 * SWAP.dent));
    return { at: p.a + left, y: p.y + under(k) * (1 - over) + (over && under(k + 1) * over), far: WALK + p.out, pose };
  }

  const middle = top => (top + 3.8 - FOOT) / 2;   // 对准屏幕中间的高度：灯顶和转盘底边离两头一样远
  const above = top => middle(top) + (box.y + box.h / 2) / U / Math.cos(TILT) + 3;   // 多高才在画面外，台阶和人从这里掉下来
  function aim(top) {
    U = scale();
    const half = W / 2 / U, aside = follow * Math.max(0, END.right - half) / 2; U *= half / (half + aside);   // 往右挪多少就退远多少，左边看到的还是那么多
    const mid = middle(top), dist = H / 2 / Math.tan(FOV * Math.PI / 360) / U;
    camera.aspect = W / H;
    camera.position.set(aside, mid + Math.sin(TILT) * dist, Math.cos(TILT) * dist); camera.lookAt(aside, mid, 0);
    camera.near = dist - 40; camera.far = dist + 80;
    camera.setViewOffset(W, H, 0, H / 2 - (box.y + box.h / 2), W, H);   // 楼梯对准中间那块，不是整个屏幕的中心
    camera.updateMatrixWorld();
    sun.aim(mid);
  }

  // 庆祝进行到哪了：楼梯该多转多少，大家怎么跳
  function celebrate(view) {
    const { lv, dt } = view, on = view.since >= 0 && !view.calm && !swap, { last, pushed: falls } = view;
    if (on) { if (party < 0) { party = 0; dir = view.way || 1; } else party += dt; joy = 1; }
    else if (party >= 0) { if (joy === 1) { plan([]); hear('hush'); } joy = Math.max(0, joy - dt / 0.25); if (!joy) party = -1; }
    const grey = view.people.find(p => p.who === GREY), hops = last ? 7 : 3, turns = last ? 2 : 1, long = PARTY.spin * (last ? 1.7 : 1), keep = last ? PARTY.last : PARTY.keep;
    const together = Math.max(...view.people.map(p => p.to)) * PARTY.climb + LAUNCH + PARTY.air + 0.12;
    const contact = falls ? together + (hops + END.beat) * PARTY.beat : Infinity;   // 第几秒被推倒
    if (on && !party) {
      beats = 0;
      plan([...set.steps.map(({ k }) => [k * PARTY.climb, 'climb', k]), ...view.people.map(p => [p.to * PARTY.climb + LAUNCH + PARTY.air, 'land', p.to]), ...knocks(keep).map(([at, force]) => [at, 'rock', force]), ...falls ? [[contact, 'push'], [contact + loose + END.heave + END.drop, 'thud']] : []]);
    }
    if (on) {
      cue(party);
      for (let at; (at = together + beats * PARTY.beat) < Math.min(party + AHEAD, contact - 0.01); beats++) {
        hear('beat', { n: beats - hops, long: PARTY.beat, drums: !view.level }, at - party);   // 第一关只是教怎么玩，奏整首曲子太隆重，只打鼓点
        if (grey && beats % NAP.every === 2) for (const late of [0.23, 0.55]) if (at + late < contact) hear('stomp', 1, at - party + late);
      }
      if (falls && !guest && party < contact && party > contact - END.glare - END.wind - END.most) guest = visitor(party - contact);
      if (party >= contact) {
        end ??= { theta: stairs.rotation.y, wide: clamp((W / 2 / U - 7) / 8, 0, 1) };
        end.q = party - contact; swell *= Math.exp(-dt * 12);
      }
    }
    const u = clamp(party / long, 0, 1), top = lv.top + POLE, pop = party - (lv.top + 1) * PARTY.climb;   // pop：那股劲传到柱子顶上以后几秒
    for (const s of set.steps) { const k = s.k; s.y = k + joy * (k ? kick(party, k) : Math.abs(kick(party, k))); }   // 最低那级底下就是转盘，只能往上弹
    if (!pile && !swap) { pole.scale.y = 1 + 0.09 * joy * spring(pop); bulb.position.y = top * pole.scale.y; }
    const dark = view.since >= 0 && (view.calm || pop > 0.04) ? 1 : 0, lit = end?.out ? 0 : dark;
    if (lit > bright) hear('lamp'); bright = lit;
    light += (lit - light) * (1 - Math.exp(-dt * 16));
    if (Math.abs(lit - light) < 0.01) light = lit;
    const b = (party - together) / PARTY.beat;   // 第几拍，大家开始齐步跳时是 0
    if (on && !end) swell = b > -1 ? throb(b) : 0;   // 起跳前一拍才开始：再早柱子正往上窜，会冲出画面。换关或重来时停在这一刻，跟着灯一起收掉
    const size = 1 + 0.35 * joy * spring(pop) + PARTY.swell * swell * light;
    ball.children.forEach(m => m.scale.setScalar(size));
    if (!pile) { ball.position.y = perch(size); lamp.position.set(0, bulb.position.y + ball.position.y, 0); }
    lamp.intensity = PARTY.lamp * light;
    night = clamp(night + (dark ? dt / PARTY.dusk : -dt / PARTY.dawn), 0, 1); if (view.calm) night = dark;
    const n = soft(night), at = n * (skies.length - 1), i = Math.min(Math.floor(at), skies.length - 2);
    renderer.setClearColor(sky.lerpColors(skies[i], skies[i + 1], at - i), night ? 1 : 0); mood.sky = '#' + sky.getHexString();
    sun.dim(n); beams.uNight.value = n; beams.uGlow.value = 1 + PARTY.flash * swell;
    let spin = -dir * turns * TAU * u * u * (6 - 8 * u + 3 * u * u);   // 起步快，收得慢，正好停回原处
    if (!on) spin = (spin - Math.round(spin / TAU) * TAU) * joy;
    const calm = view.calm && last && view.since >= 0;   // 没有动画的结局：灯亮了，过一会儿就能重新开始
    mood.end = calm ? view.since > 1 ? 2 : 0 : !end ? 0 : end.q > loose + END.watch + END.over ? 2 : 1;
    const freeze = end ? 1 - soft(clamp(end.q / 0.15, 0, 1)) : 1;   // 挨了那一下，大家都愣住了
    return {
      tilt: end ? slope(end.q) : joy * dir * teeter(party, Math.min(PARTY.reach, W / 2 / U - RAD) / (lv.top + 1 - TABLE), keep),
      spin, hop: b > 0 && !end ? joy * dance(b, hops).y : 0,   // hop：大家跳到多高，“下一关”跟着蹦
      pose: p => { const a = p === grey ? sulk(Math.min(party, contact), p.to, together) : cheer(Math.min(party, contact), p.to, together, hops); for (const k in a) a[k] *= joy * freeze; return a; },
      busy: light !== lit || night !== dark || (on || party >= 0) && !(mood.end === 2 && pile?.still) || calm && mood.end < 2,
    };
  }

  // ---- 结局 ----
  // 挨了那一下以后第 q 秒，转盘朝 END.way 歪了多少弧度：先一下子歪过去，在那里犹犹豫豫地停一会儿，散架时再掀一下，落回桌上
  function slope(q) {
    const { lean, tip, hang, heave, drop, peak: [low, high] } = END, more = 0.02, peak = low + (high - low) * end.wide;
    if (q < tip) return lean * (1 - (1 - q / tip) ** 3);
    const u = (q - tip) / hang; if (u < 1) return lean * (1 - 0.15 * Math.sin(Math.PI * u)) + more * u ** 3;
    const v = (q - tip - hang) / heave; if (v < 1) return lean + more + (peak - lean - more) * Math.sin(v * Math.PI / 2);
    const w = (q - tip - hang - heave) / drop; return w < 1 ? peak * (1 - w * w) : 0.02 * arc((w - 1) / 0.6);
  }
  const loose = END.tip + END.hang;   // 第几秒散架
  // 柱子在散架以后第 t 秒有多高
  const sinking = (t, full) => Math.max(SWAP.stub, full - (full - SWAP.stub) * clamp(t / END.sink, 0, 1) ** 2);

  // 散架。每样东西从这一刻的位置和速度开始，交给 fall.js 去算
  function shatter() {
    const root = new T.Group(), parts = [], things = [], full = current.top + POLE;
    const [x0, q0] = tipped(slope(loose)); whole.position.copy(x0); whole.quaternion.copy(q0); whole.updateWorldMatrix(true, true);
    const spin = (slope(loose) - slope(loose - 0.001)) / 0.001, [px, pz] = toward, w = [pz * spin, 0, -px * spin], pivot = [px * 1.05 * RAD, TABLE, pz * 1.05 * RAD];
    // m 是它现在的位置和朝向，put 把算出来的摆上去，what 和 k 是磕到时出什么声
    const add = (shape, m, put, what, k, pal) => {
      const at = new T.Vector3(), q = new T.Group().quaternion; m.decompose(at, q, new T.Vector3());
      const d = at.toArray().map((v, i) => v - pivot[i]);
      things.push({ shape, x: at.toArray(), q: q.toArray(), v: [w[1] * d[2] - w[2] * d[1], w[2] * d[0] - w[0] * d[2], w[0] * d[1] - w[1] * d[0]], w, pal });
      parts.push({ put, what, k, at, q });
    };
    const one = new T.Vector3(1, 1, 1);
    for (const s of set.steps) {
      const part = s.g?.children[0], name = s.wall ? 'wall' : !part ? 'step' : part === gate ? part.down < HIGH / 2 ? 'gate' : 'step' : part.down < 0.1 ? 'button' : 'step';   // 沉下去的门和圆点就不算了
      if (part) part.ghost.visible = false;
      const m = whole.matrixWorld.clone().fromArray(s.at);
      add(mold(name), m.premultiply(stairs.matrixWorld), (x, q) => { m.compose(x, q, one).toArray(s.at); if (s.g) { s.g.position.copy(x); s.g.quaternion.copy(q); } }, s.wall ? 'wall' : 'step', s.k);
    }
    for (const a of actors) {
      const id = things.length, move = o => (x, q) => { o.position.copy(x); o.quaternion.copy(q); };
      a.root.children[1].visible = false; add(mold('doll'), a.root.matrixWorld, move(a.root), 'doll', 0);
      if (a.hats.length) {   // 帽子各掉各的
        const { o } = a.hats[0];
        a.pate = o.parent; add(mold('hat' + a.who), o.matrixWorld, move(o), 'hat', 0, id); root.add(o);
      }
      root.add(a.root);
    }
    add(mold('ball'), ball.matrixWorld, (x, q) => { ball.position.copy(x); lamp.position.copy(x); ball.quaternion.copy(q); }, 'ball', 0);
    root.add(set.root, ball, lamp); scene.add(root); set.loose = true;
    const at = t => { const [x, q] = tipped(slope(loose + t)); return [spot.set(0, TABLE, 0).applyQuaternion(q).add(x).toArray(), q.toArray()]; };
    const [gx, gz] = spotAt(REST);
    pile = {
      root, set, actors, parts, gone: [], heard: 0, still: false, x: x0.clone(), back: q0.clone().invert(),
      sim: topple({ things, floor: TABLE, lane: [gx + 0.6, gz, 0.6, 2.6], seconds: 5, plate: { r: 1.08 * RAD, top: -0.51 - TABLE, pole: 0.42, at, tall: t => sinking(t, full) + 0.15 - TABLE } }),
    };
  }
  // 散架以后第 t 秒，摆好每一样东西，负数是还没散。声音要提前说，所以总是比画面多算一点
  const from = new T.Vector3(), turned = new T.Group().quaternion;
  function tumble(t) {
    const { root, sim, parts } = pile, n = parts.length * 7, need = Math.max(0, t + AHEAD) * 60 + 2;
    for (let more = sim.count > 1 ? 2 : 0; !sim.done && (sim.count < need || sim.count < need + 20 && more > 0); more--) sim.next();   // 有空就多算一点存着
    if (t < 0) { root.quaternion.copy(whole.quaternion).multiply(pile.back); root.position.copy(pile.x).applyQuaternion(root.quaternion).negate().add(whole.position); }   // 还没散，整个跟着转盘歪
    else { root.position.set(0, 0, 0); root.quaternion.copy(UPRIGHT); }
    const f = clamp(t * 60, 0, sim.count - 1), i = Math.min(Math.floor(f), sim.count - 2), u = f - i, a = sim.frames;
    parts.forEach(({ put, at, q }, j) => {
      const k = i * n + j * 7, l = k + n;
      at.set(a[k], a[k + 1], a[k + 2]).lerp(from.set(a[l], a[l + 1], a[l + 2]), u);
      put(at, q.set(a[k + 3], a[k + 4], a[k + 5], a[k + 6]).slerp(turned.set(a[l + 3], a[l + 4], a[l + 5], a[l + 6]), u));
    });
    for (let h; (h = sim.hits[pile.heard]) && h[0] < t + AHEAD; pile.heard++) { const { what, k } = parts[h[1]]; hear('crash', { what, k, force: h[2] }, h[0] - t); if (what === 'ball') pile.out ??= h[0]; }
    if (t >= pile.out) end.out = true;   // 灯球磕到东西，灭了
    pile.still = sim.done && t * 60 > sim.count;
  }
  // 地上那一堆出了画面：台阶扔掉，灯球、灯和还要上场的人放回原处
  function tidy() {
    const { root, set: { root: heap }, actors: all, gone } = pile; pile = null; heap.parent && scrap(heap); root.removeFromParent();
    ball.rotation.set(0, 0, 0); ball.position.set(0, perch(1), 0); bulb.add(ball); whole.add(lamp); lamp.position.set(0, 0, 0);
    for (const a of all) {
      if (a.hats.length) { const { o, y } = a.hats[0]; o.position.set(0, y, 0); o.rotation.set(0, 0, 0); a.pate.add(o); }
      a.root.children[1].visible = true; whole.add(a.root); if (gone.includes(a)) scrap(a.root);
    }
    if (swap) swap.catch = swap.wait + SWAP.hold + SWAP.shoot - fallTime(3);
  }

  // 那位站在哪：正对着他要推的方向，身子离转盘的边 gap。站住时是 STAY，推完退开是 REST
  const STAY = 0.4, REST = 0.75, spotAt = gap => END.way.map(v => -v * (1.08 * RAD + 0.47 + gap));
  // 他来了，离撞上去还有 -q 秒。x、z 是他站住的地方，leave 是什么时候掉头，px、pz 是一仰一撞时离开 x、z 多远
  function visitor(q) {
    const root = grouch(), [x, z] = spotAt(STAY);
    scene.add(root); root.visible = false;
    return { q, root, x, z, px: 0, pz: 0, leave: loose + END.watch, ...route(q, x) };
  }
  // 画面左边外面在哪，影子也要够得到那里。手机随时可能横过来，所以不能只在他来的时候量一次。
  // 他走在柱子后面、镜头对准的地方下面，离镜头比柱子远，那里看得到的最多宽 6%
  const outside = () => -1.06 * W / 2 / scale() - 1, shade = () => sun.widen(0.83 * Math.max(W / 2 / scale(), END.right) + 5);
  // 从画面外走到 x：far 是多远，start 是第几秒露面，走 time 秒、feet 步，cues 是他的脚步声。现在是第 q 秒，来不及就走快一点
  function route(q, x) {
    const stop = -END.glare - END.wind, far = x - outside(), time = Math.min(clamp(far / END.pace, END.least, END.most), stop - q), start = stop - time, feet = Math.max(1, Math.round(far / END.stride)), cues = [];
    for (let i = 1; i <= feet; i++) cues.push([start + time * i / feet, 'stomp', 0.6]);
    cues.push([-END.wind - 0.52, 'stomp', 1], [-END.wind - 0.2, 'stomp', 1]); shade();
    return { far, time, start, feet, cues };
  }
  function visit(dt) {
    const g = guest, { q, root, x, z, far, time, start, feet, leave } = g, { glare, wind, turn } = END, [px, pz] = END.way, facing = Math.atan2(px, pz), ease = (a, b) => soft(clamp((q - a) / (b - a), 0, 1));
    g.q += dt;
    const next = Object.keys(MOLDS).find(name => !molds[name]); if (next) mold(next);   // 趁他走过来，一帧算一样，散架时就不会卡
    // 在桌上哪里（离 x 多远），朝哪，往前歪多少，离地多高，走到第几步
    let at = 0, yaw = facing, pitch = 0, up = 0, step = 0, twist = 0;
    if (q < leave) {
      const u = clamp((q - start) / time, 0, 1); at = -far * (1 - u); step = u * feet;
      yaw = Math.PI / 2 + (facing - Math.PI / 2) * ease(-glare - wind, -glare - wind + 0.25);
      pitch = -0.34 * ease(-glare - wind + 0.1, -glare - wind + 0.45) * (1 - ease(-wind - 0.75, -wind - 0.68));   // 仰头瞪着
      up = 0.55 * (arc((q + wind + 0.75) / 0.23) + arc((q + wind + 0.43) / 0.23));   // 气得跺两下脚
      const back = ease(-wind, -0.12), hit = clamp((q + 0.12) / 0.12, 0, 1) ** 2, off = ease(END.tip, END.tip + 0.3);
      pitch += -0.32 * back * (1 - hit) + 0.42 * hit * (1 - off) - 0.3 * off * (1 - ease(loose + 0.9, loose + 1.4));   // 一仰，一撞，再退开来仰头看
      const away = -0.4 * back * (1 - hit) + 0.05 * hit - (REST - STAY + 0.05) * off;   // 撞上去时身子前倾，肩膀碰到转盘的边，脚还在外面
      g.px = away * px; g.pz = away * pz;
      up += 0.5 * arc((q - loose - 0.02) / 0.26);   // 散架时吓得蹦一下
      twist = 0.5 * Math.sin((q - leave + 1.1) * TAU / 0.44) * ease(leave - 1.1, leave - 1) * (1 - ease(leave - 0.32, leave - 0.22));   // 拍拍身上的灰
    } else {
      if (!g.away) {   // 掉头走。中途换关，他也从站着的地方掉头
        g.away = { at: -far * (1 - clamp((leave - start) / time, 0, 1)), yaw: g.yaw, feet: 0 }; g.cues = [];
      }
      const { at: a, yaw: y } = g.away, gone = END.pace * Math.max(0, q - leave - turn), k = soft(clamp((q - leave) / turn, 0, 1));
      at = a - gone; step = gone / END.stride; yaw = y + (-Math.PI / 2 - y) * k; up = 0.25 * arc((q - leave) / turn); g.px *= 1 - k * 0.2; g.pz *= 1 - k * 0.2;
      if (gone && x + at < outside()) { scrap(root); guest = null; if (!end) sun.widen(0); return; }   // 一直走到真的出了画面
      if (!g.cues.length) g.cues.push([leave + turn + ++g.away.feet * END.stride / END.pace, 'stomp', 0.45]);
    }
    while (g.cues.length && g.cues[0][0] < q + AHEAD) { const [t, what, how] = g.cues.shift(); hear(what, how, t - q); }
    g.yaw = yaw; root.visible = q > start;
    const bob = Math.sin(Math.PI * step);
    root.rotation.set(pitch, yaw + twist, 0.2 * bob); root.position.set(x + at + g.px, TABLE + up + 0.12 * Math.abs(bob) + 0.42 * Math.abs(Math.sin(pitch)), z + g.pz);
  }

  // 把整个玩具歪过去。硬东西站不稳，是以转盘那一边的底沿为支点，另一边翘起来。歪 angle 弧度时，原点在哪、朝哪
  const lying = new T.Vector3(), leaning = new T.Group().quaternion;
  function tipped(angle) {
    const [px, pz] = toward ?? [-Math.sign(angle), 0], a = Math.abs(angle) / 2, r = 1.05 * RAD;
    leaning.set(pz * Math.sin(a), 0, -px * Math.sin(a), Math.cos(a)); lying.set(-px * r, -TABLE, -pz * r).applyQuaternion(leaning);
    lying.x += px * r; lying.y += TABLE; lying.z += pz * r;
    return [lying, leaning];
  }
  function rock() {
    const [x, q] = tipped(tilt); whole.position.copy(x); whole.position.y += jump; whole.quaternion.copy(q);
    const [px, pz] = toward ?? [-Math.sign(tilt), 0], a = Math.abs(tilt); beams.uTip.value.set(-a * px, a * pz);
  }

  // 头顶的步数：白边的贴纸字，跟着画出来的人走。每人一小块画布，浮在画面上面：字变了才重画，平时只挪位置。
  // 挪的是画布外面的盒子：画布自己单独占一层，又是后来才画上字的话，iPhone 会按 1 倍的精度显示它，字就糊了
  // 位置总是落在屏幕的整格像素上，字边才清楚
  const spot = new T.Vector3();
  function tag(p, a, seen) {
    const el = a.tag, on = String(+seen.toFixed(3)); if (a.on !== on) el.style.opacity = a.on = on;
    if (!seen) return;
    const size = Math.max(14, U * 0.68), edge = size * 0.14, text = String(Math.abs(p.left)), way = p.left > 0 ? 1 : -1, key = [text, way, size, fine].join();
    if (a.key !== key) { a.key = key; a.ink = print(el.firstChild, text, way, size, edge, WHO[p.who]); }
    spot.copy(a.feet); spot.y += [1.87, 2.24, 2.43][p.who]; whole.localToWorld(spot).project(camera);   // 头顶或帽顶。尖帽上面本来就空，让字再低一点
    const x = (spot.x + 1) / 2 * W - a.ink.x, y = (1 - spot.y) / 2 * H - Math.max(3, U * 0.16) - edge - a.ink.y, to = [x, y].map(v => Math.round(v * fine) / fine + 'px').join();
    if (a.to !== to) el.style.transform = `translate(${a.to = to})`;
  }
  // 不小于 v 的尺寸里，第一个在网页和屏幕上都是整数像素的。差一点点，画布就会被拉伸，字边就软了
  const crisp = v => { const n = Math.ceil(v); for (let k = n; k < n + 16; k++) if (Math.abs(k * fine - Math.round(k * fine)) < 0.01) return k; return n; };
  // 把箭头和步数画到 el 上，返回字的正中和底边在这块画布的哪里
  function print(el, text, way, size, edge, color) {
    const g = el.getContext('2d'), font = `800 ${size}px ui-rounded, "SF Pro Rounded", -apple-system, system-ui, sans-serif`, tall = size * 0.71, gap = size * 0.1, rim = Math.ceil(edge) + 2;
    const w = crisp(2.4 * size + 2 * rim), h = crisp(1.1 * size + 2 * rim);   // 放得下箭头和两位数
    if (el.width !== Math.round(w * fine) || el.height !== Math.round(h * fine)) { el.width = Math.round(w * fine); el.height = Math.round(h * fine); el.style.width = w + 'px'; el.style.height = h + 'px'; }
    g.setTransform(fine, 0, 0, fine, 0, 0); g.clearRect(0, 0, w, h);
    g.font = font; const ink = g.measureText(text), wide = 0.9 * tall, all = wide + gap + ink.actualBoundingBoxLeft + ink.actualBoundingBoxRight;
    g.lineJoin = g.lineCap = 'round'; g.strokeStyle = '#fff'; g.fillStyle = color;
    const y = rim + Math.ceil(size * 0.85), at = rim + wide + gap + ink.actualBoundingBoxLeft;
    // 箭头自己画，不靠字体：不是每种字体都有箭头，缺了会换成别的字体，粗细高低就和数字对不上
    const mid = rim + wide / 2, up = v => y - (0.5 + way * v) * tall;
    const arrow = more => {
      g.lineWidth = 0.22 * tall + more; g.beginPath(); g.moveTo(mid, up(-0.4)); g.lineTo(mid, up(0.4));
      g.moveTo(mid - 0.34 * tall, up(0.06)); g.lineTo(mid, up(0.4)); g.lineTo(mid + 0.34 * tall, up(0.06)); g.stroke();
    };
    arrow(2 * edge); g.lineWidth = 2 * edge; g.strokeText(text, at, y);
    g.strokeStyle = color; arrow(0); g.fillText(text, at, y);
    return { x: rim + all / 2, y };
  }

  // 把一个人摆好。at、far、y 是脚在哪，pose 是姿势，roll 和 push 是左右摇和往前顶。was 是被抛起来之前的样子，turned 是从那时转过来了几成
  function stand(a, { at, y, far = WALK, pose, turned = 1, was }, roll = 0, push = 0) {
    at += push * PUSH.step * D;
    a.air = Math.max(0, pose.y);   // 离脚下的台阶多高
    a.root.position.set(far * Math.sin(at), y + 0.4 * Math.sin(PUSH.lean * Math.abs(push)), far * Math.cos(at));
    a.root.rotation.set(0, at + a.face * 0.6, roll);
    const to = Math.sign(push) * Math.PI / 2 - a.face * 0.6; if (push) a.root.rotateOnAxis(spot.set(Math.cos(to), 0, -Math.sin(to)), PUSH.lean * Math.abs(push));   // 朝挡着他的东西歪，不是朝脸的方向
    if (turned < 1) {   // 差多少只算一次，不然新姿势自己也在转，会突然换个方向绕
      was.tilt ??= a.root.quaternion.clone().invert().multiply(was.q);
      a.root.quaternion.multiply(was.tilt.clone().slerp(UPRIGHT, turned));
    }
    a.root.position.y += pose.y + 0.4 * (1 + 0.1 * pose.squash) * Math.abs(Math.sin(pose.lean)); a.feet.copy(a.root.position); a.root.rotateZ(pose.lean);   // 歪的时候底边着地，不压进台阶里
    a.root.scale.set(1 + 0.1 * pose.squash, 1 - 0.2 * pose.squash, 1 + 0.1 * pose.squash);
    if (a.hats.length) a.root.rotateY(pose.turn);   // 戴帽子的转一圈，把帽子甩起来
    else { a.root.translateY(0.9); a.root.rotateX(pose.turn); a.root.translateY(-0.9); }   // 光头的翻个跟头
    a.root.rotateY(pose.twist ?? 0);
    for (const { o, y } of a.hats) { o.position.y = y + pose.hat; o.rotation.z = pose.tip; }
  }

  // 灰人睡着和醒来，改 pose，返回还要不要接着画：0 不用，1 只是在打瞌睡，2 正在变。
  // a.doze 是睡着了几成，a.woke 是醒来几秒了，a.breath 是呼吸到第几秒。ready 是换关时站稳了几成，没站稳就没有泡泡，也不歪
  function drowse(a, pose, p, { lv, people, dt, calm }, ready, fresh) {
    const nap = p.asleep && !(party > p.to * PARTY.climb), { up, down, bubble } = a.root.look, before = a.doze;   // 过关时那股劲传到他脚下，他就醒了
    if (!nap && a.nap && !fresh && party < 0 && !calm) a.woke = 0; a.nap = nap;
    a.doze = fresh || calm ? +nap : clamp((a.doze ?? 1) + (nap ? dt / NAP.drop : -dt / NAP.rise), 0, 1); a.woke += dt; a.breath = a.doze && ready ? a.breath + dt : 0;
    // 上面那级占了几成：人走近时跟着他的脚步让开，从洞里掉下来或者从外面跳进来的，快落地时才让
    const k = Math.round(p.s) + 1, full = isWall(lv, k) || lv.door?.at === k ? 1 : Math.max(...people.map(q => q === p || q.s < p.s ? 0 : (1 - soft(clamp((q.s - p.s - 1.3) / 0.6, 0, 1))) * (1 - clamp(q.air / 5, 0, 1))));
    const deep = soft(a.doze) * ready, wave = (1 - Math.cos(TAU * a.breath / NAP.breath)) / 2, [small, big] = NAP.bubble;
    pose.lean += deep * (NAP.lean + (NAP.snug - NAP.lean) * full + NAP.sway * wave) * (1 - soft(p.nudge)); pose.y += NAP.hop * arc(a.woke / NAP.air); pose.hat += 0.4 * arc((a.woke - 0.05) / 0.42);
    a.hats[0].o.rotation.y = (1 - soft(a.doze)) * (1 + a.face) * Math.PI / 2;   // 睡着时帽尖垂在枕着的那边；醒着时拖在身后，往前顶才不会扎进墙里
    for (const m of up) m.visible = !nap; down.visible = nap; bubble.visible = nap && deep > 0; bubble.scale.setScalar(Math.max(0.001, deep * (small + (big - small) * wave)));
    return a.woke < 0.5 || a.doze !== before ? 2 : nap && !calm ? 1 : 0;
  }

  // 往洞里掉的时候帽子慢半拍，浮在头顶上；落地蹲一下，帽子才扣回来
  function plunge(pose, p) { if (p.air || p.dent) { pose.hat += 0.45 * soft(clamp(p.air / 5, 0, 1)); pose.squash = Math.max(pose.squash, p.dent); } return pose; }

  // 画出三维的部分，返回还有没有在动
  function render(view) {
    const was = stairs.rotation.y, built = current !== view.lv || end && view.since < 0;
    if (built) build(view);
    const away = swap ? 1 - soft(clamp(swap.t / SWAP.spin, 0, 1)) : 0;
    follow = swap ? swap.follow * away : end ? soft(clamp((end.q - loose) / END.follow, 0, 1)) : 0;
    aim(eye = swap ? current.top + (swap.eye - current.top) * away : current.top + (END.low - current.top) * follow);
    let busy = false, dozing = 0;
    const fun = celebrate(view);
    if (fun.busy || swap) busy = true;
    const left = swap ? shuffle(view.dt, view.theta) : 0;
    const calm = swap && Math.max(0, 1 - swap.t / SWAP.press);   // 晃到一半就换关：趁往下压的时候扶正
    tilt = swap ? (swap.tilt ?? 0) * calm : fun.tilt; jump = swap ? (swap.jump ?? 0) * calm : 0; toward = end || toward && calm ? END.way : null;
    if (end && !pile && end.q > END.tip) shatter();   // 趁它还停在那里，先把散架的开头算好
    rock();
    if (pile && end) tumble(end.q - loose);
    if (guest) { visit(view.dt); busy = true; }
    stairs.rotation.y = end ? end.theta : view.theta + fun.spin + left;
    // 灯球不亮时跟着柱子转，亮了就只按自己的速度转：楼梯转得快，跟着它光斑会闪
    if (pile && end?.q >= loose) stretch(sinking(end.q - loose, current.top + POLE), current.top + POLE);
    face += (built ? 0 : stairs.rotation.y - was) * (1 - light) + (view.calm ? 0 : DISCO.turn * light * view.dt); if (!pile) ball.rotation.y = face - stairs.rotation.y;
    const broken = pile?.set === set;   // 散架了，门、圆点和人都不归这里管
    if (gate && !broken) gate.press(HIGH * Math.min(soft(view.door), 0.97));
    if (button && !broken) {   // 脚踩到多少就压下去多少
      const far = Math.min(...view.people.map(p => Math.abs(p.seat - current.door.plate) + p.air));
      button.press(0.18 * soft(clamp((0.65 - far) / 0.35, 0, 1)));
    }
    view.people.forEach((p, i) => {
      const a = actors[i];
      a.face += (p.way - a.face) * (1 - Math.exp(-view.dt * 14));   // 侧向前进的方向；被挡住的人也朝那边顶
      if (Math.abs(p.way - a.face) > 0.01) busy = true; else a.face = p.way;
      if (pile?.actors.includes(a)) return;
      const f = swap && swap.t < swap.start[i] && swap.from.find(f => f.a === a);
      const how = f ? leaving(f) : swap ? landing(i, p, left) : { at: p.s * D + stairs.rotation.y, y: p.y, far: WALK + p.out, pose: plunge(fun.pose(p), p) };
      if (a.who === GREY && !f) dozing = drowse(a, how.pose, p, view, swap ? soft(clamp((swap.t - swap.ready[i]) / 0.4, 0, 1)) : 1, swap && swap.t < swap.land[i]);   // 换关时还没落进画面，就先把样子换好
      stand(a, how, Math.sin(Math.PI * p.s) * 0.16, p.push);   // 没有腿，左右摇着走。位置跟着楼梯算，不跟着手指：被推倒时楼梯定住了，手指可能还在转
    });
    swap?.from.forEach(f => { if (swap.gone.includes(f.a)) stand(f.a, leaving(f)); });
    ball.updateWorldMatrix(true, false); beams.uBall.value.copy(ball.matrixWorld).invert(); ball.getWorldPosition(beams.uFrom.value); beams.uOn.value = light; beams.uLift.value = stairs.position.y + jump;
    beams.uFree.value = pile && !(end?.q < loose) ? end ? soft(clamp((end.q - loose) / 0.5, 0, 1)) : 1 : guest ? 0.001 : 0;
    set.place(stairs.rotation.y); swap?.set?.place(stairs.rotation.y + swap.set.root.rotation.y);
    sun.spots.visible = aura.visible = light > 0 || !warm;
    const wide = 2 * PARTY.halo * U * ball.children[0].scale.x; halo.uSize.value.set(wide / W, wide / H);
    AURA.color.setRGB(1, (250 - 22 * night) / 255, (222 + 22 * night) / 255, 'srgb'); AURA.opacity = light;
    renderer.setViewport(0, 0, W, H);
    if (!warm) renderer.compile(scene, camera);   // 先把所有着色器一起交出去，浏览器同时编译；不然是画到一个等一个
    renderer.render(scene, camera); bare();
    mood.light = +light.toFixed(3); mood.night = +soft(night).toFixed(3); mood.hop = +fun.hop.toFixed(3);
    return busy ? 2 : dozing;   // 0 是停住了
  }

  return {
    mood,
    // 返回楼梯外沿在屏幕上的半径（像素）。top 是要放得下多高的楼梯，按最高的一关给，每一关就一样大
    layout(b, w, h, top) {
      box = b; W = w; H = h; tallest = top; for (const a of actors) a.key = null;   // 手机收走显存时，步数的画布可能也空了，重画一遍
      fine = devicePixelRatio || 1; renderer.setPixelRatio(Math.min(2, fine)); renderer.setSize(W, H, false);
      if (guest) guest.q < guest.start ? Object.assign(guest, route(guest.q, guest.x)) : shade();   // 他还没露面就重新安排怎么走进来
      return scale() * RAD;
    },
    enter() { opening = true; },   // 从空桌面开始，整个玩具重新落下来
    draw(view) {
      const cold = !warm; let busy = render(view); warm = true;
      // 刚打开：上面这遍把整个场景画齐了，材质和影子都已备好，动画中途就不会卡。接着从空桌面重画，这一遍才看得见。
      // 没有进场动画时也要重画，显存丢了又拿回来时也是：上面那遍为了备好材质，连还没亮的灯影也画上了，桌面是白的
      if (opening && !view.calm && !view.guide) enter();   // 演示时楼梯一直在，点了 ✓ 才进场
      if (opening || cold) { opening = false; busy = render(view); }
      view.people.forEach((p, i) => actors[i].tag && tag(p, actors[i], view.since >= 0 || !p.left ? 0 : swap ? soft(clamp((swap.t - swap.ready[i]) / 0.2, 0, 1)) : 1));   // 过关后收起
      return busy;
    },
  };
}
