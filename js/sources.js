/* Public-record collectors that run in the browser (both APIs allow cross-origin requests).
 *
 * EPA ECHO   https://echodata.epa.gov/echo/echo_rest_services (no key)
 * TCEQ       https://data.texas.gov (Socrata SODA API, no key; optional app token)
 *   rua3-iswk NOE · mwzi-gyw7 NOV · u66a-qggj Admin Orders · 7ift-kbgd Civil Judgments
 *   tdzs-qqjn Complaints · gyd4-wuys Violation Citations · mich-cjem Compliance History
 */
window.SKA = window.SKA || {};
(function () {
  const ECHO = "https://echodata.epa.gov/echo/echo_rest_services";
  const SODA = "https://data.texas.gov/resource/";
  const DS = { noe: "rua3-iswk", nov: "mwzi-gyw7", orders: "u66a-qggj", judgments: "7ift-kbgd",
    complaints: "tdzs-qqjn", citations: "gyd4-wuys", history: "mich-cjem" };
  const ECHO_COLUMNS = [1, 2, 3, 4, 5, 6, 7, 9, 16, 18, 19, 20, 21, 23, 24, 25, 28, 32, 33, 36, 37, 39, 40, 41,
    51, 52, 53, 54, 56, 57, 58, 59, 60, 62, 64, 65, 75, 76, 99, 115, 126, 127, 136, 147, 148, 149, 150, 160, 162];

  async function getJSON(url, params, tries = 3) {
    const qs = params ? "?" + new URLSearchParams(params).toString() : "";
    let last;
    for (let i = 0; i < tries; i++) {
      try {
        const r = await fetch(url + qs, { headers: { Accept: "application/json" }, cache: "no-store" });
        if (!r.ok) {
          const body = (await r.text()).slice(0, 200);
          last = new Error(`HTTP ${r.status}: ${body}`);
          if (r.status < 500) break;
        } else return await r.json();
      } catch (e) {
        last = new Error(`${e.message} (${url.split("/")[2]}). If this persists, your network may be blocking this site.`);
      }
      await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
    }
    throw last;
  }

  /* ---------- helpers ---------- */
  const iso = (d) => (d ? d.toISOString().slice(0, 10) : null);
  function parseDate(s) {
    if (!s) return null;
    s = String(s).trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
    if (m) { let y = +m[3]; if (y < 100) y += 2000; return new Date(Date.UTC(y, +m[1] - 1, +m[2])); }
    m = s.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    m = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{2,4})/); // Oracle style 03-NOV-26
    if (m) { const mo = "JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC".indexOf(m[2].toUpperCase()) / 3; let y = +m[3]; if (y < 100) y += 2000;
      if (mo >= 0) return new Date(Date.UTC(y, mo, +m[1])); }
    if (/^\d{12,13}$/.test(s)) { const d = new Date(+s); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); }
    const d = new Date(s);
    return isNaN(d) ? null : new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  }
  const num = (v) => { const n = parseFloat(String(v ?? "").replace(/[$,]/g, "")); return isNaN(n) ? 0 : n; };
  const int = (v) => parseInt(v, 10) || 0;
  const flt = (v) => { const n = parseFloat(v); return isNaN(n) ? null : n; };
  const up = (v) => (v ? String(v).toUpperCase() : null);
  const TODAY = () => new Date(Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()));
  const sane = (d) => d && d.getUTCFullYear() >= 1990 && d <= new Date(TODAY().getTime() + 864e5) ? d : null;

  /* Pick the action date from a TCEQ row. Field names differ between datasets and over time, so try the
   * expected fields in order, then any other *_dt / *date* field. Returns { dt, field } (dt may be null). */
  const SKIP_DATE = /due|cmpln|expir|birth|created|updated|rate_dt|close|resol/i;
  function pickDate(r, fields) {
    for (const f of fields) { const d = sane(parseDate(r[f])); if (d) return { dt: d, field: f }; }
    for (const [k, v] of Object.entries(r)) {
      if (k.startsWith(":") || SKIP_DATE.test(k) || !/(_dt|date|_dte)$|_dt_|date_/i.test(k)) continue;
      const d = sane(parseDate(v)); if (d) return { dt: d, field: k };
    }
    return { dt: null, field: null };
  }
  const DATE_FIELDS = {
    noe: ["noe_dt", "noe_date", "noe_issued_dt", "invstn_appr_dt", "invest_approved_dt", "screening_dt"],
    nov: ["invest_approved_dt", "investigation_approved_date", "nov_dt", "nov_date", "invstn_appr_dt", "viol_dt"],
    orders: ["order_date", "order_dt", "approval_date", "effective_date", "issue_date", "agenda_date"],
    judgments: ["order_date", "judgment_date", "judgement_date", "date_of_judgment", "filed_date", "approval_date"],
    complaints: ["incid_rcvd_dt", "received_date", "rcvd_dt", "incid_dt"],
    citations: ["investigation_approved_date", "invstn_appr_dt", "invest_approved_dt", "viol_dt", "invstn_end_dt"],
  };

  function base(source, sid, extra) {
    return Object.assign({ source, source_id: sid, agency: "TCEQ", state: "TX", programs: [], penalty: 0, details: [],
      lat: null, lon: null, industry: null, snc: false, hpv: false, major: false, federal_facility: false,
      current_violation: true, qtrs_in_nc: 0, effluent_exceedances: 0, ids: {} }, extra);
  }

  /* ---------- EPA ECHO ---------- */
  async function echoQuery(state, kind) {
    const p = { output: "JSON", p_st: state, p_act: "Y" };
    Object.assign(p, kind === "formal" ? { p_fea: "W", p_feay: "1" } : { p_iea: "W", p_ieay: "1" });
    const res = (await getJSON(ECHO + ".get_facilities", p)).Results;
    if (!res.QueryID) throw new Error("ECHO: " + (res.Error?.ErrorMessage || res.Message || "query failed"));
    const total = int(res.QueryRows), rows = [];
    for (let page = 1; rows.length < total && page <= 20; page++) {
      const r = (await getJSON(ECHO + ".get_qid", { output: "JSON", qid: res.QueryID, pageno: page, qcolumns: ECHO_COLUMNS.join(",") })).Results;
      const batch = r.Facilities || [];
      if (!batch.length) break;
      rows.push(...batch);
    }
    return rows;
  }
  function echoPrograms(f) {
    const p = [];
    if (f.AIRIDs || int(f.CAAFormalActionCount) || int(f.CAAInformalCount) || /^(viol|high)/i.test(f.CAAComplianceStatus || "")) p.push("CAA");
    if (f.NPDESIDs || int(f.CWAFormalActionCount) || int(f.CWAInformalCount)) p.push("CWA");
    if (f.RCRAIDs || int(f.RCRAFormalActionCount) || int(f.RCRAInformalCount)) p.push("RCRA");
    if (f.TRIIDs) p.push("TRI");
    if (f.RmpIDs) p.push("RMP");
    return p;
  }
  async function collectEcho(states, since, progress) {
    const signals = [], errors = [], seen = new Set();
    for (const st of states) {
      for (const kind of ["formal", "informal"]) {
        progress?.(`EPA ECHO: ${st} ${kind} actions`);
        let rows;
        try { rows = await echoQuery(st, kind); } catch (e) { errors.push(`ECHO ${st} ${kind}: ${e.message}`); continue; }
        for (const f of rows) {
          const rid = f.RegistryID;
          const dates = { formal: parseDate(f.FacDateLastFormalAction), informal: parseDate(f.FacDateLastInformalAction) };
          const penaltyDt = parseDate(f.FacDateLastPenalty);
          for (const typ of ["formal", "informal"]) {
            const dt = dates[typ];
            if (!dt || dt < since || seen.has(rid + typ)) continue;
            seen.add(rid + typ);
            const epaDt = parseDate(typ === "formal" ? f.FacDateLastFormalActEPA : f.FacDateLastInformalActEPA);
            const ids = {};
            ["NPDESIDs", "AIRIDs", "RCRAIDs", "TRIIDs", "RmpIDs"].forEach((k) => { if (f[k]) ids[k] = f[k]; });
            signals.push(base("EPA ECHO", `echo:${rid}:${typ}`, {
              entity_key: "frs:" + rid, frs_id: rid, company: (f.FacName || "").trim(), facility: (f.FacName || "").trim(),
              address: f.FacStreet, city: f.FacCity, state: f.FacState, zip: f.FacZip, county: up(f.FacCounty),
              lat: flt(f.FacLat), lon: flt(f.FacLong), industry: f.FacNAICSDescs || f.FacSICDescs, date: iso(dt),
              action_type: typ === "formal" ? "Formal enforcement action" : "Informal action / NOV", severity: typ,
              agency: epaDt && iso(epaDt) === iso(dt) ? "EPA" : "State (reported to EPA)", programs: echoPrograms(f),
              penalty: typ === "formal" && penaltyDt && penaltyDt >= since ? num(f.FacLastPenaltyAmt) : 0,
              total_penalties_5yr: num(f.FacTotalPenalties),
              snc: f.FacSNCFlg === "Y" || int(f.FacProgramsWithSNC) > 0, hpv: f.CAAHpvFlag === "Y",
              current_violation: f.CurrVioFlag === "1", qtrs_in_nc: int(f.FacQtrsWithNC),
              effluent_exceedances: int(f.CWA13qtrsEfflntExceedances),
              major: f.FacMajorFlag === "Y" || /Major/.test((f.CAAPermitTypes || "") + (f.CWAPermitTypes || "")),
              federal_facility: f.FacFederalFlg === "Y", ids,
              url: `https://echo.epa.gov/detailed-facility-report?fid=${rid}`,
            }));
          }
        }
      }
    }
    return { signals, errors };
  }

  /* ---------- TCEQ ---------- */
  let appToken = "";
  const soda = (ds, params) => getJSON(SODA + DS[ds] + ".json", appToken ? { ...params, $$app_token: appToken } : params);
  const sinceClause = (field, since) => `${field} >= '${iso(since)}T00:00:00.000'`;
  /* Query rows newer than `since`, filtering server-side on the first date column that exists.
   * If none of the expected columns exists, fetch the newest rows and filter in the browser. */
  async function sodaSince(ds, since, limit) {
    for (const f of DATE_FIELDS[ds].slice(0, 3)) {
      try { return await soda(ds, { $limit: limit, $where: sinceClause(f, since), $order: f + " DESC" }); }
      catch (e) { if (!/HTTP 400/.test(e.message)) throw e; }
    }
    return soda(ds, { $limit: limit, $order: ":id DESC" });
  }
  function citations(r) {
    const out = [];
    for (const cat of ["a", "b", "c"]) {
      const t = r[cat + "_viol_citations"];
      if (t) t.split(/\s*[;|]\s*|\n/).map((x) => x.trim()).filter(Boolean).forEach((c) => out.push({ category: cat.toUpperCase(), citation: c }));
    }
    return out;
  }

  /* TCEQ numbers investigations sequentially, so an undated notice's investigation number tells us roughly
   * when it happened. These reference points (number -> date) come from every dated NOE/NOV row we read. */
  let invRefs = [];
  const addRef = (inv, dt) => { if (dt && /^\d+$/.test(String(inv || ""))) invRefs.push([+inv, iso(dt)]); };
  function estimateFromInvestigation(inv) {
    if (!/^\d+$/.test(String(inv || "")) || invRefs.length < 20) return null;
    const n = +inv, med = (a) => a.map((x) => x[1]).sort()[Math.floor(a.length / 2)];
    // median date of the 3 closest numbers below and the 3 closest above, then the midpoint of the two
    const below = med(invRefs.filter(([k]) => k <= n).sort((a, b) => b[0] - a[0]).slice(0, 3));
    const above = med(invRefs.filter(([k]) => k >= n).sort((a, b) => a[0] - b[0]).slice(0, 3));
    if (below && above) return iso(new Date((Date.parse(below) + Date.parse(above)) / 2));
    return above || below || null;
  }

  async function collectNoe(since) {
    const rows = await soda("noe", { $limit: 5000, $order: "invstn_no DESC" });
    const byInv = {};
    for (const r of rows) {
      const { dt, field } = pickDate(r, DATE_FIELDS.noe);
      addRef(r.invstn_no, dt);
      if (dt && dt < since) continue;
      const inv = r.invstn_no || r.noe_id;
      if (!byInv[inv]) byInv[inv] = base("TCEQ Notice of Enforcement", "noe:" + inv, {
        entity_key: r.rn ? "rn:" + r.rn : "name:" + r.reg_ent_name, rn: r.rn, company: r.reg_ent_name, facility: r.reg_ent_name,
        address: r.phys_loc_desc_txt, city: r.city_name || r.near_city_name, zip: r.zip_cd, county: up(r.loc_cnty_name),
        region: r.region, lat: flt(r.lat_dec_coord_num), lon: flt(r.long_dec_coord_num), industry: r.reg_ent_desc_txt,
        date: iso(dt), date_basis: field, action_type: "Notice of Enforcement (formal enforcement pending)", severity: "noe",
        investigation: inv, docket: r.tnrcc_dkt_num_txt, url: "https://data.texas.gov/d/" + DS.noe,
      });
      byInv[inv].details.push(...citations(r));
    }
    return Object.values(byInv);
  }
  async function collectNov(since) {
    const rows = await sodaSince("nov", since, 8000);
    const byInv = {};
    for (const r of rows) {
      const { dt, field } = pickDate(r, DATE_FIELDS.nov);
      addRef(r.investigation_no, dt);
      if (dt && dt < since) continue;
      const inv = r.investigation_no || r.violation_id;
      if (!byInv[inv]) {
        const c = r.coordinates_centroid_poly?.coordinates || [];
        byInv[inv] = base("TCEQ Notice of Violation", "nov:" + inv, {
          entity_key: r.rn_number ? "rn:" + r.rn_number : "name:" + (r.business || r.rn_name), rn: r.rn_number,
          company: r.business || r.rn_name, facility: r.rn_name, address: r.phys_loc, city: r.phys_city, zip: r.phys_zip,
          county: up(r.county), region: r.region, lat: flt(c[1]), lon: flt(c[0]), date: iso(dt), date_basis: field,
          action_type: "Notice of Violation", severity: "nov", investigation: inv, url: "https://data.texas.gov/d/" + DS.nov,
        });
      }
      byInv[inv].details.push(...citations(r));
    }
    return Object.values(byInv);
  }
  async function collectOrders(ds, label, severity, since) {
    const rows = await sodaSince(ds, since, 5000);
    return rows.map((r) => ({ r, ...pickDate(r, DATE_FIELDS[ds]) })).filter((x) => x.dt && x.dt >= since).map(({ r, dt, field }) => {
      const name = (r.respondent_name || "").trim();
      const cas = r.case_no || r.tceqdocketno || r.tceq_id;
      return base(label, `${ds}:${cas}:${name}`, {
        entity_key: "name:" + name, company: name, facility: name, county: up(r.county), date: iso(dt), date_basis: field,
        action_type: label, severity, penalty: num(r.penalty_assessed), payable: num(r.payable_amount), program_name: r.program,
        docket: r.tceqdocketno || r.district_court_docket_no, case_no: cas,
        details: r.program ? [{ category: "", citation: "Program: " + r.program }] : [], url: "https://data.texas.gov/d/" + DS[ds],
      });
    });
  }
  async function collectComplaints(since) {
    const rows = await sodaSince("complaints", since, 6000);
    const byNum = {};
    for (const r of rows) {
      const { dt, field } = pickDate(r, DATE_FIELDS.complaints);
      if (!r.reg_ent_name || !r.rn || !dt || dt < since || byNum[r.incid_track_num]) continue;
      const desc = r.incid_desc || r.desc_txt || "";
      byNum[r.incid_track_num] = base("TCEQ Complaint", "complaint:" + r.incid_track_num, {
        entity_key: "rn:" + r.rn, rn: r.rn, company: r.reg_ent_name, facility: r.reg_ent_name, county: up(r.county),
        region: r.region_for_rn, date: iso(dt), date_basis: field, action_type: `Citizen complaint (${r.media_cd || r.pgm_name || "environmental"})`,
        severity: "complaint", industry: r.naics_cd, details: desc ? [{ category: "", citation: desc.slice(0, 400) }] : [],
        complaint_status: r.invest_status || r.inc_status, url: "https://data.texas.gov/d/" + DS.complaints,
      });
    }
    return Object.values(byNum);
  }
  async function enrichCitations(signals) {
    const invs = [...new Set(signals.map((s) => s.investigation).filter(Boolean))].sort();
    const byInv = {};
    for (let i = 0; i < invs.length; i += 60) {
      const where = "invstn_num in (" + invs.slice(i, i + 60).map((x) => `'${String(x).replace(/'/g, "")}'`).join(",") + ")";
      for (const r of await soda("citations", { $limit: 5000, $where: where })) {
        (byInv[r.invstn_num] ||= []).push({
          allegation: r.allegation_txt, category: r.cat_cd, class: r.class_cd, due_date: iso(parseDate(r.viol_cmpln_due_dt)),
          status: r.curr_viol_status, resolution: r.resol_desc_txt, repeat: ["true", "y", "1"].includes(String(r.repeat_ind).toLowerCase()),
          investigation_type: r.invstn_typ, investigation_date: iso(pickDate(r, DATE_FIELDS.citations).dt),
        });
      }
    }
    signals.forEach((s) => {
      if (byInv[s.investigation]) s.violations = byInv[s.investigation];
      // No action date on the notice itself: use the investigation date from the citation record.
      if (!s.date || s.date_estimated) {
        const d = (s.violations || []).map((v) => v.investigation_date).filter(Boolean).sort().pop();
        if (d) { s.date = d; s.date_basis = "investigation date (citation record)"; }
      }
    });
  }
  async function complianceHistory(rns) {
    rns = [...new Set(rns.filter(Boolean))].sort();
    const out = {};
    for (let i = 0; i < rns.length; i += 80) {
      const where = "rn_nbr in (" + rns.slice(i, i + 80).map((r) => `'${r}'`).join(",") + ")";
      for (const r of await soda("history", { $limit: 5000, $where: where, $order: "rate_dt DESC" })) {
        if (out[r.rn_nbr]) continue;
        out[r.rn_nbr] = { class: r.rn_cls_cd, rating: r.rn_ch_rate_nbr, customer: r.cn_name, customer_number: r.cn_nbr,
          customer_class: r.cn_cls_cd, rated: (r.rate_dt || "").slice(0, 10) };
      }
    }
    return out;
  }
  async function collectTceq(since, opts, progress) {
    appToken = opts.socrata_token || "";
    invRefs = [];
    const signals = [], errors = [];
    const jobs = [
      ["Notices of Enforcement", () => collectNoe(since)],
      ["Notices of Violation", () => collectNov(since)],
      ["Administrative Orders", () => collectOrders("orders", "TCEQ Administrative Order", "order", since)],
      ["Civil Judgments", () => collectOrders("judgments", "TCEQ Civil Judgment", "judgment", since)],
    ];
    if (opts.include_complaints) jobs.push(["Complaints", () => collectComplaints(since)]);
    for (const [label, fn] of jobs) {
      progress?.("TCEQ: " + label);
      try { signals.push(...(await fn())); } catch (e) { errors.push(`TCEQ ${label}: ${e.message}`); }
    }
    // Undated notices: estimate the date from the investigation number (no extra requests), then let the
    // citation record's investigation date, when there is one, replace the estimate.
    const sinceIso = iso(since), undated = { total: 0, citation: 0, estimated: 0, old: 0, unknown: 0 };
    for (let i = signals.length - 1; i >= 0; i--) {
      const s = signals[i];
      if (s.date) continue;
      undated.total++;
      const est = estimateFromInvestigation(s.investigation);
      if (est && est < sinceIso) { signals.splice(i, 1); undated.old++; continue; }
      if (est) Object.assign(s, { date: est, date_basis: "estimated from investigation number", date_estimated: true });
    }
    if (signals.length) {
      progress?.("TCEQ: violation details & due dates");
      try { await enrichCitations(signals); } catch (e) { errors.push("TCEQ citations: " + e.message); }
      for (let i = signals.length - 1; i >= 0; i--) {
        const s = signals[i];
        if (s.date_basis === "investigation date (citation record)") {
          s.date_estimated = false;
          if (s.date < sinceIso) { signals.splice(i, 1); undated.old++; } else undated.citation++;
        } else if (s.date_estimated) undated.estimated++;
        else if (!s.date) undated.unknown++; // kept: shown as "date not in record", never silently dropped
      }
      // Safety cap: if a dataset stops publishing dates entirely, keep the 150 newest (by investigation number).
      const unknown = signals.filter((s) => !s.date).sort((a, b) => (+b.investigation || 0) - (+a.investigation || 0));
      unknown.slice(150).forEach((s) => signals.splice(signals.indexOf(s), 1));
      if (unknown.length > 150) errors.push(`TCEQ: ${unknown.length - 150} undated notice(s) beyond the newest 150 were not shown.`);
      if (undated.total) errors.push(`TCEQ: ${undated.total} notice(s) had no action date. ${undated.citation} dated from the investigation record, ` +
        `${undated.estimated} estimated as recent from the investigation number, ${undated.unknown} kept with date unknown, ` +
        `${undated.old} older than the lookback window (skipped).`);
      progress?.("TCEQ: compliance history ratings");
      try {
        const h = await complianceHistory(signals.map((s) => s.rn));
        signals.forEach((s) => { if (h[s.rn]) s.compliance_history = h[s.rn]; });
      } catch (e) { errors.push("TCEQ compliance history: " + e.message); }
    }
    return { signals, errors };
  }

  SKA.sources = { collectEcho, collectTceq, parseDate };
})();
