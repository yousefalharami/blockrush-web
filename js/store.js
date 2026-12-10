// Remote store config: what the "+" store sheet shows (packs, prices, badges, sale banner) and how many
// free games per day. Loaded from CONFIG.STORE_URL at launch, cached for offline, with built-in defaults.
// With the server it comes from the Supabase table store_config (row id 1, column config: edit it in the
// dashboard to change the store without an app update); otherwise from www/config/store.json.
// In the iOS app, prices shown will come from the App Store (StoreKit, by productId); the JSON price is
// the fallback / web display.
import { CONFIG } from "./config.js";
import { serverOn, select } from "./server.js";

const DEFAULTS = {
  version: 1, freePerDay: 2, banner: null, note: "", onlineBase: 0, minVersion: "0", latestVersion: "0", appStoreUrl: "",
  bots: { on: true, rooms: 2, perfect: [.75, .65, .18], mix: [.25, .5, .25], score: [92, 82, 68] }, leaderboard: "live", rooms: { max: 6, min: 5 },
  highlight: { button: "online", style: "sweep", border: "#fff", glow: "rgba(255,255,255,.35)", shine: "rgba(255,255,255,.7)", colors: ["#fff", "#C2335A", "#7A1230"], speed: 1.4 }, buildTimes: null, showTimes: null,
  packs: [
    { id: "games_5", type: "games", games: 4, title: "4 games", price: "$0.99" },
    { id: "games_15", type: "games", games: 15, title: "15 games", price: "$2.99" },
    { id: "unlimited", type: "subscription", period: "month", title: "Unlimited", price: "$3.99" },
  ],
};
const CACHE = "br.storeCfg";
// Dev only: ?contest=1 on localhost shows the iPhone race with sample text, without turning it on for real players.
const TEST_CONTEST = /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && new URLSearchParams(location.search).has("contest");

// Keep only well-formed fields, so a typo in the remote file can't break the store.
function clean(raw) {
  if (!raw || typeof raw !== "object") return null;
  const str = v => (typeof v === "string" && v.trim() ? v.trim() : null);
  const packs = (Array.isArray(raw.packs) ? raw.packs : []).map(p => p && str(p.title) && str(p.price) ? {
    id: str(p.id) || str(p.title), productId: str(p.productId), type: p.type === "subscription" ? "subscription" : "games",
    games: Number.isFinite(p.games) ? p.games : null, period: str(p.period), title: str(p.title), price: str(p.price),
    wasPrice: str(p.wasPrice), badge: str(p.badge),
  } : null).filter(Boolean);
  const banner = raw.banner && str(raw.banner.text) ? { text: str(raw.banner.text), color: str(raw.banner.color) } : null;
  return {
    version: raw.version || 1, packs: packs.length ? packs : DEFAULTS.packs, banner, note: str(raw.note) || "",
    freePerDay: Number.isInteger(raw.freePerDay) && raw.freePerDay >= 0 && raw.freePerDay <= 50 ? raw.freePerDay : DEFAULTS.freePerDay,
    // Added to the real "players online" count on the Online screen (0 = the real number).
    // App version gate (iOS app): below minVersion → "Update required"; below latestVersion → optional update prompt.
    minVersion: str(raw.minVersion) || "0", latestVersion: str(raw.latestVersion) || "0", appStoreUrl: str(raw.appStoreUrl) || "",
    onlineBase: Number.isInteger(raw.onlineBase) && raw.onlineBase >= 0 && raw.onlineBase <= 10000 ? raw.onlineBase : 0,
    // Admin switches (no in-game UI; edit store_config in Supabase): bots on/off + how often they get 100%
    // [strong, avg, weak]; leaderboard "live" (ranking) or "hidden" (only last month's top 3 until the month ends).
    bots: { on: raw.bots?.on !== false, rooms: Number.isInteger(raw.bots?.rooms) ? raw.bots.rooms : 2,
            perfect: Array.isArray(raw.bots?.perfect) && raw.bots.perfect.length === 3 && raw.bots.perfect.every(n => n >= 0 && n <= 1) ? raw.bots.perfect : DEFAULTS.bots.perfect,
            // share of strong/avg/weak bots and their usual score when not 100%
            mix: Array.isArray(raw.bots?.mix) && raw.bots.mix.length === 3 && raw.bots.mix.every(n => n >= 0 && n <= 1) ? raw.bots.mix : DEFAULTS.bots.mix,
            score: Array.isArray(raw.bots?.score) && raw.bots.score.length === 3 && raw.bots.score.every(n => n >= 0 && n <= 100) ? raw.bots.score : DEFAULTS.bots.score },
    leaderboard: raw.leaderboard === "hidden" ? "hidden" : "live",
    // Main-menu button highlight (admin setting): {button: online|private|challenges|howto|none, style: sweep|spin|pulse|glow,
    // border, glow, shine, colors: [3 for spin], speed (seconds)}. Colours: #hex or rgb()/rgba() only.
    highlight: highlightOf(raw.highlight),
    // Online room size (admin setting): up to `max` players, a match needs `min` to start (user, 2026-11-29: 6 / 5).
    rooms: Number.isInteger(raw.rooms?.max) && raw.rooms.max >= 2 && raw.rooms.max <= 16
      ? { max: raw.rooms.max, min: Number.isInteger(raw.rooms.min) ? Math.max(2, Math.min(raw.rooms.max, raw.rooms.min)) : raw.rooms.max } : DEFAULTS.rooms,
    // Build seconds per shape level (admin setting), e.g. {"very easy": 10, "easy": 20, "medium": 30, "hard": 40}.
    buildTimes: raw.buildTimes && typeof raw.buildTimes === "object" ? raw.buildTimes : null,
    showTimes: raw.showTimes && typeof raw.showTimes === "object" ? raw.showTimes : null,   // memorize seconds per level
    // Prize contest (admin setting, user 2026-12-05): {on, from, to, tab, banner}. On → the leaderboard gets an extra tab
    // (server period "contest" = online wins between from and to, Qatar dates) with the banner text above it.
    contest: raw.contest?.on && str(raw.contest.tab) ? { tab: str(raw.contest.tab), banner: str(raw.contest.banner) || "", to: str(raw.contest.to) || "",
        showGoal: raw.contest.showGoal !== false }   // false hides the "Players X / 1,000" section (admin switch)
      : TEST_CONTEST ? { tab: "iPhone race", banner: "Most Online wins until 2 Feb 2027 wins an iPhone 18 Pro.", to: "2027-02-02", showGoal: true } : null,
  };
}

let current = (() => { try { return clean(JSON.parse(localStorage.getItem(CACHE))); } catch { return null; } })() || DEFAULTS;
const COLOR_RE = /^(#[0-9a-f]{3,8}|rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*(,\s*[\d.]+\s*)?\))$/i;
const colorOf = (c, d) => typeof c === "string" && COLOR_RE.test(c.trim()) ? c.trim() : d;
function highlightOf(h) {
  const d = DEFAULTS.highlight;
  if (!h || typeof h !== "object") return d;
  const cols = Array.isArray(h.colors) ? h.colors : [];
  return { button: ["online", "private", "challenges", "howto", "none"].includes(h.button) ? h.button : d.button,
           style: ["sweep", "spin", "pulse", "glow"].includes(h.style) ? h.style : d.style,
           border: colorOf(h.border, d.border), glow: colorOf(h.glow, d.glow), shine: colorOf(h.shine, d.shine),
           colors: [0, 1, 2].map(i => colorOf(cols[i], d.colors[i])),
           speed: typeof h.speed === "number" && h.speed >= .3 && h.speed <= 20 ? h.speed : d.speed };
}
export const storeConfig = () => current;
// The Online room for a new room: { max, min } from the server (store_config.rooms).
export const onlineRoom = () => current.rooms || DEFAULTS.rooms;
// Memorize/build ms for a shape level: the app's TIER_TIMES, overridden by the server's showTimes (2–30 s) and
// buildTimes (5–120 s) admin settings.
export function tierTimes(tier) {
  const base = CONFIG.TIER_TIMES[tier] || CONFIG.TIER_TIMES.medium, b = current.buildTimes?.[tier], s = current.showTimes?.[tier];
  return { show: Number.isFinite(s) && s >= 2 && s <= 30 ? s * 1000 : base.show,
           build: Number.isFinite(b) && b >= 5 && b <= 120 ? b * 1000 : base.build };
}
// "1.2.10" vs "1.10.0" → negative / 0 / positive (numeric parts).
export function cmpVersion(a, b) {
  const x = String(a).split(".").map(n => parseInt(n, 10) || 0), y = String(b).split(".").map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; }
  return 0;
}

export async function loadStoreConfig() {
  try {
    if (serverOn()) {
      const cfg = clean((await select("store_config", "config"))[0]?.config);
      if (cfg) { current = cfg; try { localStorage.setItem(CACHE, JSON.stringify(cfg)); } catch {} return current; }
    }
    const ctrl = new AbortController(), timer = setTimeout(() => ctrl.abort(), 4000);
    const res = await fetch(CONFIG.STORE_URL || "config/store.json", { cache: "no-store", signal: ctrl.signal });
    clearTimeout(timer);
    const cfg = clean(await res.json());
    if (cfg) { current = cfg; try { localStorage.setItem(CACHE, JSON.stringify(cfg)); } catch {} }
  } catch {}
  return current;
}
