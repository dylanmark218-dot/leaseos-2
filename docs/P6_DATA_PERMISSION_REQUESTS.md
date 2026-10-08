# Data permission requests — 511 Alberta, AER ST107 and Directives 047/058, Saskatchewan IRIS / Manitoba Petroleum Branch, Saskatchewan Highway Hotline, the other 511s, the Ontario 511 logo, and two alberta.ca pages

**Purpose.** Three of the eleven P6 items are blocked on a written answer from a data authority:
P6.3 (511 Alberta), P6.8 (AER ST107), P6.9 (Saskatchewan IRIS and Manitoba Petroleum Branch). These
are the requests to send. Each is drafted so that a **partial** answer is still usable — the
authority can say yes to some uses and no to others, and LeaseOS can record exactly that.

**Why they are worded this way.** A request that asks "may we use your data?" gets either a vague
yes that does not survive a later dispute, or a cautious no. Each letter below names the specific
uses, one per line, and asks for a yes or no against each. That is harder to write and much easier
to answer.

**What to do with the reply.** Record it against the source record and attach the document. Until
then each source stays `commercialUsePermitted: unknown` and the import gate refuses — which is the
correct state, not a problem to work around. A decline is as recordable as a grant; what LeaseOS
cannot store is silence.

---

## 1 — 511 Alberta

**To:** Government of Alberta — Transportation and Economic Corridors, 511 Alberta program
**Re:** Permission for commercial use of the 511 Alberta Developer API
**Source record:** `ab511` · API key held · no licence published alongside the API

> Subject: Written permission request — commercial use of 511 Alberta API data
>
> Hello,
>
> We operate LeaseOS, a commercial-vehicle operations platform used by trucking and oilfield
> carriers working in Alberta. We hold a 511 Alberta developer key and have read the developer
> documentation, which sets out the key requirement and the ten-calls-per-sixty-seconds throttle but
> does not state a licence or any terms for commercial use.
>
> Rather than assume, we are asking directly. We would like written confirmation of which of the
> following uses are permitted. Our system currently refuses to use 511 data for any of them, and
> will continue to refuse for any use you do not confirm.
>
> | # | Use | Permitted? |
> |---|---|---|
> | 1 | Retrieve road conditions, events, alerts and bridge restrictions through the API, within the published throttle | |
> | 2 | Store the retrieved data in our system, and retain it as a record of what was reported at a given time | |
> | 3 | Derive routing decisions from it — for example, treating a reported closure as a restriction on a road segment | |
> | 4 | Display the information, attributed to 511 Alberta, to our paying commercial customers inside our product | |
> | 5 | Include it in an offline data package on a driver's device, so it remains readable where there is no cellular signal | |
> | 6 | Show the reported condition to our customer's own client (for example, the oil and gas operator whose load is being hauled) as part of a job status view | |
>
> Two things we are **not** asking for: we do not wish to republish 511 data as a public feed, and
> we do not wish to resell it as a dataset. Our use is operational — helping a specific driver on a
> specific trip avoid a closure, and keeping a record of what was reported at the time.
>
> We are glad to carry whatever attribution you require, and to state the retrieval time alongside
> anything displayed, so that no one mistakes a cached condition for a live one.
>
> If any of these uses requires a formal agreement or a different licence tier, please tell us which
> and we will follow that process.
>
> If the answer to any of them is no, that is a useful answer and we will record it as such.
>
> With thanks,
> [name, title, company, contact]

---

## 2 — Alberta Energy Regulator: ST107, and Directives 047 and 058

**To:** Alberta Energy Regulator — Integrated Communications, **media@aer.ca** (Suite 1000, 250 – 5
Street SW, Calgary, Alberta T2P 0R4; 403-297-8311). This is the contact the AER Copyright and Disclaimer
(aer.ca/node/2584) names for permission to reproduce AER material for commercial purposes.
**Re:** Mirroring ST107 (AER Approved Oilfield Waste Management Facilities), and quoting the text of
Directives 047 and 058, in a commercial product
**Source records:** `aer_st107` in `externalDataSources` (imports; not yet seeded — the directory stores
the WM approval number and links out). `aer-directive-047`, `aer-directive-058` and `aer-st107` in the
knowledge registry (`sourceGate.ts`), assessed 2026-10-08 as linking and metadata only.

Notes for the sender (revised 2026-10-08):

- **One letter for everything AER.** The ST107 data ask and the directive-text ask rest on the same
  clause and go to the same office. Two letters would invite two reviews and two chances to stall.
- **ST107 is AER's list of Approved Oilfield Waste Management Facilities** (first- and third-party
  receivers). The earlier "Re" line called it "well and facility licence status". The body was already
  about facility approvals; only the label was wrong. `externalSourceSeeds.ts` carries the same wrong
  label ("AER ST107 — Well and Facility Licence Status") and should be corrected separately.
- **The AER terms apply to everything on aer.ca, ST107 included.** The operative clause: *"Reproduction
  of multiple copies of materials on this site, in whole or in part, for the purposes of commercial
  redistribution is prohibited except with prior written permission of the AER."* Non-commercial and
  educational reproduction is free. The letter quotes the clause, so it is plain we have read it.
- **Part B is new.** It covers the directives' text, which the Intelligence Engine would store and
  quote. Each use is a separate row, so a "yes to quoting, no to storing" answer is recordable as
  exactly that.

> Subject: Written permission request — ST107 data, and Directive 047 and 058 text, in a commercial operations platform
>
> Hello,
>
> We operate LeaseOS, a commercial-vehicle and oilfield operations platform. Our customers haul to
> and from licensed facilities in Alberta, and they need to know that the facility they are
> delivering to holds a current approval before the load leaves.
>
> Today we store only the facility's approval number and link out to AER for the status, so that
> nobody relies on a copy of your record that may have gone stale. That is safe and it is slow: a
> driver at a lease with no signal cannot follow a link.
>
> We have read the AER Copyright and Disclaimer. It permits non-commercial reproduction and requires
> prior written permission for "reproduction … for the purposes of commercial redistribution". Because
> LeaseOS is a paid product, we are asking for that permission. We would like written confirmation of
> which of the following are permitted.
>
> **A. ST107 — AER Approved Oilfield Waste Management Facilities**
>
> | # | Use | Permitted? |
> |---|---|---|
> | 1 | Retrieve ST107 on a scheduled basis and store a copy, recording the date of the extract we hold | |
> | 2 | Show a facility's licence status inside our product to our commercial customers, stating the extract date | |
> | 3 | Use it operationally — for example, warning a dispatcher that a destination facility's approval is not current in the extract we hold | |
> | 4 | Include it in an offline package on a driver's device for the specific facilities on that driver's trip | |
> | 5 | Retain historical extracts as evidence of what the record showed on the date a load was dispatched | |
>
> Item 5 matters to us more than it may appear. When a load is questioned months later, the useful
> record is what the regulator's data said **on the day**, not what it says now. We would keep those
> extracts as evidence rather than presenting them as current.
>
> **B. The text of Directive 047 (Waste Reporting Requirements for Oilfield Waste Management
> Facilities) and Directive 058 (Oilfield Waste Management Requirements for the Upstream Petroleum
> Industry)**
>
> Carriers' staff ask us practical questions these directives answer. We would like to answer by
> quoting the directive itself, rather than paraphrasing it.
>
> | # | Use | Permitted? |
> |---|---|---|
> | 6 | Retrieve the directive pages and documents from aer.ca on a schedule, with an identified crawler that respects robots.txt, to notice when a new edition is released | |
> | 7 | Store their text on our own servers | |
> | 8 | Answer a customer's question by quoting the relevant section verbatim, with the directive number, edition, release and effective dates, and a link to the AER page | |
> | 9 | Show those quoted passages to our commercial customers inside our product | |
>
> We are not asking to republish ST107 or either directive, to offer any of them as a dataset or
> document, or to present our copy as authoritative or as an official version. We will not modify
> quoted text, will not use it to train machine-learning models, and will not use the AER logo.
> Anything we display would be attributed to AER and marked with its extract date or edition, and our
> product would continue to direct anyone needing the authoritative version to AER.
>
> If mirroring or quoting is not permitted, please say so. We will keep linking to AER, and our system
> will record the answer rather than leave the question open.
>
> With thanks,
> [name, title, company, contact]

---

## 3 — Saskatchewan IRIS and Manitoba Petroleum Branch

**To:** Government of Saskatchewan — IRIS / Ministry of Energy and Resources; and Manitoba Petroleum Branch
**Re:** Terms for caching facility data under the Standard Unrestricted Use Data Licence
**Source records:** not yet seeded

> Subject: Confirmation request — caching facility data for offline operational use
>
> Hello,
>
> We operate LeaseOS, a commercial-vehicle operations platform used by carriers working in
> Saskatchewan and Manitoba. We are seeking confirmation of the terms that apply to facility and
> well data published through [IRIS / the Petroleum Branch GIS], specifically where that data is
> cached for offline use.
>
> Our understanding is that this data is published under a standard unrestricted use licence. Before
> relying on that understanding we would like it confirmed in writing, because our use has two
> characteristics that a general licence may not have contemplated:
>
> | # | Use | Permitted? |
> |---|---|---|
> | 1 | Store a copy of the published facility and well data, recording the date of the extract | |
> | 2 | Package the subset relevant to a specific trip onto a driver's device, so it is readable with no cellular signal | |
> | 3 | Display it to our commercial customers within our product, attributed, with the extract date shown | |
> | 4 | Retain historical extracts as a record of what the data showed on the date a load was dispatched | |
>
> If the standard licence already covers all four, a short confirmation to that effect is all we
> need and we will record it against the source. If any of them falls outside it, please tell us
> which.
>
> We would carry whatever attribution the licence requires, and would show the extract date alongside
> anything displayed so that a cached record is never mistaken for a live one.
>
> With thanks,
> [name, title, company, contact]

---

## 4 — Saskatchewan Highway Hotline

**To:** Saskatchewan Highway Hotline, via https://hotline.gov.sk.ca/contact
**Re:** Machine-readable access and terms for Highway Hotline information
**Source record:** `sk_highway_hotline` · no developer API published · the website is not scraped

Unlike the others, this one asks for access before it asks for rights. There is nothing published
to call, and reading the public website with a script is not a substitute: a page layout is not a
contract, and it would let LeaseOS read data it has no recorded right to use.

> Subject: Request for data access and terms — Highway Hotline information in a commercial platform
>
> Hello,
>
> We operate LeaseOS, a commercial trucking and oilfield transportation platform used by carriers
> working in Saskatchewan. We would like to use official Highway Hotline information for road
> conditions, closures, construction, over-dimensional load notices, winter and ice-road information
> and ferries. We would keep it alongside our own routing, showing the source and the time it was
> retrieved.
>
> We understand a public Highway Hotline developer API existed in the past. We could not find one
> today. We have not scraped the website and will not.
>
> Could you tell us whether Saskatchewan offers any of the following, and on what terms?
>
> | # | Question | Answer |
> |---|---|---|
> | 1 | An API or machine-readable feed (Open511, JSON, XML, GeoJSON, ArcGIS/WFS or similar) | |
> | 2 | Developer credentials or a key, and how to apply | |
> | 3 | A licence or terms of use covering display of the information to our commercial customers | |
> | 4 | Whether the information may be stored, and kept as a record of what was reported at a time | |
> | 5 | Whether it may be included in an offline package on a driver's device | |
> | 6 | Required attribution wording or branding | |
> | 7 | Rate limits or caching requirements | |
>
> Our use is operational. We do not want to republish Highway Hotline data as a public feed or resell
> it. We would never present it as LeaseOS's own information.
>
> If the answer to any of these is no, that is a useful answer and we will record it as such.
>
> With thanks,
> [name, title, company, contact]

---

## 5 — Manitoba 511, New Brunswick 511, 511 Yukon, 511 Newfoundland and Labrador

*Superseded for sending by §6, which tracks each of these separately with the full question list.
Kept because it records why the four are blocked.*

**Source records:** `mb511`, `nb511`, `yt511`, `nl511` · keys available on registration · no licence
published alongside any of the four APIs

These four run the same 511 platform as Alberta and are in the same position: the developer page
documents the key and the "Ten calls every 60 seconds" throttle, and the Developer Resources page
states no licence. Send the §1 letter to each one, changing only the name of the service.

- **Yukon first.** Its API publishes weight restrictions and bridge restrictions, which matter more
  for trucks than anything else on the four.
- **Manitoba** publishes winter-road information.
- **New Brunswick and Newfoundland and Labrador** publish ferry information.

Ontario is not on this list. Its Developer Resources page puts the data under OGL – Ontario and
names commercial vendors, so `on511` is verified. It still needs a developer key. One question
remains for Ontario: its page calls the 511 logo "mandatory", but OGL – Ontario excludes logos from
what it grants. Ask Ontario 511 in writing where, if anywhere, the logo may be shown. Until they
answer, show the licence attribution line and no logo.

---

## 6 — Provincial road information: one tracked request per jurisdiction

§1, §4 and §5 above stay as drafted. This section replaces "send the §1 letter to each one" with a
separate request per jurisdiction. Each has its own status line, so an answer from one province is
never read as covering another. All six use the same eleven questions. Each question is a distinct
use, so a partial answer can be recorded exactly.

**Nothing here is approved.** Every status below is **NOT SENT**. Each source stays
`commercialUsePermitted: unknown` and `rights_review` until a written answer is attached to its
registry record through `geo.sourceReview`. A reply that answers some questions opens only those
uses.

### The eleven questions

> | # | May LeaseOS… | Yes / No / Conditions |
> |---|---|---|
> | 1 | retrieve the data programmatically through your published API or feed, within your stated rate limits? | |
> | 2 | cache it on our servers, so one collection serves all our customers instead of each device calling you? | |
> | 3 | normalize it — convert your records into our internal format, with your source and retrieval time kept on every record? | |
> | 4 | store historical copies for audit and evidence, so we can show what was reported when a route was approved? | |
> | 5 | display it inside a commercial product to paying customers? | |
> | 6 | use it for commercial-vehicle route decision support — for example, flagging an approved route for review when you report a closure on it? | |
> | 7 | display warnings we derive from it on a route ("closure reported on Hwy X, km 12–18"), attributed to you? | |
> | 8 | redistribute limited derived information to our authenticated customers and their drivers — not as a dataset or public feed? | |
> | 9 | include it in an offline route package on a driver's device, for use where there is no cellular signal? | |
> | 10 | keep the source evidence after the event has expired upstream, as part of the record of a trip? | |
> | 11 | show attribution once in the app (a data-sources page and the screens that show your data), rather than on every map marker? | |
>
> We are **not** asking to republish your data as a public feed or to resell it as a dataset. If a
> use needs a formal agreement or a different licence tier, please tell us which. If the answer to
> any question is no, that is a useful answer, and we will record it.

Use the §1 letter's opening and closing for each request, with the table above in place of §1's
six-row table. Saskatchewan uses §4's opening instead, because it asks for access before rights.

### Tracking

| # | Jurisdiction | Source record | Send to | Key held | Status | Sent | Answer |
|---|---|---|---|---|---|---|---|
| 6.1 | Alberta | `ab511` | 511 Alberta, via the contact link on https://511.alberta.ca/ | yes | **NOT SENT** | — | none |
| 6.2 | Manitoba | `mb511` | Manitoba 511, via the contact link on https://www.manitoba511.ca/ | obtainable | **NOT SENT** | — | none |
| 6.3 | New Brunswick | `nb511` | New Brunswick 511, via the contact link on https://511.gnb.ca/ | obtainable | **NOT SENT** | — | none |
| 6.4 | Yukon | `yt511` | 511 Yukon, via the contact link on https://511yukon.ca/ | obtainable | **NOT SENT** | — | none |
| 6.5 | Newfoundland and Labrador | `nl511` | 511 NL, via the contact link on https://511nl.ca/ | obtainable | **NOT SENT** | — | none |
| 6.6 | Saskatchewan | `sk_highway_hotline` | Highway Hotline, https://hotline.gov.sk.ca/contact | no API | **NOT SENT** | — | none |

Notes for each one:

- **6.1 Alberta.** Its public terms permit non-commercial reproduction and require written
  permission for commercial use (`server/_core/knowledge/leaseos_511_alberta_license_gate.json`).
  The request is therefore for that written permission. It does not ask Alberta to confirm an open
  licence, because Alberta has none.
- **6.4 Yukon.** Send first. Its API publishes weight restrictions and bridge restrictions, which
  matter more for trucks than anything else among the five.
- **6.6 Saskatchewan.** Questions 1–11 follow §4's access questions. Nothing scrapes the Hotline
  website while this is outstanding (`server/canadianProviderRuntime.test.ts` holds that).

When an answer arrives:

1. Set the row's status to the date received.
2. Fill in **Answer** (granted / partial / declined / other licence).
3. Attach the document to the registry record through `geo.sourceReview`.
4. Record only the uses actually granted.

---

## 7 — Ontario 511: may the 511 logo be shown, and where?

**Source record:** `on511` (cleared under OGL – Ontario for the data) · **Status: NOT SENT**

The data is cleared. The logo is a separate, unresolved question:

- **The developer page** (https://511on.ca/developers/resources) says the Ontario 511 logo is "a
  variation of the national 511 logo, a federally registered trademark owned by … AASHTO" and that
  "use of the logo is mandatory in conjunction with Ontario 511".
- **OGL – Ontario** (https://www.ontario.ca/page/open-government-licence-ontario) "does not grant you
  any right to use … the names, crests, logos, or other official symbols of the Information Provider"
  or "Information subject to other intellectual property rights, including … trade-marks and
  official marks".

So one page says the logo is required and the licence the data is under excludes it. LeaseOS will
not resolve that conflict by assumption.

**Until Ontario answers in writing:**

- no Ontario 511 logo or branding graphic is shipped
- the attribution projection carries `logoPermitted: false`
- the textual licence attribution, *"Contains information licensed under the Open Government Licence
  – Ontario"*, is shown wherever Ontario data appears

> Subject: Ontario 511 logo — where may it be shown in a third-party application?
>
> Hello,
>
> We use Ontario 511 data under the Open Government Licence – Ontario in LeaseOS, a commercial-vehicle
> operations platform, with the OGL – Ontario attribution statement.
>
> Your Developer Resources page says use of the Ontario 511 logo is mandatory in conjunction with
> Ontario 511. The Open Government Licence – Ontario excludes logos and official marks from what it
> grants. We would like to do what you require without using a mark we have no right to use.
>
> Could you tell us:
>
> 1. Whether we must display the Ontario 511 logo, or whether the OGL – Ontario attribution
>    statement is sufficient.
> 2. If the logo is required, which artwork and usage guidelines apply, and whether we need a
>    separate permission or agreement (including from AASHTO for the national 511 mark).
> 3. Where it should appear: a data-sources page, alongside Ontario-sourced warnings, or elsewhere.
>
> We will not display the logo until we hear from you.
>
> With thanks,
> [name, title, company, contact]

---

## 8 — Government of Alberta: two alberta.ca carrier guidance pages

**To:** Government of Alberta — Alberta Communications and Public Engagement. Submit online through the
alberta.ca general inquiries form, choosing **"Copyright permission"** from the topics list, or by mail
to: Alberta Communications and Public Engagement, Attn: Director, Alberta.ca, 10th Floor, 108 Street
Building, 9942 108 Street, Edmonton, Alberta T5K 2J5. This is the contact the alberta.ca *Disclaimer
and copyright* page names.
**Re:** Quoting the text of two alberta.ca guidance pages in a commercial product
**Source records:** `ab-tec-commercial-carriers` and `ab-tec-carrier-requirements` in the knowledge
registry (`sourceGate.ts`), assessed 2026-10-08 as linking and metadata only.

Notes for the sender:

- **This is separate from letter 1 (511 Alberta).** Letter 1 asks the 511 programme about the 511 API
  and its data. This letter asks the office that grants copyright permission for alberta.ca about the
  text of two pages. Keep them apart: an answer from the wrong office settles neither.
- **The King's Printer permission for statutes and regulations does not cover these pages.** They are
  guidance, not enactments.
- **The operative clause**, which the letter quotes: *"This website (and materials on it) may not be
  copied and/or distributed for commercial purposes without prior written permission from
  Communications and Public Engagement."* Non-commercial reproduction is free.
- **The letter also asks** whether the same requirements are published under the **Open Government
  Licence – Alberta**. If they are, that licence may answer the question faster than a permission.

> Subject: Copyright permission request — quoting two alberta.ca commercial carrier pages in a commercial product
>
> Hello,
>
> We operate LeaseOS, a commercial-vehicle operations platform used by trucking and oilfield carriers
> working in Alberta. Carriers' staff ask us practical questions about their obligations, and two
> alberta.ca pages answer many of them:
>
> - Commercial carriers — https://www.alberta.ca/commercial-carriers
> - Commercial carrier requirements in Alberta — https://www.alberta.ca/commercial-carrier-requirements-alberta
>
> We have read the alberta.ca Disclaimer and copyright terms. They permit non-commercial reproduction,
> and say the site's materials "may not be copied and/or distributed for commercial purposes without
> prior written permission from Communications and Public Engagement". LeaseOS is a paid product, so we
> would like written confirmation of which of the following are permitted.
>
> | # | Use | Permitted? |
> |---|---|---|
> | 1 | Retrieve the two pages on a schedule, with an identified crawler that respects robots.txt, so we notice when the requirements change | |
> | 2 | Store their text on our own servers | |
> | 3 | Answer a customer's question by quoting the relevant passage verbatim, with the page title, the date we retrieved it, and a link to the page | |
> | 4 | Show those quoted passages to our commercial customers inside our product | |
>
> We will not republish the pages, modify the quoted text, present it as an official version, or
> suggest it is made in affiliation with or endorsed by the Government of Alberta. We will not use
> Government of Alberta trademarks or official marks, and we will not use the text to train
> machine-learning models. Wherever the text appears we will identify the Government of Alberta as the
> source. Unless you direct otherwise, that would read: "Source: Government of Alberta, alberta.ca,
> [page title], retrieved [date] — not an official version", with a link to the page.
>
> If these pages, or a publication covering the same requirements, are available under the Open
> Government Licence – Alberta, please point us to it and we will work from that instead.
>
> A written answer either way would help us greatly. Our system will not use a source whose
> permissions are unrecorded, so a documented decline is as useful to us as a permission.
>
> With thanks,
> [name, title, company, contact]

---

## Recording the answers

Whatever comes back — grant, partial grant, decline, or a pointer to a different licence tier — is
recorded against the source record with the document attached, and the gate opens only for the uses
actually confirmed.

Three things worth holding to when the replies arrive:

**A partial grant is recorded as a partial grant.** If an authority permits retrieval and storage
but not customer display, the source record should say exactly that rather than rounding to yes.
`commercialUsePermitted` and `redistributionPermitted` are separate fields for this reason — v22.74
established that permission for one purpose proves nothing about another.

**A decline is a result, not a failure.** It is recordable, and it ends the uncertainty. The state
that cannot be stored is silence, which is why these letters ask for a no as explicitly as a yes.

**Silence is not consent.** If an authority does not reply, the source stays `unknown` and the gate
stays shut. No amount of elapsed time converts an unanswered question into a permission.

**Two registries, and an AER answer goes in both.** `externalDataSources` governs imports (letters
1–7). The knowledge registry, `server/_core/knowledge/sourceGate.ts` mirrored to `knowledgeSources`,
governs the Intelligence Engine's stored text and the assistant's quotations (letters 2B and 8). A
permission recorded in the wrong one leaves the real gate shut while it reads as open (v23.11). An AER
reply to letter 2 must be recorded against **both** `aer_st107` (the import) and `aer-st107` (the
corpus): they are different keys, in different gates, for the same publication.

In the knowledge registry, a grant replaces the source's record with the output of
`authorizeCommercialUse`. The record is scoped to **exactly** the rows answered yes, with the reply's
stored document id as `permission_document_id`. Any condition the reply sets goes into `obligations`,
as SI/97-5's two conditions are on the federal HOS regulation (`CA_SOR_2005_313`). Then
`scripts/knowledge-ingest.ts --as <userId> --seed` mirrors it to `knowledgeSources`. A decline stays
`blocked_pending_written_permission`, with the decline quoted in `reasons`.
