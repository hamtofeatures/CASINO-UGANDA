// Server-authoritative English draughts (checkers) engine.
// Pure functions: the server owns the board, validates every move and decides
// the result. The client only ever renders state and the legal-move list.
//
// Board: array of 64 squares, index = r*8+c with r=0 the TOP row.
// p1 (red, starts bottom, moves UP)   → 'r' man, 'R' king
// p2 (blue, starts top, moves DOWN)   → 'b' man, 'B' king
// Empty square → ''. Only the 32 dark squares (r+c odd) are used.
// A move is one step: { from, to }. Capture chains are stepped one jump at a
// time; while the jumping piece can capture again, `mid` locks the turn to it.

const DIRS = {
  r: [[-1, -1], [-1, 1]], // red men capture/move upward only
  b: [[1, -1], [1, 1]],   // blue men downward only
};
const ALLDIR = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
const QUIET_LIMIT = 80; // 80 consecutive plies with no capture and no man move → draw

const create = () => {
  const b = Array(64).fill('');
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    if ((r + c) % 2 === 0) continue;
    if (r < 3) b[r * 8 + c] = 'b';
    else if (r > 4) b[r * 8 + c] = 'r';
  }
  return { b, t: 1, quiet: 0, mid: null };
};

const owns = (p, s) => (s === 'r' || s === 'R') === (p === 1) && s !== '';
const isKing = s => s === 'R' || s === 'B';
const inside = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;

const capturesFrom = (b, from) => {
  const s = b[from];
  const r0 = Math.floor(from / 8), c0 = from % 8;
  const out = [];
  for (const [dr, dc] of (isKing(s) ? ALLDIR : DIRS[s])) {
    const r1 = r0 + dr, c1 = c0 + dc, r2 = r0 + 2 * dr, c2 = c0 + 2 * dc;
    if (!inside(r2, c2)) continue;
    const over = b[r1 * 8 + c1], land = b[r2 * 8 + c2];
    if (land === '' && over !== '' && !owns(s === '' ? 0 : (s === 'r' || s === 'R' ? 1 : 2), over)) out.push(r2 * 8 + c2);
  }
  return out;
};

const jumps = b => {
  const out = [];
  for (let i = 0; i < 64; i++) {
    if (b[i] === '') continue;
    for (const to of capturesFrom(b, i)) out.push({ from: i, to, cap: true });
  }
  return out;
};

const slides = (b, p) => {
  const out = [];
  for (let i = 0; i < 64; i++) {
    const s = b[i];
    if (s === '' || !owns(p, s)) continue;
    const r0 = Math.floor(i / 8), c0 = i % 8;
    for (const [dr, dc] of (isKing(s) ? ALLDIR : DIRS[s])) {
      const r1 = r0 + dr, c1 = c0 + dc;
      if (inside(r1, c1) && b[r1 * 8 + c1] === '') out.push({ from: i, to: r1 * 8 + c1, cap: false });
    }
  }
  return out;
};

// All legal moves for the side to move. Captures are mandatory: if any jump
// exists (for the locked piece mid-chain, else anywhere), only jumps return.
const legalMoves = state => {
  if (state.mid != null) return capturesFrom(state.b, state.mid).map(to => ({ from: state.mid, to, cap: true }));
  const caps = jumps(state.b).filter(m => owns(state.t, state.b[m.from]));
  if (caps.length) return caps;
  return slides(state.b, state.t);
};

// Apply one validated step. Returns { state, result? } — result.winner is
// 1 or 2, or 0 for a draw; absent while the game continues.
const applyMove = (state, move, player) => {
  if (player !== state.t) return { error: 'Not your turn' };
  const legal = legalMoves(state).find(m => m.from === move.from && m.to === move.to);
  if (!legal) return { error: 'Illegal move' };
  const b = state.b.slice();
  const s = b[move.from];
  b[move.from] = '';
  if (legal.cap) {
    const r0 = Math.floor(move.from / 8), c0 = move.from % 8;
    const r1 = Math.floor(move.to / 8), c1 = move.to % 8;
    b[((r0 + r1) / 2) * 8 + (c0 + c1) / 2] = '';
  }
  const crowned = s === 'r' ? move.to < 8 : s === 'b' ? move.to >= 56 : false;
  b[move.to] = crowned ? s.toUpperCase() : s;
  const quiet = legal.cap || !isKing(s) ? 0 : state.quiet + 1;
  const mid = legal.cap && !crowned && capturesFrom(b, move.to).length ? move.to : null;
  const next = { b, t: mid != null ? state.t : (state.t === 1 ? 2 : 1), quiet, mid };
  if (mid != null) return { state: next };
  const oppMoves = legalMoves(next);
  if (!oppMoves.length) return { state: next, result: { winner: state.t } };
  if (quiet >= QUIET_LIMIT) return { state: next, result: { winner: 0 } };
  return { state: next };
};

module.exports = { create, legalMoves, applyMove, QUIET_LIMIT };
