// Server-authoritative Omweso — Uganda's national mancala (4x8 board, 64 seeds).
// Reference: en.wikipedia.org/wiki/Omweso. Deterministic, zero RNG, no hidden
// information: the full board is public, so view() returns it as-is.
//
// Rules implemented here (classic core):
//   - Each player owns 16 pits: P1 pits 0-15, P2 pits 16-31. Rows 0-7/16-23 are
//     the inner (centre-facing) rows; 8-15/24-31 the outer rows. Column c pairs
//     inner pits c (P1) and 23-c (P2) plus outer pits 15-c and 31-c... the outer
//     pair is not used for captures; captures use the inner column only.
//   - Setup: 4 seeds in each of the eight OUTER pits per player (the classic
//     fixed start; traditional free arrangement can be added later).
//   - A move sows every seed of a pit holding >= 2, counter-clockwise around
//     the mover's own 16 pits. If the last seed lands in an occupied pit, the
//     whole pit is relay-sown; the turn continues until it lands in an empty
//     pit or a capture happens.
//   - Capture: the last seed of a lap lands in the mover's INNER row, that pit
//     is occupied, and BOTH opponent pits in the same column are occupied —
//     all seeds of the two opponent pits are captured and immediately re-sown
//     starting from the capture pit (the seeds already there stay).
//   - Reverse capture: the mover may sow CLOCKWISE, but only from their four
//     leftmost INNER pits, and only when the move produces a capture.
//   - Win: the opponent is left with no pit holding 2 or more seeds (they
//     cannot move). Draw Impossible by rule; a stalled match is the server's
//     turn-clock problem, not the engine's.
// Anti-loop guard: a turn relays at most MAX_LAPS laps, then ends in place —
// Omweso is famous for "never-ending moves" and tournaments annul them; a
// money server must simply terminate deterministically instead.

const PITS = 32;
const MAX_LAPS = 400;

// Pit order per player, counter-clockwise. P1: inner row left→right, then the
// outer row right→left. P2 mirrors it on pits 16-31.
const CCW = [
  [0, 1, 2, 3, 4, 5, 6, 7, 15, 14, 13, 12, 11, 10, 9, 8],
  [16, 17, 18, 19, 20, 21, 22, 23, 31, 30, 29, 28, 27, 26, 25, 24],
];
// The opponent's two pits sharing a column with an inner pit: for P1 inner pit
// c (0-7) they are P2's inner 23-c and outer 31-c; mirrored for P2.
const colOpponents = (player, pit) => {
  const c = pit % 8;
  return player === 1 ? [23 - c, 31 - c] : [7 - c, 15 - c];
};
// Inner pits of the mover: 0-7 / 16-23.
const isInner = (player, pit) => player === 1 ? pit < 8 : pit >= 16 && pit < 24;
// The four leftmost inner pits, the only ones allowed to reverse-sow:
// P1 pits 0-3, P2 pits 20-23 (the mirror of 0-3 through the column mapping).
const REVERSE = [[0, 1, 2, 3], [20, 21, 22, 23]];
const own = player => (player === 1 ? [0, 15] : [16, 31]);
const inTerritory = (player, pit) => player === 1 ? pit >= 0 && pit < 16 : pit >= 16 && pit < 32;
const next = (player, pit, dir) => {
  const ring = CCW[player - 1];
  const i = ring.indexOf(pit);
  return dir === 'ccw' ? ring[(i + 1) % 16] : ring[(i + 15) % 16];
};

const seeds = (b, player) => {
  const [lo, hi] = own(player);
  let n = 0;
  for (let i = lo; i <= hi; i++) n += b[i];
  return n;
};

function create() {
  const b = Array(PITS).fill(0);
  for (let i = 8; i < 16; i++) b[i] = 4;
  for (let i = 24; i < 32; i++) b[i] = 4;
  return { engine: 'omweso', b, t: 1, moves: [] };
}

// The heart of the move: sow from `pit` in `dir` on a scratch board, following
// relays and captures to the end of the turn. Returns null if illegal.
function simulate(b0, player, pit, dir) {
  const b = b0.slice();
  let hand = b[pit];
  if (hand < 2) return null;
  b[pit] = 0;
  let at = pit;
  let captured = 0;
  let laps = 0;
  while (laps++ < MAX_LAPS) {
    for (let s = 0; s < hand; s++) { at = next(player, at, dir); b[at] += 1; }
    hand = 0;
    // The turn only continues when the last seed landed in an OCCUPIED pit:
    // a seed dropped onto an empty pit ends the turn right there.
    if (b[at] === 1) break;
    if (isInner(player, at)) {
      const [of, ob] = colOpponents(player, at);
      if (b[of] > 0 && b[ob] > 0) {
        const take = b[of] + b[ob];
        b[of] = 0; b[ob] = 0;
        captured += take;
        hand = take; // re-sown as a fresh lap whose origin is the capture pit
        continue;
      }
    }
    hand = b[at]; // relay: scoop the whole pit and keep going
    b[at] = 0;
  }
  if (hand) b[at] += hand; // anti-loop cap: never destroy seeds, just stop
  return { b, at, captured };
}

const legalMoves = state => {
  const b = state.b, player = state.t;
  const out = [];
  for (let pit = 0; pit < PITS; pit++) {
    if (!inTerritory(player, pit) || b[pit] < 2) continue;
    out.push({ pit, dir: 'ccw' });
    if (REVERSE[player - 1].includes(pit)) {
      const sim = simulate(b, player, pit, 'cw');
      if (sim && sim.captured > 0) out.push({ pit, dir: 'cw' });
    }
  }
  return out;
};

// move: { pit, dir? } — dir defaults to 'ccw'.
const applyMove = (state, move, player) => {
  if (player !== state.t) return { error: 'Not your turn' };
  const pit = Number(move && move.pit);
  const dir = move && move.dir === 'cw' ? 'cw' : 'ccw';
  if (!Number.isInteger(pit) || !inTerritory(player, pit)) return { error: 'Not your pit' };
  if (state.b[pit] < 2) return { error: 'A move needs a pit with at least 2 seeds' };
  if (dir === 'cw' && !REVERSE[player - 1].includes(pit)) return { error: 'Reverse sowing is only allowed from the four leftmost inner pits' };
  const sim = simulate(state.b, player, pit, dir);
  if (!sim) return { error: 'Illegal move' };
  if (dir === 'cw' && sim.captured === 0) return { error: 'Reverse sowing must capture' };

  state.b = sim.b;
  state.t = player === 1 ? 2 : 1;
  // The opponent loses when no pit of theirs holds 2+ seeds: they cannot move.
  const opp = state.t;
  const [lo, hi] = own(opp);
  let canMove = false;
  for (let i = lo; i <= hi; i++) if (state.b[i] >= 2) { canMove = true; break; }
  if (!canMove) return { state, result: { winner: player, reason: 'stuck', captured: sim.captured } };
  return { state };
};

// No hidden information in Omweso — both players see the whole board.
const view = (state, player) => ({
  b: state.b,
  t: state.t,
  youAre: player,
  mySeeds: seeds(state.b, player),
  oppSeeds: seeds(state.b, player === 1 ? 2 : 1),
  moves: (state.moves || []).slice(-10),
});

module.exports = { create, legalMoves, applyMove, view, PITS, MAX_LAPS, CCW };
