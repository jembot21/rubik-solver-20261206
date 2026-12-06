const startup = performance.now();
// The integer kernel below is assembled in process. This encoder supports the
// instructions used by the search and the phase-one reverse scan.
function unsignedLeb(value) {
 const bytes = [];
 do {
  const chunk = value & 127;
  value >>>= 7;
  bytes.push(chunk | (value ? 128 : 0));
 } while (value);
 return bytes;
}
function signedLeb(value) {
 const bytes = [];
 let more;
 do {
  const chunk = value & 127;
  value >>= 7;
  more = !((value === 0 && !(chunk & 64)) || (value === -1 && (chunk & 64)));
  bytes.push(chunk | (more ? 128 : 0));
 } while (more);
 return bytes;
}
function compileKernel(globals, functions) {
 const binaryOps = new Map(Object.entries({
  '+': 0x6a, '-': 0x6b, '*': 0x6c, '/': 0x6e, '%': 0x70, '&': 0x71,
  '|': 0x72, '^': 0x73, '<<': 0x74, '>>>': 0x76, '==': 0x46, '!=': 0x47,
  '<': 0x49, '>': 0x4b, '<=': 0x4d, '>=': 0x4f, '!': 0x45,
 }));
 const memoryOps = {
  load: [0x28, 2], load8: [0x2d, 0], load16: [0x2f, 1],
  store: [0x36, 2], store8: [0x3a, 0],
 };
 const indexOf = names => new Map(names.map((name, index) => [name, index]));
 const globalIndex = indexOf(globals);
 const functionIndex = indexOf(functions.map(func => func.name));
 const vector = entries => [...unsignedLeb(entries.length), ...entries.flat()];
 const nameBytes = name => vector([...Buffer.from(name)]);
 const section = (id, bytes) => [id, ...unsignedLeb(bytes.length), ...bytes];
 const functionTypes = functions.map(({args}) => [0x60, ...vector(args.map(() => 0x7f)), 1, 0x7f]);
 const exports = [
  ...functions.flatMap(({name, exposed}, i) => exposed ? [[...nameBytes(name), 0, ...unsignedLeb(i)]] : []),
 ];
 const bodies = functions.map(({args, locals, source, name}) => {
  const names = indexOf([...args, ...locals]);
  const tokens = source.match(/[^\s()]+|[()]/g) ?? [];
  let cursor = 0;
  function read() {
   const token = tokens[cursor++];
   if (token === undefined || token === ')') throw Error('Invalid kernel syntax in ' + name);
   if (token !== '(') return token;
   const values = [];
   while (tokens[cursor] !== ')') values.push(read());
   cursor++;
   return values;
  }
  function emit(expression, labels) {
   if (typeof expression === 'string') {
    if (names.has(expression)) return [0x20, ...unsignedLeb(names.get(expression))];
    if (globalIndex.has(expression)) return [0x23, ...unsignedLeb(globalIndex.get(expression))];
    if (/^-?\d+$/.test(expression)) return [0x41, ...signedLeb(Number(expression))];
    throw Error('Unknown kernel value ' + expression + ' in ' + name);
   }
   const [op, first, ...rest] = expression;
   if (op === 'set') {
    const local = names.has(first);
    const index = local ? names.get(first) : globalIndex.get(first);
    if (index === undefined) throw Error('Unknown assignment ' + first);
    return [...emit(rest[0], labels), local ? 0x21 : 0x24, ...unsignedLeb(index)];
   }
   if (op === 'block' || op === 'loop') {
    return [op === 'block' ? 0x02 : 0x03, 0x40, ...rest.flatMap(x => emit(x, [first, ...labels])), 0x0b];
   }
   if (op === 'if') return [...emit(first, labels), 0x04, 0x40, ...rest.flatMap(x => emit(x, [null, ...labels])), 0x0b];
   if (op === 'br' || op === 'when') {
    const index = labels.indexOf(first);
    if (index < 0) throw Error('Unknown kernel label ' + first);
    return op === 'br' ? [0x0c, ...unsignedLeb(index)] : [...emit(rest[0], labels), 0x0d, ...unsignedLeb(index)];
   }
   if (op === 'return') return [...emit(first, labels), 0x0f];
   const args = expression.slice(1);
   if (Object.hasOwn(memoryOps, op)) {
    const arity = op.startsWith('store') ? 2 : 1;
    const offset = args.length === arity ? 0 : Number(args.pop());
    return [...args.flatMap(x => emit(x, labels)), ...memoryOps[op], ...unsignedLeb(offset)];
   }
   const operands = args.flatMap(x => emit(x, labels));
   if (binaryOps.has(op)) return [...operands, binaryOps.get(op)];
   if (functionIndex.has(op)) return [...operands, 0x10, ...unsignedLeb(functionIndex.get(op))];
   throw Error('Unknown kernel operation ' + op);
  }
  const code = locals.length ? [1, ...unsignedLeb(locals.length), 0x7f] : [0];
  while (cursor < tokens.length) code.push(...emit(read(), []));
  code.push(0x0b);
  return [...unsignedLeb(code.length), ...code];
 });
 return Uint8Array.from([
  0, 97, 115, 109, 1, 0, 0, 0,
  ...section(1, vector(functionTypes)),
  ...section(2, vector([[...nameBytes('env'), ...nameBytes('memory'), 2, 0, 1]])),
  ...section(3, vector(functions.map((_, i) => unsignedLeb(i)))),
  ...section(6, vector(globals.map(() => [0x7f, 1, 0x41, 0, 0x0b]))),
  ...section(7, vector(exports)),
  ...section(10, vector(bodies)),
 ]);
}

const memory = new WebAssembly.Memory({initial: 4096, maximum: 4096});
let memoryEnd = 16;
function allocate(Type, length) {
 memoryEnd = (memoryEnd + 7) & ~7;
 const result = new Type(memory.buffer, memoryEnd, length);
 memoryEnd += result.byteLength;
 return result;
}
import { chmodSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const faces='URFDLB';
const normals=[[0,1,0],[1,0,0],[0,0,1],[0,-1,0],[-1,0,0],[0,0,-1]];
const right=[[1,0,0],[0,0,-1],[1,0,0],[1,0,0],[0,0,1],[-1,0,0]];
const down=[[0,0,1],[0,-1,0],[0,-1,0],[0,0,-1],[0,-1,0],[0,-1,0]];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const stickers=[];
for(let f=0;f<6;f++)for(let r=0;r<3;r++)for(let c=0;c<3;c++)stickers.push({n:normals[f],p:normals[f].map((v,i)=>v+(c-1)*right[f][i]+(r-1)*down[f][i])});
const key=(p,n)=>p.join(',')+':'+n.join(',');
const stickerIndex=new Map(stickers.map((s,i)=>[key(s.p,s.n),i]));
const solved=faces.split('').map(f=>f.repeat(9)).join('');
const cf=[[8,9,20],[6,18,38],[0,36,47],[2,45,11],[29,26,15],[27,44,24],[33,53,42],[35,17,51]];
const ef=[[5,10],[7,19],[3,37],[1,46],[32,16],[28,25],[30,43],[34,52],[23,12],[21,41],[50,39],[48,14]];
const cc=cf.map(a=>a.map(i=>solved[i]).join('')),ec=ef.map(a=>a.map(i=>solved[i]).join(''));
function parse(s){
 const cp=[],co=[],ep=[],eo=[];
 for(const a of cf){let o=a.findIndex(i=>s[i]==='U'||s[i]==='D');co.push(o);cp.push(cc.indexOf(a.map((_,j)=>s[a[(j+o)%3]]).join('')));}
 for(const a of ef){let t=a.map(i=>s[i]).join(''),p=ec.indexOf(t);eo.push(p<0?1:0);ep.push(p<0?ec.indexOf(t[1]+t[0]):p);}
 if(cp.includes(-1)||ep.includes(-1))throw Error('Invalid cube');return {cp,co,ep,eo};
}
function multiply(a,b){return {cp:b.cp.map(i=>a.cp[i]),co:b.cp.map((i,j)=>(a.co[i]+b.co[j])%3),ep:b.ep.map(i=>a.ep[i]),eo:b.ep.map((i,j)=>a.eo[i]^b.eo[j])};}
const moves=[];
for(let f=0;f<6;f++){
 const n=normals[f],out=solved.split('');
 const rot=v=>{const q=cross(n,v),d=dot(n,v);return n.map((x,i)=>x*d-q[i]);};
 stickers.forEach((s,i)=>{if(dot(s.p,n)===1)out[stickerIndex.get(key(rot(s.p),rot(s.n)))]=solved[i];});
 const m=parse(out.join(''));moves.push(m,multiply(m,m),multiply(multiply(m,m),m));
}
const p2=[0,1,2,4,7,9,10,11,13,16],fac=[1];for(let i=1;i<=12;i++)fac[i]=fac[i-1]*i;
function rank(a){let r=0;for(let i=0;i<a.length;i++){let n=0;for(let j=i+1;j<a.length;j++)if(a[j]<a[i])n++;r=r*(a.length-i)+n;}return r;}
function unrank(r,n){const left=Array.from({length:n},(_,i)=>i),a=[];for(let i=n-1;i>=0;i--){const q=Math.floor(r/fac[i]);r%=fac[i];a.push(left.splice(q,1)[0]);}return a;}
function orient(a,b,n){let r=0;for(let i=0;i<n;i++)r=r*b+a[i];return r;}
function unor(r,b,n){let a=Array(n+1).fill(0),sum=0;for(let i=n-1;i>=0;i--){a[i]=r%b;r=Math.floor(r/b);sum+=a[i];}a[n]=(b-sum%b)%b;return a;}
const masks=[],maskIndex=new Int16Array(4096).fill(-1);
for(let m=0;m<4096;m++){let c=0;for(let x=m;x;x&=x-1)c++;if(c===4){maskIndex[m]=masks.length;masks.push(m);}}
const sliceGoal=maskIndex[3840];
function table(n,k,fn){const t=allocate(Uint16Array,n*k);for(let i=0;i<n;i++)for(let j=0;j<k;j++)t[i*k+j]=fn(i,j);return t;}
const coStates=Array.from({length:2187},(_,i)=>unor(i,3,7));
const eoStates=Array.from({length:2048},(_,i)=>unor(i,2,11));
const coMove=table(2187,18,(i,j)=>orient(moves[j].cp.map((p,k)=>(coStates[i][p]+moves[j].co[k])%3),3,7));
const eoMove=table(2048,18,(i,j)=>orient(moves[j].ep.map((p,k)=>eoStates[i][p]^moves[j].eo[k]),2,11));
const slMove=table(495,18,(i,j)=>{let m=0;for(let k=0;k<12;k++)if(masks[i]&(1<<moves[j].ep[k]))m|=1<<k;return maskIndex[m];});
const perms8=Array.from({length:40320},(_,i)=>unrank(i,8)),perms4=Array.from({length:24},(_,i)=>unrank(i,4));
function facelets(c){const s=solved.split('');for(let i=0;i<8;i++)for(let j=0;j<3;j++)s[cf[i][(j+c.co[i])%3]]=cc[c.cp[i]][j];for(let i=0;i<12;i++)for(let j=0;j<2;j++)s[ef[i][(j+c.eo[i])%2]]=ec[c.ep[i]][j];return s.join('');}
function inverse(c){const r={cp:[],co:[],ep:[],eo:[]};for(let i=0;i<8;i++){r.cp[c.cp[i]]=i;r.co[c.cp[i]]=(3-c.co[i])%3;}for(let i=0;i<12;i++){r.ep[c.ep[i]]=i;r.eo[c.ep[i]]=c.eo[i];}return r;}
const rotations=[];
for(let axis=0;axis<3;axis++){
 const rotate=v=>axis===0?v:axis===1?[v[1],v[2],v[0]]:[v[2],v[0],v[1]],faceMap=normals.map(n=>normals.findIndex(x=>dot(rotate(n),x)===1));
 const dest=stickers.map(s=>stickerIndex.get(key(rotate(s.p),rotate(s.n))));rotations.push({faceMap,dest});
}
const moveFace = Uint8Array.from(moves, (_, m) => (m / 3) | 0);
// Combine equal faces, including across a commuting opposite-face move.
function reduce(path){
 const out=[];
 for(const m of path){
  const f=(m/3)|0;let i=out.length-1;
  if(i>=1&&((out[i]/3)|0)%3===f%3&&((out[i]/3)|0)!==f)i--;
  if(i>=0&&((out[i]/3)|0)===f){const p=(out[i]%3+m%3+2)%4;if(p)out[i]=f*3+p-1;else out.splice(i,1);}
  else out.push(m);
 }
 return out;
}

const twistCount = 2187;
const permCount = 40320;
const edgeOrbit = new Uint32Array(2048 * 495).fill(0xffffffff);
const twistSym = allocate(Uint16Array, 16 * twistCount);
const cornerSym = allocate(Uint16Array, 16 * permCount);
const moveSym = allocate(Uint8Array, 16 * 18);
const compose = allocate(Uint8Array, 16 * 16);

function makeSymmetries() {
 const group = [];
 for (const exchange of [false, true]) {
  for (const sx of [1, -1]) for (const sy of [1, -1]) for (const sz of [1, -1]) {
   const transform = ([x, y, z]) => exchange ? [sx * z, sy * y, sz * x] : [sx * x, sy * y, sz * z];
   const map = stickers.map(({p, n}) => stickerIndex.get(key(transform(p), transform(n))));
   const corners = cf.map(stickers => cf.findIndex(piece => piece.includes(map[stickers[0]])));
   const edges = ef.map(stickers => ef.findIndex(piece => piece.includes(map[stickers[0]])));
   const handedness = sx * sy * sz * (exchange ? -1 : 1);
   const id = group.length;
   const edgeBits = new Uint16Array(4096);
   for (let bits = 1; bits < edgeBits.length; bits++) {
    const low = bits & -bits;
    edgeBits[bits] = edgeBits[bits ^ low] | (1 << edges[31 - Math.clz32(low)]);
   }
   const transformedTwist = new Uint8Array(8);
   for (let t = 0; t < twistCount; t++) {
    for (let j = 0; j < 8; j++) transformedTwist[corners[j]] = (3 + handedness * coStates[t][j]) % 3;
    twistSym[id * twistCount + t] = orient(transformedTwist, 3, 7);
   }
   const transformedCorner = new Uint8Array(8);
   for (let cp = 0; cp < permCount; cp++) {
    for (let j = 0; j < 8; j++) transformedCorner[corners[j]] = corners[perms8[cp][j]];
    cornerSym[id * permCount + cp] = rank(transformedCorner);
   }
   for (let m = 0; m < 18; m++) {
    const face = (map[moveFace[m] * 9 + 4] / 9) | 0;
    moveSym[id * 18 + m] = face * 3 + (handedness > 0 ? m % 3 : 2 - m % 3);
   }
   group.push({map, exchange, edgeBits});
  }
 }
 for (let a = 0; a < 16; a++) for (let b = 0; b < 16; b++) {
  const inner = group[b].map;
  const outer = group[a].map;
  const product = group.findIndex(({map}) => map.every((image, i) => image === outer[inner[i]]));
  if (product < 0) throw Error('Symmetry group is not closed');
  compose[a * 16 + b] = product;
  if (product === 0) group[b].inverse = a;
 }
 return group;
}

function quotient(lookup, group, conjugate) {
 const representatives = [];
 const stabilizers = [];
 for (let raw = 0; raw < lookup.length; raw++) {
  if (lookup[raw] !== 0xffffffff) continue;
  const index = representatives.length;
  representatives.push(raw);
  let fixed = 0;
  for (let s = 0; s < 16; s++) {
   const image = conjugate(s, raw);
   lookup[image] = index * 16 + group[s].inverse;
   if (image === raw) fixed |= 1 << s;
  }
  stabilizers.push(fixed);
 }
 return {representatives, stabilizers};
}

function makeEdgeQuotient(group) {
 const bitsByFlip = eoStates.map((state) => state.reduce((bits, bit, position) => bits | (bit << position), 0));
 const flipByBits = new Uint16Array(4096);
 bitsByFlip.forEach((bits, flip) => { flipByBits[bits] = flip; });
 return quotient(edgeOrbit, group, (s, raw) => {
  const {edgeBits, exchange} = group[s];
  const slice = masks[raw % 495];
  const correction = exchange ? slice ^ masks[sliceGoal] : 0;
  const flip = flipByBits[edgeBits[bitsByFlip[(raw / 495) | 0] ^ correction]];
  return flip * 495 + maskIndex[edgeBits[slice]];
 });
}

function buildPair(first, firstSize, second, secondSize, stride, rootSecond = 0) {
 const distances = allocate(Uint8Array, firstSize * secondSize).fill(255);
 const queue = new Uint32Array(distances.length);
 let head = 0, end = 1;
 distances[rootSecond] = 0;
 queue[0] = rootSecond;
 while (head < end) {
  const pos = queue[head++];
  const a = ((pos / secondSize) | 0) * stride;
  const b = (pos % secondSize) * stride;
  const depth = distances[pos] + 1;
  for (let m = 0; m < stride; m++) {
   const next = first[a + m] * secondSize + second[b + m];
   if (distances[next] === 255) {
    distances[next] = depth;
    queue[end++] = next;
   }
  }
 }
 return distances;
}

// Coordinates of four named edges: occupied slots, then relative permutation.
const edgeSlots = masks.map(mask => Array.from({length: 12}, (_, i) => i).filter(i => mask & (1 << i)));
function edgeGroup(permutation, group) {
 let mask = 0;
 const order = [];
 for (let i = 0; i < 12; i++) {
  if ((permutation[i] >>> 2) === group) {
   mask |= 1 << i;
   order.push(permutation[i] & 3);
  }
 }
 return maskIndex[mask] * 24 + rank(order);
}

function makePermutationTables() {
 const cornerMove = table(permCount, 18, (p, m) => rank(moves[m].cp.map(i => perms8[p][i])));
 const groupMove = allocate(Uint16Array, 495 * 24 * 18);
 const edgeOrder = new Int8Array(12);
 const nextOrder = new Uint8Array(4);
 for (let slice = 0; slice < 495; slice++) {
  const slots = edgeSlots[slice];
  for (let p = 0; p < 24; p++) {
   edgeOrder.fill(-1);
   for (let i = 0; i < 4; i++) edgeOrder[slots[i]] = perms4[p][i];
   for (let m = 0; m < 18; m++) {
    let n = 0;
    for (const i of moves[m].ep) if (edgeOrder[i] >= 0) nextOrder[n++] = edgeOrder[i];
    groupMove[(slice * 24 + p) * 18 + m] = slMove[slice * 18 + m] * 24 + rank(nextOrder);
   }
  }
 }
 const corner2 = table(permCount, 10, (p, j) => cornerMove[p * 18 + p2[j]]);
 const edge2 = table(permCount, 10, (p, j) => rank(moves[p2[j]].ep.slice(0, 8).map(i => perms8[p][i])));
 const slice2 = table(24, 10, (p, j) => groupMove[(sliceGoal * 24 + p) * 18 + p2[j]] % 24);
 const combo = allocate(Uint8Array, permCount);
 for (let p = 0; p < permCount; p++) {
  let mask = 0;
  for (let j = 0; j < 8; j++) if (perms8[p][j] < 4) mask |= 1 << j;
  combo[p] = maskIndex[mask];
 }
 const cornerCombo = allocate(Uint8Array, 70 * 10);
 const edgeCombo = allocate(Uint8Array, 70 * 10);
 for (let p = 0; p < permCount; p++) for (let j = 0; j < 10; j++) {
  cornerCombo[combo[p] * 10 + j] = combo[corner2[p * 10 + j]];
  edgeCombo[combo[p] * 10 + j] = combo[edge2[p * 10 + j]];
 }
 const merge = allocate(Uint16Array, 1680 * 1680).fill(65535);
 for (let p = 0; p < permCount; p++) {
  const perm = perms8[p].concat([8, 9, 10, 11]);
  const a = edgeGroup(perm, 0), b = edgeGroup(perm, 1);
  merge[a * 1680 + b] = p;
 }
 return {
  cornerMove, groupMove, corner2, edge2, slice2, combo, merge,
  cornerSlice: buildPair(corner2, permCount, slice2, 24, 10),
  edgeSlice: buildPair(edge2, permCount, slice2, 24, 10),
  cornerEdge: buildPair(corner2, permCount, edgeCombo, 70, 10),
  edgeCorner: buildPair(edge2, permCount, cornerCombo, 70, 10),
 };
}

function expandDistances(distances, steps, stabilizers, root, limit, capacity = distances.length) {
 const queue = new Uint32Array(capacity);
 const width = twistCount;
 distances[root] = 0;
 queue[0] = root;
 let start = 0, end = 1;
 for (let depth = 1; start < end && depth <= limit; depth++) {
  const boundary = end;
  while (start < boundary) {
   const state = queue[start++];
   const movesFrom = ((state / width) | 0) * 18;
   const twistsFrom = (state % width) * 18;
   for (let m = 0; m < 18; m++) {
    const step = steps[movesFrom + m];
    const base = (step >>> 16) * width;
    const twist = twistSym[(step & 15) * width + coMove[twistsFrom + m]];
    const dest = base + twist;
    if (distances[dest] <= depth) continue;
    distances[dest] = depth;
    let fixed = stabilizers[(base / width) | 0] & ~1;
    while (fixed) {
     const sym = 31 - Math.clz32(fixed & -fixed);
     distances[base + twistSym[sym * width + twist]] = depth;
     fixed &= fixed - 1;
    }
    if (depth < limit) {
     if (end === queue.length) throw Error('Pruning frontier overflow');
     queue[end++] = dest;
    }
   }
  }
 }
}

const quotientStarted = performance.now();
const group = makeSymmetries();
const edgeQuotient = makeEdgeQuotient(group);
const groupCount = edgeQuotient.representatives.length;
if (groupCount !== 64430) throw Error('Unexpected number of flip/slice orbits');
const phaseRootClass = edgeOrbit[sliceGoal] >>> 4;
const phaseRoot = phaseRootClass * twistCount;
// A step stores the next flip/slice class, its projection, and its conjugating symmetry.
const edgeStep = allocate(Uint32Array, groupCount * 18);
for (let i = 0; i < groupCount; i++) {
 const raw = edgeQuotient.representatives[i];
 const flip = ((raw / 495) | 0) * 18;
 const slice = (raw % 495) * 18;
 for (let m = 0; m < 18; m++) {
  const packed = edgeOrbit[eoMove[flip + m] * 495 + slMove[slice + m]];
  edgeStep[i * 18 + m] = ((packed >>> 4) << 16) | (packed & 15);
 }
}
const projection = allocate(Uint8Array, groupCount).fill(255);
{
 const queue = new Uint32Array(groupCount);
 let end = 1;
 queue[0] = phaseRoot / twistCount;
 projection[queue[0]] = 0;
 for (let head = 0; head < end; head++) {
  const from = queue[head];
  for (let m = 0; m < 18; m++) {
   const next = edgeStep[from * 18 + m] >>> 16;
   if (projection[next] === 255) {
    projection[next] = projection[from] + 1;
    queue[end++] = next;
   }
  }
 }
}
for (let i = 0; i < edgeStep.length; i++) edgeStep[i] |= projection[edgeStep[i] >>> 16] << 4;
const phaseDistance = allocate(Uint8Array, groupCount * twistCount).fill(11);
expandDistances(phaseDistance, edgeStep, edgeQuotient.stabilizers, phaseRoot, 8, 1_000_000);

// Process the depth-eight frontier by flip/slice class so each move
// reads and updates a single row of the distance table at a time.
function expandPhaseNine() {
 const frontier = new Uint16Array(twistCount);
 const stabilizers = edgeQuotient.stabilizers;
 for (let row = 0; row < groupCount; row++) {
  const base = row * twistCount;
  let count = 0;
  for (let twist = 0; twist < twistCount; twist++) {
   if (phaseDistance[base + twist] === 8) frontier[count++] = twist * 18;
  }
  if (!count) continue;
  for (let move = 0; move < 18; move++) {
   const step = edgeStep[row * 18 + move];
   const nextRow = step >>> 16;
   const nextBase = nextRow * twistCount;
   const twistBase = (step & 15) * twistCount;
   const fixedMask = stabilizers[nextRow] & ~1;
   for (let i = 0; i < count; i++) {
    const twist = twistSym[twistBase + coMove[frontier[i] + move]];
    if (phaseDistance[nextBase + twist] <= 9) continue;
    phaseDistance[nextBase + twist] = 9;
    for (let fixed = fixedMask; fixed; fixed &= fixed - 1) {
     const symmetry = 31 - Math.clz32(fixed & -fixed);
     phaseDistance[nextBase + twistSym[symmetry * twistCount + twist]] = 9;
    }
   }
  }
 }
}
expandPhaseNine();
console.error(JSON.stringify({stage: 'quotient9', seconds: (performance.now() - quotientStarted) / 1000,
 states: phaseDistance.length, packedBytes: Math.ceil(phaseDistance.length / 2)}));
const packedDistance = new Uint8Array(memory.buffer, phaseDistance.byteOffset, Math.ceil(phaseDistance.length / 2));
function phaseBound(i) { return (packedDistance[i >>> 1] >>> ((i & 1) * 4)) & 15; }


const permutationTables = makePermutationTables();
const cornerOrbit = allocate(Uint32Array, permCount).fill(0xffffffff);
const cornerQuotient = quotient(cornerOrbit, group, (s, raw) => cornerSym[s * permCount + raw]);
const cornerSteps = new Uint32Array(cornerQuotient.representatives.length * 18);
for (let i = 0; i < cornerQuotient.representatives.length; i++) {
 const from = cornerQuotient.representatives[i] * 18;
 for (let m = 0; m < 18; m++) {
  const packed = cornerOrbit[permutationTables.cornerMove[from + m]];
  cornerSteps[i * 18 + m] = ((packed >>> 4) << 16) | (packed & 15);
 }
}
for (let p = 0; p < permCount; p++) {
 const packed = cornerOrbit[p];
 cornerOrbit[p] = ((packed >>> 4) * twistCount << 4) | (packed & 15);
}
const cornerDistance = allocate(Uint8Array, cornerQuotient.representatives.length * twistCount).fill(255);
expandDistances(cornerDistance, cornerSteps, cornerQuotient.stabilizers, 0, 255);

const phaseTwoIndex = allocate(Uint8Array, 18).fill(255);
p2.forEach((m, j) => { phaseTwoIndex[m] = j; });
const canonicalMoves = Array.from({length: 7}, (_, last) =>
 Array.from(moveFace.keys()).filter(m => moveFace[m] !== last && !(last >= 3 && last < 6 && moveFace[m] === last - 3)));
const regularPhaseTwo = canonicalMoves.map(row => row.filter(m => phaseTwoIndex[m] < 10));
const preferredRoot = canonicalMoves[6].slice().sort((a, b) =>
 Number(phaseTwoIndex[a] < 10) - Number(phaseTwoIndex[b] < 10) || a - b);
const moveRows = allocate(Uint8Array, 8 * 20).fill(255);
const phaseTwoRows = allocate(Uint8Array, 7 * 20).fill(255);
canonicalMoves.concat([preferredRoot]).forEach((row, i) => moveRows.set(row, i * 20));
regularPhaseTwo.forEach((row, i) => phaseTwoRows.set(row, i * 20));
const axisMove = allocate(Uint8Array, 36);
for (let axis = 1; axis <= 2; axis++) for (let m = 0; m < 18; m++) {
 axisMove[(axis - 1) * 18 + m] = rotations[axis].faceMap[moveFace[m]] * 3 + m % 3;
}

// Each (cube, view, target) owns its cursor, path, and both search stacks.
// A pending frame resumes its child before consuming another edge.
const meta = {
 probes: 36, depth: 0, tailDepth: 4, tailActive: 8, done: 12, answer: 16,
 startCorner: 20, startEdgeA: 24, startEdgeB: 28, startSlice: 32,
};
const frames = {
 main: {start: 64, stride: 32, cursor: 0, pending: 4, row: 8, a: 12, b: 16, c: 20, corner: 24},
 tail: {start: 1088, stride: 24, cursor: 0, pending: 4, row: 8, corner: 12, edge: 16, slice: 20},
};
const pathOffset = 1472;
const stateWords = (pathOffset + 32 * 4) / 4;

// The reverse scan reads only depth-nine membership. Keep that frontier
// in a bitmap so its random lookups do not span the whole distance table.
// Store each phase-two state as two permutation coordinates and a slice.
// Breadth-first discovery supplies a shortest suffix, packed first move low.
const suffixDepth = 6;
const suffixIndexBits = 19;
const suffixHashShift = 32 - suffixIndexBits;
const suffixes = allocate(Uint32Array, 2 << suffixIndexBits);
const inverseMove = move => moveFace[move] * 3 + 2 - move % 3;
const cornerEdgeHash = -1640531527;
const sliceHash = 1597334677;
function suffixSlot(pair, slice) {
 return ((Math.imul(pair, cornerEdgeHash) + Math.imul(slice, sliceHash)) >>> suffixHashShift) * 2;
}
function makeSuffixes() {
 const {corner2, edge2, slice2} = permutationTables;
 const queue = new Uint32Array(146_635);
 let end = 0;
 function insert(pair, slice, depth, word) {
  let slot = suffixSlot(pair, slice);
  while (suffixes[slot]) {
   if (suffixes[slot] === pair && (suffixes[slot + 1] & 31) === slice) return;
   slot = (slot + 2) & (suffixes.length - 1);
  }
  suffixes[slot] = pair;
  suffixes[slot + 1] = (word << 8) | (depth << 5) | slice;
  if (end === queue.length) throw Error('Phase-two suffix table overflow');
  queue[end++] = slot;
 }
 const inverseIndex = p2.map(move => phaseTwoIndex[inverseMove(move)] + 1);
 insert(1, 0, 0, 0);
 for (let head = 0; head < end; head++) {
  const slot = queue[head], pair = suffixes[slot] - 1, packed = suffixes[slot + 1];
  const depth = (packed >>> 5) & 7;
  if (depth === suffixDepth) break;
  const cp = pair >>> 16, ep = pair & 65535, slice = packed & 31;
  for (let j = 0; j < p2.length; j++) {
   const nextPair = corner2[cp * 10 + j] * 65536 + edge2[ep * 10 + j] + 1;
   insert(nextPair, slice2[slice * 10 + j], depth + 1, ((packed >>> 8) << 4) | inverseIndex[j]);
  }
 }
 if (end !== queue.length) throw Error('Incomplete phase-two suffix table');
}
makeSuffixes();

const enumMoves=allocate(Uint8Array,18*40);
for(let m=0;m<18;m++){
 enumMoves.set(moves[m].cp,m*40);enumMoves.set(moves[m].co,m*40+8);
 enumMoves.set(moves[m].ep,m*40+16);enumMoves.set(moves[m].eo,m*40+28);
}
const enumOrbit=allocate(Uint32Array,edgeOrbit.length);enumOrbit.set(edgeOrbit);
const enumMask=allocate(Uint16Array,maskIndex.length);enumMask.set(maskIndex);
const enumInput=allocate(Uint8Array,40),enumWork=allocate(Uint8Array,6*32),enumOutput=allocate(Uint32Array,300000);
const afterTables = memoryEnd;
const depthNine = allocate(Uint8Array, Math.ceil(phaseDistance.length / 8));
const searchTables = {
 depthNine, suffixes, packedDistance, enumOrbit, enumMask, projection,
 phaseDistance, edgeStep, twistSym, coMove, cornerSym, cornerOrbit, cornerDistance,
 moveSym, compose, moveRows, phaseTwoRows, phaseTwoIndex, axisMove, ...permutationTables,
};
const expression = (op, ...terms) => '(' + [op, ...terms].join(' ') + ')';
const address = (base, byte) => expression('+', base, byte);
const times = (value, scale) => expression('*', value, scale);
const field = (name, base = 'current') => address(base, name);
const readWord = (base, offset) => typeof offset === 'number'
 ? expression('load', base, offset)
 : expression('load', field(offset, base));
const writeWord = (base, offset, value) => typeof offset === 'number'
 ? expression('store', base, value, offset)
 : expression('store', field(offset, base), value);
const getTable = (name, index) => {
 const size = searchTables[name].BYTES_PER_ELEMENT;
 const instruction = size === 1 ? 'load8' : size === 2 ? 'load16' : 'load';
 return expression(instruction, size === 1 ? index : times(index, size), searchTables[name].byteOffset);
};
const rowEntry = (table, row, width, move) => getTable(table, address(times(row, width), move));
const savePath = (level, value) => writeWord('state', address(pathOffset, times(level, 4)), value);
const loadPath = level => readWord('state', address(pathOffset, times(level, 4)));
const getMeta = name => readWord('state', meta[name]);
const setMeta = (name, value) => writeWord('state', meta[name], value);
const frameAddress = (layout, level) => address(address('state', layout.start), times(level, layout.stride));
const turnTwist = (symmetry, twist) => rowEntry('twistSym', symmetry, twistCount, twist);
const distance = index => expression('&', expression('>>>', getTable('packedDistance', expression('>>>', index, 1)), expression('<<', expression('&', index, 1), 2)), 15);
const depthIndex = packed => expression('>>>', packed, 4);
const symmetryOf = packed => expression('&', packed, 15);
const stateClass = packed => expression('>>>', packed, 16);
const stateTwist = packed => expression('&', depthIndex(packed), 4095);

function tailBounds(cp, ep, slice) {
 return [
  rowEntry('cornerSlice', cp, 24, slice),
  rowEntry('edgeSlice', ep, 24, slice),
  rowEntry('cornerEdge', cp, 70, getTable('combo', ep)),
  rowEntry('edgeCorner', ep, 70, getTable('combo', cp)),
 ];
}

function reverseScanSource() {
 return `
 (set row 0)
 (set index 0)
 (block finished (loop classes
  (when finished (>= row ${groupCount}))
  (set twist 0)
  (block nextRow (loop twists
   (when nextRow (>= twist ${twistCount}))
   (if (== ${getTable('phaseDistance', 'index')} 11)
    (set move 0)
    (block noNeighbor (loop neighbors
     (when noNeighbor (>= move 18))
     (set step ${rowEntry('edgeStep', 'row', 18, 'move')})
     (set nextTwist ${turnTwist(symmetryOf('step'), rowEntry('coMove', 'twist', 18, 'move'))})
     (set neighbor (+ (* ${stateClass('step')} ${twistCount}) nextTwist))
     (if (& (>>> ${getTable('depthNine', '(>>> neighbor 3)')} (& neighbor 7)) 1)
      (store8 index 10 ${phaseDistance.byteOffset})
      (br noNeighbor))
     (set move (+ move 1))
     (br neighbors))))
   (set twist (+ twist 1))
   (set index (+ index 1))
   (br twists)))
  (set row (+ row 1))
  (br classes)))
 0`;
}

function matchSuffixSource() {
 return `
 (if (! edgesLeft) (return 1))
 (set edgesLeft (- edgesLeft 1))
 (set pair (+ (+ (<< cp 16) ep) 1))
 (set slot (<< (>>> (+ (* pair ${cornerEdgeHash}) (* slice ${sliceHash})) ${suffixHashShift}) 1))
 (loop lookup
  (set key ${getTable('suffixes', 'slot')})
  (if (! key) (return 0))
  (if (== key pair)
   (set packed ${getTable('suffixes', '(+ slot 1)')})
   (if (== (& packed 31) slice)
    (set length (& (>>> packed 5) 7))
    (if (> length maxDepth) (return 0))
    (set level (+ phaseDepth tailLevel))
    (set packed (>>> packed 8))
    (block written (loop moves
     (when written (! packed))
     ${savePath('level', getTable('phaseTwoRows', `(+ ${6 * 20 - 1} (& packed 15))`))}
     (set level (+ level 1))
     (set packed (>>> packed 4))
     (br moves)))
    (set found (+ level 1))
    (return 1)))
  (set slot (& (+ slot 2) ${suffixes.length - 1}))
  (br lookup))
 0`;
}

function tailTraversalSource() {
 const tail = frames.tail;
 return `
 (set current ${frameAddress(tail, 'level')})
 (set next (+ current ${tail.stride}))
 (if (& suffixEnabled (== (- tailDepth level) ${suffixDepth}))
  (if (matchSuffix ${readWord('current', tail.corner)} ${readWord('current', tail.edge)}
   ${readWord('current', tail.slice)} ${suffixDepth} level)
   (return 1))
  ${writeWord('current', tail.cursor, 0)}
  ${writeWord('current', tail.pending, 0)}
  (return 0))
 (if (== level tailDepth)
  (if (! (| ${readWord('current', tail.corner)} (| ${readWord('current', tail.edge)} ${readWord('current', tail.slice)})))
   (set found (+ (+ phaseDepth tailDepth) 1))
   (return 1))
  (return 0))
 (if ${readWord('current', tail.pending)}
  (if (visitTail (+ level 1)) (return 1))
  ${writeWord('current', tail.pending, 0)})
 (set row (* ${readWord('current', tail.row)} 20))
 (set cpBase (* ${readWord('current', tail.corner)} 10))
 (set epBase (* ${readWord('current', tail.edge)} 10))
 (set sliceBase (* ${readWord('current', tail.slice)} 10))
 (set left (- (- tailDepth level) 1))
 (set allowance edgesLeft)
 (set cursor ${readWord('current', tail.cursor)})
 (block exhausted (loop moves
  (set move ${getTable('phaseTwoRows', '(+ row cursor)')})
  (when exhausted (== move 255))
  (if (! allowance)
   (set edgesLeft 0)
   ${writeWord('current', tail.cursor, 'cursor')}
   (return 1))
  (set allowance (- allowance 1))
  (set cursor (+ cursor 1))
  (set j ${getTable('phaseTwoIndex', 'move')})
  (set cp ${getTable('corner2', '(+ cpBase j)')})
  (set ep ${getTable('edge2', '(+ epBase j)')})
  (set slice ${getTable('slice2', '(+ sliceBase j)')})
  ${tailBounds('cp', 'ep', 'slice').map(bound => `(when moves (> ${bound} left))`).join('\n  ')}
  ${savePath('(+ phaseDepth level)', 'move')}
  ${writeWord('next', tail.row, '(/ move 3)')}
  ${writeWord('next', tail.corner, 'cp')}
  ${writeWord('next', tail.edge, 'ep')}
  ${writeWord('next', tail.slice, 'slice')}
  ${writeWord('next', tail.cursor, 0)}
  ${writeWord('next', tail.pending, 0)}
  ${writeWord('current', tail.pending, 1)}
  ${writeWord('current', tail.cursor, 'cursor')}
  (set edgesLeft allowance)
  (if (visitTail (+ level 1)) (return 1))
  (set allowance edgesLeft)
  ${writeWord('current', tail.pending, 0)}
  (br moves)))
 (set edgesLeft allowance)
 ${writeWord('current', tail.cursor, 0)}
 0`;
}

function enterTailSource() {
 const tail = frames.tail;
 return `
 (if (! ${getMeta('tailActive')})
  ${setMeta('probes', `(+ ${getMeta('probes')} 1)`)}
  (set cp ${getMeta('startCorner')})
  (set a ${getMeta('startEdgeA')})
  (set b ${getMeta('startEdgeB')})
  (set slice ${getMeta('startSlice')})
  (set row 6)
  (set i 0)
  (block prefixDone (loop prefix
   (when prefixDone (>= i phaseDepth))
   (set move ${loadPath('i')})
   (set cp ${rowEntry('cornerMove', 'cp', 18, 'move')})
   (set a ${rowEntry('groupMove', 'a', 18, 'move')})
   (set b ${rowEntry('groupMove', 'b', 18, 'move')})
   (set slice ${rowEntry('groupMove', 'slice', 18, 'move')})
   (set row (/ move 3))
   (set i (+ i 1))
   (br prefix)))
  (set slice (% slice 24))
  (set ep ${rowEntry('merge', 'a', 1680, 'b')})
  (set tailDepth 0)
  ${tailBounds('cp', 'ep', 'slice').map(bound => `(set lower ${bound}) (if (> lower tailDepth) (set tailDepth lower))`).join('\n  ')}
  (set current ${frameAddress(tail, 0)})
  ${writeWord('current', tail.row, 'row')}
  ${writeWord('current', tail.corner, 'cp')}
  ${writeWord('current', tail.edge, 'ep')}
  ${writeWord('current', tail.slice, 'slice')}
  ${writeWord('current', tail.cursor, 0)}
  ${writeWord('current', tail.pending, 0)}
  ${setMeta('tailActive', 1)})
 (set maxDepth (- target phaseDepth))
 (if (> maxDepth 12) (set maxDepth 12))
 (if (& suffixEnabled (& (<= tailDepth ${suffixDepth}) (<= tailDepth maxDepth)))
  (set lookupDepth maxDepth)
  (if (> lookupDepth ${suffixDepth}) (set lookupDepth ${suffixDepth}))
  (set current ${frameAddress(tail, 0)})
  (if (matchSuffix ${readWord('current', tail.corner)} ${readWord('current', tail.edge)}
   ${readWord('current', tail.slice)} lookupDepth 0)
   (return 1))
  ${writeWord('current', tail.cursor, 0)}
  ${writeWord('current', tail.pending, 0)}
  (set tailDepth ${suffixDepth + 1}))
 (block exhausted (loop lengths
  (when exhausted (> tailDepth maxDepth))
  (if (visitTail 0) (return 1))
  (set tailDepth (+ tailDepth 1))
  (br lengths)))
 ${setMeta('tailActive', 0)}
 0`;
}

function orientTraversalSource() {
 const main = frames.main;
 const split = ['a', 'b', 'c'].map(axis => `
 (set ${axis} ${readWord('current', main[axis])})
 (set ${axis}Class (* ${stateClass(axis)} 18))
 (set ${axis}Twist (* ${stateTwist(axis)} 18))
 (set ${axis}Sym ${symmetryOf(axis)})`).join('');
 const follow = (axis, m) => `
  (set turn ${rowEntry('moveSym', axis + 'Sym', 18, m)})
  (set step ${getTable('edgeStep', `(+ ${axis}Class turn)`)})
  ${axis === 'a' ? `(when moves (> ${stateTwist('step')} left))` : ''}
  (set nextBase ${stateClass('step')})
  (set nextSym ${symmetryOf('step')})
  (set twist ${turnTwist('nextSym', getTable('coMove', `(+ ${axis}Twist turn)`))})
  (set index (+ (* nextBase ${twistCount}) twist))
  ${axis === 'a' ? `(when moves (> ${distance('index')} left))
  (when moves (& (== index ${phaseRoot}) (& (> left 0) (< left 5))))
  (set cp ${rowEntry('cornerSym', 'nextSym', permCount, getTable('cornerMove', '(+ cpBase turn)'))})
  (if (< remain 12)
   (set orbit ${getTable('cornerOrbit', 'cp')})
   (set cornerIndex (+ ${depthIndex('orbit')} ${turnTwist(symmetryOf('orbit'), 'twist')}))
   (when moves (> ${getTable('cornerDistance', 'cornerIndex')} remain)))`
   : `(if (< remain 11) (when moves (> ${distance('index')} remain)))`}
  (set ${axis} (| (| (<< nextBase 16) (<< twist 4)) ${rowEntry('compose', 'nextSym', 16, axis + 'Sym')}))`;
 return `
 (set current ${frameAddress(main, 'level')})
 (set next (+ current ${main.stride}))
 (if (== level phaseDepth)
  (if (!= ${depthIndex(readWord('current', main.a))} ${phaseRootClass * 4096}) (return 0))
  (if level
   (if (< ${getTable('phaseTwoIndex', loadPath('(- level 1)'))} 10) (return 0)))
  (return (enterTail)))
 (if ${readWord('current', main.pending)}
  (if (visitOrientation (+ level 1)) (return 1))
  ${writeWord('current', main.pending, 0)})
 (set row ${readWord('current', main.row)})
 (if (& (! level) (>= target 18)) (set row 7))
 (set row (* row 20))
 (set left (- (- phaseDepth level) 1))
 (set remain (- (- target level) 1))
 ${split}
 (set cpBase (* ${readWord('current', main.corner)} 18))
 (set allowance edgesLeft)
 (set cursor ${readWord('current', main.cursor)})
 (block exhausted (loop moves
  (set move ${getTable('moveRows', '(+ row cursor)')})
  (when exhausted (== move 255))
  (if (! allowance)
   (set edgesLeft 0)
   ${writeWord('current', main.cursor, 'cursor')}
   (return 1))
  (set allowance (- allowance 1))
  (set cursor (+ cursor 1))
  ${follow('a', 'move')}
  ${follow('b', getTable('axisMove', 'move'))}
  ${follow('c', getTable('axisMove', '(+ 18 move)'))}
  ${savePath('level', 'move')}
  ${writeWord('next', main.row, '(/ move 3)')}
  ${writeWord('next', main.a, 'a')}
  ${writeWord('next', main.b, 'b')}
  ${writeWord('next', main.c, 'c')}
  ${writeWord('next', main.corner, 'cp')}
  ${writeWord('next', main.cursor, 0)}
  ${writeWord('next', main.pending, 0)}
  ${writeWord('current', main.pending, 1)}
  ${writeWord('current', main.cursor, 'cursor')}
  (set edgesLeft allowance)
  (if (visitOrientation (+ level 1)) (return 1))
  (set allowance edgesLeft)
  ${writeWord('current', main.pending, 0)}
  (br moves)))
 (set edgesLeft allowance)
 ${writeWord('current', main.cursor, 0)}
 0`;
}

const kernelSource = [
{
 name:'enumerateLeft', exposed:true, args:['depth','last','word','cube','work','out'],
 locals:'parent child cursor move turn i p flip slice orbit twist lower n count code'.split(' '),
 source:`
 (if (== depth 5) (return 0))
 (set n (+ depth 1))
 (set parent (+ work (* depth 32)))
 (set child (+ parent 32))
 (set cursor 0)
 (block finished (loop choices
  (set move ${getTable('moveRows','(+ (* last 20) cursor)')})
  (when finished (== move 255))
  (set turn (+ ${enumMoves.byteOffset} (* move 40)))
  (set i 0)
  (block cornersDone (loop corners
   (when cornersDone (== i 8))
   (set p (load8 (+ turn i)))
   (store8 (+ child i) (% (+ (load8 (+ parent p)) (load8 (+ turn i) 8)) 3))
   (set i (+ i 1)) (br corners)))
  (set i 0)
  (block edgesDone (loop edges
   (when edgesDone (== i 12))
   (set p (load8 (+ turn i) 16))
   (store8 (+ child i) (^ (load8 (+ parent p) 8) (load8 (+ turn i) 28)) 8)
   (store8 (+ child i) (load8 (+ parent p) 20) 20)
   (set i (+ i 1)) (br edges)))
  (set code (| (<< word 5) (+ move 1)))
  (if (== ${getTable('phaseTwoIndex','move')} 255)
   (set flip 0) (set slice 0) (set i 0)
   (block coordinatesDone (loop coordinates
    (when coordinatesDone (== i 12))
    (set p (load8 (+ cube i) 16))
    (if (< i 11) (set flip (+ (* flip 2) (^ (load8 (+ child p) 8) (load8 (+ cube i) 28)))))
    (if (>= (load8 (+ child p) 20) 8) (set slice (| slice (<< 1 i))))
    (set i (+ i 1)) (br coordinates)))
   (set orbit ${getTable('enumOrbit',`(+ (* flip 495) ${getTable('enumMask','slice')})`)})
   (set lower ${getTable('projection','(>>> orbit 4)')})
   (set p 10) (if (== n 3) (set p 11))
   (if (<= (+ lower n) p)
    (set twist 0) (set i 0)
    (block twistDone (loop twists
     (when twistDone (== i 7))
     (set twist (+ (* twist 3) (% (+ (load8 (+ child (load8 (+ cube i)))) (load8 (+ cube i) 8)) 3)))
     (set i (+ i 1)) (br twists)))
    (set twist ${turnTwist('(& orbit 15)','twist')})
    (set lower ${distance(`(+ (* (>>> orbit 4) ${twistCount}) twist)`)})
    (if (<= (+ lower n) p)
     (set count (load out))
     (store (+ out (* (+ count 1) 4)) (| code (| (<< n 25) (<< lower 28))))
     (store out (+ count 1)))))
  (set i (enumerateLeft n (/ move 3) code cube work out))
  (set cursor (+ cursor 1))
  (br choices)))
 0`,
},

 {
  name: 'reverseScan', exposed: true, args: [],
  locals: 'row index twist move step nextTwist neighbor'.split(' '), source: reverseScanSource(),
 },
 {
  name: 'matchSuffix', args: ['cp', 'ep', 'slice', 'maxDepth', 'tailLevel'],
  locals: 'pair slot key packed length level'.split(' '), source: matchSuffixSource(),
 },
 {
  name: 'visitTail', args: ['level'],
  locals: 'current next row cpBase epBase sliceBase left cursor move j cp ep slice allowance'.split(' '),
  source: tailTraversalSource(),
 },
 {
  name: 'enterTail', args: [],
  locals: 'cp a b slice row i move ep lower current maxDepth lookupDepth'.split(' '), source: enterTailSource(),
 },
 {
  name: 'visitOrientation', args: ['level'],
  locals: ('current next row left remain a b c index aClass aTwist aSym bClass bTwist bSym cClass cTwist cSym'
   + ' cpBase cursor move turn step nextBase nextSym twist cp orbit cornerIndex allowance').split(' '),
  source: orientTraversalSource(),
 },
 {
  name: 'run', exposed: true, args: ['pointer', 'limit', 'bound', 'lookup', 'maxPhase'], locals: [],
  source: `
  (set state pointer)
  (set target bound)
  (set edgesLeft limit)
  (set found 0)
  (set suffixEnabled lookup)
  (set phaseDepth ${getMeta('depth')})
  (set tailDepth ${getMeta('tailDepth')})
  (block finished (loop lengths
   (when finished (> phaseDepth target))
   (when finished (> phaseDepth maxPhase))
   (when finished (visitOrientation 0))
   (set phaseDepth (+ phaseDepth 1))
   (br lengths)))
  ${setMeta('depth', 'phaseDepth')}
  ${setMeta('tailDepth', 'tailDepth')}
  ${setMeta('answer', 'found')}
  (if (| found (| (> phaseDepth target) (> phaseDepth maxPhase))) ${setMeta('done', 1)})
  (- limit edgesLeft)`,
 },
];

const moduleBytes = compileKernel(
 ['state', 'target', 'edgesLeft', 'found', 'phaseDepth', 'tailDepth', 'suffixEnabled'],
 kernelSource,
);
const kernel = new WebAssembly.Instance(new WebAssembly.Module(moduleBytes), {env: {memory}}).exports;
for (let bit = 0, i = 0; bit < depthNine.length; bit++, i += 8) {
 depthNine[bit] = (phaseDistance[i] === 9)
  | ((phaseDistance[i + 1] === 9) << 1) | ((phaseDistance[i + 2] === 9) << 2)
  | ((phaseDistance[i + 3] === 9) << 3) | ((phaseDistance[i + 4] === 9) << 4)
  | ((phaseDistance[i + 5] === 9) << 5) | ((phaseDistance[i + 6] === 9) << 6)
  | ((phaseDistance[i + 7] === 9) << 7);
}
const reverseStarted = performance.now();
kernel.reverseScan();
const packStarted = performance.now();
for (let i = 0; i < packedDistance.length; i++) {
 packedDistance[i] = phaseDistance[i * 2] | ((phaseDistance[i * 2 + 1] ?? 0) << 4);
}
console.error(JSON.stringify({stage: 'tables', seconds: (performance.now() - startup) / 1000,
 reverseSeconds: (packStarted - reverseStarted) / 1000, packingSeconds: (performance.now() - packStarted) / 1000,
 memoryEnd, packedBytes: packedDistance.length}));
memoryEnd = afterTables;

function makeViews(cube) {
 const result = [];
 for (const inverted of [false, true]) {
  const original = facelets(inverted ? inverse(cube) : cube);
  const axes = rotations.map(rotation => {
   const moved = new Array(54);
   for (let i = 0; i < moved.length; i++) {
    moved[rotation.dest[i]] = faces[rotation.faceMap[faces.indexOf(original[i])]];
   }
   return parse(moved.join(''));
  });
  const coordinates = axes.map(state => {
   const raw = orient(state.eo, 2, 11) * 495 + ((edgeGroup(state.ep, 2) / 24) | 0);
   const orbit = edgeOrbit[raw];
   const symmetry = orbit & 15;
   const ct = twistSym[symmetry * twistCount + orient(state.co, 3, 7)];
   return ((orbit >>> 4) << 16) | (ct << 4) | symmetry;
  });
  for (let axis = 0; axis < 3; axis++) {
   result.push({
    cube: axes[axis], inverted, rotation: rotations[axis],
    coords: [coordinates[axis], coordinates[(axis + 1) % 3], coordinates[(axis + 2) % 3]],
   });
  }
 }
 return result;
}

function mapAnswer(path, view) {
 const fullPath = view.premoves ? path.concat(view.premoves) : path;
 const mapped = fullPath.map(m => view.rotation.faceMap.indexOf(moveFace[m]) * 3 + m % 3);
 return reduce(view.inverted ? mapped.reverse().map(inverseMove) : mapped);
}

function phaseTwoBound(cp, ep, slice) {
 const {cornerSlice, edgeSlice, cornerEdge, edgeCorner, combo} = permutationTables;
 return Math.max(cornerSlice[cp * 24 + slice], edgeSlice[ep * 24 + slice],
  cornerEdge[cp * 70 + combo[ep]], edgeCorner[ep * 70 + combo[cp]]);
}

// A live axis state packs its class, twist, and symmetry into sixteen, twelve, and four bits.
function phaseIndex(state) {
 return (state >>> 16) * twistCount + ((state >>> 4) & 4095);
}

function advanceAxis(state, move) {
 const symmetry = state & 15, twist = (state >>> 4) & 4095;
 const conjugate = moveSym[symmetry * 18 + move];
 const step = edgeStep[(state >>> 16) * 18 + conjugate];
 const nextTwist = twistSym[(step & 15) * twistCount + coMove[twist * 18 + conjugate]];
 return ((step & 0xffff0000) | (nextTwist << 4)) | compose[(step & 15) * 16 + symmetry];
}

function initialSearch(view, target, limit) {
 const path = new Uint8Array(32);
 const {corner2, edge2, slice2} = permutationTables;
 let remaining = limit, best = null;
 function visitTail(cp, ep, slice, left, last, level) {
  if (!remaining) return false;
  remaining--;
  if (!left) return (cp | ep | slice) === 0;
  for (const move of regularPhaseTwo[last]) {
   const j = phaseTwoIndex[move];
   const c = corner2[cp * 10 + j], e = edge2[ep * 10 + j], s = slice2[slice * 10 + j];
   if (phaseTwoBound(c, e, s) >= left) continue;
   path[level] = move;
   if (visitTail(c, e, s, left - 1, moveFace[move], level + 1)) return true;
   if (!remaining) break;
  }
  return false;
 }
 function enterTail(level, last) {
  let state = view.cube;
  for (let i = 0; i < level; i++) state = multiply(state, moves[path[i]]);
  const cp = rank(state.cp), ep = rank(state.ep.slice(0, 8)), slice = rank(state.ep.slice(8));
  const max = Math.min(12, target - level);
  for (let d = phaseTwoBound(cp, ep, slice); d <= max && remaining; d++) {
   if (visitTail(cp, ep, slice, d, last, level)) {
    best = Array.from(path.subarray(0, level + d));
    return;
   }
  }
 }
 function visit(a, b, c, left, last, level) {
  if (!remaining) return;
  remaining--;
  if (!left) {
   if (phaseIndex(a) === phaseRoot && (!level || phaseTwoIndex[path[level - 1]] === 255)) enterTail(level, last);
   return;
  }
  const rest = target - level - 1;
  for (const move of canonicalMoves[last]) {
   const nextA = advanceAxis(a, move), ix = phaseIndex(nextA);
   if (phaseBound(ix) >= left || (ix === phaseRoot && left > 1 && left <= 5)) continue;
   const nextB = advanceAxis(b, axisMove[move]);
   if (rest < 10 && phaseBound(phaseIndex(nextB)) > rest) continue;
   const nextC = advanceAxis(c, axisMove[18 + move]);
   if (rest < 10 && phaseBound(phaseIndex(nextC)) > rest) continue;
   path[level] = move;
   visit(nextA, nextB, nextC, left - 1, moveFace[move], level + 1);
   if (best || !remaining) return;
  }
 }
 const [a, b, c] = view.coords;
 for (let d = phaseBound(phaseIndex(a)); d <= Math.min(20, target) && remaining && !best; d++) {
  visit(a, b, c, d, 6, 0);
 }
 return best;
}

class SearchSession {
 constructor(view) {
  const state = this.state = allocate(Int32Array, stateWords).fill(0);
  const [a, b, c] = view.coords;
  const cp = rank(view.cube.cp);
  state[meta.depth / 4] = phaseBound(phaseIndex(a));
  state[meta.startCorner / 4] = cp;
  state[meta.startEdgeA / 4] = edgeGroup(view.cube.ep, 0);
  state[meta.startEdgeB / 4] = edgeGroup(view.cube.ep, 1);
  state[meta.startSlice / 4] = edgeGroup(view.cube.ep, 2);
  const root = frames.main;
  state[(root.start + root.row) / 4] = 6;
  state[(root.start + root.a) / 4] = a;
  state[(root.start + root.b) / 4] = b;
  state[(root.start + root.c) / 4] = c;
  state[(root.start + root.corner) / 4] = cornerSym[(a & 15) * permCount + cp];
 }
 get done() {
  return this.state[meta.done / 4] !== 0;
 }
 run(cap, target, useSuffix, maxPhase=target) {
  if (this.done) return {spent: 0, path: null};
  const count = kernel.run(this.state.byteOffset, cap, target, Number(useSuffix), maxPhase);
  const length = this.state[meta.answer / 4];
  const start = pathOffset / 4;
  return {spent: count, path: length ? Array.from(this.state.subarray(start, start + length - 1)) : null};
 }
}

function verifyAnswer(cube, path) {
 let state = cube;
 for (const move of path) state = multiply(state, moves[move]);
 if (facelets(state) !== solved) throw Error('Solution failed replay');
}

function keep(job, view, path) {
 if (!path) return;
 const mapped = mapAnswer(path, view);
 verifyAnswer(job.cube, mapped);
 if (!job.best || mapped.length < job.best.length) job.best = mapped;
}

function initialize(job) {
 for (const view of job.views) {
  const target = job.best ? Math.min(20, job.best.length - 1) : 20;
  keep(job, view, initialSearch(view, target, 20_000));
 }
 for (const view of job.views) {
  if (job.best) break;
  keep(job, view, initialSearch(view, 24, 1_000_000));
 }
 if (!job.best) throw Error('No initial solution for ' + job.id);
}

// Prioritize long answers while preserving the frontier of each target search.
const edgeBudget = 430000000;
const sandwichBudget=12000000,allotScale=0.425;
const finisherBudget = 112_000_000;
// Enumerate canonical premove words in product order. The word P is kept
// as the answer suffix because P*C*answer=I implies C*answer*P=I.
function enumeratePremoves(view) {
 enumInput.set(view.cube.cp,0);enumInput.set(view.cube.co,8);
 enumInput.set(view.cube.ep,16);enumInput.set(view.cube.eo,28);
 enumWork.fill(0);for(let i=0;i<12;i++)enumWork[20+i]=i;
 enumOutput[0]=0;
 kernel.enumerateLeft(0,6,0,enumInput.byteOffset,enumWork.byteOffset,enumOutput.byteOffset);
 const kept=[1,0,0,0,0,0],views=[{view,lower:phaseBound(phaseIndex(view.coords[0])),suffix:0}];
 for(let i=1;i<=enumOutput[0];i++){
  const packed=enumOutput[i],n=(packed>>>25)&7,lower=packed>>>28;
  let code=packed&0x1ffffff;
  const word=Array(n);
  for(let j=n-1;j>=0;j--){word[j]=(code&31)-1;code>>>=5;}
  kept[n]++;
  views.push({view:{...view,premoves:word,baseCube:view.cube,cube:null,coords:null},lower,suffix:n});
 }
 return {views,counts:{visited:[0,18,243,3240,43254,577368],outside:[0,8,108,1440,19224,256608],kept,
  filtered:277388-enumOutput[0]}};
}
function materializeView(view){
 if(view.cube)return;
 let product=parse(solved);
 for(const m of view.premoves)product=multiply(product,moves[m]);
 view.cube=multiply(product,view.baseCube);
 view.coords=makeViews(view.cube)[0].coords;
}

function sandwich(jobs) {
 const started=performance.now();
 let left=sandwichBudget;
 const allowances=[2500000,475000,135000,40000,20000,12000].map(x=>Math.floor(x*allotScale));
 const summary=[];
 for (const job of jobs.slice().sort((a,b)=>b.best.length-a.best.length||a.index-b.index)) {
  const axisBounds=job.views.map(view=>phaseBound(phaseIndex(view.coords[0])));
  const cubeLower=Math.max(...axisBounds);
  if(cubeLower>job.best.length-1){
   console.error(JSON.stringify({stage:'skip',id:job.id,cubeLower,best:job.best.length}));
   continue;
  }
  if (job.best.length<=15 || !left) continue;
  const jobStarted=performance.now();
  const before=job.best.length, mark=memoryEnd, tasks=[], counts=[];
  for (let vi=0;vi<job.views.length;vi++) {
   const enumeration=enumeratePremoves(job.views[vi]);
   counts.push(enumeration.counts);
   for (const candidate of enumeration.views) {
    const {lower,suffix}=candidate, ceiling=suffix===3?11:10;
    for(let d=lower; d+suffix<=ceiling; d++) {
     tasks.push({...candidate,depth:d,weight:3*lower+8*(d-lower)+7*suffix,vi,order:tasks.length});
    }
   }
  }
  tasks.sort((a,b)=>a.weight-b.weight||a.order-b.order);
  const enumerated=performance.now();
  let spent=0, ran=0, probes=0, skipped=0;
  const perCube=Math.min(left,Math.floor(sandwichBudget/jobs.filter(j=>j.best.length>15).length));
  for (const task of tasks) {
   if (spent>=perCube || !left || job.best.length<=15) break;
   const target=job.best.length-task.suffix-1;
   if (task.lower>target || task.depth>target) {skipped++;continue;}
   materializeView(task.view);
   const search=new SearchSession(task.view);
   search.state[meta.depth/4]=task.depth;
   const cap=Math.min(left,perCube-spent,allowances[task.suffix]);
   const hit=search.run(cap,target,true,task.depth);
   spent+=hit.spent;left-=hit.spent;ran++;
   probes+=search.state[meta.probes/4];
   keep(job,task.view,hit.path);
   // Tasks are independent, so their native stack storage is reusable.
   memoryEnd=mark;
  }
  memoryEnd=mark;
  summary.push({id:job.id,before,axisBounds,cubeLower,after:job.best.length,counts,tasks:tasks.length,ran,skipped,spent,probes,
   enumerationSeconds:(enumerated-jobStarted)/1000});
 }
 console.error(JSON.stringify({stage:'sandwich',budget:sandwichBudget,used:sandwichBudget-left,
  seconds:(performance.now()-started)/1000,summary}));
}

function improve(jobs) {
 let left = edgeBudget;
 function probe(job, index, target, cap, useSuffix = false) {
  const key = index * 32 + target;
  const view = job.views[index];
  let search = job.sessions.get(key);
  if (!search) {
   search = new SearchSession(view);
   job.sessions.set(key, search);
  }
  if (search.done) return false;
  const {spent, path} = search.run(Math.min(cap, left), target, useSuffix);
  left -= spent;
  job.spent += spent;
  keep(job, view, path);
  return true;
 }
 for (let round = 0; left; round++) {
  const slice = 2_000_000 * 2 ** Math.min(round, 2);
  const order = jobs.slice().sort((a, b) => b.best.length - a.best.length || a.spent - b.spent || a.index - b.index);
  const floor = order[0].best.length > 17 ? 17 : 14;
  let ran = false;
  for (const job of order) {
   if (job.best.length <= floor || !left) continue;
   const before = job.best.length;
   // On alternating rounds, give a 19-move result a full slice at the
   // generator's maximum scramble length before resuming tighter probes.
   const deficits = job.best.length === 19 && round % 2 === 1 ? [1] : [2, 1];
   for (const deficit of deficits) {
    const target = job.best.length - deficit;
    for (let view = 0; view < job.views.length && left && job.best.length > floor && job.best.length > target; view++) {
     if (probe(job, view, target, deficit === 2 ? slice / 4 : slice)) ran = true;
    }
    if (deficit === 2 && left && !job.aspired && job.best.length === before && before >= 20) {
     job.aspired = true;
     if (probe(job, 0, 15, 4_000_000)) ran = true;
    }
   }
  }
  if (!ran) break;
 }

 sandwich(jobs);

 // Give answers above the scramble length a fixed additional search.
 // Reuse the 18-move frontiers and close short phase-two tails by lookup.
 left = finisherBudget;
 for (let round = 0; left; round++) {
  const slice = 2_000_000 * 2 ** Math.min(round, 2);
  const order = jobs.filter(job => job.best.length > 18)
   .sort((a, b) => b.best.length - a.best.length || a.spent - b.spent || a.index - b.index);
  let ran = false;
  for (const job of order) {
   for (let view = 0; view < job.views.length && left && job.best.length > 18; view++) {
    if (probe(job, view, 18, slice, true)) ran = true;
   }
  }
  if (!ran) break;
 }
}

const inputDir = '/input';
const outputDir = '/output';
const jobs = readdirSync(inputDir).sort().map((id, index) => {
 const cube = parse(readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim());
 return {id, index, cube, views: makeViews(cube), best: null, sessions: new Map(), spent: 0, aspired: false};
});
for (const job of jobs) initialize(job);
if (jobs.length) improve(jobs);
for (const {id, cube, best} of jobs) {
 verifyAnswer(cube, best);
 const answer = best.map(m => faces[moveFace[m]] + ['', '2', "'"][m % 3]).join(' ') + '\n';
 mkdirSync(join(outputDir, id), {recursive: true});
 chmodSync(join(outputDir, id), 0o755);
 writeFileSync(join(outputDir, id, 'solution.txt'), answer);
 chmodSync(join(outputDir, id, 'solution.txt'), 0o644);
}
