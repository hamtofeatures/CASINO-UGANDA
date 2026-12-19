// Server-authoritative Matatu engine (docs/MATATU-1v1-DESIGN.md, Phase 1).
// Pure functions over a server-owned state object. Hidden information stays
// here: hands are never sent to clients — only per-player views.
//
// Deck: 4 suits × 11 ranks (A,2,3,5,6,7,8,9,J,Q,K) = 44 cards, no 4s or 10s.
// A = wild (the mover names the suit in the same intent), 2/3 = stackable
// penalties, 7 = bonus (play again), drawing always ends the turn.

const { randomInt } = require('node:crypto');

const SUITS = ['♠', '♥', '♦', '♣'];
const RANKS = ['A', '2', '3', '5', '6', '7', '8', '9', 'J', 'Q', 'K'];

const shuffled = () => {
  const deck = [];
  for (const s of SUITS) for (const r of RANKS) deck.push({ r, s });
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
};

// startPlayer begins game 1; alternate in later games (Bo3 is a later phase).
const create = (startPlayer = 1) => {
  const deck = shuffled();
  const hands = [[], []];
  for (let i = 0; i < 5; i++) { hands[0].push(deck.pop()); hands[1].push(deck.pop()); }
  // The first discard is never a penalty card: penalty starters go to the
  // bottom of the deck and the next card is flipped.
  let top = deck.pop();
  while (top.r === '2' || top.r === '3') { deck.unshift(top); top = deck.pop(); }
  return {
    engine: 'matatu',
    deck,
    hands,
    discard: [top],
    // A wild starter leaves the suit open: the first mover names it by
    // playing any card (the wild rule covers the intent).
    suit: top.r === 'A' ? '' : top.s,
    penalty: 0,
    t: startPlayer,
    moves: [],
  };
};

const top = state => state.discard[state.discard.length - 1];

// Legal hand indices for the side to move. With an open suit (wild starter)
// every card is playable as a wild.
const legalPlays = state => {
  const hand = state.hands[state.t - 1];
  const t = top(state);
  const out = [];
  hand.forEach((c, idx) => {
    if (state.penalty > 0) { if (c.r === '2' || c.r === '3') out.push({ idx, wild: false }); }
    else if (c.r === 'A') out.push({ idx, wild: true });
    else if (state.suit === '' || c.s === state.suit || c.r === t.r) out.push({ idx, wild: false });
  });
  return out;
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

// move: { type: 'play', idx, suit? } | { type: 'draw' }
const applyMove = (state, move, player) => {
  if (player !== state.t) return { error: 'Not your turn' };
  if (!move || (move.type !== 'play' && move.type !== 'draw')) return { error: 'Send {type:"play",idx} or {type:"draw"}' };

  if (move.type === 'draw') {
    draw(state, state.penalty > 0 ? state.penalty : 1);
    state.penalty = 0;
    state.t = state.t === 1 ? 2 : 1;
    return { state };
  }

  const idx = Number(move.idx);
  const hand = state.hands[state.t - 1];
  if (!Number.isInteger(idx) || idx < 0 || idx >= hand.length) return { error: 'No such card' };
  const legal = legalPlays(state).find(p => p.idx === idx);
  if (!legal) return { error: 'Illegal move' };

  const card = hand.splice(idx, 1)[0];
  state.discard.push(card);
  if (card.r === 'A') {
    const s = move.suit && SUITS.includes(move.suit) ? move.suit : card.s;
    state.suit = s;
  } else {
    state.suit = card.s;
  }
  if (card.r === '2') state.penalty += 2;
  if (card.r === '3') state.penalty += 3;

  if (!hand.length) return { state, result: { winner: state.t } };

  // 7 = bonus: the same player plays again (penalty cards still stack).
  if (card.r !== '7') state.t = state.t === 1 ? 2 : 1;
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
  t: state.t,
  moves: (state.moves || []).slice(-10),
});

module.exports = { create, legalMoves, applyMove, view, SUITS, RANKS };
