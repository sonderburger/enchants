const { BLIZZARD_CLIENT_ID: id, BLIZZARD_CLIENT_SECRET: secret } = process.env;
const API = "https://us.api.blizzard.com", NS = "profile-forever-us";
const t = await fetch("https://oauth.battle.net/token", { method: "POST",
  headers: { Authorization: "Basic " + Buffer.from(`${id}:${secret}`).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" },
  body: "grant_type=client_credentials" }).then(r => r.json());
const get = async p => { const r = await fetch(`${API}${p}${p.includes("?") ? "&" : "?"}namespace=${NS}&locale=en_US`, { headers: { Authorization: `Bearer ${t.access_token}` } });
  return { s: r.status, b: r.ok ? await r.json() : await r.text() }; };
const ONY = [4903, 4941, 4974, 6566, 6567, 6568, 6569, 6570, 6582, 6583, 6584, 6585, 6601, 6602];
for (const slug of ["burger-blink", "jimm-laheyy", "canadian-hero"]) {
  const base = `/profile/wow/character/${slug}`;
  const prof = await get(base);
  console.log(`\n== ${slug} profile ${prof.s}`);
  if (prof.s === 200) console.log("links:", Object.entries(prof.b).filter(([, v]) => v?.href).map(([k, v]) => k + " " + v.href.replace(/^https:\/\/[^/]+/, "").split("?")[0]).join("\n  "));
  for (const sub of ["/quests", "/quests/completed", "/achievements", "/achievements/statistics", "/reputations", "/statistics", "/encounters/raids"]) {
    const r = await get(base + sub);
    let info = typeof r.b === "string" ? r.b.slice(0, 120) : JSON.stringify(r.b).slice(0, 300);
    if (r.s === 200 && r.b.quests) { const ids = new Set(r.b.quests.map(q => q.id)); info = `count ${r.b.quests.length}; ony steps done: ${ONY.filter(i => ids.has(i)).join(",") || "none"}; sample ${r.b.quests.slice(0, 5).map(q => q.id + ":" + q.name).join(" | ")}`; }
    if (r.s === 200 && r.b.in_progress) info = `in_progress ${r.b.in_progress.length}: ${r.b.in_progress.slice(0, 10).map(q => q.id + ":" + q.name).join(" | ")}`;
    console.log(`${sub} -> ${r.s} ${info}`);
  }
}
