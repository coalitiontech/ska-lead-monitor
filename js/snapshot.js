/* Builds the dashboard's data snapshot (used by tools/build-snapshot.html).
 *
 * Each source gets its own 30-day window ending at its newest published record. TCEQ publishes its
 * datasets about once a month, roughly a month behind, so "the last 30 days from today" would miss
 * almost all TCEQ actions. Records are collected over a wider span first, then each source
 * (each TCEQ dataset, and EPA ECHO) keeps only the 30 days up to its own latest action date.
 */
window.SKA = window.SKA || {};
(function () {
  const DAYS = 30, COLLECT_DAYS = 150, VERSION = 2;
  const iso = (d) => d.toISOString().slice(0, 10);
  const minus = (isoDate, n) => { const d = new Date(isoDate + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - n); return iso(d); };

  /* Keep each source's signals within DAYS of that source's newest dated signal. Undated signals are kept. */
  function windowPerSource(signals, days = DAYS) {
    const latest = {};
    for (const s of signals) if (s.date && !s.date_estimated && (!latest[s.source] || s.date > latest[s.source])) latest[s.source] = s.date;
    const windows = {};
    for (const [src, until] of Object.entries(latest)) windows[src] = { since: minus(until, days - 1), until };
    const kept = signals.filter((s) => !s.date || (windows[s.source] && s.date >= windows[s.source].since));
    for (const w of Object.values(windows)) w.records = 0;
    kept.forEach((s) => { if (windows[s.source]) windows[s.source].records++; });
    return { signals: kept, windows };
  }

  async function build(progress, opts = {}) {
    const now = new Date(), today = now.toLocaleDateString("en-CA");
    const collectSince = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() - COLLECT_DAYS));
    const status = {}, all = [];
    let t0 = Date.now();
    const tc = await SKA.sources.collectTceq(collectSince, { include_complaints: true, socrata_token: opts.socrata_token || "" }, progress);
    all.push(...tc.signals);
    status.TCEQ = { signals: tc.signals.length, errors: tc.errors, seconds: Math.round((Date.now() - t0) / 100) / 10 };
    t0 = Date.now();
    const ec = await SKA.sources.collectEcho(["TX"], collectSince, progress);
    all.push(...ec.signals);
    status["EPA ECHO"] = { signals: ec.signals.length, errors: ec.errors, seconds: Math.round((Date.now() - t0) / 100) / 10 };

    const { signals, windows } = windowPerSource(all);
    status.TCEQ.signals = signals.filter((s) => s.source !== "EPA ECHO").length;
    status["EPA ECHO"].signals = signals.filter((s) => s.source === "EPA ECHO").length;
    progress?.(`Kept ${signals.length} of ${all.length} records inside each source's latest ${DAYS} days`);

    const leads = SKA.engine.buildLeads(signals, today);
    t0 = Date.now();
    status["Public contacts"] = { ...(await SKA.contacts.attach(leads, progress)), seconds: Math.round((Date.now() - t0) / 100) / 10 };
    const generated_at = new Date().toISOString();
    leads.forEach((l) => (l.first_seen = generated_at));
    const ranges = Object.values(windows);
    return {
      generated_at, builder_version: VERSION, lookback_days: DAYS, window_mode: "latest 30 days per source", windows,
      since: ranges.length ? ranges.map((w) => w.since).sort()[0] : minus(today, DAYS - 1),
      until: ranges.length ? ranges.map((w) => w.until).sort().pop() : today,
      source_status: status, signal_count: signals.length, leads,
    };
  }

  SKA.snapshot = { build, windowPerSource, DAYS, VERSION };
})();
