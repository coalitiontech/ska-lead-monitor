/* Public-record contacts, no AI needed.
 *
 * EPA's Toxics Release Inventory (TRI) facility table on Envirofacts publishes each reporting facility's
 * public contact (name, phone, email) and parent company. It is keyed by the EPA FRS registry ID that
 * ECHO leads already carry; TCEQ-only leads are matched by facility name and city.
 *   https://data.epa.gov/efservice/tri_facility/epa_registry_id/<FRS>/JSON
 * Only industrial facilities that report to TRI are covered, so many leads will have no match.
 * Results (including "no match") are cached in localStorage for 30 days.
 */
window.SKA = window.SKA || {};
(function () {
  const EF = "https://data.epa.gov/efservice/tri_facility/";
  const CACHE_KEY = "ska.publicContacts", TTL = 30 * 864e5;
  const STOP = new Set(["LLC", "INC", "LP", "LTD", "CO", "CORP", "COMPANY", "CORPORATION", "THE", "OF", "AND", "TEXAS", "TX", "PLANT", "FACILITY", "SITE", "USA", "US"]);

  const tokens = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9 ]/g, " ").split(/\s+/).filter((t) => t.length > 1 && !STOP.has(t));
  const phone = (p, ext) => {
    const d = String(p || "").replace(/\D/g, "");
    if (d.length !== 10) return p || null;
    return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}${ext ? " x" + ext : ""}`;
  };

  function toContact(r) {
    const name = (r.asgn_public_contact || "").trim(), tech = (r.asgn_technical_contact || "").trim();
    const c = {
      source: "EPA TRI facility record", tri_id: r.tri_facility_id, facility_name: r.facility_name,
      name: name || null, phone: phone(r.asgn_public_phone, r.asgn_public_phone_ext),
      email: (r.asgn_public_contact_email || "").toLowerCase() || null,
      technical_contact: tech || null, technical_phone: phone(r.asgn_technical_phone, r.asgn_technical_phone_ext),
      technical_email: (r.asgn_technical_contact_email || "").toLowerCase() || null,
      parent_company: r.standardized_parent_company || (r.parent_co_name !== "NA" ? r.parent_co_name : null) || null,
      mailing_address: [r.mail_street_address, r.mail_city, r.mail_state_abbr, r.mail_zip_code].filter(Boolean).join(", ") || null,
      url: `https://data.epa.gov/efservice/tri_facility/tri_facility_id/${r.tri_facility_id}/JSON`,
    };
    return c.name || c.phone || c.email || c.technical_contact ? c : null;
  }

  async function get(path) {
    const r = await fetch(EF + path + "/JSON", { cache: "no-store" });
    if (!r.ok) throw new Error("Envirofacts HTTP " + r.status);
    const j = await r.json();
    return Array.isArray(j) ? j : [];
  }

  async function lookup(lead) {
    if (lead.frs_id) {
      const rows = await get("epa_registry_id/" + encodeURIComponent(lead.frs_id));
      const open = rows.filter((r) => r.fac_closed_ind !== "1");
      for (const r of open.length ? open : rows) { const c = toContact(r); if (c) return { ...c, match: "EPA registry ID" }; }
      if (rows.length) return null;
    }
    // Name match: search on the most distinctive word, then require most of the name to match and the same city.
    const want = tokens(lead.company), city = String(lead.city || "").toUpperCase();
    const key = want.slice().sort((a, b) => b.length - a.length)[0];
    if (!key || key.length < 4 || !city) return null;
    const rows = await get(`facility_name/CONTAINING/${encodeURIComponent(key)}/state_abbr/${lead.state || "TX"}`);
    let best = null, bestScore = 0;
    for (const r of rows) {
      if (String(r.city_name || "").toUpperCase() !== city) continue;
      const have = new Set(tokens(r.facility_name));
      const score = want.filter((t) => have.has(t)).length / Math.max(want.length, have.size);
      if (score > bestScore) { best = r; bestScore = score; }
    }
    if (!best || bestScore < 0.6) return null;
    const c = toContact(best);
    return c ? { ...c, match: `name + city (${Math.round(bestScore * 100)}% name match)` } : null;
  }

  /* Attach public contacts to leads. Uses the cache first; looks up at most `limit` uncached leads. */
  async function attach(leads, progress, limit = 400) {
    let cache = {};
    try { cache = JSON.parse(localStorage.getItem(CACHE_KEY) || "{}"); } catch { cache = {}; }
    const now = Date.now(), keyOf = (l) => l.frs_id ? "frs:" + l.frs_id : "name:" + l.company + "|" + (l.city || "");
    const todo = [];
    for (const l of leads) {
      const hit = cache[keyOf(l)];
      if (hit && now - hit.t < TTL) { if (hit.c) l.public_contact = hit.c; }
      else if (l.frs_id || l.city) todo.push(l);
    }
    todo.sort((a, b) => b.score - a.score).splice(limit);
    let done = 0, found = 0, failed = 0;
    const worker = async () => {
      while (todo.length) {
        const l = todo.shift();
        try {
          const c = await lookup(l);
          cache[keyOf(l)] = { t: now, c };
          if (c) { l.public_contact = c; found++; }
        } catch { failed++; }
        done++;
        progress?.(`Public contacts (EPA TRI): ${done} checked, ${found} found`);
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch { /* storage full: skip caching */ }
    return { checked: done, found, failed, total: leads.filter((l) => l.public_contact).length };
  }

  SKA.contacts = { attach, lookup };
})();
