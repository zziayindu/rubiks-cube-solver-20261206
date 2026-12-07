// A Rubik's Cube solver for make.fun's rubiks-cube-solver-01-run-20261206.
// Written from scratch in this session: a cubie model, Kociemba's two-phase
// search over orientation / permutation coordinates, pruning tables built by
// breadth-first search, and an iterative-deepening search whose only budget
// is a count of visited nodes - never the wall clock - so repeated runs
// write identical bytes.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ moves
// Faces U R F D L B; a move is face * 3 + power (0 quarter, 1 half, 2 counter).
// A face turn is stored as: the cubie now at position i came from position
// cp[i] / ep[i], and its orientation grew by co[i] / eo[i].
// Corners URF UFL ULB UBR DFR DLF DBL DRB; edges UR UF UL UB DR DF DL DB FR FL BL BR.
const CP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];
const FACES = 'URFDLB';
const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ------------------------------------------------------------------ cubies
interface Cubie { cp: number[]; co: number[]; ep: number[]; eo: number[]; }
function freshCube(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}
function applyFace(c: Cubie, f: number): void {
  const cp = CP[f], co = CO[f], ep = EP[f], eo = EO[f];
  const ocp = c.cp, oco = c.co, oep = c.ep, oeo = c.eo;
  const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
  for (let i = 0; i < 8; i++) { const s = cp[i]; ncp[i] = ocp[s]; nco[i] = (oco[s] + co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const s = ep[i]; nep[i] = oep[s]; neo[i] = (oeo[s] + eo[i]) % 2; }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
}
function applyMove(c: Cubie, m: number): void {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) applyFace(c, f);
}

// ------------------------------------------------------------------ facelets
// Kociemba's 54-letter string: faces U R F D L B, nine facelets each, read
// row by row as the face is seen from outside. Corner / edge facelet triples
// below follow the net in the kit's cube description.
const CORNER_FACELETS = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const CORNER_COLORS = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_FACELETS = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const EDGE_COLORS = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function parseFacelets(s: string): Cubie | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  if (s[4] !== 'U' || s[13] !== 'R' || s[22] !== 'F' || s[31] !== 'D' || s[40] !== 'L' || s[49] !== 'B') return null;
  const c = freshCube();
  for (let i = 0; i < 8; i++) {
    const f = CORNER_FACELETS[i];
    let ori = 0;
    while (ori < 3 && s[f[ori]] !== 'U' && s[f[ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const j = CORNER_COLORS.indexOf(s[f[ori]] + s[f[(ori + 1) % 3]] + s[f[(ori + 2) % 3]]);
    if (j < 0) return null;
    c.cp[i] = j;
    c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const f = EDGE_FACELETS[i];
    const a = s[f[0]], b = s[f[1]];
    let j = EDGE_COLORS.indexOf(a + b);
    let o = 0;
    if (j < 0) { j = EDGE_COLORS.indexOf(b + a); o = 1; }
    if (j < 0) return null;
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}
function cornerParity(cp: number[]): number {
  let s = 0;
  for (let i = 0; i < 8; i++) for (let j = i + 1; j < 8; j++) if (cp[i] > cp[j]) s++;
  return s % 2;
}

// ------------------------------------------------------------------ coordinates
// twist: base-3 corner orientations (co[7] is forced by the mod-3 sum).
// flip: base-2 edge orientations (eo[11] forced by the mod-2 sum).
// A permutation coordinate ranks a subset of cubies by (a) which positions
// they occupy, colex-ranked, times k!, plus (b) their order there, Lehmer-coded.
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function cnk(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}
function twistOf(co: number[]): number {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + co[i];
  return v;
}
function twistSet(co: number[], v: number): void {
  let parity = 0;
  for (let i = 6; i >= 0; i--) { co[i] = v % 3; parity += co[i]; v = (v / 3) | 0; }
  co[7] = (3 - (parity % 3)) % 3;
}
function flipOf(eo: number[]): number {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + eo[i];
  return v;
}
function flipSet(eo: number[], v: number): void {
  let parity = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = v % 2; parity += eo[i]; v = (v / 2) | 0; }
  eo[11] = (2 - (parity % 2)) % 2;
}
function permIndex(arr: number[], lo: number, hi: number, nPos: number): number {
  const k = hi - lo + 1;
  let a = 0;
  const seq: number[] = [];
  let x = 0;
  for (let j = 0; j < nPos; j++) {
    const v = arr[j];
    if (v >= lo && v <= hi) { a += cnk(j, x + 1); seq.push(v); x++; }
  }
  const rem: number[] = [];
  for (let v = lo; v <= hi; v++) rem.push(v);
  let b = 0;
  for (let i = 0; i < k; i++) {
    let r = 0;
    while (rem[r] !== seq[i]) r++;
    b = b * (k - i) + r;
    rem.splice(r, 1);
  }
  return a * FACT[k] + b;
}
function permUnrankInto(arr: number[], lo: number, hi: number, nPos: number, index: number): void {
  const k = hi - lo + 1;
  let a = (index / FACT[k]) | 0;
  let b = index % FACT[k];
  const pos: number[] = new Array(k);
  let prev = nPos;
  for (let i = k - 1; i >= 0; i--) {
    let p = prev - 1;
    while (cnk(p, i + 1) > a) p--;
    pos[i] = p;
    a -= cnk(p, i + 1);
    prev = p;
  }
  const rem: number[] = [];
  for (let v = lo; v <= hi; v++) rem.push(v);
  for (let i = 0; i < k; i++) {
    const f = FACT[k - 1 - i];
    const d = (b / f) | 0;
    b %= f;
    arr[pos[i]] = rem[d];
    rem.splice(d, 1);
  }
}
// Coordinate setters for move-table building: each resets the whole cube,
// then places the one coordinate's cubies (other slots -1 for permutation
// coordinates, identity elsewhere, orientations zero).
function setTwistCube(c: Cubie, i: number): void {
  c.cp = [0, 1, 2, 3, 4, 5, 6, 7];
  c.co = [0, 0, 0, 0, 0, 0, 0, 0]; twistSet(c.co, i);
  c.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  c.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
}
function setFlipCube(c: Cubie, i: number): void {
  c.cp = [0, 1, 2, 3, 4, 5, 6, 7];
  c.co = [0, 0, 0, 0, 0, 0, 0, 0];
  c.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  c.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; flipSet(c.eo, i);
}
function setPermCube(c: Cubie, lo: number, hi: number, nPos: number, i: number, onCorners: boolean): void {
  c.cp = [0, 1, 2, 3, 4, 5, 6, 7];
  c.co = [0, 0, 0, 0, 0, 0, 0, 0];
  c.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  c.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  if (onCorners) { c.cp = [-1, -1, -1, -1, -1, -1, -1, -1]; permUnrankInto(c.cp, lo, hi, nPos, i); }
  else { c.ep = [-1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1]; permUnrankInto(c.ep, lo, hi, nPos, i); }
}
// URtoDF, the phase-2 edge coordinate: the six edges UR..DF among the eight
// non-slice positions (the slice edges sit in place). Only meaningful inside
// the subgroup, where the six edges never leave those eight positions.
function urtoDFOf(ep: number[]): number { return permIndex(ep, 0, 5, 8); }
function setURtoDFCube(c: Cubie, i: number): void {
  c.cp = [0, 1, 2, 3, 4, 5, 6, 7];
  c.co = [0, 0, 0, 0, 0, 0, 0, 0];
  c.ep = [-1, -1, -1, -1, -1, -1, -1, -1, 8, 9, 10, 11];
  c.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  permUnrankInto(c.ep, 0, 5, 8, i);
  let fill = 6;
  for (let p = 0; p < 8; p++) if (c.ep[p] === -1) c.ep[p] = fill++;
}

// ------------------------------------------------------------------ tables
// Sizes: twist 2187, flip 2048, FRtoBR 11880 (slice 495 x perm 24),
// URFtoDLF 20160, URtoDF 20160, URtoUL 1320, UBtoDF 1320.
const N_TWIST = 2187, N_FLIP = 2048, N_FRTOBR = 11880;
const N_URFTODLF = 20160, N_URTODF = 20160, N_URTOUL = 1320, N_UBTODF = 1320;
const N_SLICE = 495, N_SPERM = 24;
// FRtoBR index = slice * 24 + within-slice permutation, by construction.
const SLICE_OF = new Uint16Array(N_FRTOBR);
const PERM_OF = new Uint8Array(N_FRTOBR);
for (let i = 0; i < N_FRTOBR; i++) { SLICE_OF[i] = (i / 24) | 0; PERM_OF[i] = i % 24; }

/** Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const SLOT2 = new Int8Array(18).fill(-1);
for (let j = 0; j < MOVES2.length; j++) SLOT2[MOVES2[j]] = j;
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;
// Moves allowed after a move of face f: never the same face twice, and of an
// opposite pair only the lower face first (U before D, R before L, F before B).
const NEXT1: number[][] = [];
const NEXT2: number[][] = [];
for (let last = 0; last < 7; last++) {
  const n1: number[] = [];
  const n2: number[] = [];
  for (let f = 0; f < 6; f++) {
    if (last !== 6 && (f === last || f === last - 3)) continue;
    for (let p = 0; p < 3; p++) n1.push(f * 3 + p);
  }
  for (const m of MOVES2) {
    const f = (m / 3) | 0;
    if (last !== 6 && (f === last || f === last - 3)) continue;
    n2.push(m);
  }
  NEXT1.push(n1);
  NEXT2.push(n2);
}

let TWIST_MOVE: Int32Array;
let FLIP_MOVE: Int32Array;
let FRTOBR_MOVE: Int32Array;
let URFtoDLF_MOVE: Int32Array;
let URtoUL_MOVE: Int32Array;
let UBtoDF_MOVE: Int32Array;
let URtoDF_MOVE2: Int32Array;
let MERGE: Int32Array;
let SLICE_TWIST: Uint8Array;
let SLICE_FLIP: Uint8Array;
let TWIST_FLIP: Uint8Array;
let P2A: Uint8Array;
let P2B: Uint8Array;

function buildMoveTable(size: number, setCoord: (c: Cubie, i: number) => void, getCoord: (c: Cubie) => number): Int32Array {
  const tab = new Int32Array(size * 18);
  const c = freshCube();
  for (let i = 0; i < size; i++) {
    setCoord(c, i);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) { applyFace(c, f); tab[i * 18 + f * 3 + p] = getCoord(c); }
      applyFace(c, f); // a fourth turn restores the coordinate state
    }
  }
  return tab;
}
function buildURtoDFMove2(): Int32Array {
  const tab = new Int32Array(N_URTODF * 10);
  const c = freshCube();
  for (let i = 0; i < N_URTODF; i++) {
    for (let j = 0; j < 10; j++) {
      setURtoDFCube(c, i);
      applyMove(c, MOVES2[j]);
      tab[i * 10 + j] = urtoDFOf(c.ep);
    }
  }
  return tab;
}
function buildMerge(): Int32Array {
  // Maps (URtoUL, UBtoDF) - each below 336 inside the subgroup - to URtoDF.
  const merge = new Int32Array(336 * 336).fill(-1);
  const a = freshCube();
  const b = freshCube();
  const ep = new Array(12);
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      setPermCube(a, 0, 2, 12, x, false);
      setPermCube(b, 3, 5, 12, y, false);
      let ok = true;
      for (let p = 0; p < 12; p++) ep[p] = -1;
      for (let p = 0; p < 12; p++) {
        if (a.ep[p] !== -1) ep[p] = a.ep[p];
        if (b.ep[p] !== -1) {
          if (ep[p] !== -1) { ok = false; break; }
          ep[p] = b.ep[p];
        }
      }
      if (!ok) continue;
      let cnt = 0;
      for (let p = 0; p < 8; p++) if (ep[p] >= 0 && ep[p] <= 5) cnt++;
      if (cnt !== 6) continue;
      merge[x * 336 + y] = permIndex(ep, 0, 5, 8);
    }
  }
  return merge;
}
// Breadth-first pruning table over (coordinate, slice): the slice moves with
// the representative FRtoBR of perm 0, which fixes the slice transition.
// The goal state is (coordinate 0, home slice): in this ranking the solved
// cube's slice edges sit at positions {8,9,10,11}, whose colex rank is the
// largest one, N_SLICE - 1 - so the search starts there, not at state 0.
function bfsSlice(moveTab: Int32Array, nCoord: number): Uint8Array {
  const n = nCoord * N_SLICE;
  const dist = new Uint8Array(n).fill(255);
  const q = new Int32Array(n);
  let head = 0, tail = 0;
  dist[N_SLICE - 1] = 0;
  q[tail++] = N_SLICE - 1;
  while (head < tail) {
    const s = q[head++];
    const d = dist[s];
    const coord = (s / N_SLICE) | 0;
    const slice = s % N_SLICE;
    const fr = slice * N_SPERM;
    const base = coord * 18;
    for (let m = 0; m < 18; m++) {
      const ns = moveTab[base + m] * N_SLICE + SLICE_OF[FRTOBR_MOVE[fr * 18 + m]];
      if (dist[ns] === 255) { dist[ns] = d + 1; q[tail++] = ns; }
    }
  }
  return dist;
}
// Breadth-first pruning table over (twist, flip): the joint orientation
// distance, which prunes phase 1 harder than either orientation alone.
function bfsTwistFlip(): Uint8Array {
  const n = N_TWIST * N_FLIP;
  const dist = new Uint8Array(n).fill(255);
  const q = new Int32Array(n);
  let head = 0, tail = 0;
  dist[0] = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const d = dist[s];
    const tw = (s / N_FLIP) | 0;
    const fl = s % N_FLIP;
    const tb = tw * 18, fb = fl * 18;
    for (let m = 0; m < 18; m++) {
      const ns = TWIST_MOVE[tb + m] * N_FLIP + FLIP_MOVE[fb + m];
      if (dist[ns] === 255) { dist[ns] = d + 1; q[tail++] = ns; }
    }
  }
  return dist;
}
// Breadth-first pruning table over (coordinate, within-slice permutation,
// corner parity) under phase-2 moves only. coordMove is indexed
// coord * stride + slot for the 10-move table, coord * 18 + move otherwise.
function bfsPhase2(coordMove: Int32Array, tenSlot: boolean): Uint8Array {
  const n = N_URTODF * N_SPERM * 2;
  const dist = new Uint8Array(n).fill(255);
  const q = new Int32Array(n);
  let head = 0, tail = 0;
  dist[0] = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const d = dist[s];
    const parity = s & 1;
    const t = s >> 1;
    const sperm = t % N_SPERM;
    const coord = (t / N_SPERM) | 0;
    const fr = 494 * N_SPERM + sperm; // subgroup representative FRtoBR
    for (let j = 0; j < 10; j++) {
      const m = MOVES2[j];
      const nc = coordMove[coord * (tenSlot ? 10 : 18) + (tenSlot ? j : m)];
      const nsperm = PERM_OF[FRTOBR_MOVE[fr * 18 + m]];
      const nparity = parity ^ (m % 3 === 1 ? 0 : 1);
      const ns = (nc * N_SPERM + nsperm) * 2 + nparity;
      if (dist[ns] === 255) { dist[ns] = d + 1; q[tail++] = ns; }
    }
  }
  return dist;
}

function initTables(): void {
  TWIST_MOVE = buildMoveTable(N_TWIST, setTwistCube, (c) => twistOf(c.co));
  FLIP_MOVE = buildMoveTable(N_FLIP, setFlipCube, (c) => flipOf(c.eo));
  FRTOBR_MOVE = buildMoveTable(N_FRTOBR, (c, i) => setPermCube(c, 8, 11, 12, i, false), (c) => permIndex(c.ep, 8, 11, 12));
  URFtoDLF_MOVE = buildMoveTable(N_URFTODLF, (c, i) => setPermCube(c, 0, 5, 8, i, true), (c) => permIndex(c.cp, 0, 5, 8));
  URtoUL_MOVE = buildMoveTable(N_URTOUL, (c, i) => setPermCube(c, 0, 2, 12, i, false), (c) => permIndex(c.ep, 0, 2, 12));
  UBtoDF_MOVE = buildMoveTable(N_UBTODF, (c, i) => setPermCube(c, 3, 5, 12, i, false), (c) => permIndex(c.ep, 3, 5, 12));
  URtoDF_MOVE2 = buildURtoDFMove2();
  MERGE = buildMerge();
  SLICE_TWIST = bfsSlice(TWIST_MOVE, N_TWIST);
  SLICE_FLIP = bfsSlice(FLIP_MOVE, N_FLIP);
  TWIST_FLIP = bfsTwistFlip();
  P2A = bfsPhase2(URtoDF_MOVE2, true);
  P2B = bfsPhase2(URFtoDLF_MOVE, false);
}

// ------------------------------------------------------------------ search
// Two-phase search. Phase 1 drives (flip, twist, slice) to the subgroup
// <U, D, R2, F2, L2, B2>; phase 2 finishes inside it. The search keeps the
// shortest solution found, stops a cube once it reaches STOP_AT moves, and
// counts every visited node against a fixed budget - work, never the clock.
const NODES_PER_CUBE = 10000000;

function solveCube(cube: Cubie, budget: number, maxLen: number, d1Cap: number, stopAt: number): number[] | null {
  const flip0 = flipOf(cube.eo);
  const twist0 = twistOf(cube.co);
  const frtobr0 = permIndex(cube.ep, 8, 11, 12);
  const urftodlf0 = permIndex(cube.cp, 0, 5, 8);
  const urtoul0 = permIndex(cube.ep, 0, 2, 12);
  const ubtodf0 = permIndex(cube.ep, 3, 5, 12);
  const parity0 = cornerParity(cube.cp);
  const path = new Int8Array(32);
  let best: number[] | null = null;
  let bestLen = maxLen + 1;
  let spent = 0;
  let stop = false;
  let done = false;
  // Soft stop: set once a solution of stopAt moves or fewer is found. The
  // search then finishes the phase-1 level it is on - a shorter solution may
  // sit on another branch of the same level - and only then stops. Stopping
  // mid-level would keep the first short solution found, which need not be
  // the shortest of its level.

  function h1(flip: number, twist: number, frtobr: number): number {
    const slice = SLICE_OF[frtobr];
    let h = SLICE_FLIP[flip * N_SLICE + slice];
    const t = SLICE_TWIST[twist * N_SLICE + slice];
    if (t > h) h = t;
    const tf = TWIST_FLIP[twist * N_FLIP + flip];
    if (tf > h) h = tf;
    return h;
  }
  function h2(urtodf: number, urftodlf: number, frtobr: number, parity: number): number {
    const sperm = PERM_OF[frtobr];
    const a = P2A[(urtodf * N_SPERM + sperm) * 2 + parity];
    const b = P2B[(urftodlf * N_SPERM + sperm) * 2 + parity];
    return a > b ? a : b;
  }
  function phase2(depth: number, togo: number, urtodf: number, urftodlf: number, frtobr: number, parity: number, last: number): boolean {
    if (++spent > budget) { stop = true; return false; }
    const h = h2(urtodf, urftodlf, frtobr, parity);
    if (h > togo) return false;
    if (togo === 0) return true;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1,
        URtoDF_MOVE2[urtodf * 10 + SLOT2[m]],
        URFtoDLF_MOVE[urftodlf * 18 + m],
        FRTOBR_MOVE[frtobr * 18 + m],
        parity ^ (m % 3 === 1 ? 0 : 1),
        (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }
  function startPhase2(d1: number): void {
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = URFtoDLF_MOVE[urftodlf * 18 + m];
      frtobr = FRTOBR_MOVE[frtobr * 18 + m];
      parity ^= (m % 3 === 1 ? 0 : 1);
      urtoul = URtoUL_MOVE[urtoul * 18 + m];
      ubtodf = UBtoDF_MOVE[ubtodf * 18 + m];
    }
    const urtodf = MERGE[urtoul * 336 + ubtodf];
    if (urtodf < 0) return;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = h2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (bestLen <= stopAt) done = true;
        return;
      }
      if (stop) return;
    }
  }
  function phase1(depth: number, togo: number, flip: number, twist: number, frtobr: number, urftodlf: number, urtoul: number, ubtodf: number, parity: number, last: number): void {
    if (++spent > budget) { stop = true; return; }
    const h = h1(flip, twist, frtobr);
    if (h > togo) return;
    if (togo === 0) {
      if (h === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1,
        FLIP_MOVE[flip * 18 + m],
        TWIST_MOVE[twist * 18 + m],
        FRTOBR_MOVE[frtobr * 18 + m],
        URFtoDLF_MOVE[urftodlf * 18 + m],
        URtoUL_MOVE[urtoul * 18 + m],
        UBtoDF_MOVE[ubtodf * 18 + m],
        parity ^ (m % 3 === 1 ? 0 : 1),
        (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 <= d1Cap && d1 < bestLen && !stop && !done; d1++) {
    phase1(0, d1, flip0, twist0, frtobr0, urftodlf0, urtoul0, ubtodf0, parity0, 6);
  }
  return best;
}

// ------------------------------------------------------------------ main
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
for (const id of readdirSync(I).sort()) {
  const cube = parseFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  let moves = solveCube(cube, NODES_PER_CUBE, 22, 13, 19);
  if (moves === null) moves = solveCube(cube, NODES_PER_CUBE * 3, 26, 14, 26) ?? [];
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
