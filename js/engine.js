/* Merge raw enforcement signals into company leads, match SKA services, and score them (0-100). */
window.SKA = window.SKA || {};
(function () {
  const P = SKA.profile;
  const SEVERITY_POINTS = { judgment: 30, order: 26, noe: 24, formal: 22, nov: 14, informal: 12, complaint: 7 };
  const SEVERITY_LABEL = { judgment: "Civil judgment", order: "Administrative order", noe: "Notice of Enforcement",
    formal: "Formal enforcement", nov: "Notice of Violation", informal: "Informal action / NOV", complaint: "Complaint" };
  const PROGRAM_NAME_SERVICE = [
    [["AIR"], "air"], [["WATER QUALITY", "WQ", "WASTEWATER", "OSSF", "SLUDGE"], "wastewater"],
    [["STORM"], "stormwater"], [["EDWARDS"], "stormwater"],
    [["INDUSTRIAL", "IHW", "HAZARDOUS", "MUNICIPAL SOLID", "MSW", "WASTE", "TIRE", "USED OIL"], "waste"],
    [["PETROLEUM STORAGE", "PST", "UST"], "remediation"],
    [["PUBLIC WATER", "PWS", "DRINKING"], "drinking_water"],
  ];
  const SUFFIXES = /\b(LLC|L L C|INC|INCORPORATED|LP|L P|LTD|LIMITED|CORP|CORPORATION|CO|COMPANY|PLLC|LLP|THE|DBA)\b/g;

  const normName = (n) => String(n || "").toUpperCase().replace(/&/g, " AND ").replace(/[^A-Z0-9 ]/g, " ")
    .replace(SUFFIXES, " ").replace(/\s+/g, " ").trim();

  function miles(lat1, lon1, lat2, lon2) {
    const R = 3958.8, rad = (d) => (d * Math.PI) / 180;
    const dp = rad(lat2 - lat1), dl = rad(lon2 - lon1);
    const a = Math.sin(dp / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dl / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }
  function hash(s) { // short stable id (FNV-1a)
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(16).padStart(8, "0");
  }
  const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

  function matchServices(sig) {
    const found = {};
    const add = (k, why) => { if (!(k in found)) found[k] = why; };
    (sig.programs || []).forEach((p) => { const k = P.ECHO_PROGRAM_SERVICE[p]; if (k) add(k, `${p} program activity in ECHO`); });
    const texts = [];
    (sig.details || []).forEach((d) => {
      const cit = d.citation || "";
      texts.push(cit);
      for (const m of cit.matchAll(/30\s*TAC\s*(?:Chapter\s*|Ch\.?\s*|§\s*)?(\d{2,3})/gi)) {
        const k = P.TAC_CHAPTER_SERVICE[m[1]];
        if (k) add(k, `Cited under 30 TAC Chapter ${m[1]}`);
      }
      if (/\bTWC\b.*\b26\./.test(cit) || cit.includes("Water Code")) add("wastewater", "Texas Water Code Ch. 26 (water quality) citation");
      if (/382\.\d/.test(cit)) add("air", "Texas Clean Air Act (THSC 382) citation");
      if (/361\.\d/.test(cit)) add("waste", "Solid Waste Disposal Act (THSC 361) citation");
    });
    (sig.violations || []).forEach((v) => texts.push(v.allegation || ""));
    if (sig.program_name) {
      const u = sig.program_name.toUpperCase();
      const hit = PROGRAM_NAME_SERVICE.find(([keys]) => keys.some((k) => u.includes(k)));
      if (hit) add(hit[1], `TCEQ program: ${sig.program_name}`);
    }
    texts.push(sig.action_type || "");
    const blob = texts.join(" ").toLowerCase();
    for (const [words, svc] of P.KEYWORD_SERVICE) {
      const w = words.find((x) => blob.includes(x));
      if (w) add(svc, `Violation text mentions “${w.trim()}”`);
    }
    const ind = (sig.industry || "").toLowerCase();
    if (ind.includes("sewer") || ind.includes("wastewater")) add("wastewater", "Wastewater industry classification");
    return found;
  }

  function segment(name) {
    const u = " " + String(name || "").toUpperCase() + " ";
    return P.PUBLIC_ENTITY_PATTERNS.some((p) => u.includes(p)) ? "Public / Utility" : "Commercial / Industrial";
  }

  function contactLinks(l) {
    const q = encodeURIComponent, st = l.state || "TX";
    const links = [
      { label: "Google: phone & website", url: `https://www.google.com/search?q=${q(`${l.company} ${l.city || ""} ${st} phone`)}` },
      { label: "Google Maps", url: "https://www.google.com/maps/search/" + q([l.company, l.address, l.city, st].filter(Boolean).join(", ")) },
      { label: "LinkedIn: EHS / plant managers", url: `https://www.linkedin.com/search/results/people/?keywords=${q(l.company + " environmental OR EHS OR plant manager")}` },
      { label: "OpenCorporates (registered agent / officers)", url: `https://opencorporates.com/companies?q=${q(l.company)}&jurisdiction_code=us_${st.toLowerCase()}` },
    ];
    if (st === "TX") links.push({ label: "TX Comptroller franchise-tax search", url: "https://comptroller.texas.gov/taxes/franchise/account-status/search" });
    if (l.rn) links.push({ label: `TCEQ Central Registry ${l.rn}`, url: `https://www15.tceq.texas.gov/crpub/index.cfm?fuseaction=regent.validateRE&re_ref_num_txt=${l.rn}` });
    if (l.frs_id) links.push({ label: "EPA ECHO facility report", url: `https://echo.epa.gov/detailed-facility-report?fid=${l.frs_id}` });
    return links;
  }

  function buildLeads(signals, todayIso) {
    const today = todayIso || new Date().toISOString().slice(0, 10);
    // 1) group by entity key (TCEQ RN / EPA FRS id / name)
    const groups = {};
    signals.forEach((s) => { if (s.company) (groups[s.entity_key] ||= []).push(s); });
    // 2) merge groups sharing a normalized company or facility name in the same city/county;
    //    entity-keyed groups first so name-only groups (admin orders) fold into them
    const byName = {}, merged = [];
    Object.entries(groups).sort((a, b) => a[0].startsWith("name:") - b[0].startsWith("name:")).forEach(([, sigs]) => {
      const names = new Set();
      sigs.forEach((x) => ["company", "facility"].forEach((f) => x[f] && names.add(normName(x[f]))));
      const city = sigs.find((x) => x.city)?.city || null, county = sigs.find((x) => x.county)?.county || null;
      let target = null;
      for (const nm of names) {
        target = (byName[nm] || []).find((c) =>
          (!city || !c.city || c.city.toUpperCase() === city.toUpperCase()) && (!county || !c.county || c.county === county));
        if (target) break;
      }
      let g;
      if (target) { target.signals.push(...sigs); target.city ||= city; target.county ||= county; g = target; }
      else { g = { signals: [...sigs], city, county }; merged.push(g); }
      names.forEach((nm) => { const arr = (byName[nm] ||= []); if (!arr.includes(g)) arr.push(g); });
    });

    const leads = merged.map((g) => {
      // newest first; a signal with no date sorts last
      const sigs = g.signals.sort((a, b) => (a.date || "") < (b.date || "") ? 1 : (a.date || "") > (b.date || "") ? -1 : 0);
      const first = (k) => sigs.find((x) => x[k])?.[k] ?? null;
      const company = first("company");
      const l = {
        company, facilities: [...new Set(sigs.map((x) => x.facility).filter(Boolean))].sort(),
        address: first("address"), city: first("city"), state: first("state") || "TX", zip: first("zip"),
        county: first("county"), region: first("region"), lat: first("lat"), lon: first("lon"), industry: first("industry"),
        rn: first("rn"), frs_id: first("frs_id"), ids: Object.assign({}, ...sigs.map((x) => x.ids || {})),
        compliance_history: first("compliance_history"),
      };
      l.id = hash(normName(company) + "|" + (l.city || "") + "|" + (l.rn || l.frs_id || ""));
      l.sources = [...new Set(sigs.map((x) => x.source))].sort();
      l.source_family = [...new Set(sigs.map((x) => (x.source === "EPA ECHO" ? "EPA ECHO" : "TCEQ")))].sort();
      const dated = sigs.filter((x) => x.date);
      l.latest_date = dated[0]?.date || null;
      l.first_date = dated[dated.length - 1]?.date || null;
      l.days_since = l.latest_date ? daysBetween(l.latest_date, today) : null;
      l.date_basis = sigs[0].date_basis || null;
      l.date_estimated = !!dated[0]?.date_estimated;
      l.latest_action = sigs[0].action_type;
      l.recent_penalties = Math.round(sigs.reduce((s, x) => s + (x.penalty || 0), 0) * 100) / 100;
      l.total_penalties_5yr = Math.max(0, ...sigs.map((x) => x.total_penalties_5yr || 0));
      l.segment = sigs.some((x) => x.federal_facility) ? "Federal facility" : segment(company);
      l.distance_mi = l.lat && l.lon ? Math.round(miles(P.COMPANY.hq_lat, P.COMPANY.hq_lon, l.lat, l.lon)) : null;

      // services
      const services = {};
      sigs.forEach((x) => Object.entries(matchServices(x)).forEach(([k, why]) => { if (!(k in services)) services[k] = why; }));
      const core = Object.keys(services).filter((k) => !P.LOW_FIT.includes(k));
      if (!core.length && !("compliance_audit" in services)) services.compliance_audit = "General compliance gap assessment";
      l.services = Object.entries(services).map(([key, reason]) => ({ key, reason,
        name: P.SERVICES[key]?.name || "Drinking-water system compliance (low fit)" }));

      // violations & deadlines
      const viols = sigs.flatMap((x) => x.violations || []);
      const due = viols.map((v) => v.due_date).filter((d) => d && d >= today).sort();
      l.next_deadline = due[0] || null;
      l.violation_count = Math.max(viols.length, sigs.reduce((s, x) => s + (x.details || []).length, 0));
      l.repeat_violator = viols.some((v) => v.repeat);

      // scoring
      const d = l.days_since;
      const recency = d == null ? 8 : d <= 7 ? 25 : d <= 14 ? 22 : d <= 30 ? 18 : d <= 60 ? 12 : d <= 90 ? 8 : d <= 180 ? 4 : 1;
      let sev = Math.max(...sigs.map((x) => SEVERITY_POINTS[x.severity] || 8));
      if (sigs.some((x) => x.snc || x.hpv)) sev += 3;
      const pen = l.recent_penalties;
      sev += pen >= 50000 ? 6 : pen >= 10000 ? 4 : pen > 0 ? 2 : 0;
      sev = Math.min(sev, 30);
      let fit = core.length === 0 ? 6 : core.length === 1 ? 12 : core.length === 2 ? 16 : 20;
      if (!core.length && "drinking_water" in services) fit = 4;
      const county = (l.county || "").toUpperCase(), city = (l.city || "").toUpperCase(), dist = l.distance_mi;
      let geo;
      if ((dist != null && dist <= 60) || P.HOME_COUNTIES.includes(county) || ["REGION 12 - HOUSTON", "12"].includes(l.region)) geo = 15;
      else if (dist != null && dist <= 150) geo = 11;
      else if (l.state === "TX") geo = P.TX_SERVICE_CITIES.includes(city) ? 9 : 8;
      else if (P.SERVICE_STATES.includes(l.state)) geo = 5;
      else geo = 2;
      let mom = 0;
      const nActions = new Set(sigs.map((x) => x.source + x.date)).size;
      mom += nActions >= 3 ? 6 : nActions === 2 ? 4 : 0;
      if (l.repeat_violator) mom += 2;
      const cls = String(l.compliance_history?.class || "").toUpperCase();
      l.unsatisfactory_performer = cls === "U" || cls.startsWith("UNSAT");
      if (l.unsatisfactory_performer) mom += 2;
      if (Math.max(0, ...sigs.map((x) => x.qtrs_in_nc || 0)) >= 4) mom += 2;
      if (l.next_deadline) mom += daysBetween(today, l.next_deadline) <= 45 ? 3 : 1;
      mom = Math.min(mom, 10);
      const mult = l.segment === "Public / Utility" ? 0.75 : l.segment === "Federal facility" ? 0.5 : 1;
      l.score = Math.round((recency + sev + fit + geo + mom) * mult);
      l.score_breakdown = { recency, severity: sev, service_fit: fit, geography: geo, momentum: mom, segment_multiplier: mult };
      l.grade = l.score >= 75 ? "A" : l.score >= 60 ? "B" : l.score >= 45 ? "C" : "D";
      l.quality = { A: "Hot", B: "Warm", C: "Nurture", D: "Low" }[l.grade];

      const label = SEVERITY_LABEL[sigs[0].severity] || sigs[0].action_type;
      const why = [d == null ? `${label} (action date not in the public record)`
        : `${label} on ${l.latest_date} (${d} days ago${/citation/.test(l.date_basis || "") ? ", dated from the investigation record"
          : l.date_estimated ? ", estimated from the investigation number" : ""})`];
      if (pen) why.push(`$${Math.round(pen).toLocaleString()} in recent penalties`);
      if (l.next_deadline) why.push(`Compliance deadline ${l.next_deadline}`);
      if (sigs.some((x) => x.snc)) why.push("EPA Significant Non-Compliance flag");
      if (sigs.some((x) => x.hpv)) why.push("Clean Air Act High Priority Violator");
      if (l.repeat_violator) why.push("Repeat violation");
      if (l.unsatisfactory_performer) why.push("TCEQ 'Unsatisfactory' compliance-history performer");
      if (dist != null) why.push(`${dist} mi from SKA's Katy office`);
      if (core.length) why.push("Fits: " + core.slice(0, 3).map((k) => P.SERVICES[k].name.split(" (")[0]).join(", "));
      l.why = why;

      l.signals = sigs.map((x) => ({ source: x.source, date: x.date, date_basis: x.date_basis || null, date_estimated: !!x.date_estimated, action_type: x.action_type, severity: x.severity,
        agency: x.agency, penalty: x.penalty, programs: x.programs, url: x.url, details: x.details, violations: x.violations,
        docket: x.docket, case_no: x.case_no, investigation: x.investigation, program_name: x.program_name,
        facility: x.facility, complaint_status: x.complaint_status }));
      l.contact_links = contactLinks(l);
      return l;
    });
    return leads.sort((a, b) => b.score - a.score || a.days_since - b.days_since);
  }

  SKA.engine = { buildLeads, normName };
})();
