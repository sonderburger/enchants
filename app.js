"use strict";
/* Raid Kit Planner */

const CLASSES = {
  Warrior: { id: 1, color: "#C69B6D" }, Paladin: { id: 2, color: "#F48CBA" }, Hunter: { id: 3, color: "#AAD372" },
  Rogue: { id: 4, color: "#FFF468" }, Priest: { id: 5, color: "#FFFFFF" }, Shaman: { id: 7, color: "#0070DD" },
  Mage: { id: 8, color: "#3FC7EB" }, Warlock: { id: 9, color: "#8788EE" }, Druid: { id: 11, color: "#FF7C0A" },
};
const SLOT_ORDER = ["Weapon", "Off-hand", "Ranged", "Head", "Necklace", "Cloak", "Chest", "Bracer", "Gloves", "Legs", "Boots"];
const ARMOR = { Head: "Head", Necklace: "Necklace", Cloak: "Cloak", Chest: "Chest", Bracer: "Bracer", Gloves: "Gloves", Legs: "Legs", Boots: "Boots" };
// plain "Weapon -" enchants go on any weapon, "2H Weapon -" only on two-handers
const inGroup = (e, g) => e.g === g || (g === "2H" && e.g === "1H") || (e.gs && e.gs.includes(g));
const SETUP_GROUPS = {
  "2H": { Weapon: "2H", ...ARMOR },
  "DW": { Weapon: "1H", "Off-hand": "1H", ...ARMOR },
  "1H+Shield": { Weapon: "1H", "Off-hand": "Shield", ...ARMOR },
  "1H+OH": { Weapon: "1H", "Off-hand": "Held", ...ARMOR },
  "1H": { Weapon: "1H", ...ARMOR },
};
// enchantable slots for the current setup (ranged hunters also get their bow or gun)
function slotGroups() { const g = SETUP_GROUPS[S.setup] || {}; return S.spec?.ranged ? { ...g, Ranged: "Ranged" } : g; }
// weapon setups a spec actually uses (from its BiS list), plus whatever the character has equipped right now
function allowedSetups(spec) {
  const list = [...(spec.weapons || [spec.weapon])];
  const worn = setupFromMember(S.member);
  if (worn && !list.includes(worn)) list.push(worn);
  return list;
}
function fitSetup(setup, spec) {
  const ok = allowedSetups(spec);
  if (ok.includes(setup)) return setup;
  if (setup === "1H" && ok.includes("1H+OH")) return "1H+OH";
  if (setup === "1H" && ok.includes("1H+Shield")) return "1H+Shield";
  return ok[0];
}
function fillSetupSelect(spec) {
  const ok = allowedSetups(spec);
  for (const o of $("#weapon").options) { o.hidden = o.disabled = !ok.includes(o.value); }
  $("#weapon").disabled = ok.length < 2;
}
const SLOT_LABEL = { Weapon: "Main hand", "Off-hand": "Off hand", Ranged: "Ranged" };
const GROUP_LABEL = { "2H": "Two-hander", "1H": "One-hand weapon", Shield: "Shield", Held: "Held off-hand" };

const ICON = n => `https://wow.zamimg.com/images/wow/icons/large/${n}.jpg`;
const classIcon = c => ICON("classicon_" + c.toLowerCase());
const armoryUrl = m => `https://worldofwarcraft.blizzard.com/en-us/forever/${S.guild?.guild?.region || "us"}/armory/character/${encodeURIComponent(m.slug || m.name.toLowerCase().replace(/\s+/g, "-"))}`;
function ago(iso) {
  const s = Math.max(0, (Date.now() - new Date(iso)) / 1000);
  if (s < 90) return "just now";
  const m = Math.round(s / 60); if (m < 90) return `${m} minutes ago`;
  const h = Math.round(m / 60); if (h < 36) return `${h} hour${h > 1 ? "s" : ""} ago`;
  const d = Math.round(h / 24); return `${d} day${d > 1 ? "s" : ""} ago`;
}
const $ = s => document.querySelector(s);
const SHOW_CONS = false;   // consumables are switched off until the enchanting part is finished
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
};

const S = {
  cat: null, guild: null, mode: "guild",
  member: null, cls: null, spec: null, setup: "2H",
  ench: {},            // slot -> enchant key
  cons: {},            // category -> Set(item ids)
  qty: {},             // category -> number
  upgrade: false,
  preset: "budget",    // which button is lit: "budget", "bis" or null for a custom pick
};
function markPreset(p) {
  S.preset = p;
  $("#btn-budget").classList.toggle("active", p === "budget");
  $("#btn-bis").classList.toggle("active", p === "bis");
  $("#ebudget-wrap").classList.toggle("unlimited", p === "bis");
}
/* ---- budget slider animations ---- */
let sliderAnim = 0;
function animateSlider(to, ms, ease, done) {
  const input = $("#ebudget"), out = $("#ebudget-out");
  const from = +input.value, t0 = performance.now(), id = ++sliderAnim;
  const step = now => {
    if (id !== sliderAnim) return;
    const t = Math.min(1, (now - t0) / ms), v = from + (to - from) * ease(t);
    input.value = Math.round(v); out.textContent = Math.round(v) + "g";
    if (t < 1) requestAnimationFrame(step); else done?.();
  };
  requestAnimationFrame(step);
}
const easeOutBack = t => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2);
const easeInQuart = t => t * t * t * t;
const easeOutCubic = t => 1 - Math.pow(1 - t, 3);      // glides straight to the target, no overshoot
function rerunPreset() {
  const p = S.preset;
  if (p === "bis") bisEnchants(); else autoEnchants(+$("#ebudget").value);
  markPreset(p); renderAll();
}
function setBop(on) { S.bop = on; $("#bop").checked = on; }
function budgetLoadout(animate = true) {
  setBop(false);
  // find where the cheapest good kit sits between 5g and 10g: the smallest budget that gets 95% of what 10g buys
  const top = autoEnchants(10, true).score;
  let pick = 10;
  for (let g = 5; g <= 10; g += 0.5) if (autoEnchants(g, true).score >= top * .95) { pick = g; break; }
  const spend = Math.max(5, Math.min(10, Math.ceil(autoEnchants(pick, true).cost / 10000)));
  autoEnchants(spend); markPreset("budget");                // picks land right away, the slider catches up
  if (!animate) { sliderAnim++; $("#ebudget").value = spend; $("#ebudget-out").textContent = spend + "g"; renderAll(); return; }
  animateSlider(spend, 900, easeOutCubic, () => { renderAll(); pulse($("#ebudget-wrap"), "calibrated"); });
}
// unlimited = the guide's pick for every slot (falling back to the best we can make), not just the priciest
function unlimitedBudget(animate = true) {
  setBop(true);
  const max = +$("#ebudget").max;
  bisEnchants(); markPreset("bis");
  if (!animate) { sliderAnim++; $("#ebudget").value = max; $("#ebudget-out").textContent = "∞"; renderAll(); return; }
  animateSlider(max, 260, easeInQuart, () => {
    $("#ebudget-out").textContent = "∞";
    renderAll();
    pulse($(".controls"), "slam");
    pulse($("#ebudget-out"), "boom");
    sparks($("#ebudget"));
  });
}
function sparks(input) {
  const r = input.getBoundingClientRect(), x0 = r.right - 10, y0 = r.top + r.height / 2;
  for (let i = 0; i < 26; i++) {
    const s = document.createElement("i");
    s.className = "spark";
    s.style.left = x0 + "px"; s.style.top = y0 + "px";
    document.body.append(s);
    const a = (-Math.PI / 2) + (Math.random() - .35) * Math.PI * 1.1;   // mostly up and to the right
    const v = 60 + Math.random() * 120, dx = Math.cos(a) * v, dy = Math.sin(a) * v;
    s.animate([
      { transform: "translate(-50%,-50%) scale(1)", opacity: 1 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(.9)`, opacity: 1, offset: .55 },
      { transform: `translate(calc(-50% + ${dx * 1.3}px), calc(-50% + ${dy + 70}px)) scale(.3)`, opacity: 0 },
    ], { duration: 550 + Math.random() * 450, easing: "cubic-bezier(.15,.7,.4,1)" }).onfinish = () => s.remove();
  }
}
function pulse(node, cls) { node.classList.remove(cls); void node.offsetWidth; node.classList.add(cls); }

/* ------------------------------------------------------------------ money */
function money(c, short) {
  if (c == null || !isFinite(c)) return "?";
  c = Math.round(c);
  const g = Math.floor(c / 10000), s = Math.floor((c % 10000) / 100), cp = c % 100;
  if (g) return short || g >= 10 ? `${g}g${s ? " " + s + "s" : ""}` : `${g}g ${s}s`;
  if (s) return `${s}s${cp ? " " + cp + "c" : ""}`;
  return `${cp}c`;
}
const price = id => S.cat.items[id]?.p ?? null;
const iname = id => S.cat.items[id]?.n ?? `Item ${id}`;

/* ------------------------------------------------------------------ scoring */
const ALLSTATS = ["str", "agi", "sta", "int", "spi"];
function score(key, spec, slot) {
  const e = S.cat.enchants[key], w = spec.w;
  let s = 0;
  for (const [t, v] of Object.entries(e.t)) {
    if (t === "allstats") s += v * ALLSTATS.reduce((a, k) => a + (w[k] || 0), 0);
    else if (t.startsWith("school_")) s += v * (w[t] ?? (w.sp ? w.sp * .15 : 0));
    else if (t === "res") s += v * .08;
    else if (t === "threatDown") s += spec.role === "Tank" ? -5 : spec.role === "Melee" ? 3 : 5;
    else s += v * (w[t] || 0);
  }
  const bis = spec.bis[slot] || [];
  if (s > 0 && bis[0] === key) s *= 1.15; else if (s > 0 && bis.includes(key)) s *= 1.05;
  return s;
}
function enchantCost(key) {
  const e = S.cat.enchants[key];
  let c = 0, unknown = false;
  for (const [id, q] of e.m) { if (S.cat.items[id]?.bop) continue; const p = price(id); if (p == null) unknown = true; else c += p * q; }
  return { c, unknown };
}

/* ------------------------------------------------------------------ guild enchant matching */
const WORDS = [
  [/all stats|all attributes/, "allstats"], [/all resist/, "allres"], [/strength/, "str"], [/agility/, "agi"],
  [/stamina/, "sta"], [/intellect/, "int"], [/spirit/, "spi"], [/defense/, "def"], [/armor/, "armor"],
  [/attack power/, "ap"], [/healing/, "heal"], [/spell power|spell damage|damage and healing/, "sp"], [/mana (per|every) 5|mp5/, "mp5"],
  [/arcane (spell )?damage/, "school_arcane"], [/fire (spell )?damage/, "school_fire"], [/frost (spell )?damage/, "school_frost"],
  [/holy (spell )?damage/, "school_holy"], [/nature (spell )?damage/, "school_nature"], [/shadow (spell )?damage/, "school_shadow"],
  [/(weapon )?damage/, "dmg"],
];
const NAMED = [
  [/crusader/, "Crusader"], [/fiery/, "Fiery Weapon"], [/icy chill/, "Icy Chill"], [/lifesteal/, "Lifestealing"],
  [/unholy/, "Unholy Weapon"], [/revelation/, "Revelation"], [/insight/, "Insight"], [/recovery/, "Recovery"],
  [/winter'?s might/, "Winter's Might"], [/spellblasting/, "Spellblasting"], [/minor speed/, "Minor Speed"],
  [/run speed|movement speed|speed/, "Speed"], [/subtlety|threat/, "Subtlety"], [/haste/, "Minor Haste"],
  [/thorium spike/, "Thorium Shield Spike"], [/mithril spike/, "Mithril Shield Spike"], [/iron spike/, "Iron Shield Spike"],
  [/block/, "Lesser Block"], [/critical/, "Critical Strike"], [/dodge/, "Dodge"],
];
function matchEnchant(text, group) {
  const t = text.toLowerCase();
  const cands = Object.entries(S.cat.enchants).filter(([, e]) => inGroup(e, group));
  if (group === "Ranged") {                      // armory says "Scope (+7 Damage)"
    const n = Number(t.match(/\+\s*(\d+)/)?.[1]), key = /hit|crit/.test(t) ? "rhit" : "rdmg";
    const hit = cands.find(([, e]) => e.t[key] === (key === "rhit" ? e.t.rhit : n));
    return hit?.[0] ?? null;
  }
  const named = t.match(/^enchant (.+?)\s*(\(|$)/);
  if (named) { const hit = cands.find(([, e]) => e.n.toLowerCase() === named[1]); if (hit) return hit[0]; }
  for (const [re, nm] of NAMED) if (re.test(t)) {
    const hit = cands.filter(([, e]) => e.n.toLowerCase().endsWith(" - " + nm.toLowerCase()) || e.n.toLowerCase() === nm.toLowerCase());
    if (hit.length) return hit[0][0];
  }
  const tags = {};
  for (const part of t.split(/,| and /)) {
    const num = part.match(/[+-]?\s*(\d+)/);
    if (!num) continue;
    for (const [re, k] of WORDS) if (re.test(part)) { tags[k] = (tags[k] || 0) + Number(num[1]); break; }
  }
  if (!Object.keys(tags).length) return null;
  const same = (a, b) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => a[k] === b[k]);
  const hit = cands.filter(([, e]) => same(e.t, tags)).sort((a, b) => b[1].k - a[1].k);
  return hit[0]?.[0] ?? null;
}
// wowaudit gives item names, not item types, so the weapon setup is a best guess the user can change
const SHIELDY = /buckler|shield|aegis|bulwark|immovable object|defender|barrier|bastion|protector/i;
function setupFromMember(m) {
  if (m?.inv?.Weapon) {
    const mh = m.inv.Weapon, oh = m.inv["Off-hand"];
    if (mh === "TWOHWEAPON") return "2H";
    if (oh === "SHIELD") return "1H+Shield";
    if (oh === "HOLDABLE") return "1H+OH";
    if (oh) return "DW";
    return "1H";
  }
  if (!m?.items) return null;
  const mh = m.items.Weapon, oh = m.items["Off-hand"];
  if (!oh) return mh ? "2H" : null;
  if (SHIELDY.test(oh)) return "1H+Shield";
  if (["Warrior", "Rogue", "Hunter"].includes(m.cls) || (m.cls === "Shaman" && m.role === "Melee")) return "DW";
  if (m.cls === "Paladin" || m.cls === "Shaman") return "1H+Shield";
  return "1H+OH";
}
function current(slot) {          // what the selected guild member already has in a slot
  const m = S.member;
  if (!m) return null;
  const group = slotGroups()[slot];
  if ((slot === "Weapon" || slot === "Off-hand" || slot === "Necklace") && !m.items?.[slot]) return { empty: true };
  if (m.checked) {                                     // full per-slot lookup from wowaudit
    if (!m.checked.includes(slot)) return { unknown: true };
    if (!m.ench?.[slot]) return { missing: true };
  } else {
    if (m.miss?.includes(slot)) return { missing: true };
    if (slot === "Necklace" || (slot === "Off-hand" && S.setup === "1H+OH")) return { unknown: true };
  }
  let text = m.ench?.[slot] || null;
  const key = text && group ? matchEnchant(text, group) : null;
  if (text && !key && /armor \+\d+/i.test(text) && /and/i.test(text)) text = `Armor kit (${text})`;
  return { text: text || "enchanted", key };
}

/* ------------------------------------------------------------------ option lists */
function slotOptions(slot, trim, full) {      // full: every option, not just the good-value ones (for the ranked lists)
  const spec = S.spec, group = slotGroups()[slot];
  if (!group) return [];
  const all = Object.entries(S.cat.enchants).filter(([, e]) => inGroup(e, group))
    .map(([k, e]) => ({ k, e, s: score(k, spec, slot), ...enchantCost(k) })).filter(o => o.s > 0)
    .filter(o => S.bop || !o.e.bop || o.k === current(slot)?.key)
    .filter(o => !(slot === "Chest" && /Armor Kit/.test(o.e.n) && !(spec.bis.Chest || []).includes(o.k) && o.k !== current(slot)?.key));
  if (full) return all.sort((a, b) => a.s - b.s || a.c - b.c);
  const known = all.filter(o => o.e.k).sort((a, b) => (a.c - b.c) || (b.s - a.s));
  const keep = new Map(); let best = 0;
  for (const o of known) if (o.s > best + 1e-9) { keep.set(o.k, o); best = o.s; }
  for (const k of spec.bis[slot] || []) { const o = all.find(x => x.k === k); if (o) keep.set(k, o); }
  const cur = current(slot);
  if (cur?.key) { const o = all.find(x => x.k === cur.key); if (o) keep.set(o.k, o); }
  const top = Math.max(0, ...[...keep.values()].map(o => o.s));
  const must0 = new Set([...(spec.bis[slot] || []), cur?.key]);
  // keep cheap small upgrades too (a +5 Int staff is still better than nothing); the slot lists filter by budget
  let list = [...keep.values()].sort((a, b) => a.s - b.s || a.c - b.c);
  if (trim && list.length > 3) {      // show 3: the current pick, the guide's pick, then the best of the rest
    const keep = new Set([S.ench[slot], (spec.bis[slot] || []).find(k => list.some(o => o.k === k && o.e.k))].filter(Boolean));
    for (const o of [...list].reverse()) { if (keep.size >= 3) break; if (o.e.k) keep.add(o.k); }
    if (cur?.key) keep.add(cur.key);                // what they already have is always shown
    list = list.filter(o => keep.has(o.k));
  }
  return list;
}
function activeSlots() { return SLOT_ORDER.filter(s => slotGroups()[s]); }
function slotLocked(slot) {        // guild mode: slot already enchanted and we're not upgrading
  const cur = current(slot);
  return !!cur && (cur.empty || (!!cur.text && !S.upgrade));
}

/* ------------------------------------------------------------------ auto pickers */
function autoEnchants(budgetG, dry) {
  let left = budgetG * 10000;
  const state = {};
  const opts = {};
  for (const slot of activeSlots()) {
    if (slotLocked(slot)) continue;
    const cur = current(slot);
    const base = cur?.key ? score(cur.key, S.spec, slot) : 0;
    opts[slot] = slotOptions(slot).filter(o => o.e.k && !o.unknown && o.s > base && o.k !== cur?.key);
    state[slot] = { s: base, c: 0, k: null };
  }
  for (;;) {
    let pick = null;
    for (const [slot, list] of Object.entries(opts)) for (const o of list) {
      const ds = o.s - state[slot].s, dc = o.c - state[slot].c;
      if (ds <= 0 || dc > left) continue;
      const r = dc <= 0 ? Infinity : ds / dc;
      if (!pick || r > pick.r || (r === pick.r && ds > pick.ds)) pick = { slot, o, r, ds, dc };
    }
    if (!pick) break;
    left -= pick.dc;
    state[pick.slot] = { s: pick.o.s, c: pick.o.c, k: pick.o.k };
  }
  const picks = {};
  let score = 0, cost = 0;
  for (const [slot, st] of Object.entries(state)) { if (st.k) { picks[slot] = st.k; cost += st.c; } score += st.s; }
  if (!dry) S.ench = picks;
  return { picks, score, cost };
}
function bisEnchants() {
  S.ench = {};
  for (const slot of activeSlots()) {
    if (slotLocked(slot)) continue;
    const opts = slotOptions(slot).filter(o => o.e.k);
    const want = (S.spec.bis[slot] || []).find(k => opts.some(o => o.k === k));
    const pick = want || opts.at(-1)?.k;
    if (pick && pick !== current(slot)?.key) S.ench[slot] = pick;
  }
}
function autoConsumables(budgetG) {
  if (!SHOW_CONS) { S.cons = {}; return; }
  let left = budgetG * 10000;
  S.cons = {};
  for (const c of S.spec.cons) {
    S.cons[c.cat] = new Set();
    const q = S.qty[c.cat] ?? c.q;
    for (const id of c.ids) {
      const p = price(id);
      if (p == null) continue;
      if (p * q <= left) { S.cons[c.cat].add(id); left -= p * q; break; }
    }
  }
}

/* ------------------------------------------------------------------ rendering */
let tipEl;
function tip(ev, html) {
  if (!tipEl) { tipEl = el("div", { class: "tip", role: "tooltip" }); document.body.append(tipEl); }
  if (!html) { tipEl.hidden = true; return; }
  tipEl.innerHTML = html; tipEl.hidden = false;
  const r = tipEl.getBoundingClientRect();
  let x = ev.clientX + 14, y = ev.clientY + 14;
  if (x + r.width > innerWidth - 8) x = ev.clientX - r.width - 14;
  if (y + r.height > innerHeight - 8) y = ev.clientY - r.height - 14;
  tipEl.style.left = x + "px"; tipEl.style.top = y + "px";
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
function matsTip(key) {
  const e = S.cat.enchants[key];
  const rows = e.m.map(([id, q]) => `<tr><td>${q}× ${esc(iname(id))}</td><td>${price(id) == null ? "no AH price" : money(price(id) * q)}</td></tr>`).join("");
  return `<b>${esc(e.n)}</b> <span style="color:#6aa9ff">${esc(e.st)}</span><table>${rows}</table>` +
    (e.k ? "" : `<div style="color:#e46a5e;margin-top:4px">Burger doesn't have this recipe yet.</div>`);
}

function renderEnchants() {
  const box = $("#enchant-rows"); box.replaceChildren();
  for (const slot of activeSlots()) {
    const group = slotGroups()[slot];
    const cur = current(slot);
    const opts = slotOptions(slot, true);
    const label = el("div", { class: "slot" }, el("b", { text: SLOT_LABEL[slot] || slot }));
    if (slot === "Weapon" || slot === "Off-hand") label.append(el("div", { class: "have", style: "color:var(--muted)", text: GROUP_LABEL[group] }));
    if (cur?.empty) label.append(el("div", { class: "have", text: "nothing equipped" }));
    else if (cur?.unknown) label.append(el("div", { class: "have", style: "color:var(--muted)", text: "not tracked - check in game" }));
    else if (cur?.missing) label.append(el("div", { class: "have miss", text: "✗ no enchant" }));
    else if (cur?.text) label.append(el("div", { class: "have ok", text: "✓ " + cur.text }));
    const row = el("div", { class: "opts", role: "group", "aria-label": slot });
    const locked = slotLocked(slot);
    if (cur?.text && cur.text !== "enchanted" && !opts.some(o => o.k === cur.key)) {
      const [nm, st] = cur.text.replace(/^Enchant [^-]+- /, "").split(/ \((.*)\)$/);
      row.append(el("div", { class: "opt current", title: "What this character has now" },
        el("span", { class: "on", text: nm }), el("span", { class: "st", text: st || "" }), el("span", { class: "pr", text: "current" })));
    }
    for (const o of opts) {
      const owned = cur?.key === o.k;
      const bisIdx = (S.spec.bis[slot] || []).indexOf(o.k);
      const checked = S.ench[slot] === o.k;
      const name = o.e.n.replace(/^(2H Weapon|Weapon|Bracer|Chest|Cloak|Gloves|Boots|Shield|Necklace|Off-Hand) - /, "");
      const b = el("button", {
        class: "opt" + (o.e.k ? "" : " locked") + (owned ? " owned" : ""), role: "checkbox",
        "aria-checked": checked ? "true" : "false", "aria-disabled": (!o.e.k || owned || (locked && !owned)) ? "true" : null,
        onclick: () => {
          if (!o.e.k || owned) return;
          S.ench[slot] = checked ? null : o.k; markPreset(null);
          if (!S.ench[slot]) delete S.ench[slot];
          renderAll();
        },
        onmousemove: ev => tip(ev, matsTip(o.k)), onmouseleave: ev => tip(ev, null),
      },
        el("span", { class: "on", text: name }),
        el("span", { class: "st", text: o.e.st }),
        el("span", { class: "pr" }, owned ? "you have this" : el("b", { text: (o.unknown ? "≥ " : "") + money(o.c) })),
        bisIdx >= 0 || !o.e.k || o.e.x ? el("span", { class: "tag", title: o.e.x ? "Buy on the AH and apply it yourself" : bisIdx === 0 ? "Guide's top pick" : bisIdx > 0 ? "Guide alternative" : "Burger doesn't have this recipe" },
          (bisIdx === 0 ? "★" : bisIdx > 0 ? "☆" : "") + (o.e.x ? " AH" : "") + (o.e.k ? "" : "🔒")) : null);
      row.append(b);
    }
    if (!opts.length) row.append(el("div", { class: "none", text: "No useful enchant for this spec." }));
    box.append(el("div", { class: "row" }, label, row));
  }
}

/* ---- body map: every enchant slot pointed at the character, with its options underneath ---- */
const VATS = { left: ["Necklace", "Chest", "Bracer", "Weapon", "Legs"], right: ["Head", "Cloak", "Gloves", "Off-hand", "Ranged", "Boots"] };
// where each slot's line lands on the render (% of the 480x720 box), by race and gender
const ANCHORS = {
  "Troll-MALE":    { Necklace: [50, 39.5], Chest: [50, 46], Bracer: [32, 52], Weapon: [26, 62.5], Legs: [50, 66], Cloak: [65, 34], Gloves: [71.5, 57], "Off-hand": [74, 62], Boots: [60, 79] },
  "Troll-FEMALE":  { Necklace: [47, 37], Chest: [47.5, 42], Bracer: [35, 51.5], Weapon: [32, 55.5], Legs: [47, 64], Cloak: [55, 37.5], Gloves: [63, 51.5], "Off-hand": [60, 54.5], Boots: [44, 79] },
  "Tauren-MALE":   { Head: [44.5, 39], Necklace: [45, 46], Chest: [46.5, 50], Bracer: [25.5, 56.5], Weapon: [21, 63.5], Legs: [47.5, 66], Cloak: [63, 42], Gloves: [72.5, 58], "Off-hand": [74, 65], Boots: [56, 78.5] },
  "Tauren-FEMALE": { Necklace: [45, 38.5], Chest: [47, 43.5], Bracer: [32, 51.5], Weapon: [28, 59.5], Legs: [46, 62], Cloak: [60, 39], Gloves: [66, 56], "Off-hand": [70, 58], Boots: [44, 77] },
  "Undead-MALE":   { Head: [43, 38.5], Necklace: [44.5, 44.5], Chest: [48.5, 48.5], Bracer: [36, 54], Weapon: [33, 59], Legs: [43, 66], Cloak: [55, 43], Gloves: [62, 59], "Off-hand": [54, 62.5], Boots: [40, 76.5] },
  "Undead-FEMALE": { Necklace: [47.7, 44.5], Chest: [47, 48.5], Bracer: [37.7, 54.7], Weapon: [35, 61], Legs: [46.5, 67.5], Cloak: [56.5, 42], Gloves: [61, 57], "Off-hand": [63.5, 62.5], Boots: [44, 79] },
  "Orc-MALE":      { Head: [42.5, 38], Necklace: [45, 43], Chest: [46.5, 47], Bracer: [29.6, 55], Weapon: [24.4, 60], Legs: [40, 64], Cloak: [58, 43], Gloves: [69, 56], "Off-hand": [76.5, 59], Boots: [63, 78] },
  "Orc-FEMALE":    { Head: [49, 35], Necklace: [49, 40], Chest: [48.5, 45.5], Bracer: [37, 52.5], Weapon: [34.5, 58.5], Legs: [44, 61.5], Cloak: [59, 40], Gloves: [62, 54], "Off-hand": [63.5, 58], Boots: [42, 78.5] },
  "Windshaper Skyborne-FEMALE": { Head: [50, 37], Necklace: [50, 40.5], Chest: [50, 45], Bracer: [42.5, 53], Weapon: [39, 60], Legs: [46.5, 63], Cloak: [57, 42.5], Gloves: [58, 57], "Off-hand": [60, 60], Boots: [52.5, 78.5] },
  "Windshaper Skyborne-MALE": { Head: [46.5, 34], Necklace: [45.5, 38.5], Chest: [46.5, 43], Bracer: [38, 51], Weapon: [30, 61], Legs: [45, 65], Cloak: [55.5, 40], Gloves: [58, 55], "Off-hand": [60, 58], Boots: [41, 78.5] },
  // weapon-setup tweaks on top of the race one (what's held in the off hand changes where it sits)
  "Undead-MALE|1H+Shield":   { Gloves: [58, 55], "Off-hand": [66, 56] },
  "Undead-FEMALE|DW":        { "Off-hand": [58.5, 61.5] },
  "Tauren-MALE|DW":          { "Off-hand": [73, 65] },
  "Tauren-MALE|1H+Shield":   { "Off-hand": [79, 56] },
  default:         { Necklace: [44, 41.5], Chest: [46, 48], Bracer: [32, 54.6], Weapon: [27, 60.6], Legs: [47, 66], Cloak: [61, 40], Gloves: [66, 54.6], "Off-hand": [71, 58.6], Boots: [54, 79] },
  outline:         { Necklace: [50, 21], Chest: [45, 30], Bracer: [29, 45], Weapon: [26, 53], Legs: [44, 72], Cloak: [66, 25], Gloves: [72, 49], "Off-hand": [74, 54], Boots: [56, 95] },
};
// head sits a little above the neck on every model
for (const a of Object.values(ANCHORS)) if (a.Necklace) a.Ranged ||= [a.Cloak[0] + 4, a.Cloak[1] + 6];   // bow or gun slung on the back
for (const a of Object.values(ANCHORS)) if (a.Necklace) a.Head ||= [a.Necklace[0] + 1, a.Necklace[1] - (a === ANCHORS.outline ? 11 : 7)];
const VATS_NAME = { Ranged: "ranged", Head: "head", Necklace: "neck", Chest: "chest", Bracer: "wrists", Weapon: "main hand", Legs: "legs",
  Cloak: "back", Gloves: "hands", "Off-hand": "off hand", Boots: "feet" };
const shortName = n => n.replace(/^Enchant [^-]+- /, "").replace(/ \(.*\)$/, "").replace(/^(2H Weapon|Weapon|Bracer|Chest|Cloak|Gloves|Boots|Shield|Necklace|Off-Hand) - /, "");
function vatsState(slot) {
  if (!slotGroups()[slot]) return { code: "-", cls: "na", line1: "nothing to enchant" };
  const cur = current(slot);
  const queued = !!S.ench[slot];
  if (cur?.empty) return { code: "-", cls: "na", line1: "nothing equipped" };
  if (cur?.missing) return { code: queued ? "⚙️" : "❌", cls: queued ? "plan" : "miss", line1: "no enchant" };
  if (cur?.unknown) return { code: queued ? "⚙️" : "❔", cls: queued ? "plan" : "unk", line1: "not tracked" };
  if (cur?.text) {
    const k = cur.key && S.cat.enchants[cur.key];
    return { code: queued ? "⚙️" : "✅", cls: queued ? "plan" : "ok", line1: k ? `${shortName(k.n)} · ${k.st}` : shortName(cur.text) };
  }
  return { code: queued ? "⚙️" : "·", cls: queued ? "plan" : "unk", line1: queued ? "queued" : "pick an enchant" };
}
function vatsOptions(slot) {
  if (!slotGroups()[slot] || current(slot)?.empty) return [];
  const cur = current(slot);
  const lim = S.preset === "bis" ? Infinity : +$("#ebudget").value * 10000;      // only what fits the budget
  const ranked = slotOptions(slot, false, true).filter(o => o.k === cur?.key || o.k === S.ench[slot] || (o.e.k && o.c <= lim && (!o.unknown || lim === Infinity)))
    .sort((a, b) => b.s - a.s || a.c - b.c);
  ranked.forEach((o, i) => { o.rank = i + 1; o.owned = o.k === cur?.key; });
  const keep = ranked.slice(0, 3);
  const sel = S.ench[slot] && ranked.find(o => o.k === S.ench[slot]);
  if (sel && !keep.includes(sel)) keep[keep.length ? keep.length - 1 : 0] = sel;   // the queued pick always shows
  const own = ranked.find(o => o.owned);
  if (own && !keep.includes(own)) keep.push(own);                                  // what they have, at its real rank
  return keep.sort((a, b) => a.rank - b.rank);
}
function renderVats() {
  const box = $("#vats");
  const m = S.member;
  const img = m?.img?.full;
  const slots = [...VATS.left, ...VATS.right];
  const states = Object.fromEntries(slots.map(s => [s, vatsState(s)]));
  const live = slots.filter(s => states[s].cls !== "na");
  const have = live.filter(s => current(s)?.text).length;
  const queued = live.filter(s => S.ench[s]).length;
  const col = side => el("div", { class: "vats-col " + side }, ...VATS[side].filter(slot => states[slot].cls !== "na").map(slot => {   // e.g. no off-hand box for two-handers
    const st = states[slot];
    const opts = vatsOptions(slot);
    const bis = S.spec.bis[slot] || [];
    if (st.cls === "miss" && !opts.length) st.line1 = "no enchant within budget";
    return el("div", { class: "vats-tag " + st.cls, "data-slot": slot },
      el("div", { class: "head", title: st.line1 },
        el("span", { class: "code", text: st.code }),
        el("span", { class: "txt" }, el("b", { text: VATS_NAME[slot] }), el("span", { text: st.line1 }))),
      opts.length ? el("ul", { class: "vopts" }, ...opts.map(o => {
        const q = S.ench[slot] === o.k;
        return el("li", {}, el("button", {
          class: "vopt" + (q ? " queued" : "") + (o.owned ? " owned" : ""), "aria-pressed": q ? "true" : "false",
          title: o.owned ? "What this character has now" : q ? "Queued - click to remove" : "Click to queue",
          onclick: () => { if (o.owned) return; if (q) delete S.ench[slot]; else S.ench[slot] = o.k; markPreset(null); renderAll(); },
          onmousemove: ev => tip(ev, matsTip(o.k)), onmouseleave: ev => tip(ev, null) },
          el("span", { class: "q", text: o.owned ? "✅" : q ? "⚙️" : `#${o.rank}` }),
          el("span", { class: "nm", text: shortName(o.e.n) + (bis[0] === o.k ? " ★" : "") + (o.e.x === 1 && !o.owned ? " (AH)" : "") + (o.e.bop && !o.owned ? " · BoP" : "") + (o.owned ? ` · yours #${o.rank}` : "") }),
          el("span", { class: "st", text: o.e.st }),
          el("span", { class: "pr", text: o.owned ? "have it" : o.unknown && !o.c ? "no AH price" : (o.unknown ? "≥" : "") + money(o.c, true) })));
      })) : null);
  }));
  const rk = `${m?.race}-${m?.gender}`;
  const anchorSet = img ? { ...(ANCHORS[rk] || ANCHORS.default), ...(ANCHORS[`${rk}|${S.setup}`] || {}) } : ANCHORS.outline;
  const fig = el("div", { class: "vats-fig", "data-anchors": JSON.stringify(anchorSet) },
    el("img", { class: img ? "render" : "outline", src: img || "figure.svg", alt: m ? m.name : "",
      onerror: e => { e.target.src = "figure.svg"; e.target.className = "outline"; e.target.parentNode.dataset.anchors = JSON.stringify(ANCHORS.outline); requestAnimationFrame(drawVatsLines); } }),
    (() => { const v = document.createElementNS("http://www.w3.org/2000/svg", "svg"); v.setAttribute("class", "vats-lines"); return v; })());
  if (img) checkBlankRender(img, fig);
  box.replaceChildren(
    el("div", { class: "vats-head" },
      el("span", { text: m ? `Target: ${m.name}` : "Target" }),
      el("span", { text: `${have}/${live.length} enchanted · ${queued} queued` })),
    el("div", { class: "vats-body" }, col("left"), fig, col("right")));
  requestAnimationFrame(drawVatsLines);
  window.tickPrices?.();
}
// Blizzard sometimes serves an empty (fully transparent) render; fall back to the outline figure
function checkBlankRender(src, fig) {
  const p = new Image();
  p.crossOrigin = "anonymous";
  p.onload = () => {
    let blank = p.naturalWidth < 50;
    if (!blank) try {
      const c = document.createElement("canvas"); c.width = 60; c.height = 90;
      const x = c.getContext("2d"); x.drawImage(p, 0, 0, 60, 90);
      const d = x.getImageData(0, 0, 60, 90).data; blank = true;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 20) { blank = false; break; }
    } catch { return; }
    if (blank && fig.isConnected) fig.querySelector("img")?.dispatchEvent(new Event("error"));
  };
  p.src = src;
}
function drawVatsLines() {
  const box = $("#vats"), svg = box.querySelector(".vats-lines"), fig = box.querySelector(".vats-fig");
  if (!svg || !svg.isConnected) return;
  const fr = svg.getBoundingClientRect();
  if (!fr.width) return;
  const anchors = JSON.parse(fig.dataset.anchors || "{}");
  const NS = "http://www.w3.org/2000/svg";
  svg.setAttribute("viewBox", `0 0 ${fr.width} ${fr.height}`);
  svg.replaceChildren();
  for (const side of ["left", "right"]) for (const slot of VATS[side]) {
    const tag = box.querySelector(`.vats-tag[data-slot="${slot}"]`), head = tag?.querySelector(".head");
    const a = anchors[slot];
    if (!head || !a || head.offsetParent === null) continue;
    const tr = head.getBoundingClientRect();
    const y0 = tr.top + tr.height / 2 - fr.top;
    const x0 = side === "left" ? tr.right - fr.left : tr.left - fr.left;
    const x1 = fr.width * a[0] / 100, y1 = fr.height * a[1] / 100;
    const xm = side === "left" ? Math.max(x0 + 14, Math.min(x1 - 20, x0 + 40)) : Math.min(x0 - 14, Math.max(x1 + 20, x0 - 40));
    const cls = tag.classList[1];
    const p = document.createElementNS(NS, "polyline");
    p.setAttribute("points", `${x0},${y0} ${xm},${y0} ${x1},${y1}`); p.setAttribute("class", cls);
    const c = document.createElementNS(NS, "circle");
    c.setAttribute("cx", x1); c.setAttribute("cy", y1); c.setAttribute("r", 3.5); c.setAttribute("class", cls);
    svg.append(p, c);
  }
}
addEventListener("resize", () => requestAnimationFrame(drawVatsLines));

function renderCons() {
  const box = $("#cons-rows"); box.replaceChildren();
  for (const c of S.spec.cons) {
    const set = S.cons[c.cat] || (S.cons[c.cat] = new Set());
    const q = S.qty[c.cat] ?? c.q;
    const qty = el("input", { type: "number", min: "0", max: "40", value: q, "aria-label": c.cat + " quantity",
      onchange: e => { S.qty[c.cat] = Math.max(0, Math.min(40, Number(e.target.value) || 0)); renderAll(); } });
    const label = el("div", { class: "slot" }, el("b", { text: c.cat }), el("label", { class: "qty" }, "each ×", qty));
    const row = el("div", { class: "opts", role: "group", "aria-label": c.cat });
    c.ids.forEach((id, i) => {
      const p = price(id), checked = set.has(id);
      row.append(el("button", {
        class: "opt", role: "checkbox", "aria-checked": checked ? "true" : "false",
        onclick: () => { checked ? set.delete(id) : set.add(id); renderAll(); },
      },
        el("span", { class: "on", text: iname(id) }),
        el("span", { class: "st", text: i === 0 ? "guide's first pick" : "alternative" }),
        el("span", { class: "pr" }, p == null ? "no AH price" : el("b", { text: money(p) }), p == null ? "" : " each"),
        i === 0 ? el("span", { class: "tag", text: "★" }) : null));
    });
    box.append(el("div", { class: "row" }, label, row));
  }
}

function shopping() {
  const mats = new Map();
  for (const key of Object.values(S.ench)) for (const [id, q] of S.cat.enchants[key].m) mats.set(id, (mats.get(id) || 0) + q);
  const cons = [];
  for (const c of S.spec.cons) {
    const q = S.qty[c.cat] ?? c.q;
    for (const id of S.cons[c.cat] || []) if (q > 0) cons.push([id, q]);
  }
  return { mats: [...mats.entries()].sort((a, b) => (price(b[0]) ?? 0) * b[1] - (price(a[0]) ?? 0) * a[1]), cons };
}
// little copy button for each shopping row (for people searching the AH by hand)
function copyName(id) {
  return el("button", { class: "cp", title: "Copy item name", "aria-label": `Copy ${iname(id)}`, text: "📋",
    onclick: e => {
      const b = e.currentTarget, done = () => { b.textContent = "✅"; setTimeout(() => b.textContent = "📋", 1200); };
      (navigator.clipboard?.writeText(iname(id)) || Promise.reject()).then(done, () => {
        const t = el("textarea", {}, iname(id)); document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); done();
      });
    } });
}
function table(tbody, rows, empty) {
  tbody.replaceChildren(el("tr", {}, el("th", { text: "Item" }), el("th", { class: "n", text: "Qty" }), el("th", { class: "n", text: "Each" }), el("th", { class: "n", text: "Total" })));
  let sum = 0, unk = false;
  for (const [id, q] of rows) {
    const bop = S.cat.items[id]?.bop;
    if (bop) {
      tbody.append(el("tr", { class: "bop" }, el("td", {}, copyName(id), el("a", { href: `https://www.wowhead.com/forever/item=${id}`, target: "_blank", rel: "noopener", text: iname(id) })),
        el("td", { class: "n", text: q }), el("td", { class: "n muted", colspan: 2, text: `BoP (found in ${bop})` })));
      continue;
    }
    const p = price(id);
    if (p == null) unk = true; else sum += p * q;
    tbody.append(el("tr", {}, el("td", {}, copyName(id), el("a", { href: `https://www.wowhead.com/forever/item=${id}`, target: "_blank", rel: "noopener", text: iname(id) })), el("td", { class: "n", text: q }),
      el("td", { class: "n" + (p == null ? " unk" : ""), text: p == null ? "?" : money(p) }),
      el("td", { class: "n" + (p == null ? " unk" : ""), text: p == null ? "?" : money(p * q) })));
  }
  if (!rows.length) tbody.append(el("tr", {}, el("td", { colspan: 4, class: "muted", text: empty })));
  else tbody.append(el("tr", { class: "sum" }, el("td", { text: "Total" }), el("td"), el("td"), el("td", { class: "n", text: (unk ? "≥ " : "") + money(sum) })));
  return { sum, unk };
}
function renderShopping() {
  const { mats, cons } = shopping();
  const a = table($("#mat-table"), mats, "No enchants picked.");
  const b = table($("#cons-table"), cons, "No consumables picked.");
  const n = Object.keys(S.ench).length;
  $("#mat-note").textContent = n ? `(${n} enchant${n > 1 ? "s" : ""})` : "";
  $("#totals").hidden = !SHOW_CONS;   // with enchants only, the table's own Total row says it
  $("#totals").innerHTML = SHOW_CONS
    ? `Enchants <b>${(a.unk ? "≥ " : "") + money(a.sum)}</b> · Consumables <b>${(b.unk ? "≥ " : "") + money(b.sum)}</b> · All <b>${money(a.sum + b.sum)}</b>`
    : `Total <b>${(a.unk ? "≥ " : "") + money(a.sum)}</b>`;
  const names = [...new Set([...mats, ...cons].filter(([id]) => !S.cat.items[id]?.bop).map(([id]) => iname(id)))];
  $("#tsm-all").value = names.map(n => `${n}/exact`).join(";");
  // Auctionator shopping list import: Title^"Item";;0;0;0;0;0;0;0;0;;#;;qty^...
  const qty = new Map();
  for (const [id, q] of [...mats, ...cons]) if (!S.cat.items[id]?.bop) qty.set(iname(id), (qty.get(iname(id)) || 0) + q);
  const title = "Enchant Shopping List";
  $("#auctionator").value = qty.size ? [title, ...[...qty].map(([n, q]) => `"${n.replace(/"/g, "")}";;0;0;0;0;0;0;0;0;;#;;${q}`)].join("^") : "";

  renderMacros();
}
function renderMacros() {
  const box = $("#pe-macros"); box.replaceChildren(); $("#pe-title").hidden = false;
  const keys = SLOT_ORDER.filter(s => S.ench[s] && !S.cat.enchants[S.ench[s]].x).map(s => S.ench[s]);
  const name = (S.member?.name || "").trim().toLowerCase().replace(/["\\]/g, "");
  if (!keys.length) { box.append(el("p", { class: "hint", text: "Pick some enchants from Burger first (armor kits, spikes and arcanums you handle yourself)." })); return; }
  if (!name) return;
  const head = `/run local n="${name}" CreateCusWorkOrder(n) for _,k in ipairs({`;
  const head2 = `/run local n="${name}" for _,k in ipairs({`;
  const tail = `}) do AddRequestedEnchant(n,k) end`;
  const macros = []; let cur = [];
  const build = (list, first) => (first ? head : head2) + list.map(k => `"${k}"`).join(",") + tail;
  for (const k of keys) {
    if (build([...cur, k], !macros.length).length > 255 && cur.length) { macros.push(build(cur, !macros.length)); cur = []; }
    cur.push(k);
  }
  if (cur.length) macros.push(build(cur, !macros.length));
  macros.forEach((m, i) => {
    const id = "pe-m" + i;
    const part = macros.length > 1 ? `Part ${i + 1} of ${macros.length}` : "";
    $("#pe-title").hidden = true;      // the title sits on the same line as the first Copy button
    box.append(el("div", { class: "copyhead" }, i === 0 ? el("h3", {}, "Send this to Burger on Discord", part ? el("span", { class: "muted part", text: " · " + part }) : "") : el("span", { class: "muted", text: part }),
      el("button", { class: "copy", "data-copy": id, text: "Copy" })),
      el("textarea", { id, readonly: true, rows: 2 }, m));
  });
}
function renderAll() {
  if (SHOW_CONS) renderCons();
  renderShopping(); renderVats();
  if (window.$WowheadPower?.refreshLinks) try { $WowheadPower.refreshLinks(); } catch {}
  try { localStorage.setItem("rkp", JSON.stringify({ spec: S.spec?.id, setup: S.setup, ench: S.ench,
    cons: Object.fromEntries(Object.entries(S.cons).map(([k, v]) => [k, [...v]])), qty: S.qty, member: S.member?.name })); } catch {}
}

/* ------------------------------------------------------------------ who: class/spec + guild */
function renderSpecs() {
  const list = S.cat.specs.filter(s => s.cls === S.cls);
  $("#spec-row").hidden = !S.cls;
  const box = $("#specs"); box.replaceChildren();
  for (const s of list) box.append(el("button", { class: "spec", "aria-pressed": S.spec?.id === s.id ? "true" : "false", onclick: () => chooseSpec(s) },
    s.spec, el("span", { class: "role", text: s.role })));
}
function chooseClass(name, keepSpec) {
  S.cls = name;
  const list = S.cat.specs.filter(s => s.cls === name);
  const spec = keepSpec && list.find(s => s.id === keepSpec) || (list.length === 1 ? list[0] : null);
  renderSpecs();
  if (spec) chooseSpec(spec); else { $("#planner").hidden = true; }
}
function chooseSpec(spec, restore) {
  S.spec = spec;
  S.setup = fitSetup(setupFromMember(S.member) || spec.weapon, spec);
  fillSetupSelect(spec);
  $("#weapon").value = S.setup;
  S.qty = {};
  renderSpecs();
  $("#planner").hidden = false;
  // a new character or spec re-runs the active button: Unlimited stays unlimited, anything else gets Budget Loadout
  if (restore) Object.assign(S, restore); else { autoConsumables(+$("#cbudget").value); S.preset === "bis" ? unlimitedBudget(false) : budgetLoadout(false); }
  const g = el("a", { href: `https://www.method.gg/wow-forever/class-guides/${spec.guide}/enchants-and-consumables`, target: "_blank", rel: "noopener",
    text: `Method's ${spec.cls === "Mage" || spec.cls === "Warlock" ? spec.cls : spec.spec + " " + spec.cls} enchants & consumables guide ↗` });
  $("#guide-link").replaceChildren(g);
  location.hash = S.member ? "c=" + memberSlug(S.member) + "&s=" + spec.id : "s=" + spec.id;
  renderAll();
}
const memberSlug = m => m.name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-");
function guessSpec(m) {
  const list = S.cat.specs.filter(s => s.cls === m.cls);
  if (list.length === 1) return list[0];
  if (m.spec) {
    const w = m.spec.toLowerCase().split(/[\s(]/)[0];          // "Feral Combat" -> feral, "Beast Mastery" -> beast
    const hit = list.filter(s => s.spec.toLowerCase().split(/[\s(]/)[0] === w);
    if (hit.length === 1) return hit[0];
    if (hit.length > 1) return hit.find(s => s.role === (m.role === "Heal" ? "Healer" : m.role)) || hit[0];
  }
  const role = { Heal: "Healer", Tank: "Tank", Melee: "Melee", Ranged: m.cls === "Hunter" ? "Ranged" : "Caster" }[m.role];
  const pref = { Warrior: "warrior-fury", Rogue: "rogue-combat", Hunter: "hunter-beastmastery", Paladin: "paladin-ret" };
  // no spec from the armory: fall back to the class's most common raid spec so the page always loads
  const dflt = { ...pref, Priest: "priest-holy", Shaman: "shaman-resto", Druid: "druid-resto" };
  return list.find(s => s.role === role && (s.id === pref[m.cls] || role !== "Melee")) || list.find(s => s.role === role)
    || list.find(s => s.id === dflt[m.cls]) || list[0] || null;
}
/* ------------------------------------------------------------------ Burger Vision: Horde Onyxia attunement */
const ONY_STEPS = [
  { id: 4903, g: "Rend", n: "Warlord's Command", w: "LBRS: kill Wyrmthalak, Omokk and Voone, loot the Important Blackrock Documents, back to Goretooth in Kargath" },
  { id: 4941, g: "Rend", n: "Eitrigg's Wisdom", w: "Talk to Eitrigg in Orgrimmar, then turn in to Thrall" },
  { id: 4974, g: "Rend", n: "For The Horde!", w: "UBRS: bring the Head of Rend Blackhand to Thrall" },
  { id: 6566, g: "Rexxar", n: "What the Wind Carries", w: "Talk to Thrall" },
  { id: 6567, g: "Rexxar", n: "The Champion of the Horde", w: "Find Rexxar walking the road in Desolace" },
  { id: 6568, g: "Rexxar", n: "The Testament of Rexxar", w: "Bring it to Myranda the Hag at Sorrow Hill, Western Plaguelands" },
  { id: 6569, g: "Rexxar", n: "Oculus Illusions", w: "UBRS: 20 Black Dragonspawn Eyes for Myranda" },
  { id: 6570, g: "Rexxar", n: "Emberstrife", w: "Emberstrife's Den in Dustwallow Marsh, use the Amulet of Draconic Subversion" },
  { id: 6582, g: "Skulls", n: "Test of Skulls: Scryer", w: "Elite dragon southwest of Everlook, Winterspring" },
  { id: 6583, g: "Skulls", n: "Test of Skulls: Somnus", w: "Elite dragon near the Sunken Temple, Swamp of Sorrows" },
  { id: 6584, g: "Skulls", n: "Test of Skulls: Chronalis", w: "Elite dragon at the Caverns of Time, Tanaris" },
  { id: 6585, g: "Skulls", n: "Test of Skulls: Axtroz", w: "Elite dragon on the road to Grim Batol, Wetlands" },
  { id: 6601, g: "Drakkisath", n: "Ascension...", w: "Take the amulet from Emberstrife to Rexxar in Desolace" },
  { id: 6602, g: "Drakkisath", n: "Blood of the Black Dragon Champion", w: "UBRS: kill General Drakkisath, bring his blood to Rexxar" },
];
const SKULLS = [6582, 6583, 6584, 6585];
function onyStatus(m) {
  const done = new Set(m.ony?.done || []), prog = new Set(m.ony?.prog || []);
  if (done.has(6602)) return { done, prog, state: "attuned", now: "Attuned - Drakefire Amulet" };
  const active = ONY_STEPS.filter(s => prog.has(s.id));
  // the next step is the first one not done; the four skulls can be done in any order
  let next = ONY_STEPS.find(s => !done.has(s.id));
  if (next && SKULLS.includes(next.id) && done.has(6570)) next = { n: "Test of Skulls", w: ONY_STEPS.filter(s => SKULLS.includes(s.id) && !done.has(s.id)).map(s => s.n.replace("Test of Skulls: ", "")).join(", ") + " left" };
  if (!done.size && !active.length) return { done, prog, state: "none", now: "Not started", where: "Warlord Goretooth's Command drops in LBRS (level 55+)" };
  if (active.length) return { done, prog, state: "prog", now: active.map(s => s.n).join(" + "), where: active.map(s => s.w).join(" / ") };
  return { done, prog, state: "prog", now: "Pick up: " + next.n, where: next.w };
}
function renderBurgerVision() {
  const box = $("#burgervision");
  const rows = S.guild.members.filter(m => m.level >= 55 || m.ony?.done?.length || m.ony?.prog?.length)
    .map(m => ({ m, st: onyStatus(m) }))
    .sort((a, b) => b.st.done.size - a.st.done.size || b.m.level - a.m.level || a.m.name.localeCompare(b.m.name));
  const count = k => rows.filter(r => r.st.state === k).length;
  const groups = ["Rend", "Rexxar", "Skulls", "Drakkisath"];
  box.replaceChildren(
    el("div", { class: "vats-head" },
      el("span", { text: "BURGER VISION · HORDE ONYXIA ATTUNEMENT" }),
      el("span", { text: `${count("attuned")} ATTUNED · ${count("prog")} IN PROGRESS · ${count("none")} NOT STARTED` })),
    el("div", { class: "bv-wrap" }, el("table", { class: "bv" },
      el("thead", {}, el("tr", {}, el("th", { text: "Character" }), el("th", { class: "n", text: "Lvl" }),
        ...groups.map(g => el("th", { class: "grp", text: g })), el("th", { text: "Current step" }))),
      el("tbody", {}, ...rows.map(({ m, st }) => el("tr", { class: st.state },
        el("td", {}, el("button", { class: "bv-name", style: `color:${CLASSES[m.cls].color}`, text: m.name, title: "Open this character",
          onclick: () => { chooseMember(m); window.scrollTo({ top: 0, behavior: "smooth" }); } })),
        el("td", { class: "n", text: m.level }),
        ...groups.map(g => el("td", { class: "pips" }, ...ONY_STEPS.filter(s => s.g === g).map(s =>
          el("span", { class: "pip " + (st.done.has(s.id) ? "done" : st.prog.has(s.id) ? "prog" : ""), title: s.n + (st.done.has(s.id) ? " - done" : st.prog.has(s.id) ? " - in progress" : "") })))),
        el("td", { class: "now" }, el("div", { class: "step", text: (st.state === "attuned" ? "✅ " : st.state === "prog" ? "⚙️ " : "") + st.now }),
          st.where ? el("div", { class: "where", text: st.where }) : null)))))),
    el("div", { class: "bv-foot", text: `Quest logs from the Battle.net armory, ${S.guild.updated ? "refreshed " + new Date(S.guild.updated).toLocaleString() : "refreshed hourly"}` }));
}
function updateBurgerGate() {
  const on = S.member?.name === "Burger Blink";
  $("#bv-gate").hidden = !on;
  if (!on) { $("#burgervision").hidden = true; $("#bv-btn").textContent = "👁️ Enter Burger Vision"; }
}
function toggleBurgerVision() {
  const p = $("#burgervision"), open = p.hidden;
  p.hidden = !open;
  $("#bv-btn").textContent = open ? "🙈 Exit Burger Vision" : "👁️ Enter Burger Vision";
  if (open) { renderBurgerVision(); p.scrollIntoView({ behavior: "smooth", block: "start" }); }
}

const inventorySlots = { 1: "Head", 2: "Necklace", 5: "Chest", 7: "Legs", 8: "Boots",
  9: "Bracer", 10: "Gloves", 15: "Cloak", 16: "Weapon", 17: "Off-hand", 18: "Ranged" };

function parseGear(raw, member) {
  const invalid = () => { throw new Error("Paste a complete WoW or planner export."); };
  let data;
  if (raw.startsWith("{")) {
    try { data = JSON.parse(raw); } catch { invalid(); }
    if (data.version !== 1 || !data.items || !data.ench || !data.inv) invalid();
  } else if (raw.startsWith("SG1;")) {
    const [, first, ...pieces] = raw.replace(/[\r\n]/g, "").split(";");
    if (pieces.pop() !== "END") throw new Error("The export is cut off. Run /sg and copy the full string through ;END.");
    // Original Forever exports put the surname in its own field.
    const surname = pieces.length && !pieces[0].includes(":") ? pieces.shift() : "";
    const name = surname ? first + " " + surname : first;
    if (!surname && member.name.startsWith(first + " ")) {
      throw new Error("This export is missing your surname. Update Sonder Gear to 1.0.2 or later and run /sg again.");
    }
    data = { name, items: {}, ench: {}, inv: {}, ids: {} };
    for (const piece of pieces) {
      const match = /^(\d+):(\d+):(\d*):INVTYPE_([A-Z0-9_]+):(.+)$/.exec(piece);
      if (!match) throw new Error("An equipment entry is unreadable. Copy the entire /sg string again.");
      const [, index, id, enchant, type, item] = match;
      const slot = inventorySlots[index];
      if (!slot) continue;
      if (data.items[slot]) invalid();
      data.items[slot] = item;
      data.ids[slot] = id;
      if (+enchant) data.ench[slot] = "Enchant #" + enchant;
      if (slot === "Weapon" || slot === "Off-hand") data.inv[slot] = type === "2HWEAPON" ? "TWOHWEAPON" : type;
    }
  } else {
    const fields = raw.split(";");
    if (fields.length !== 19) invalid();
    data = { name: fields[0], items: {}, ench: {}, inv: {} };
    for (const [index, slot] of Object.entries(inventorySlots)) {
      if (!fields[index]) continue;
      const match = /^(\d+):(\d*):INVTYPE_([A-Z0-9]+)$/.exec(fields[index]);
      if (!match) invalid();
      const [, id, enchant, type] = match;
      data.items[slot] = iname(id);
      if (+enchant) data.ench[slot] = "Enchant #" + enchant;
      if (slot === "Weapon" || slot === "Off-hand") data.inv[slot] = type === "2HWEAPON" ? "TWOHWEAPON" : type;
    }
  }
  if (data.name !== member.name) throw new Error("Select the character matching this export first.");
  const gear = { ids: {}, items: {}, ench: {}, inv: {}, checked: [], miss: [] };
  for (const slot of SLOT_ORDER) {
    const item = data.items[slot], enchant = data.ench[slot], type = data.inv[slot];
    if (item === undefined) continue;
    if (![item, enchant, type].every(v => v === undefined || (typeof v === "string" && v.trim() && v.length <= 200))) invalid();
    gear.items[slot] = item;
    if (typeof data.ids?.[slot] === "string" && /^\d+$/.test(data.ids[slot])) gear.ids[slot] = data.ids[slot];
    gear.checked.push(slot);
    if (enchant) gear.ench[slot] = enchant;
    else gear.miss.push(slot);
    if (type) gear.inv[slot] = type;
  }
  if (!gear.checked.length) invalid();
  return gear;
}

function chooseMember(m) {
  const panel = $("#gear"), field = $("#gear-data"), status = $("#gear-status");
  const original = m.original || m;
  panel.hidden = false;
  field.value = status.textContent = "";
  $("#gear-reset").hidden = !m.original;
  $("#gear-reset").onclick = () => chooseMember(original);
  $("#gear-export").onclick = () => {
    field.value = JSON.stringify({ version: 1, name: m.name, ids: m.ids, items: m.items, ench: m.ench || {}, inv: m.inv || {} });
    field.select();
    status.textContent = "Copy the selected gear with Ctrl+C or Cmd+C.";
  };
  $("#gear-use").onclick = () => {
    let gear;
    try { gear = parseGear(field.value.trim(), original); }
    catch (err) { status.textContent = err.message; return; }
    const spec = S.spec;
    chooseMember({ ...original, ...gear, original });
    if (spec && spec !== S.spec) chooseSpec(spec);
    status.textContent = "Imported " + gear.checked.length + " tracked items. Shared links still use armory gear.";
  };
  S.member = m;
  updateBurgerGate();
  $("#search").value = m.name;
  $("#results").hidden = true;
  const cls = m.cls;
  const missing = SLOT_ORDER.filter(s => m.miss?.includes(s) && (s !== "Ranged" || guessSpec(m)?.ranged));   // scopes only matter for ranged hunters
  const card = $("#char-card");
  card.hidden = false;
  card.replaceChildren(
    el("div", { class: "badge", style: `background:${CLASSES[cls]?.color || "#888"}` }, el("img", { src: m.img?.avatar || classIcon(cls), alt: cls })),
    el("div", {},
      el("div", { class: "nm" }, m.name, el("a", { class: "armory", href: armoryUrl(m), target: "_blank", rel: "noopener", text: "Armory ↗" })),
      el("div", { class: "ds", text: `Level ${m.level} ${m.spec ? m.spec + " " : ""}${cls}${m.original ? " · Imported gear" : ""}` }),
      missing.length
        ? el("div", { class: "ds miss", text: `Missing: ${missing.map(s => SLOT_LABEL[s] || s).join(", ")}` })
        : el("div", { class: "ds ok", text: "Every tracked slot is enchanted" })));

  renderRoster(cls, original);
  $("#upgrade-wrap").hidden = false;
  S.cls = cls;
  const spec = guessSpec(m);
  renderSpecs();
  if (spec) chooseSpec(spec); else $("#planner").hidden = true;
}

function renderRoster(open, current) {
  const box = $("#roster-classes"); box.replaceChildren();
  const list = $("#roster-list");
  const by = {};
  for (const m of S.guild?.members || []) (by[m.cls] ||= []).push(m);
  for (const name of Object.keys(CLASSES)) {
    const n = by[name]?.length || 0;
    box.append(el("button", { class: "cicon", title: `${name} (${n})`, "aria-pressed": open === name ? "true" : "false", disabled: !n,
      style: n ? null : "opacity:.35;cursor:default",
      onclick: () => { const same = S.rosterOpen === name; S.rosterAll = false; renderRoster(same ? null : name, S.member); } },
      el("img", { src: classIcon(name), alt: name }), el("span", { class: "n", text: n })));
  }
  S.rosterOpen = open || null;
  list.hidden = !open;
  if (!open) return;
  const people = (by[open] || []).slice().sort((a, b) => b.level - a.level || a.name.localeCompare(b.name));
  // level 50+ up front, everyone else behind a "show more" button
  const main = people.filter(m => m.level >= 50 || m === current), rest = people.filter(m => !main.includes(m));
  const shown = S.rosterAll ? people : main;
  const btn = m => el("button", { "aria-current": current === m ? "true" : "false", onclick: () => chooseMember(m) },
    el("span", { style: `color:${CLASSES[m.cls].color}`, text: m.name }), el("span", { class: "meta", text: `${m.level}${m.spec ? " " + m.spec : ""}` }));
  list.replaceChildren(...shown.map(btn),
    rest.length ? el("button", { class: "more", onclick: () => { S.rosterAll = !S.rosterAll; renderRoster(open, current); } },
      S.rosterAll ? "Show fewer" : `Show ${rest.length} more...`) : null);
}
function setupSearch() {
  const input = $("#search"), list = $("#results");
  let idx = -1, hits = [];
  const show = () => {
    const q = input.value.trim().toLowerCase();
    const fold = x => x.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    hits = q ? S.guild.members.filter(m => fold(m.name).includes(fold(q))).slice(0, 12) : [];
    list.replaceChildren(...hits.map((m, i) => el("li", { role: "option", "aria-selected": i === idx ? "true" : "false",
      onmousedown: e => { e.preventDefault(); chooseMember(m); } },
      el("span", { style: `color:${CLASSES[m.cls]?.color || "inherit"}`, text: m.name }),
      el("span", { class: "meta", text: `${m.level} ${m.spec ? m.spec + " " : ""}${m.cls}` }))));
    list.hidden = !hits.length;
  };
  input.addEventListener("input", () => { idx = -1; show(); });
  input.addEventListener("keydown", e => {
    if (e.key === "ArrowDown") { idx = Math.min(hits.length - 1, idx + 1); show(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { idx = Math.max(0, idx - 1); show(); e.preventDefault(); }
    else if (e.key === "Enter" && hits.length) chooseMember(hits[Math.max(0, idx)]);
    else if (e.key === "Escape") list.hidden = true;
  });
  input.addEventListener("blur", () => setTimeout(() => list.hidden = true, 100));
}

/* ------------------------------------------------------------------ boot */
// Use the snapshots published by the guild's hourly refresh, independent of this fork.
const guildDataURL = "https://raw.githubusercontent.com/sonderburger/enchants/main/data/";
async function getJSON(url) {
  try {
    const r = await fetch(url, { cache: "no-cache" });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
document.addEventListener("error", e => {          // icon CDN unreachable: fall back to a coloured letter
  const img = e.target;
  if (img.tagName !== "IMG" || img.dataset.fb || img.closest(".vats-fig")) return;
  img.dataset.fb = 1;
  const c = CLASSES[img.alt];
  const span = el("span", { text: (img.alt || "?")[0], style: `display:grid;place-items:center;width:100%;height:100%;font-weight:700;color:#111;background:${c?.color || "#888"}` });
  img.replaceWith(span);
}, true);
async function boot() {
  const [catalog, live, guild] = await Promise.all([
    getJSON("data/catalog.json"),
    getJSON(guildDataURL + "prices.json"),
    getJSON(guildDataURL + "guild.json"),
  ]);
  S.cat = catalog;
  if (!S.cat) { document.body.prepend(el("p", { class: "warn", text: "Could not load data/catalog.json" })); return; }
  let priceSrc = "TSM";
  if (live?.p && Object.keys(live.p).length) {
    for (const [id, p] of Object.entries(live.p)) if (S.cat.items[id]) { S.cat.items[id].p = p; S.cat.items[id].s = "ah"; }
    priceSrc = "Blizzard AH";
  }
  const pd = live?.updated ? new Date(live.updated) : S.cat.priceTime ? new Date(S.cat.priceTime * 1000) : null;
  if (pd) {
    const tickPrices = window.tickPrices = () => {
      const h = (Date.now() - pd) / 3.6e6;
      const cls = h < 24 ? "fresh" : h < 72 ? "aging" : "stale";
      for (const id of ["#price-age"]) {
        const e = $(id);
        if (!e) continue;
        e.className = "age " + cls;
        e.textContent = `Prices (${priceSrc}) ${ago(pd)}`;
        e.title = `${priceSrc === "TSM" ? `TSM auction data for ${S.cat.priceRealm || "your server"}` : live.source}, updated ${pd.toLocaleString()}. ` +
          (cls === "fresh" ? "Less than a day old." : cls === "aging" ? "1-3 days old, double-check on the AH." : "Over 3 days old, prices may be off.");
      }
    };
    tickPrices(); setInterval(tickPrices, 60000);
  }

  S.guild = guild;
  // characters the armory has no gear for (very low level) can't be planned, so leave them off the lists
  if (S.guild?.members) S.guild.members = S.guild.members.filter(m => m.items && Object.keys(m.items).length);
  if (S.guild?.members?.length) {
    $("#guild-name").textContent = S.guild.guild?.name || "Sonder";
    const d = new Date(S.guild.updated);
    const src = S.guild.source?.startsWith("wowaudit") ? "wowaudit" : "the armory";
    $("#search").placeholder = `Search ${S.guild.members.length} characters…`;
    const tick = () => {
      const h = (Date.now() - d) / 3.6e6, e = $("#armory-age");
      e.className = "age " + (h < 3 ? "fresh" : h < 24 ? "aging" : "stale");
      e.textContent = `Armory ${ago(S.guild.updated)}`;
      e.title = `Gear from ${src}, refreshed ${d.toLocaleString()}`;
    };
    tick(); setInterval(tick, 30000);
    renderRoster();
    setupSearch();
  } else {
    $("#armory-age").textContent = "Armory data not loaded";
    $("#search").disabled = true;
  }

  $("#weapon").onchange = e => { S.setup = e.target.value; autoEnchants(+$("#ebudget").value); renderAll(); };
  let t1, t2;
  $("#ebudget").oninput = e => { sliderAnim++; $("#ebudget-out").textContent = e.target.value + "g"; clearTimeout(t1); t1 = setTimeout(() => { autoEnchants(+e.target.value); markPreset(null); renderAll(); }, 60); };
  $("#cbudget").oninput = e => { $("#cbudget-out").textContent = e.target.value + "g"; clearTimeout(t2); t2 = setTimeout(() => { autoConsumables(+e.target.value); renderAll(); }, 60); };
  $("#btn-budget").onclick = () => budgetLoadout();
  $("#bv-btn").onclick = toggleBurgerVision;
  $("#btn-bis").onclick = () => unlimitedBudget();
  $("#btn-clear").onclick = () => { S.ench = {}; S.cons = {}; markPreset(null); renderAll(); };
  $("#upgrade").onchange = e => { S.upgrade = e.target.checked; rerunPreset(); };
  $("#bop").onchange = e => { S.bop = e.target.checked; rerunPreset(); };
  document.addEventListener("click", e => {
    const b = e.target.closest("button.copy"); if (!b) return;
    const ta = document.getElementById(b.dataset.copy); if (!ta) return;
    const done = () => { b.textContent = "Copied"; b.classList.add("done"); setTimeout(() => { b.textContent = "Copy"; b.classList.remove("done"); }, 1200); };
    (navigator.clipboard?.writeText(ta.value) || Promise.reject()).then(done, () => { ta.select(); document.execCommand("copy"); done(); });
  });

  // restore from link (#c=character&s=spec)
  const h = new URLSearchParams(location.hash.slice(1));
  const m = h.get("c") && S.guild?.members?.find(x => memberSlug(x) === h.get("c"));
  const spec = h.get("s") && S.cat.specs.find(s => s.id === h.get("s"));
  if (m) { chooseMember(m); if (spec && spec.cls === m.cls) chooseSpec(spec); }
}
boot();
