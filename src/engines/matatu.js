// Server-authoritative Matatu engine — three rulesets behind one interface.
// Pure functions over a server-owned state object. Hidden information stays
// here: hands are never sent to clients — only per-player views.
//
// draft44   — fast house draft: 44 cards (no 4/10), 5+5 deal, A wild,
//             2/3 stack, 7 = bonus turn, drawing ends the turn. No cut.
// classic52 — authentic Ugandan 52: 7+7 deal, a base card sets the cut suit
//             (never picked up; never 7/2/A), 7-of-cut-suit CUT ends the round
//             (lowest hand total wins, cutter takes ties), 2 = pick two
//             (counter with 2), A♠ blocks any penalty and opens the suit,
//             8 and J both skip the opponent (play again).
// joker54   — Amatau street 54: 52 + red/black Jokers. 2/3/Joker attacks
//             stack (+2/+3/+5), the opposite Joker counters, A♠ blocks,
//             cut only with ≤20 hand points excluding the 7. Points: 3 = 30,
//             Joker = 50, A♠ = 60.

const { randomInt } = require('node:crypto');

const SUITS = ['♠', '♥', '♦', '♣'];
const JOKER_SUITS = ['red', 'black'];
const isJoker = c => c.r === 'Joker';

const VARIANTS = {
  draft44: {
    label: 'Fast draft',
    ranks: ['A', '2', '3', '5', '6', '7', '8', '9', 'J', 'Q', 'K'],
    jokers: false,
    deal: 5,
    cut: false,
    cutExcludes: [],
    cutLimit: Infinity,
    attacks: { 2: 2, 3: 3 },
    starterExcludes: ['2', '3'],
    block: false,
    skips: [],
    sevenBonus: true,
  },
  classic52: {
    label: 'Classic 52',
    ranks: ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'],
    jokers: false,
    deal: 7,
    cut: true,
    cutExcludes: ['7', '2', 'A'],
    cutLimit: Infinity,
    attacks: { 2: 2 },
    starterExcludes: ['2', '7'],
    block: true,
    skips: ['8', 'J'],
    sevenBonus: false,
  },
  joker54: {
    label: 'Joker 54',
    ranks: ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'],
    jokers: true,
    deal: 7,
    cut: true,
    cutExcludes: ['7', '2', '3', 'A', 'Joker'],
    cutLimit: 20,
    attacks: { 2: 2, 3: 3, Joker: 5 },
    starterExcludes: ['2', '3', '7', 'Joker'],
    block: true,
    skips: ['8', 'J'],
    sevenBonus: false,
  },
};
const VARIANT_IDS = Object.keys(VARIANTS);
const variantOf = state => VARIANTS[state.variant] || VARIANTS.draft44;

// Hand points for cut settlement. Face value 3–10, J 11, Q 12, K 13, A 15,
// 2 = 20; Joker mode adds 3 = 30, Joker = 50 and A♠ = 60.
const cardPoints = (c, variant) => {
  const V = VARIANTS[variant] || VARIANTS.draft44;
  if (isJoker(c)) return 50;
  if (c.r === 'A') return c.s === '♠' && V.jokers ? 60 : 15;
  if (c.r === '2') return 20;
  if (c.r === '3' && V.jokers) return 30;
  if (c.r === 'J') return 11;
  if (c.r === 'Q') return 12;
  if (c.r === 'K') return 13;
  const n = Number(c.r);
  return Number.isInteger(n) ? n : 15;
};
const handPoints = (hand, variant) => hand.reduce((a, c) => a + cardPoints(c, variant), 0);

const shuffledDeck = V => {
  const deck = [];
  for (const s of SUITS) for (const r of V.ranks) deck.push({ r, s });
  if (V.jokers) deck.push({ r: 'Joker', s: 'red' }, { r: 'Joker', s: 'black' });
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
};

// startPlayer begins game 1; alternate in later games (Bo3 is a later phase).
const create = (variant = 'draft44', startPlayer = 1) => {
  const V = VARIANTS[variant] || VARIANTS.draft44;
  const deck = shuffledDeck(V);
  const hands = [[], []];
  for (let i = 0; i < V.deal; i++) { hands[0].push(deck.pop()); hands[1].push(deck.pop()); }
  // Cut variants: one face-up base card beside the deck sets the cut suit for
  // the whole game. It is never picked up and is never an attack/7/ace.
  let cut = null, cutSuit = '';
  if (V.cut) {
    cut = deck.pop();
    let guard = 0;
    while (V.cutExcludes.includes(cut.r) && guard++ < 30) { deck.unshift(cut); cut = deck.pop(); }
    cutSuit = cut.s;
  }
  // The first discard is never an attack card: attackers go to the bottom of
  // the deck and the next card is flipped.
  let top = deck.pop();
  let guard = 0;
  while (V.starterExcludes.includes(top.r) && guard++ < 30) { deck.unshift(top); top = deck.pop(); }
  return {
    engine: 'matatu',
    variant: V === VARIANTS.draft44 ? 'draft44' : variant,
    deck,
    hands,
    discard: [top],
    cut,
    cutSuit,
    // A wild starter leaves the suit open: the first mover names it by
    // playing any card (the wild rule covers the intent).
    suit: top.r === 'A' ? '' : top.s,
    penalty: 0,
    t: startPlayer,
    moves: [],
  };
};

const top = state => state.discard[state.discard.length - 1];

// Legal hand options for the side to move — one object per card index, with
// flags for what may be done with it: normal (suit/rank match), wild (ace or
// joker, names a suit), attack (2/3/Joker), block (A♠ under penalty) and
// cut (ends the round). Draft-44 entries keep their original {idx, wild} shape.
const legalPlays = state => {
  const V = variantOf(state);
  const hand = state.hands[state.t - 1];
  const t0 = top(state);
  const byIdx = new Map();
  const push = (idx, flags) => {
    const cur = byIdx.get(idx) || { idx, wild: false };
    byIdx.set(idx, Object.assign(cur, flags));
  };
  hand.forEach((c, idx) => {
    if (state.penalty > 0) {
      if (V.attacks[c.r]) push(idx, { attack: true });
      if (V.block && c.r === 'A' && c.s === '♠') push(idx, { block: true });
      return;
    }
    if (c.r === 'A') { push(idx, { wild: true }); return; }
    if (isJoker(c)) { push(idx, { wild: true, attack: true }); return; }
    if (state.suit === '' || c.s === state.suit || c.r === t0.r) push(idx, {});
    // The cut: 7 of the cut suit, subject to the variant's point limit on the
    // rest of the hand. Counted separately so a plain play stays available.
    if (V.cut && c.r === '7' && c.s === state.cutSuit) {
      const rest = handPoints(hand.filter((_, i) => i !== idx), state.variant);
      if (rest <= V.cutLimit) push(idx, { cut: true });
    }
  });
  if (V.sevenBonus) return [...byIdx.values()];
  return [...byIdx.values()].map(e => (e.cut ? { ...e } : e));
};

const legalMoves = state => legalPlays(state);

// Refill the deck from the discard pile (minus the top card) when it runs out.
const reshuffle = state => {
  if (state.deck.length || state.discard.length <= 1) return;
  const topCard = state.discard.pop();
  const pile = state.discard.splice(0);
  for (let i = pile.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [pile[i], pile[j]] = [pile[j], pile[i]];
  }
  state.deck = pile;
  state.discard = [topCard];
};

const draw = (state, n) => {
  const hand = state.hands[state.t - 1];
  for (let i = 0; i < n; i++) {
    if (!state.deck.length) reshuffle(state);
    if (!state.deck.length) break; // every card is in a hand or on the pile
    hand.push(state.deck.pop());
  }
};

const other = t => (t === 1 ? 2 : 1);
const namedSuit = (move, fallback) => {
  const s = move && move.suit;
  return s && SUITS.includes(s) ? s : fallback;
};

// move: { type: 'play', idx, suit? } | { type: 'cut', idx } | { type: 'draw' }
const applyMove = (state, move, player) => {
  if (player !== state.t) return { error: 'Not your turn' };
  if (!move || (move.type !== 'play' && move.type !== 'draw' && move.type !== 'cut')) {
    return { error: 'Send {type:"play",idx}, {type:"cut",idx} or {type:"draw"}' };
  }

  const V = variantOf(state);
  const hand = state.hands[state.t - 1];

  if (move.type === 'draw') {
    draw(state, state.penalty > 0 ? state.penalty : 1);
    state.penalty = 0;
    state.t = other(state.t);
    return { state };
  }

  const idx = Number(move.idx);
  if (!Number.isInteger(idx) || idx < 0 || idx >= hand.length) return { error: 'No such card' };
  const legal = legalPlays(state).find(p => p.idx === idx);
  if (!legal) return { error: 'Illegal move' };

  if (move.type === 'cut') {
    if (!legal.cut) return { error: 'That card cannot cut — the 7 of the cut suit ends the round' };
    const card = hand.splice(idx, 1)[0];
    state.discard.push(card);
    const mine = handPoints(hand, state.variant);
    const theirs = handPoints(state.hands[other(state.t) - 1], state.variant);
    // Lowest total wins the cut; the cutter takes ties.
    const winner = mine <= theirs ? state.t : other(state.t);
    return { state, result: { winner, reason: 'cut', mine, theirs } };
  }

  if (legal.cut) {
    // The 7 of the cut suit is on the table and cutting is available: playing
    // it "normally" must still be a genuine suit/rank match, never an accident
    // that throws away the cut. A cut-only entry is cut-only.
    const c = hand[idx];
    const t0 = top(state);
    const normal = state.suit === '' || c.s === state.suit || c.r === t0.r;
    if (!normal) return { error: 'That 7 is only playable as a cut' };
  }

  const card = hand.splice(idx, 1)[0];
  state.discard.push(card);

  if (state.penalty > 0) {
    // Answering a penalty: attacks stack it back onto the opponent; A♠ (the
    // master) cancels it and opens the suit — the opponent follows with any card.
    if (legal.block) {
      state.penalty = 0;
      state.suit = '';
    } else {
      state.penalty += V.attacks[card.r] || 0;
      state.suit = isJoker(card) ? namedSuit(move, state.suit) : card.s;
    }
    state.t = other(state.t);
    return { state };
  }

  if (card.r === 'A' || isJoker(card)) {
    state.suit = namedSuit(move, isJoker(card) ? '' : card.s);
    if (isJoker(card)) state.penalty += V.attacks.Joker || 0;
  } else {
    state.suit = card.s;
    if (V.attacks[card.r]) state.penalty += V.attacks[card.r];
  }

  if (!hand.length) return { state, result: { winner: state.t, reason: 'out' } };

  // Skips (8/J in 2-player) and the draft-44 bonus 7 keep the turn.
  const keepsTurn = V.sevenBonus
    ? card.r === '7'
    : V.skips.includes(card.r);
  if (!keepsTurn) state.t = other(state.t);
  return { state };
};

// What one player may see. The opponent's hand is always a count, never cards.
const view = (state, player) => ({
  hand: state.hands[player - 1],
  oppCount: state.hands[player === 1 ? 1 : 0].length,
  deckCount: state.deck.length,
  top: top(state),
  suit: state.suit,
  penalty: state.penalty,
  variant: state.variant || 'draft44',
  cutSuit: state.cutSuit || null,
  cut: state.cut || null,
  points: handPoints(state.hands[player - 1], state.variant),
  t: state.t,
  moves: (state.moves || []).slice(-10),
});

module.exports = { create, legalMoves, applyMove, view, SUITS, RANKS: VARIANTS.draft44.ranks, VARIANTS, VARIANT_IDS, cardPoints, handPoints };
