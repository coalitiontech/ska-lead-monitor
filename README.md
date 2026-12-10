# SKA Environment: Enforcement Lead Monitor

A dashboard that watches public enforcement records (EPA ECHO and TCEQ), turns them into
scored leads for SKA Environment, and drafts personalized outreach offering compliance and
permitting support.

It is **pure HTML, CSS and JavaScript**: no server, no build step, no dependencies.

**The dashboard shows a fixed snapshot,** stored in `data/snapshot.json`. Each source contributes its
latest 30 days: the 30 days ending at that source's newest published record. TCEQ publishes its datasets
about once a month, roughly a month behind, so its window ends earlier than EPA's. The header shows each
source's date range. The dashboard never fetches new records, either
automatically or on request. Pipeline notes and settings are saved in the browser's local storage.

## Run it

Any static web server works. Pick one:

- **GitHub Pages:** in the repo, go to Settings → Pages → Deploy from branch → `main` / root.
  The site will be at `https://<user>.github.io/ska-lead-monitor/`. Pages on a private repo needs a paid GitHub plan.
- **Locally:** run `python3 -m http.server 8080` in this folder, then open http://localhost:8080.
  `npx serve` works too.
- Opening `index.html` straight from disk does not work, because the browser won't load
  `data/snapshot.json` from a file. Use a local server.

**Filtering by date:** the date filter above the table shows leads with an enforcement action between
two dates within the snapshot's date range, or use a preset such as Last 7 days.

## Updating the data (optional)

The live dashboard does not update itself. To replace the snapshot with newer records:
1. Open `tools/build-snapshot.html` through a local server (`python3 -m http.server 8080`, then
   http://localhost:8080/tools/build-snapshot.html) on a network that can reach data.texas.gov.
2. Click **Build snapshot**. It collects TCEQ and EPA ECHO (Texas) records, keeps the latest 30 days of
   each source, scores them, looks up EPA TRI contacts, and downloads `snapshot.json` (two to four minutes).
3. Replace `data/snapshot.json` with the downloaded file, then commit and push.

## Password

The hosted demo asks for a password before anything loads. It stays unlocked until the browser tab
is closed, and the **Lock** button locks it again. Only a salted SHA-256 hash is stored, in `js/gate.js`.
To change the password, generate a new hash and replace `PASSWORD_HASH` in that file:

```bash
python3 -c "import hashlib;print(hashlib.sha256(b'ska-lead-monitor:NEW_PASSWORD').hexdigest())"
```

This is a deterrent, not real security. GitHub Pages is static hosting, so the check runs in the
browser, and anyone who reads the public code can get past it. For real access control, use a host
with server-side authentication, such as Cloudflare Pages with Cloudflare Access.

## Optional settings

- **Claude API key** turns on AI-personalized drafts and AI contact research (web search for the facility's
  website, phone, and EHS or plant contacts). The key is saved only in your browser and is sent only to
  `api.anthropic.com`. Use a key with a spending limit, and don't enter it on a shared computer.
  The default model is `claude-opus-5-5`.
- **Texas Open Data app token** (free from data.texas.gov) raises rate limits.
- **EPA ECHO states:** Texas by default. You can add any state SKA serves.

## Data sources

| Source | Dataset | Signal |
|---|---|---|
| TCEQ Notices of Enforcement | data.texas.gov `rua3-iswk` | Case sent to formal enforcement; a penalty is coming |
| TCEQ Notices of Violation | `mwzi-gyw7` | Violations found, with a corrective-action deadline |
| TCEQ Violation Citations | `gyd4-wuys` | Allegation text, compliance due dates, repeat flags |
| TCEQ Administrative Orders | `u66a-qggj` | Penalties assessed |
| TCEQ Civil Judgments | `7ift-kbgd` | Attorney General enforcement |
| TCEQ Complaints | `tdzs-qqjn` | Early signal: citizen complaints |
| TCEQ Compliance History | `mich-cjem` | Unsatisfactory performer classification |
| EPA ECHO | echodata.epa.gov REST | Formal and informal actions (CAA/CWA/RCRA), SNC/HPV, penalties, TRI/RMP |

Scoring (0–100) combines recency, severity, SKA service fit, distance from Katy, and momentum.
The **Sources & scoring** tab in the app explains it.

**Dates on TCEQ records.** TCEQ datasets don't all use the same date field, and some notices are posted
without one. For each record the app tries the expected field first (for example `noe_dt` or `order_date`),
then any other date field in the row. A notice that still has no date is not dropped:
1. If the matching citation record has an investigation date, that date is used.
2. Otherwise the date is estimated from the investigation number. TCEQ numbers investigations in sequence,
   so the app takes the dates of the closest dated investigation numbers. Estimated dates are marked "est."
3. Notices whose estimate falls before the lookback window are skipped as old cases.
4. Notices with no investigation number are kept and shown as "date not in record".

The run summary on **Sources & scoring** lists how many notices fell into each group, and the
**Enforcement record** tab shows where each date came from.

**Phone and email.** Public enforcement data rarely includes contact details. Two sources fill the gap:
- **EPA TRI facility records (automatic, free):** when a snapshot is built, each lead is looked up in EPA's
  Toxics Release Inventory, which lists the public contact name, phone and email that the facility filed,
  plus its parent company. ECHO leads are matched by EPA registry ID; TCEQ leads by name and city. Only
  facilities that report toxic releases are covered (about one in four Texas enforcement leads in a sample).
  Results are cached for 30 days.
- **AI web research (optional, needs a Claude API key):** **Find contacts with AI web research** on one lead,
  or **Find contacts (AI)** in the header for every Hot and Warm lead without contact details. It reads the
  company's site and cross-checks listings, returning sources and a confidence rating. It never guesses
  email addresses.

## Files

- `index.html`: the page
- `css/styles.css`: styles, using skaenvironment.com brand colors and fonts (Heebo headings, Lato body)
- `js/profile.js`: SKA services, service areas, rule-to-service mapping, blog resources (from skaenvironment.com)
- `js/sources.js`: EPA ECHO and TCEQ collectors
- `js/engine.js`: merging, service matching, scoring, contact look-up links
- `assets/ska-logo.webp`: SKA logo from skaenvironment.com
- `js/contacts.js`: public-record contacts from EPA TRI
- `js/outreach.js`: template drafts, plus Claude drafts and contact research
- `js/app.js`: UI, loads the snapshot, local storage, CSV export, backup and restore
- `data/snapshot.json`: the 30-day data snapshot the dashboard shows
- `tools/build-snapshot.html`: builds a new snapshot (uses `js/snapshot.js`, `js/sources.js`, `js/engine.js`, `js/contacts.js`)
- `data/site/`: full text scraped from skaenvironment.com (pages and 39 blog posts), for reference

## Your data

- Pipeline statuses, notes and contacts stay in the browser you use. Use **Settings → Download pipeline
  backup** to move them to another browser or computer, and **Export CSV** for a spreadsheet.
- Every fact in a draft comes from the public record. Review drafts before sending. Commercial email must
  follow CAN-SPAM, so templates include SKA's address and an opt-out line.
