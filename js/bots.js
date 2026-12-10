// Bots (user, 2026-11-28): fill Online rooms that are short of players, so ad traffic never waits in an empty room.
// They look like normal players (names, island themes, sometimes a streak), never quick-chat, build at human speed
// and play at mixed skill — they can win. They have no account, so they never reach a leaderboard or the monthly
// prize; a real player's win against bots counts (award_win, user 2026-12-01).
// The host phone runs them (host.js); the Rules page says online matches may include computer-controlled players.
import { N, toLayers, givenCells } from "./voxel.js";

export const isBot = id => typeof id === "string" && id.startsWith("~");
const NAMES = ["Hamad", "noura_q8", "Faisal7", "Alex", "Mariam", "Sultan", "lina", "x_omar", "Dana", "Khalid", "Reem", "Abdulla",
  "sara.k", "Yousif", "Mo", "Jassim", "Hessa", "Ahmed", "fatima", "Zayed", "AliQ", "Maha", "Nasser", "Ghala", "Tariq", "Bader",
  "Lulwa", "Saeed", "Amna", "Rashid", "Emma", "Leo", "Adam", "Yara", "omar99", "Huda", "Salem", "Shaikha", "Talal", "Moza",
  "Jude", "Rayan", "Noah", "Layla", "Hassan", "Majid", "Dalal", "Ibrahim", "Sami", "Aisha", "Kareem", "Nora", "zain", "Hamza"];
const pick = a => a[Math.floor(Math.random() * a.length)];
// Most players type a short handle, not a full name: "y", "abk", "a.m", "ybm7", "mo_q8"… (user, 2026-11-28)
const LET = "abcdefghijklmnoprstuwyz", KW = ["q8", "qtr", "uae", "ksa", "bh", "07", "11", "99", "x"];
function handle() {
  const r = Math.random(), w = n => Array.from({ length: n }, () => pick([...LET])).join("");
  if (r < .2) return w(1);                                   // y
  if (r < .55) return w(2 + Math.floor(Math.random() * 2));  // abk, am
  if (r < .7) return `${w(1)}.${w(1)}`;                      // a.m
  if (r < .85) return w(2 + Math.floor(Math.random() * 2)) + (Math.random() * 99 | 0);   // ybm7
  return `${w(2)}_${pick(KW)}`;                              // mo_q8
}

// A new bot: name not used in the room, random theme (or default), mixed skill, a streak now and then.
export function newBot(takenNames, styles, mix = [.25, .5, .25]) {
  const free = NAMES.filter(n => !takenNames.has(n.toLowerCase()));
  const r = Math.random();
  return {
    id: "~" + Math.random().toString(36).slice(2, 10),
    name: Math.random() < .6 ? handle() : pick(free.length ? free : NAMES),
    style: Math.random() < .55 ? pick(styles) : null,
    streak: 0,   // no win streak on bots (user, 2026-12-05)
    skill: r < mix[0] ? "strong" : r < mix[0] + mix[1] ? "avg" : "weak",
  };
}

// This round for one bot: target score (100 = perfect, sent early like a real 100%), when it's done (fraction of
// build time), and its blocks at any moment. Weaker bots and harder shapes → lower scores.
const BASE = { strong: [.75, 92], avg: [.65, 82], weak: [.18, 68] };   // [chance of 100%, usual score]
const HARD = { "very easy": 0, easy: 0, medium: 6, hard: 14 };
export function botRound(target, tier, skill, perfectRates, scores) {
  const [base100, base] = BASE[skill] || BASE.avg, mean = scores ? scores[{ strong: 0, avg: 1, weak: 2 }[skill] ?? 1] : base, penalty = HARD[tier] ?? 6;
  const p100 = perfectRates ? perfectRates[{ strong: 0, avg: 1, weak: 2 }[skill] ?? 1] : base100;
  const perfect = Math.random() < p100 * (1 - penalty / 30);
  let aim = perfect ? 100 : Math.round(mean - penalty + (Math.random() + Math.random() + Math.random() - 1.5) * 18);
  if (!perfect && Math.random() < .03) aim = 0;   // froze / didn't build
  aim = Math.max(0, Math.min(perfect ? 100 : 97, aim));
  const doneFrac = perfect ? .35 + Math.random() * .5 : .55 + Math.random() * .4;
  // Blocks in a real player's order: each one touches the floor or a block already placed.
  const given = givenCells(target), order = buildOrder(target).filter(i => !given.has(i));
  const keep = Math.round(order.length * aim / 100);
  const wrong = !perfect && keep > 3 && Math.random() < .35 ? order[Math.floor(Math.random() * keep)] : -1;   // one wrong colour
  const colors = [...new Set(target.filter(Boolean))];
  const final = Array(target.length).fill(null);
  for (const i of given) final[i] = target[i];
  const placed = order.slice(0, keep);
  for (const i of placed) final[i] = i === wrong && colors.length > 1 ? colors.find(c => c !== target[i]) : target[i];
  // k (0..1 of the way to done): the blocks so far, for the neighbour islands everyone sees.
  const at = k => { const v = Array(target.length).fill(null); for (const i of given) v[i] = target[i];
    placed.slice(0, Math.round(placed.length * Math.min(1, k))).forEach(i => { v[i] = final[i]; }); return toLayers(v); };
  return { perfect, doneFrac, layers: toLayers(final), at };
}
function buildOrder(vox) {
  const left = vox.map((k, i) => k ? i : -1).filter(i => i >= 0), placed = new Set(), out = [];
  const ok = i => { const x = i % N, y = Math.floor(i / N) % N, z = Math.floor(i / (N * N));
    return z === 0 || [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].some(([a, b, c]) => {
      const X = x + a, Y = y + b, Z = z + c; return X >= 0 && Y >= 0 && Z >= 0 && X < N && Y < N && placed.has((Z * N + Y) * N + X); }); };
  while (left.length) { let j = left.findIndex(ok); if (j < 0) j = 0; const i = left.splice(j, 1)[0]; placed.add(i); out.push(i); }
  return out;
}

// "Spot the odd one" in the lobby: some bots tap, usually right if they're good.
export function botGuess(skill) {
  if (Math.random() < .45) return null;
  const right = Math.random() < ({ strong: .8, avg: .6, weak: .4 }[skill] || .6);
  return { right, afterMs: 2500 + Math.random() * 6000 };
}
