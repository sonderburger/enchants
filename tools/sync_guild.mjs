// Refreshes data/guild.json from the Battle.net API (WoW Forever profile data).
// Needs BLIZZARD_CLIENT_ID and BLIZZARD_CLIENT_SECRET. Node 18+.
import { readFile, writeFile } from "node:fs/promises";

const env = process.env;
const REGION = (env.REGION || "us").toLowerCase();
const GUILD = (env.GUILD_SLUG || "sonder").toLowerCase();
const MIN_LEVEL = Number(env.MIN_LEVEL || 1);
const NS = `profile-forever-${REGION}`;
const API = `https://${REGION}.api.blizzard.com`;
const ONY_CHAIN = new Set([4903, 4941, 4974, 6566, 6567, 6568, 6569, 6570, 6582, 6583, 6584, 6585, 6601, 6602]);
const FILE = new URL("../data/guild.json", import.meta.url);
const PRICES = new URL("../data/prices.json", import.meta.url);
const CATALOG = new URL("../data/catalog.json", import.meta.url);
const RULESET = env.RULESET_ID || "1";            // 1 = PvP
const FACTION = (env.AH_FACTION || "horde").toLowerCase();

const CLASS = { 1: "Warrior", 2: "Paladin", 3: "Hunter", 4: "Rogue", 5: "Priest", 7: "Shaman", 8: "Mage", 9: "Warlock", 11: "Druid" };
const SLOT = { HEAD: "Head", NECK: "Necklace", BACK: "Cloak", CHEST: "Chest", WRIST: "Bracer", HANDS: "Gloves", FEET: "Boots", LEGS: "Legs", MAIN_HAND: "Weapon", OFF_HAND: "Off-hand", RANGED: "Ranged" };
const TEMP = /poison|spellstone|firestone|flametongue|frostbrand|windfury|rockbiter|sharpening|weightstone|wizard oil|mana oil|frost oil|shadow oil/i;

if (!env.BLIZZARD_CLIENT_ID || !env.BLIZZARD_CLIENT_SECRET) {
  console.log("No Battle.net credentials set, skipping.");
  process.exit(0);
}

async function token() {
  const r = await fetch("https://oauth.battle.net/token", {
    method: "POST",
    headers: {
      Authorization: "Basic " + Buffer.from(`${env.BLIZZARD_CLIENT_ID}:${env.BLIZZARD_CLIENT_SECRET}`).toString("base64"),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  if (!r.ok) throw new Error(`token: HTTP ${r.status}`);
  return (await r.json()).access_token;
}

const TOKEN = await token();
async function get(path, ns = NS) {
  const url = `${API}${path}?namespace=${ns}&locale=en_US`;
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${TOKEN}` } });
    if (r.status === 404) return null;
    if (r.status === 429 || r.status >= 500) { await new Promise(s => setTimeout(s, 1500 * (i + 1))); continue; }
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return r.json();
  }
  return null;
}

async function pool(list, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < list.length) { const j = i++; await fn(list[j]); } }));
}

// ---- auction house prices (lowest unit buyout for every item the site uses)
async function syncPrices() {
  const DYN = `dynamic-forever-${REGION}`;
  const wanted = new Set(Object.keys(JSON.parse(await readFile(CATALOG, "utf8")).items).map(Number));
  const index = await get(`/data/wow/ruleset/${RULESET}/auctions/`, DYN);
  const houses = index?.auctions || index?.houses || [];
  console.log("auction houses:", JSON.stringify(houses.map(h => [h.id, h.name])));
  if (env.PROBE_HOUSES) {                    // one-off: compare every house of our faction
    for (const h of houses.filter(h => (h.name || "").toLowerCase().includes(FACTION))) {
      const d = await get(`/data/wow/ruleset/${RULESET}/auctions/${h.id}/commodities`, DYN).catch(() => null);
      const m = {};
      for (const a of d?.auctions || []) { const id = a.item?.id; if (![14344, 16204, 16203, 11178, 11176].includes(id)) continue;
        const u = a.unit_price ?? (a.buyout ? Math.round(a.buyout / (a.quantity || 1)) : null); if (u && (!m[id] || u < m[id])) m[id] = u; }
      console.log(`house ${h.id}: ${d?.auctions?.length ?? 0} auctions, sample mins ${JSON.stringify(m)}`);
    }
  }
  const house = (env.AH_HOUSE && { id: env.AH_HOUSE, name: "PvP Horde" }) || houses.find(h => (h.name || "").toLowerCase().includes(FACTION)) || { id: FACTION === "horde" ? 6 : 2 };
  const lists = {}, qty = {};
  const DEPTH = Number(env.PRICE_DEPTH || 50);   // average of the cheapest 50 units, so one odd listing can't skew it
  let seen = 0;
  for (const path of [`/data/wow/ruleset/${RULESET}/auctions/${house.id}`, `/data/wow/ruleset/${RULESET}/auctions/${house.id}/commodities`]) {
    const data = await get(path, DYN).catch(e => { console.log(path, e.message); return null; });
    for (const a of data?.auctions || []) {
      seen++;
      const id = a.item?.id;
      if (!wanted.has(id)) continue;
      const q = a.quantity || 1;
      const unit = a.unit_price ?? (a.buyout ? Math.round(a.buyout / q) : null);
      if (!unit) continue;
      (lists[id] ||= []).push([unit, q]);
      qty[id] = (qty[id] || 0) + q;
    }
  }
  const min = {};
  for (const [id, l] of Object.entries(lists)) {
    l.sort((a, b) => a[0] - b[0]);
    let units = 0, total = 0;
    for (const [unit, q] of l) {
      const take = Math.min(q, DEPTH - units);
      units += take; total += take * unit;
      if (units >= DEPTH) break;
    }
    min[id] = Math.round(total / units);
  }
  const n = Object.keys(min).length;
  console.log(`auctions scanned: ${seen}, priced items: ${n} of ${wanted.size}`);
  if (!n) return;
  await writeFile(PRICES, JSON.stringify({ updated: new Date().toISOString(), source: `Blizzard AH (${house.name || FACTION}), average of the cheapest ${DEPTH}`, p: min, q: qty }));
}
await syncPrices().catch(e => console.log("prices skipped:", e.message));

const old = JSON.parse(await readFile(FILE, "utf8").catch(() => "{}"));
const prev = new Map((old.members || []).map(m => [m.name.toLowerCase(), m]));

const roster = await get(`/data/wow/guild/${GUILD}/roster`);
if (!roster?.members?.length) throw new Error(`no roster for ${GUILD} in ${NS}`);

const members = roster.members.map(({ character: c, rank }) => ({
  name: [c.name, c.surname].filter(Boolean).join(" "),
  slug: c.slug || [c.name, c.surname].filter(Boolean).join("-").toLowerCase(),
  cls: CLASS[c.playable_class?.id] || null,
  level: c.level, rank,
})).filter(m => m.cls && m.level >= MIN_LEVEL);

let ok = 0;
await pool(members, 6, async m => {
  const before = prev.get(m.name.toLowerCase());
  if (before?.spec) m.spec = before.spec;
  if (before?.role) m.role = before.role;
  const eq = await get(`/profile/wow/character/${encodeURIComponent(m.slug)}/equipment`).catch(() => null);
  if (!eq?.equipped_items) {               // keep the last known data for this character
    if (before) Object.assign(m, { items: before.items, ench: before.ench, checked: before.checked, miss: before.miss, inv: before.inv, img: before.img, race: before.race, gender: before.gender });
    return;
  }
  ok++;
  const prof = await get(`/profile/wow/character/${encodeURIComponent(m.slug)}`).catch(() => null);
  if (prof?.race?.name) m.race = prof.race.name;
  if (prof?.gender?.type) m.gender = prof.gender.type;
  if (prof?.active_spec?.name) m.spec = prof.active_spec.name;
  else {                                   // classic-style talents: the tree with the most points
    const sp = await get(`/profile/wow/character/${encodeURIComponent(m.slug)}/specializations`).catch(() => null);
    const groups = sp?.specialization_groups || [];
    const g = groups.find(x => x.is_active) || groups[0];
    const trees = (g?.specializations || sp?.specializations || [])
      .map(t => ({ name: t.specialization_name || t.specialization?.name || t.name, pts: t.spent_points ?? 0 }))
      .filter(t => t.name && t.pts > 0).sort((a, b) => b.pts - a.pts);
    if (trees.length) m.spec = trees[0].name;
  }
  const media = await get(`/profile/wow/character/${encodeURIComponent(m.slug)}/character-media`).catch(() => null);
  const asset = k => media?.assets?.find(a => a.key === k)?.value;
  if (asset("avatar") || asset("main-raw") || asset("main")) m.img = { avatar: asset("avatar"), full: asset("main-raw") || asset("main") };
  // Horde Onyxia attunement: which chain quests are done / in progress (quest log is public on the armory)
  if (m.level >= 50) {
    const base = `/profile/wow/character/${encodeURIComponent(m.slug)}/quests`;
    const [log, done] = await Promise.all([get(base).catch(() => null), get(base + "/completed").catch(() => null)]);
    if (log || done) {
      const pick = list => (list || []).map(q => q.id).filter(id => ONY_CHAIN.has(id));
      m.ony = { done: pick(done?.quests), prog: pick(log?.in_progress) };
    } else if (before?.ony) m.ony = before.ony;
  }
  else if (before?.img) m.img = before.img;
  m.items = {}; m.ench = {}; m.checked = []; m.miss = []; m.inv = {};
  for (const it of eq.equipped_items) {
    const slot = SLOT[it.slot?.type];
    if (!slot) continue;
    m.items[slot] = it.name;
    m.checked.push(slot);
    if (slot === "Weapon" || slot === "Off-hand") m.inv[slot] = it.inventory_type?.type;
    const texts = (it.enchantments || []).map(e => ({ t: (e.display_string || "").replace(/^Enchanted:\s*/i, "").trim(), type: e.enchantment_slot?.type }));
    const perm = texts.find(e => e.t && e.type !== "TEMPORARY" && !TEMP.test(e.t));
    if (perm) m.ench[slot] = perm.t;      // real enchants, armor kits, spikes and spurs count
    else m.miss.push(slot);               // oils, stones, poisons and shaman buffs don't
  }
});

if (!ok) throw new Error("no equipment came back, keeping the old file");
members.sort((a, b) => a.name.localeCompare(b.name));
const out = { updated: new Date().toISOString(), source: "Battle.net armory", guild: { name: old.guild?.name || roster.guild?.name || GUILD, ruleset: roster.guild?.ruleset?.name || old.guild?.ruleset || null, region: REGION }, members };
await writeFile(FILE, JSON.stringify(out));
console.log(`${members.length} characters, ${ok} with gear`);
