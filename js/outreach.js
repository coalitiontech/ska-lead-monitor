/* Personalized outreach drafts and optional Claude AI features.
 *
 * Template drafts always work. AI drafts and AI contact research call the Claude API
 * straight from the browser with the user's own API key (stored only in this browser's
 * localStorage). This is plain fetch() because the app is dependency-free HTML/CSS/JS.
 */
window.SKA = window.SKA || {};
(function () {
  const P = SKA.profile;
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const fmt = (iso) => { if (!iso) return ""; const [y, m, d] = iso.split("-"); return `${MONTHS[+m - 1]} ${+d}, ${y}`; };
  const title = (s) => String(s || "").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())
  .replace(/\b(Llc|Lp|Llp|Pllc|Ltd|Usa|Us|Tx|Isd|Mud|Wwtp|Wtp)\b/g, (w) => w.toUpperCase());

  const NEXT_STEP = {
    nov: "documenting corrective actions and responding to TCEQ before the compliance due date, which is usually what keeps a Notice of Violation from escalating into formal enforcement and a penalty",
    noe: "pulling together corrective-action documentation and a technical response for the agreed-order process. Showing violations were corrected early can materially affect the final penalty and ordering provisions",
    order: "meeting the order's technical requirements and deadlines on schedule, with documentation TCEQ will accept as proof of compliance",
    judgment: "a structured plan to meet the judgment's injunctive requirements and avoid further enforcement",
    formal: "a compliance assessment and corrective-action plan that satisfies the agency and closes the action out cleanly",
    informal: "addressing the cited issues now, before an informal notice turns into a formal enforcement action",
    complaint: "a quick site review so you are ready if the complaint investigation leads to a Notice of Violation",
  };

  function allegation(lead) {
    for (const s of lead.signals) for (const v of s.violations || []) {
      if (v.allegation) {
        const a = v.allegation.replace(/\s+/g, " ").trim().replace(/\.+$/, "");
        return a.length > 220 ? a.slice(0, 220) + "..." : a;
      }
    }
    return null;
  }
  const serviceKeys = (lead) => { const k = lead.services.map((s) => s.key).filter((k) => P.SERVICES[k]); return k.length ? k : ["compliance_audit"]; };

  function templateDrafts(lead, sender = "[Your Name]") {
    const sig = lead.signals[0], sev = sig.severity, isTceq = sig.source.startsWith("TCEQ");
    const src = isTceq ? "TCEQ's public enforcement records" : "EPA's ECHO enforcement database";
    const where = lead.city ? ` in ${title(lead.city)}` : "";
    const facility = title(sig.facility || lead.company);
    const action = sig.action_type.split(" (")[0];
    const actionLc = action.toLowerCase().replace(/\btceq\b/g, "TCEQ").replace(/\bnov\b/g, "NOV");
    const art = /^[aeiou]/i.test(action) ? "an" : "a";
    const keys = serviceKeys(lead), svc = P.SERVICES[keys[0]];
    const other = keys.slice(1, 3).map((k) => P.SERVICES[k].name.split(" (")[0]);
    const alleg = allegation(lead);
    const res = P.RESOURCES[keys[0]] || P.RESOURCES.compliance_audit;

    let opener = `I came across ${src} and saw ${art} ${actionLc} for ${facility}${where}${sig.date ? ` dated ${fmt(sig.date)}` : ""}`;
    if (alleg) opener += `, related to: “${alleg}”`;
    const extra = [];
    if (lead.next_deadline) extra.push(`The record lists a compliance due date of ${fmt(lead.next_deadline)}, so I wanted to reach out while there is still time to act`);
    if (lead.recent_penalties) extra.push(`I also noticed $${Math.round(lead.recent_penalties).toLocaleString()} in assessed penalties`);
    const first = lead.public_contact?.name ? title(lead.public_contact.name.split(/\s+/)[0]) : null;
    const hi = first ? `Hi ${first},` : "Hi there,";
    const email = [
      hi, "", opener + ".", ...(extra.length ? [extra.join(". ") + "."] : []), "",
      `SKA Environment is an environmental consulting firm based in Katy, TX. We regularly work with ${lead.state === "TX" ? "TCEQ" : "EPA and state regulators"} on behalf of facilities, and in situations like this we usually start with ${NEXT_STEP[sev] || NEXT_STEP.formal}.`,
      "", `Our ${svc.name} support covers ${svc.pitch}.` + (other.length ? ` We can also help with ${other.join(", ")}.` : ""),
      "", `You may find this useful as background: ${res[0]} (${res[1]})`, "",
      "Would a 15-minute call this week help? I'm happy to look at the notice and give you a straightforward read on next steps, with no obligation.",
      "", "Best regards,", sender, "SKA Environment", `${P.COMPANY.phone} | ${P.COMPANY.email} | skaenvironment.com`, P.COMPANY.address,
      "", "If you'd prefer not to hear from us, just reply and let me know.",
    ].join("\n");
    const subjects = {
      nov: `Responding to the TCEQ Notice of Violation at ${facility}`,
      noe: `${facility}: preparing for the TCEQ enforcement process`,
      order: `Meeting the TCEQ order requirements at ${facility}`,
      judgment: `Compliance support for ${facility}`,
      formal: `Help closing out the recent enforcement action at ${facility}`,
      informal: `Getting ahead of the recent notice at ${facility}`,
      complaint: `Quick compliance check for ${facility}`,
    };
    const linkedin = (`Hi, I saw the recent ${actionLc} for ${facility}${where} in public ${isTceq ? "TCEQ" : "EPA"} records. ` +
      `I run ${svc.name.split(" (")[0].toLowerCase()} projects at SKA Environment (Katy, TX) and have helped facilities resolve similar issues. ` +
      "Happy to share what usually works, if it's useful.").slice(0, 300);
    const call = [
      `Opener: “I'm calling from SKA Environment in Katy. I saw the ${actionLc} issued to ${facility}${sig.date ? ` on ${fmt(sig.date)}` : ""} in public records and wanted to see who's handling the response.”`,
      lead.public_contact?.name ? `Ask for: ${title(lead.public_contact.name)} (public contact on EPA TRI filing${lead.public_contact.phone ? ", " + lead.public_contact.phone : ""}); otherwise the EHS manager or plant manager.`
        : "Ask for: EHS manager, environmental coordinator, plant/operations manager, or owner.",
      alleg ? `Key fact: ${alleg}` : `Key fact: ${sig.action_type} (${sig.source}).`,
      lead.next_deadline ? `Deadline lever: compliance due ${fmt(lead.next_deadline)}.` : "Urgency: early corrective action reduces escalation and penalty risk.",
      `Offer: free 15-minute review of the notice; ${svc.name}.`,
      "Qualify: Who received the notice? Is a consultant already engaged? What's the internal deadline? Other sites with similar permits?",
    ].map((c) => "- " + c).join("\n");
    const follow = [hi, "",
      `Following up on my note about the ${actionLc} at ${facility}. ` +
      (lead.next_deadline ? `With the ${fmt(lead.next_deadline)} due date approaching, ` : "") +
      "if it would help, I can review the notice and send a short written list of the corrective steps and documentation TCEQ typically expects, at no cost.",
      "", "Is there a better person on your team to send this to?", "", `Best,\n${sender}\nSKA Environment | ${P.COMPANY.phone}`].join("\n");
    return { mode: "template", subject: subjects[sev] || `Compliance support for ${facility}`, email, linkedin, call_script: call, follow_up: follow };
  }

  /* ---------------- Claude API (browser) ---------------- */
  async function claude(settings, body) {
    if (!settings.anthropic_key) throw new Error("Add your Claude API key in Settings to use AI features.");
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": settings.anthropic_key,
        "anthropic-version": "2026-10-21",
        "anthropic-dangerous-direct-browser-access": "true",
        // server-side refusal fallback (opt-in beta): a declined request is retried on a fallback model
        "anthropic-beta": "server-side-fallback-2026-07-01",
      },
      body: JSON.stringify({ model: settings.claude_model || "claude-opus-5-5", fallbacks: "default", ...body }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error?.message || `Claude API error ${r.status}`);
    if (j.stop_reason === "refusal") throw new Error("Claude declined this request.");
    return j;
  }
  const textOf = (resp) => resp.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  function parseJSON(text) {
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) throw new Error("Claude did not return JSON");
    return JSON.parse(m[0]);
  }
  function leadBrief(lead) {
    const keep = ["company", "facilities", "address", "city", "state", "county", "industry", "segment", "latest_date",
      "latest_action", "recent_penalties", "next_deadline", "grade", "quality", "why", "services", "compliance_history", "distance_mi"];
    const b = Object.fromEntries(keep.map((k) => [k, lead[k]]));
    b.signals = lead.signals.slice(0, 6).map((s) => ({ source: s.source, date: s.date, action_type: s.action_type, agency: s.agency,
      penalty: s.penalty, programs: s.programs, program_name: s.program_name, details: s.details, violations: s.violations }));
    return JSON.stringify(b).slice(0, 12000);
  }

  async function aiDrafts(lead, settings) {
    const system = "You write B2B outreach for SKA Environment, an environmental consulting firm. Company profile:\n" +
      JSON.stringify({ company: P.COMPANY, services: P.SERVICES, resources: P.RESOURCES }, null, 1) +
      "\n\nRules: The prospect's enforcement record is public information; reference it factually and respectfully, never " +
      "accusatory or alarmist, never claim knowledge beyond the record. Explain in plain English what the cited rule/allegation " +
      "means and what typically happens next. Pick the 1-2 SKA services that genuinely fit. Keep the email under 190 words, " +
      "specific, with one clear low-friction call to action (a 15-minute call or free review of the notice). Include SKA's phone " +
      "and an opt-out line. Do not invent names, deadlines, penalties or facts.";
    const user = `Prospect record (JSON):\n${leadBrief(lead)}\n\nSender name: ${settings.sender_name || "[Your Name]"}\n\n` +
      "Return only a JSON object with keys: subject, email, linkedin (max 280 chars), call_script (bullet lines joined by newlines), " +
      "follow_up (short day-4 follow-up email), plain_english_summary (2 sentences explaining the violation and what's at stake for the prospect).";
    const resp = await claude(settings, { max_tokens: 16000, system, messages: [{ role: "user", content: user }] });
    return { ...parseJSON(textOf(resp)), mode: `ai (${resp.model})` };
  }

  async function aiResearchContacts(lead, settings) {
    const ch = lead.compliance_history || {};
    const q = `Find public business contact information for this regulated facility so an environmental consultant can reach the person responsible for environmental compliance.

Facility record (from EPA / TCEQ public enforcement data):
- Company / regulated entity: ${lead.company}
- Facility names: ${lead.facilities.slice(0, 4).join(", ")}
- Address: ${[lead.address, lead.city, lead.state, lead.zip].filter(Boolean).join(", ") || "unknown"}${lead.county ? ` (${lead.county} County)` : ""}
- Industry: ${lead.industry || "unknown"}
${ch.customer ? `- Owner / operator on file with TCEQ (customer): ${ch.customer}${ch.customer_number ? ` (${ch.customer_number})` : ""}\n` : ""}${lead.rn ? `- TCEQ Regulated Entity number: ${lead.rn}\n` : ""}${lead.public_contact ? `- Public contact on EPA TRI filing: ${[lead.public_contact.name, lead.public_contact.phone, lead.public_contact.email].filter(Boolean).join(", ")}${lead.public_contact.parent_company ? ` (parent: ${lead.public_contact.parent_company})` : ""}. Verify it is current and look for an EHS or plant contact as well.\n` : ""}${lead.frs_id ? `- EPA FRS ID: ${lead.frs_id}\n` : ""}
Steps:
1. Identify the operating company (the owner/operator may differ from the site name) and its official website.
2. Open the website's contact / about / locations pages to get the main phone number, this site's local phone if listed, and any published general email (for example info@ or contact@).
3. Cross-check the phone against other public sources (Google Business listing, BBB, state business filings, industry directories) and prefer the number tied to this facility's address.
4. Look for people in EHS / environmental, plant or operations manager, or owner roles (company site, press releases, news, public professional profiles). Include an email or phone for a person ONLY if it is published in a source; never guess or construct an email address.

Return only a JSON object with these keys (null when not found):
website, phone (best main number for this facility), phone_source_url, other_phones (list of {number, label, source_url}),
email (published general business email), email_source_url, parent_company, linkedin_company_url,
contacts (list of {name, title, email, phone, source_url}), confidence ("high" | "medium" | "low": how sure you are these details belong to this facility), notes, sources (list of URLs).`;
    let messages = [{ role: "user", content: q }];
    const tools = [
      { type: "web_search_20260209", name: "web_search", max_uses: 8 },
      { type: "web_fetch_20260209", name: "web_fetch", max_uses: 5 },
    ];
    let resp;
    for (let i = 0; i < 5; i++) {
      resp = await claude(settings, { max_tokens: 16000, tools, messages });
      if (resp.stop_reason !== "pause_turn") break;
      messages = [...messages, { role: "assistant", content: resp.content }];
    }
    const found = parseJSON(textOf(resp));
    return { ...found, researched_at: new Date().toISOString(), mode: `ai web research (${resp.model})` };
  }

  SKA.outreach = { templateDrafts, aiDrafts, aiResearchContacts };
})();
