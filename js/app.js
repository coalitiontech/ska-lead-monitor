/* SKA Enforcement Lead Monitor - runs entirely in the browser (HTML/CSS/vanilla JS, no server, no build step).
 * Data lives in this browser's localStorage: leads cache, pipeline (CRM) notes, settings. */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const money = (n) => (n ? "$" + Math.round(n).toLocaleString() : "—");
const title = (s) => String(s || "").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
  .replace(/\b(Llc|Lp|Llp|Pllc|Ltd|Usa|Us|Tx|Isd|Mud|Wwtp|Wtp)\b/g, (w) => w.toUpperCase());
const fmtDate = (iso) => (iso ? new Date(iso + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—");
const ago = (l) => (l.days_since == null ? "date not in record" : `${l.days_since}d ago${l.date_estimated ? " (est.)" : ""}`);
const daysUntil = (iso) => Math.round((new Date(iso + "T12:00:00") - new Date()) / 864e5);
const STATUSES = ["New", "Researching", "Contacted", "Replied", "Meeting booked", "Proposal sent", "Won", "Lost", "Not a fit"];
const GRADE_LABEL = { A: "Hot", B: "Warm", C: "Nurture", D: "Low" };

let DATA = { leads: [] };
let STATUS = {};
let PROFILE = null;
let sortKey = "score", sortDir = -1;
let current = null;
const grades = new Set(["A", "B", "C"]);

/* ------------------------------------------------------------------ local "backend" (localStorage) */
const LS = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); }
    catch (e) { toast("Browser storage is full."); throw e; }
  },
};
const DEFAULTS = { sender_name: "[Your Name]", anthropic_key: "", claude_model: "claude-opus-5-5" };
const todayIso = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, local time
const settings = () => ({ ...DEFAULTS, ...LS.get("ska.settings", {}) });

function statusObj() {
  const s = settings();
  return {
    ai: s.anthropic_key ? { available: true, detail: "ready (API key stored in this browser only)", model: s.claude_model }
      : { available: false, detail: "add a Claude API key in Settings", model: s.claude_model },
    settings: s, service_states: SKA.profile.SERVICE_STATES,
  };
}
/* The dashboard is frozen: it shows the bundled snapshot in data/snapshot.json and never fetches new records.
 * Rebuild the snapshot with tools/build-snapshot.html and commit the file to update it. */
const SNAPSHOT_URL = "data/snapshot.json";
let SNAP = null;
async function loadSnapshot() {
  const r = await fetch(SNAPSHOT_URL, { cache: "no-cache" });
  if (!r.ok) throw new Error(`could not load ${SNAPSHOT_URL} (HTTP ${r.status})`);
  SNAP = await r.json();
}
function leadsWithCrm() {
  const d = SNAP || { leads: [] }, crm = LS.get("ska.crm", {});
  d.leads.forEach((l) => (l.crm = crm[l.id] || { status: "New" }));
  return d;
}

function csvExport() {
  const cell = (v) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const rows = [["Score", "Grade", "Quality", "Company", "Facilities", "Address", "City", "County", "State", "ZIP",
    "Latest action date", "Latest action", "Sources", "Recent penalties", "Next deadline", "Services", "Segment",
    "Distance (mi)", "Industry", "TCEQ RN", "EPA FRS ID", "Phone", "Website", "Email", "Contacts",
    "Public-record contact", "Public-record phone", "Public-record email", "Parent company", "Status", "Notes", "Why"]];
  leadsWithCrm().leads.forEach((l) => {
    const c = l.crm.contact || {}, pc = l.public_contact || {};
    rows.push([l.score, l.grade, l.quality, l.company, l.facilities.join("; "), l.address, l.city, l.county, l.state, l.zip,
      l.latest_date, l.latest_action, l.sources.join("; "), l.recent_penalties, l.next_deadline,
      l.services.map((s) => s.name).join("; "), l.segment, l.distance_mi, l.industry, l.rn, l.frs_id, c.phone, c.website,
      c.email, (c.contacts || []).map((p) => `${p.name} (${p.title || ""})`).join("; "),
      pc.name, pc.phone, pc.email, c.parent_company || pc.parent_company, l.crm.status, l.crm.notes, l.why.join(" | ")]);
  });
  download(`ska-leads-${todayIso()}.csv`, rows.map((r) => r.map(cell).join(",")).join("\n"), "text/csv");
}
function download(name, text, type) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* Same call shape as the old server API, answered locally. */
async function api(path, opts = {}) {
  const body = opts.body ? JSON.parse(opts.body) : {};
  if (path === "/api/leads") return leadsWithCrm();
  if (path === "/api/status") return statusObj();
  if (path === "/api/profile") {
    const p = SKA.profile;
    return { company: p.COMPANY, services: p.SERVICES, resources: p.RESOURCES, service_states: p.SERVICE_STATES,
      home_counties: p.HOME_COUNTIES, blog: p.BLOG };
  }
  const [, , kind, id] = path.split("/");
  const lead = leadsWithCrm().leads.find((l) => l.id === id);
  if (!lead) throw new Error("lead not found");
  const crm = LS.get("ska.crm", {});
  const entry = crm[id] || { status: "New" };
  if (kind === "crm") {
    ["status", "notes", "owner", "next_step_date"].forEach((k) => { if (k in body) entry[k] = body[k]; });
    if (body.contact) entry.contact = { ...(entry.contact || {}), ...body.contact };
    entry.updated = new Date().toISOString();
    crm[id] = entry;
    LS.set("ska.crm", crm);
    return entry;
  }
  if (kind === "draft") {
    const s = { ...settings(), sender_name: body.sender || settings().sender_name };
    if (body.mode === "ai") {
      try { return await SKA.outreach.aiDrafts(lead, s); }
      catch (e) { return { ...SKA.outreach.templateDrafts(lead, s.sender_name), warning: `AI draft unavailable (${e.message}); showing template draft.` }; }
    }
    return SKA.outreach.templateDrafts(lead, s.sender_name);
  }
  if (kind === "research") {
    const found = await SKA.outreach.aiResearchContacts(lead, settings());
    entry.contact = { ...(entry.contact || {}), ...Object.fromEntries(Object.entries(found).filter(([, v]) => v)) };
    crm[id] = entry;
    LS.set("ska.crm", crm);
    return entry.contact;
  }
  throw new Error("unknown action");
}
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add("hidden"), 2600);
}

/* ------------------------------------------------------------------ load */
const fmtShort = (iso) => (iso ? new Date(iso + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "—");
/* Date range per source family. Each source keeps the 30 days up to its newest record, so TCEQ ends earlier than EPA. */
function familyRanges() {
  const w = DATA.windows || {}, fam = {};
  for (const [src, r] of Object.entries(w)) {
    const name = src === "EPA ECHO" ? "EPA" : "TCEQ", f = (fam[name] ||= { name, since: r.since, until: r.until });
    if (r.since < f.since) f.since = r.since;
    if (r.until > f.until) f.until = r.until;
  }
  const out = Object.values(fam).sort((a, b) => (a.name === "TCEQ" ? -1 : 1));
  return out.length ? out : [{ name: "Actions", since: DATA.since, until: DATA.until }];
}
async function load() {
  [DATA, STATUS] = await Promise.all([api("/api/leads"), api("/api/status")]);
  $("#lastRun").textContent = DATA.generated_at ? familyRanges().map((f) => `${f.name} ${fmtShort(f.since)} to ${fmtShort(f.until)}`).join(" · ") : "No data";
  if (DATA.since) { $("#fFrom").min = $("#fTo").min = DATA.since; $("#fFrom").max = $("#fTo").max = DATA.until; }
  fillFilters();
  renderKpis();
  renderCharts();
  renderTable();
  renderSources();
  banner();
}

function banner() {
  const b = $("#runBanner");
  if (DATA.leads?.length) { b.className = "banner hidden"; return; }
  b.className = "banner err";
  b.textContent = "No lead data is available.";
}

/* ------------------------------------------------------------------ filters */
function fillFilters() {
  const L = DATA.leads || [];
  const opts = (sel, values, label) => {
    const el = $(sel), cur = el.value;
    el.innerHTML = `<option value="">${label}</option>` + values.map((v) => `<option ${v === cur ? "selected" : ""}>${esc(v)}</option>`).join("");
  };
  opts("#fSource", [...new Set(L.flatMap((l) => l.sources))].sort(), "All sources");
  opts("#fService", [...new Set(L.flatMap((l) => l.services.map((s) => s.name)))].sort(), "All services");
  opts("#fSegment", [...new Set(L.map((l) => l.segment))].sort(), "All segments");
  opts("#fStatus", STATUSES, "All statuses");
}

function filtered() {
  const q = $("#q").value.trim().toLowerCase();
  const src = $("#fSource").value, svc = $("#fService").value, seg = $("#fSegment").value, st = $("#fStatus").value;
  const dist = +$("#fDist").value || 0, dl = $("#fDeadline").checked;
  const from = $("#fFrom").value, to = $("#fTo").value; // YYYY-MM-DD, compared as strings
  let L = (DATA.leads || []).filter((l) => {
    if (!grades.has(l.grade)) return false;
    if (src && !l.sources.includes(src)) return false;
    if (svc && !l.services.some((s) => s.name === svc)) return false;
    if (seg && l.segment !== seg) return false;
    if (st && (l.crm?.status || "New") !== st) return false;
    if ((from || to) && !l.signals.some((s) => s.date && (!from || s.date >= from) && (!to || s.date <= to))) return false;
    if (dist && (l.distance_mi == null || l.distance_mi > dist)) return false;
    if (dl && !l.next_deadline) return false;
    if (q) {
      const hay = [l.company, l.facilities.join(" "), l.city, l.county, l.rn, l.frs_id, l.industry, l.address,
        l.signals.map((s) => (s.details || []).map((d) => d.citation).join(" ") + (s.violations || []).map((v) => v.allegation).join(" ")).join(" ")].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  L.sort((a, b) => {
    let x = a[sortKey], y = b[sortKey];
    if (x == null) return 1;
    if (y == null) return -1;
    if (typeof x === "string") return x.localeCompare(y) * sortDir;
    return (x - y) * sortDir;
  });
  return L;
}

/* ------------------------------------------------------------------ KPIs & charts */
function renderKpis() {
  const L = DATA.leads || [];
  const hot = L.filter((l) => l.grade === "A").length, warm = L.filter((l) => l.grade === "B").length;
  const wk = L.filter((l) => l.days_since != null && l.days_since <= 7).length;
  const dl = L.filter((l) => l.next_deadline && daysUntil(l.next_deadline) <= 30).length;
  const pen = L.reduce((s, l) => s + (l.recent_penalties || 0), 0);
  const local = L.filter((l) => l.distance_mi != null && l.distance_mi <= 60).length;
  const k = [
    ["Total leads", L.length, `${DATA.signal_count || 0} public records`],
    ["Hot leads", hot, "score 75 or higher", "hot"],
    ["Warm leads", warm, "score 60 to 74"],
    ["New this week", wk, "action in last 7 days"],
    ["Deadlines in 30 days", dl, "TCEQ compliance due dates"],
    ["Penalties assessed", money(pen), `${local} leads within 60 mi of Katy`],
    ["With a public contact", L.filter((l) => l.public_contact || l.crm?.contact?.phone || l.crm?.contact?.email).length, "phone or email on file"],
  ];
  $("#kpis").innerHTML = k.map(([l, v, s, c]) => `<div class="stat ${c || ""}"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${s}</div></div>`).join("");
}

function renderCharts() {
  const L = DATA.leads || [];
  // weekly activity (by signal date, last 13 weeks)
  const weeks = [];
  const now = new Date();
  const start = new Date(now); start.setDate(now.getDate() - now.getDay() - 7 * 12); start.setHours(0, 0, 0, 0);
  for (let i = 0; i < 13; i++) { const d = new Date(start); d.setDate(start.getDate() + 7 * i); weeks.push({ d, tceq: 0, echo: 0 }); }
  L.forEach((l) => l.signals.forEach((s) => {
    if (!s.date) return;
    const t = new Date(s.date + "T12:00:00");
    const i = Math.floor((t - start) / (7 * 864e5));
    if (i >= 0 && i < 13) weeks[i][s.source === "EPA ECHO" ? "echo" : "tceq"]++;
  }));
  const max = Math.max(1, ...weeks.map((w) => w.tceq + w.echo));
  $("#chartWeeks").innerHTML = `<div class="vbars">${weeks.map((w) => {
    const tot = w.tceq + w.echo;
    return `<div class="vbar" title="Week of ${w.d.toLocaleDateString()}: ${w.tceq} TCEQ, ${w.echo} EPA ECHO">
      <div class="stack" style="height:${(tot / max) * 100}%"><div class="seg-tceq" style="flex:${w.tceq}"></div><div class="seg-echo" style="flex:${w.echo}"></div></div></div>`;
  }).join("")}</div><div class="vlabels">${weeks.map((w, i) => `<span>${i % 2 ? "" : w.d.toLocaleDateString(undefined, { month: "numeric", day: "numeric" })}</span>`).join("")}</div>
  <div class="legend"><span><i class="seg-tceq"></i>TCEQ</span><span><i class="seg-echo"></i>EPA ECHO</span></div>`;

  const hbars = (el, counts, onClick) => {
    const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 8);
    const m = Math.max(1, ...rows.map((r) => r[1]));
    $(el).innerHTML = rows.length ? rows.map(([k, v]) => `<div class="hbar" data-k="${esc(k)}"><span class="lbl" title="${esc(k)}">${esc(k)}</span><span class="track"><span class="fill" style="display:block;width:${(v / m) * 100}%"></span></span><span class="n">${v}</span></div>`).join("") : `<div class="muted small">No data yet</div>`;
    $$(".hbar", $(el)).forEach((b) => b.addEventListener("click", () => onClick(b.dataset.k)));
  };
  const svc = {}, src = {};
  L.forEach((l) => { l.services.forEach((s) => (svc[s.name] = (svc[s.name] || 0) + 1)); l.sources.forEach((s) => (src[s] = (src[s] || 0) + 1)); });
  hbars("#chartServices", svc, (k) => { $("#fService").value = k; renderTable(); });
  hbars("#chartSources", src, (k) => { $("#fSource").value = k; renderTable(); });
}

/* ------------------------------------------------------------------ table */
function renderTable() {
  const L = filtered();
  $("#count").textContent = `${L.length} of ${(DATA.leads || []).length} leads`;
  const weekAgo = Date.now() - 7 * 864e5;
  $("#leadTable tbody").innerHTML = L.map((l) => {
    const srcs = l.source_family.map((f) => `<span class="tag ${f === "TCEQ" ? "tceq" : ""}">${f === "EPA ECHO" ? "ECHO" : f}</span>`).join("");
    const isNew = l.first_seen && new Date(l.first_seen).getTime() > weekAgo && l.days_since != null && l.days_since <= 14;
    const dl = l.next_deadline ? `<div class="dl">${fmtDate(l.next_deadline)}</div><div class="sub">in ${daysUntil(l.next_deadline)} days</div>` : `<span class="muted">—</span>`;
    const ph = l.crm?.contact?.phone || l.public_contact?.phone, em = l.crm?.contact?.email || l.public_contact?.email;
    return `<tr data-id="${l.id}">
      <td><span class="score g${l.grade}"><span class="n">${l.score}</span><span class="g">${GRADE_LABEL[l.grade]}</span></span></td>
      <td><div class="co">${esc(title(l.company))}${isNew ? '<span class="new">NEW</span>' : ""}</div>
          <div class="sub">${esc(title([l.city, l.county ? l.county + " Co." : "", l.state].filter(Boolean).join(", ")))}${l.industry ? " · " + esc(l.industry).slice(0, 60) : ""}</div>
          ${ph || em ? `<div class="sub contact-line">${[ph, em].filter(Boolean).map(esc).join(" · ")}</div>` : ""}</td>
      <td><div>${esc(l.latest_action)}</div><div class="sub">${fmtDate(l.latest_date)} · ${ago(l)}${l.signals.length > 1 ? ` · ${l.signals.length} actions` : ""}</div></td>
      <td>${srcs}</td>
      <td><div class="svc-list">${l.services.slice(0, 3).map((s) => esc(s.name.split(" (")[0])).join(", ")}</div></td>
      <td class="num">${money(l.recent_penalties)}</td>
      <td>${dl}</td>
      <td class="num">${l.distance_mi ?? "—"}</td>
      <td class="status">${esc(l.crm?.status || "New")}</td></tr>`;
  }).join("");
  const empty = $("#empty");
  if (!L.length) {
    empty.classList.remove("hidden");
    empty.textContent = (DATA.leads || []).length ? "No leads match these filters." : "No leads yet. Click “Refresh data”.";
  } else empty.classList.add("hidden");
  $$("#leadTable tbody tr").forEach((tr) => tr.addEventListener("click", () => openLead(tr.dataset.id)));
}

/* ------------------------------------------------------------------ drawer */
function openLead(id) {
  current = DATA.leads.find((l) => l.id === id);
  if (!current) return;
  $("#dTitle").innerHTML = `${esc(title(current.company))} <span class="score g${current.grade}" style="display:inline-flex;margin-left:8px"><span class="n">${current.score}</span><span class="g">${GRADE_LABEL[current.grade]}</span></span>`;
  $("#dSub").textContent = [current.address, current.city, current.state, current.zip].filter(Boolean).map(title).join(", ");
  $("#drawer").classList.remove("hidden");
  $("#scrim").classList.remove("hidden");
  showTab("overview");
}
function closeDrawer() { $("#drawer").classList.add("hidden"); $("#scrim").classList.add("hidden"); current = null; }
function showTab(t) {
  $$("#dTabs .tab").forEach((b) => b.classList.toggle("active", b.dataset.dt === t));
  ({ overview: tabOverview, record: tabRecord, contact: tabContact, outreach: tabOutreach, crm: tabCrm })[t]();
}

function tabOverview() {
  const l = current, b = l.score_breakdown, ch = l.compliance_history;
  $("#dBody").innerHTML = `
    <div class="section"><h4>Why this lead</h4><ul class="why">${l.why.map((w) => `<li>${esc(w)}</li>`).join("")}</ul></div>
    <div class="section"><h4>Score breakdown</h4><table class="breakdown">
      ${[["Recency", b.recency, 25], ["Severity", b.severity, 30], ["Service fit", b.service_fit, 20], ["Geography", b.geography, 15], ["Momentum", b.momentum, 10]]
        .map(([n, v, m]) => `<tr><td>${n}</td><td class="pts">${v} / ${m}</td><td class="bar"><div class="track"><div class="fill" style="width:${(v / m) * 100}%"></div></div></td></tr>`).join("")}</table>
      ${b.segment_multiplier < 1 ? `<div class="sub" style="margin-top:6px">× ${b.segment_multiplier} segment adjustment (${esc(l.segment)})</div>` : ""}</div>
    <div class="section"><h4>Recommended SKA services</h4>${l.services.map((s) => `<div class="svc-row"><b>${esc(s.name)}</b><span class="muted">${esc(s.reason)}</span></div>`).join("")}</div>
    <div class="section"><h4>Facility</h4><div class="kv">
      <div>Company</div><div>${esc(l.company)}</div>
      <div>Facilities</div><div>${esc(l.facilities.join("; "))}</div>
      <div>Address</div><div>${esc([l.address, l.city, l.state, l.zip].filter(Boolean).join(", ")) || "—"}</div>
      <div>County / region</div><div>${esc([l.county, l.region].filter(Boolean).join(" · ")) || "—"}</div>
      <div>Distance</div><div>${l.distance_mi != null ? l.distance_mi + " miles from SKA (Katy)" : "—"}</div>
      <div>Industry</div><div>${esc(l.industry || "—")}</div>
      <div>Segment</div><div>${esc(l.segment)}</div>
      <div>TCEQ RN</div><div>${esc(l.rn || "—")}</div>
      <div>EPA FRS ID</div><div>${esc(l.frs_id || "—")}</div>
      <div>Permit IDs</div><div>${esc(Object.entries(l.ids || {}).map(([k, v]) => k.replace("IDs", "") + ": " + v).join(" · ") || "—")}</div>
      <div>Compliance history</div><div>${ch ? esc(`${ch.class || "?"} (rating ${ch.rating || "n/a"}, rated ${ch.rated || "?"})${ch.customer ? " · Customer: " + ch.customer : ""}`) : "—"}</div>
      <div>Penalties</div><div>${money(l.recent_penalties)} recent${l.total_penalties_5yr ? " · " + money(l.total_penalties_5yr) + " over 5 yrs (ECHO)" : ""}</div>
      <div>Next deadline</div><div>${l.next_deadline ? fmtDate(l.next_deadline) + ` (${daysUntil(l.next_deadline)} days)` : "—"}</div>
      <div>First seen</div><div>${l.first_seen ? new Date(l.first_seen).toLocaleString() : "—"}</div>
    </div></div>`;
}

function tabRecord() {
  const l = current;
  $("#dBody").innerHTML = `<div class="ledger">${l.signals.map((s) => `
    <div class="ev"><div class="when">${s.date ? fmtDate(s.date) : "No date"}${s.date_basis ? `<span class="basis" title="Where this date comes from">${s.date_estimated ? "estimated, " : ""}${esc(s.date_basis)}</span>` : ""}</div><div>
      <div class="h">${esc(s.action_type)}</div>
      <div class="sub">${[s.source, s.agency].filter(Boolean).map(esc).join(" · ")}${s.penalty ? " · Penalty " + money(s.penalty) : ""}
        ${s.docket ? " · Docket " + esc(s.docket) : ""}${s.investigation ? " · Investigation " + esc(s.investigation) : ""}${s.program_name ? " · " + esc(s.program_name) : ""}
        ${(s.programs || []).length ? " · Programs: " + esc(s.programs.join(", ")) : ""}${s.complaint_status ? " · Status: " + esc(s.complaint_status) : ""}</div>
      ${s.facility && s.facility !== l.company ? `<div class="sub">Facility: ${esc(s.facility)}</div>` : ""}
      ${(s.violations || []).length ? `<ul>${s.violations.map((v) => `<li>${esc(v.allegation || "")}${v.due_date ? ` <span class="dl">due ${fmtDate(v.due_date)}</span>` : ""}${v.category ? ` <span class="tag">Cat ${esc(v.category)}</span>` : ""}${v.repeat ? ' <span class="tag">repeat</span>' : ""}${v.status ? ` <span class="sub">(${esc(v.status)})</span>` : ""}</li>`).join("")}</ul>` : ""}
      ${(s.details || []).length ? `<ul>${s.details.slice(0, 12).map((d) => `<li>${d.category ? `<b>Cat ${esc(d.category)}:</b> ` : ""}${esc(d.citation)}</li>`).join("")}</ul>` : ""}
      ${s.url ? `<div class="sub" style="margin-top:6px"><a href="${esc(s.url)}" target="_blank" rel="noopener">Source record</a></div>` : ""}
    </div></div>`).join("")}</div>`;
}

function tabContact() {
  const l = current, c = l.crm?.contact || {};
  const ai = STATUS.ai || {};
  const pc = l.public_contact;
  $("#dBody").innerHTML = `
    ${pc ? `<div class="section"><h4>Public-record contact</h4><div class="kv">
        <div>Name</div><div>${esc(pc.name ? title(pc.name) : "—")}</div>
        <div>Phone</div><div class="mono">${esc(pc.phone || "—")}</div>
        <div>Email</div><div>${pc.email ? `<a href="mailto:${esc(pc.email)}">${esc(pc.email)}</a>` : "—"}</div>
        ${pc.technical_contact ? `<div>Technical contact</div><div>${esc(title(pc.technical_contact))}${pc.technical_phone ? `, <span class="mono">${esc(pc.technical_phone)}</span>` : ""}${pc.technical_email ? `, <a href="mailto:${esc(pc.technical_email)}">${esc(pc.technical_email)}</a>` : ""}</div>` : ""}
        <div>Parent company</div><div>${esc(pc.parent_company ? title(pc.parent_company) : "—")}</div>
        <div>Mailing address</div><div>${esc(pc.mailing_address ? title(pc.mailing_address) : "—")}</div>
        <div>Source</div><div>${esc(pc.source)}, matched by ${esc(pc.match)} · <a href="${esc(pc.url)}" target="_blank" rel="noopener">raw record</a></div>
      </div><p class="sub">The facility filed this contact with EPA's Toxics Release Inventory. Confirm it is current before outreach.</p></div>`
    : `<div class="section"><h4>Public-record contact</h4><p class="sub">No match in EPA's Toxics Release Inventory, which only covers facilities that report toxic releases. Use AI web research or the look-up links below.</p></div>`}
    <div class="section"><h4>Contact details</h4>
      <div class="kv">
        <div>Phone</div><div><input type="text" id="cPhone" value="${esc(c.phone || "")}" placeholder="—"></div>
        <div>Email</div><div><input type="text" id="cEmail" value="${esc(c.email || "")}" placeholder="—"></div>
        <div>Website</div><div><input type="text" id="cWeb" value="${esc(c.website || "")}" placeholder="—"></div>
        <div>Contact name / title</div><div><input type="text" id="cName" value="${esc((c.contacts || [])[0] ? c.contacts[0].name + " — " + (c.contacts[0].title || "") : c.primary || "")}" placeholder="e.g. Jane Doe — EHS Manager"></div>
        <div>Parent company</div><div>${esc(c.parent_company || "—")}</div>
      </div>
      <div class="row" style="margin-top:10px"><button class="btn sm" id="saveContact">Save contact</button>
        <button class="btn sm primary" id="aiResearch" ${ai.available ? "" : "disabled"} title="${esc(ai.detail || "")}">Find contacts with AI web research</button>
        ${ai.available ? "" : `<span class="sub">AI off: ${esc(ai.detail || "")}</span>`}</div>
      ${c.researched_at ? `<div class="sub" style="margin-top:10px">AI research ${new Date(c.researched_at).toLocaleDateString()} · confidence: <b>${esc(c.confidence || "n/a")}</b>
        ${c.phone_source_url ? ` · <a href="${esc(c.phone_source_url)}" target="_blank" rel="noopener">phone source</a>` : ""}
        ${c.email_source_url ? ` · <a href="${esc(c.email_source_url)}" target="_blank" rel="noopener">email source</a>` : ""}</div>` : ""}
      ${(c.other_phones || []).length ? `<div class="sub" style="margin-top:6px">Other numbers: ${c.other_phones.map((p) => `${esc(p.number)}${p.label ? ` (${esc(p.label)})` : ""}${p.source_url ? ` <a href="${esc(p.source_url)}" target="_blank" rel="noopener">source</a>` : ""}`).join(" · ")}</div>` : ""}
      ${(c.contacts || []).length ? `<ul class="plain-list">${c.contacts.map((p) => `<li><b>${esc(p.name)}</b>, ${esc(p.title || "")}${p.email ? ` · <a href="mailto:${esc(p.email)}">${esc(p.email)}</a>` : ""}${p.phone ? ` · <span class="mono">${esc(p.phone)}</span>` : ""} ${p.source_url ? `<a href="${esc(p.source_url)}" target="_blank" rel="noopener">source</a>` : ""}</li>`).join("")}</ul>` : ""}
      ${c.notes ? `<div class="sub" style="margin-top:8px">${esc(c.notes)}</div>` : ""}
      ${(c.sources || []).length ? `<div class="sub" style="margin-top:6px">Sources: ${c.sources.slice(0, 5).map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(new URL(u, location.href).hostname)}</a>`).join(" · ")}</div>` : ""}
    </div>
    <div class="section"><h4>Who to ask for</h4><div class="sub">EHS or environmental manager, environmental coordinator, plant or operations manager, or the facility owner. TCEQ sends notices to the regulated entity's business contact on file, so the person who received the letter is the ideal first contact.</div></div>
    <div class="section links"><h4>Look-up links</h4>${l.contact_links.map((x) => `<a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.label)}</a>`).join("")}</div>`;
  $("#saveContact").onclick = async () => {
    const [name, ttl] = $("#cName").value.split(/\s+[—-]\s+/);
    const contact = { phone: $("#cPhone").value, email: $("#cEmail").value, website: $("#cWeb").value };
    if (name) contact.contacts = [{ name, title: ttl || "" }];
    current.crm = await api(`/api/crm/${current.id}`, { method: "POST", body: JSON.stringify({ contact }) });
    syncLead(); toast("Contact saved");
  };
  $("#aiResearch").onclick = async (e) => {
    e.target.disabled = true; e.target.textContent = "Researching (30–90s)…";
    try {
      const contact = await api(`/api/research/${current.id}`, { method: "POST" });
      current.crm = { ...(current.crm || {}), contact };
      syncLead(); tabContact(); toast("Contact research complete");
    } catch (err) { toast("Research failed: " + err.message); e.target.disabled = false; e.target.textContent = "Find contacts with AI web research"; }
  };
}

async function tabOutreach(mode = "template") {
  const ai = STATUS.ai || {};
  $("#dBody").innerHTML = `<div class="row" style="margin-bottom:12px">
      <button class="btn sm ${mode === "template" ? "primary" : ""}" id="mTpl">Template draft</button>
      <button class="btn sm ${mode === "ai" ? "primary" : ""}" id="mAi" ${ai.available ? "" : "disabled"} title="${esc(ai.detail || "")}">AI-personalized draft (Claude)</button>
      ${ai.available ? "" : `<span class="sub">AI off: ${esc(ai.detail || "")}</span>`}</div>
    <div id="draftArea" class="muted">${mode === "ai" ? "Claude is writing a personalized draft…" : "Generating…"}</div>`;
  $("#mTpl").onclick = () => tabOutreach("template");
  $("#mAi").onclick = () => tabOutreach("ai");
  const d = await api(`/api/draft/${current.id}`, { method: "POST", body: JSON.stringify({ mode, sender: STATUS.settings?.sender_name }) });
  const to = current.crm?.contact?.email || "";
  const block = (label, key, extra = "") => d[key] ? `<div class="section"><h4>${label}</h4><div class="draft-box" id="b-${key}">${esc(d[key])}</div>
      <div class="row" style="margin-top:6px"><button class="btn sm" data-copy="${key}">Copy</button>${extra}</div></div>` : "";
  $("#draftArea").className = "";
  $("#draftArea").innerHTML = `${d.warning ? `<div class="warn">${esc(d.warning)}</div>` : ""}
    <div class="sub" style="margin-bottom:10px">Mode: ${esc(d.mode)}. Review before sending; every fact comes from the public record.</div>
    ${d.plain_english_summary ? `<div class="section"><h4>Plain-English summary</h4><div class="draft-box">${esc(d.plain_english_summary)}</div></div>` : ""}
    <div class="section"><h4>Subject</h4><div class="draft-box" id="b-subject">${esc(d.subject)}</div><div class="row" style="margin-top:6px"><button class="btn sm" data-copy="subject">Copy</button></div></div>
    ${block("Email", "email", `<a class="btn sm" href="mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(d.subject)}&body=${encodeURIComponent(d.email)}">Open in mail app</a>`)}
    ${block("LinkedIn connection note", "linkedin")}
    ${block("Call script", "call_script")}
    ${block("Follow-up (day 4)", "follow_up")}`;
  $$("[data-copy]").forEach((b) => b.onclick = () => { navigator.clipboard.writeText(d[b.dataset.copy]); toast("Copied"); });
}

function tabCrm() {
  const c = current.crm || {};
  $("#dBody").innerHTML = `<div class="section"><h4>Pipeline status</h4>
      <div class="row">${STATUSES.map((s) => `<button class="chip ${s === (c.status || "New") ? "on" : ""}" data-st="${s}">${s}</button>`).join("")}</div></div>
    <div class="section"><h4>Owner</h4><input type="text" id="crmOwner" value="${esc(c.owner || "")}" placeholder="Who is working this lead?"></div>
    <div class="section"><h4>Next step date</h4><input type="text" id="crmNext" value="${esc(c.next_step_date || "")}" placeholder="YYYY-MM-DD"></div>
    <div class="section"><h4>Notes</h4><textarea id="crmNotes" rows="8" placeholder="Call notes, objections, next steps…">${esc(c.notes || "")}</textarea></div>
    <div class="row"><button class="btn primary" id="crmSave">Save</button>${c.updated ? `<span class="sub">Last updated ${new Date(c.updated).toLocaleString()}</span>` : ""}</div>`;
  let status = c.status || "New";
  $$("[data-st]").forEach((b) => b.onclick = () => { status = b.dataset.st; $$("[data-st]").forEach((x) => x.classList.toggle("on", x === b)); });
  $("#crmSave").onclick = async () => {
    current.crm = await api(`/api/crm/${current.id}`, { method: "POST", body: JSON.stringify({ status, owner: $("#crmOwner").value, notes: $("#crmNotes").value, next_step_date: $("#crmNext").value }) });
    syncLead(); toast("Saved");
  };
}
function syncLead() {
  const i = DATA.leads.findIndex((l) => l.id === current.id);
  if (i >= 0) DATA.leads[i] = current;
  renderTable();
}

/* ------------------------------------------------------------------ sources + profile views */
function renderSources() {
  const st = DATA.source_status || {};
  $("#sourceStatus").innerHTML = DATA.generated_at ? `<div class="kv">
      <div>Snapshot taken</div><div>${new Date(DATA.generated_at).toLocaleString()}</div>
      <div>Actions covered</div><div>${DATA.windows ? `The latest ${DATA.lookback_days || 30} days of each source, ending at its newest published record` : `${fmtDate(DATA.since)} to ${fmtDate(DATA.until)}`}</div>
      ${Object.entries(DATA.windows || {}).map(([src, w]) => `<div>${esc(src)}</div><div>${fmtDate(w.since)} to ${fmtDate(w.until)} · ${w.records} records</div>`).join("")}
      ${Object.entries(st).map(([k, v]) => `<div>${esc(k)}</div><div>${v.signals != null ? `${v.signals} records` : v.found != null ? `${v.total} leads with a contact (${v.found} new, ${v.checked} checked)` : ""}${v.seconds != null ? ` in ${v.seconds}s` : ""}${(v.errors || []).length ? `<div class="sub err-text">${v.errors.map(esc).join("<br>")}</div>` : ""}</div>`).join("")}
      <div>Updates</div><div>None. This is a fixed snapshot; the dashboard does not fetch new records.</div>
    </div>` : `<div class="muted">No data.</div>`;
  const ai = STATUS.ai || {};
  $("#aiStatus").innerHTML = `<div class="kv"><div>Status</div><div>${ai.available ? "Ready" : "Off"}</div><div>Model</div><div>${esc(ai.model || "")}</div><div>Detail</div><div>${esc(ai.detail || "")}</div></div>
    <p class="sub">With AI on, Claude writes outreach that explains each violation in plain English, and can run web research to find a facility's website, phone and EHS contacts. Template drafts work without AI.</p>`;
}

async function renderProfile() {
  if (!PROFILE) PROFILE = await api("/api/profile");
  const p = PROFILE, c = p.company;
  $("#profile").innerHTML = `
    <div class="grid2">
      <div class="panel"><h2>Company</h2><div class="kv">
        <div>Name</div><div><b>${esc(c.name)}</b></div><div>Tagline</div><div>${esc(c.tagline)}</div>
        <div>Address</div><div>${esc(c.address)}</div><div>Phone</div><div>${esc(c.phone)}</div>
        <div>Email</div><div>${esc(c.email)}</div><div>Website</div><div><a href="${esc(c.website)}" target="_blank" rel="noopener">${esc(c.website)}</a></div>
      </div><p class="sub">${esc(c.about)}</p></div>
      <div class="panel"><h2>Credentials used in outreach</h2><ul>${c.credentials.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
        <h2 style="margin-top:14px">Service states</h2><div class="mono small">${p.service_states.join("  ")}</div>
        <h2 style="margin-top:14px">Home counties (top geography score)</h2><div class="sub">${p.home_counties.map(title).join(", ")}</div></div>
    </div>
    <div class="panel" style="margin-bottom:14px"><h2>Service lines matched to violations</h2><div class="svc-grid">
      ${Object.values(p.services).map((s) => `<div><b>${esc(s.name)}</b><div class="sub">${esc(s.pitch)}</div><a class="small" href="${esc(s.url)}" target="_blank" rel="noopener">Service page</a></div>`).join("")}</div></div>
    <div class="panel"><h2>SKA blog articles (${p.blog.length})</h2>
      ${p.blog.map((b) => `<div style="margin:5px 0"><a href="${esc(b.url)}" target="_blank" rel="noopener">${esc(b.title)}</a> <span class="sub">${esc((b.modified || "").slice(0, 10))}</span></div>`).join("")}</div>`;
}

/* ------------------------------------------------------------------ settings */
function openSettings() {
  const s = STATUS.settings || {};
  $("#sSender").value = s.sender_name || "";
  $("#sKey").value = s.anthropic_key || "";
  $("#sModel").value = s.claude_model || "claude-opus-5-5";
  $("#settingsModal").classList.remove("hidden");
}

/* ------------------------------------------------------------------ wire up */
$$("#mainTabs .tab").forEach((b) => b.addEventListener("click", () => {
  $$("#mainTabs .tab").forEach((x) => x.classList.toggle("active", x === b));
  $$(".view").forEach((v) => v.classList.add("hidden"));
  $("#view-" + b.dataset.view).classList.remove("hidden");
  if (b.dataset.view === "profile") renderProfile();
}));
$$("#dTabs .tab").forEach((b) => b.addEventListener("click", () => showTab(b.dataset.dt)));
$("#closeDrawer").onclick = closeDrawer;
$("#scrim").onclick = closeDrawer;
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { closeDrawer(); $("#settingsModal").classList.add("hidden"); } });
["#q", "#fSource", "#fService", "#fSegment", "#fStatus", "#fDist", "#fDeadline"].forEach((s) => $(s).addEventListener("input", renderTable));

/* Action-date range: presets fill the From/To dates; editing a date switches the preset to "Custom range". */
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function onRangeChange() {
  const from = $("#fFrom").value, to = $("#fTo").value;
  if (from && to && from > to) { $("#fFrom").value = to; $("#fTo").value = from; }
  $("#fClear").classList.toggle("hidden", !(from || to));
  const note = $("#rangeNote"), since = DATA.since;
  if (from && since && $("#fFrom").value < since) {
    note.textContent = `This dashboard holds enforcement actions from ${fmtDate(since)} to ${fmtDate(DATA.until)} (${familyRanges().map((f) => `${f.name} ${fmtShort(f.since)} to ${fmtShort(f.until)}`).join(", ")}), so nothing earlier can show.`;
    note.classList.remove("hidden");
  } else note.classList.add("hidden");
  renderTable();
}
$("#fDays").addEventListener("input", () => {
  const v = $("#fDays").value, now = DATA.until ? new Date(DATA.until + "T12:00:00") : new Date();
  if (v === "custom") { $("#fFrom").focus(); return; }
  if (!v) { $("#fFrom").value = ""; $("#fTo").value = ""; }
  else if (v === "month") { $("#fFrom").value = isoDay(new Date(now.getFullYear(), now.getMonth(), 1)); $("#fTo").value = isoDay(now); }
  else { const d = new Date(now); d.setDate(d.getDate() - +v); $("#fFrom").value = isoDay(d); $("#fTo").value = isoDay(now); }
  onRangeChange();
});
["#fFrom", "#fTo"].forEach((s) => $(s).addEventListener("input", () => { $("#fDays").value = $("#fFrom").value || $("#fTo").value ? "custom" : ""; onRangeChange(); }));
$("#fClear").addEventListener("click", () => { $("#fDays").value = ""; $("#fFrom").value = ""; $("#fTo").value = ""; onRangeChange(); });
$$("#gradeChips button").forEach((c) => c.addEventListener("click", () => {
  grades.has(c.dataset.g) ? grades.delete(c.dataset.g) : grades.add(c.dataset.g);
  c.classList.toggle("on");
  renderTable();
}));
$$("#leadTable th[data-sort]").forEach((th) => th.addEventListener("click", () => {
  const k = th.dataset.sort;
  sortDir = sortKey === k ? -sortDir : (k === "company" || k === "distance_mi" || k === "next_deadline" ? 1 : -1);
  sortKey = k;
  renderTable();
}));
$("#settingsBtn").onclick = openSettings;
$("#sCancel").onclick = () => $("#settingsModal").classList.add("hidden");
$("#sSave").onclick = async () => {
  LS.set("ska.settings", { ...settings(), sender_name: $("#sSender").value || "[Your Name]",
    anthropic_key: $("#sKey").value.trim(), claude_model: $("#sModel").value.trim() || "claude-opus-5-5" });
  $("#settingsModal").classList.add("hidden");
  STATUS = await api("/api/status");
  toast("Settings saved");
};

$("#exportBtn").onclick = csvExport;
$("#bulkContactsBtn").onclick = bulkResearch;

/* AI contact research for every Hot / Warm lead that has no phone or email yet. */
async function bulkResearch() {
  if (!(STATUS.ai || {}).available) { toast("Add your Claude API key in Settings to use AI contact research."); return; }
  const todo = (DATA.leads || []).filter((l) => ["A", "B"].includes(l.grade) && !(l.crm?.contact?.phone || l.crm?.contact?.email));
  if (!todo.length) { toast("Every Hot and Warm lead already has a phone or email."); return; }
  if (!confirm(`Run AI web research for ${todo.length} Hot/Warm lead(s) without contact details?\n\nEach lookup takes 30–90 seconds and uses your Claude API key (several web searches per lead).`)) return;
  const btn = $("#bulkContactsBtn");
  btn.disabled = true;
  let ok = 0, fail = 0;
  for (const [i, l] of todo.entries()) {
    btn.textContent = `Finding contacts ${i + 1}/${todo.length}…`;
    try {
      const contact = await api(`/api/research/${l.id}`, { method: "POST" });
      l.crm = { ...(l.crm || {}), contact };
      ok++;
      renderTable();
    } catch (e) { fail++; console.warn("research failed", l.company, e); }
  }
  btn.disabled = false; btn.textContent = "Find contacts (AI)";
  toast(`Contact research done: ${ok} updated${fail ? `, ${fail} failed` : ""}.`);
}
$("#sBackup").onclick = () => download(`ska-lead-monitor-backup-${todayIso()}.json`,
  JSON.stringify({ crm: LS.get("ska.crm", {}), seen: LS.get("ska.seen", {}), settings: { ...settings(), anthropic_key: "" } }, null, 1), "application/json");
$("#sRestore").onclick = () => $("#sRestoreFile").click();
$("#sRestoreFile").onchange = async (e) => {
  try {
    const b = JSON.parse(await e.target.files[0].text());
    if (b.crm) LS.set("ska.crm", { ...LS.get("ska.crm", {}), ...b.crm });
    if (b.seen) LS.set("ska.seen", { ...b.seen, ...LS.get("ska.seen", {}) });
    toast("Pipeline backup restored");
    $("#settingsModal").classList.add("hidden");
    load();
  } catch (err) { toast("Could not read backup: " + err.message); }
};

$("#lockBtn").onclick = () => SKA.gate.lock();

// Nothing loads or fetches until the password gate is passed.
SKA.gate.require(() => {
  loadSnapshot().then(load).catch((e) => { $("#runBanner").className = "banner err"; $("#runBanner").textContent = "Could not load data: " + e.message; });
});
