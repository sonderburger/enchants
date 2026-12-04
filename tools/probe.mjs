const { BLIZZARD_CLIENT_ID: id, BLIZZARD_CLIENT_SECRET: secret } = process.env;
const API = "https://us.api.blizzard.com";
const t = await fetch("https://oauth.battle.net/token", { method: "POST",
  headers: { Authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" },
  body: "grant_type=client_credentials" }).then(r => r.json());
const get = async (p, ns = "profile-forever-us") => { const r = await fetch(`${API}${p}?namespace=${ns}&locale=en_US`, { headers: { Authorization: `Bearer ${t.access_token}` } });
  return { s: r.status, b: r.ok ? await r.json() : null }; };
for (const ns of ["static-forever-us", "static-classic1x-us"]) for (const q of [6582, 6583, 6584, 6585, 6601, 6602, 4903])
  { const r = await get(`/data/wow/quest/${q}`, ns); console.log(ns, q, r.s, r.b?.title || r.b?.name || ""); }
const roster = await get("/data/wow/guild/sonder/roster");
const re = /skull|ascension|black dragon champion|emberstrife|oculus|rexxar|champion of the horde|wind carries|for the horde|eitrigg|warlord's command|drakefire/i;
const seen = new Map();
for (const mm of (roster.b?.members || []).filter(x => x.character.level >= 50)) {
  const slug = mm.character.name ? null : null;
  const href = mm.character.key.href.replace(/^https:\/\/[^/]+/, "").split("?")[0];
  for (const sub of ["/quests", "/quests/completed"]) {
    const r = await get(href + sub);
    for (const q of [...(r.b?.in_progress || []), ...(r.b?.quests || [])]) if (re.test(q.name)) seen.set(q.id, q.name);
  }
}
console.log("ONY-ish quests seen in guild:", [...seen].sort((a, b) => a[0] - b[0]).map(([i, n]) => i + ":" + n).join(" | "));
