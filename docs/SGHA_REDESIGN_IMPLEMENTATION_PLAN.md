# SGHA Redesign — Implementation Plan & Todo

**Branch:** `fix/template-submission-changes`  
**Sources:**
- Prototype tour: [SGHA Redesign Tour (shareable)](https://claude.ai/artifact/V8UfsxytWnDA2psNZgGGgw)
- Design chat: [Claude share](https://claude.ai/share/5239dfad-90d6-46f0-bfca-dc2f44f6f8c1)

**Purpose:** Plan and track everything required to implement the redesign features in the real IndoThai SGHA app. This is a planning/todo document, not a UI mock.

**Rule of thumb:** Match the prototype’s behaviour. Where the prototype used placeholders, call them out under Open decisions / Placeholders.

---

## 0. Goal & non-goals

### Goal
Ship the client and admin changes from the redesign tour so that:
1. Clients can create SGHAs for **one or many airports** in one session, with copy tools and drafts.
2. Agreement reading is **strictly sequential** (Next section), not accordion-skip.
3. Clients can **propose custom clauses**; admins can **approve / edit / decline** them before completing the submission.
4. Admins manage template placeholders as **plain-language fields**, not raw `{{curly_braces}}`.

### Non-goals (this plan)
- Changing FHR, billing, invoice, credit-note, or walk-up tariff flows.
- Redesigning employee Role / Permissions pages.
- Replacing the existing agreement PDF layout wholesale (only extend it for multi-airport + custom clauses).
- Building a separate mobile app.

---

## 1. Decisions already settled (from the prototype chat)

| # | Topic | Decision |
|---|--------|----------|
| D1 | Multi-airport submit | Client can **Submit all** ready airports, or submit **one by one**. |
| D2 | Annex A across airports | Copy-then-edit is allowed (with summary check). |
| D3 | Annex B across airports | Same as Annex A: copy from a filled SGHA, then edit. Aircraft rows match by model; unmatched rows are called out. |
| D4 | After any copy | Show a popup: **“Copied. Please still review the agreement”** (wording differs for details / Annex A / Annex B). |
| D5 | Copied airports + sequential review | Copied content is filled in, but the client **still walks every section**. |
| D6 | Single airport | No copy tools, no multi tabs/counters; last step is **Submit SGHA** (skip multi review screen). |
| D7 | Custom clauses | Belong to the page where they were added; admin assigns final numbers (e.g. `1.11`). |
| D8 | Clause vs submission | SGHA submits as usual; stays pending until admin decides every custom clause, then can approve/complete. |
| D9 | Drafts | Autosave + Save and exit; resume from login popup and from New SGHA banner; Drafts list in sidebar. |

---

## 2. Open decisions / placeholders to confirm before or during build

- [ ] **OD1 — Company name per airport:** Stay locked to the client registration name, or editable when the entity differs per airport?
- [ ] **OD2 — Annex B “Selected items” chips:** Read-only summary today, or tickable like the aircraft table?
- [ ] **OD3 — Real Annex A titles:** Prototype only had real content for ~1.1–1.4. Confirm full 10×5 titles come from live templates (preferred) vs hardcoding.
- [ ] **OD4 — Annex B charges structure:** Confirm “20 subsections” numbering (`1.1`–`1.20` vs other). Prefer driving from template content.
- [ ] **OD5 — Draft storage:** Prefer **server-persisted** drafts (recommended for login resume / multi-device) vs enriching sessionStorage only. `Temporary_Sgha` exists but is unmounted/orphaned — reuse or replace?
- [ ] **OD6 — Multi-airport → tariff:** Completing N airport submissions creates N tariffs (one per `client_id`+airport). Confirm with product.
- [ ] **OD7 — Template field “value comes from”:** Prototype offered Company pricing vs default. Confirm schema.
- [ ] **OD8 — Client view of clause outcome:** Mock declined reasons + approved final numbers on client report summary? (Prototype described, did not fully mock.)

---

## 3. Current codebase snapshot

| Feature | State | Notes |
|--------|--------|--------|
| Multi-airport New SGHA | **Partial** | `formData[airport_id]` exists; UI is single radio; submit/PDF use first airport only. |
| Copy tools / review popup | **Missing** | |
| Drafts list + server drafts | **Done (Phase B)** | `sgha_drafts` + `/api/client/sgha-drafts*`, Drafts page, autosave, login resume, submit archive. |
| Login / New SGHA resume prompts | **Partial** | Hub continue only; no login modal / New SGHA banner. |
| Agreement Main → A → B | **Exists** | `Agreement.js` stepper + tabs; can jump via tabs. |
| Strict one-section-per-page | **Done (Phase D)** | `AgreementSectionPager` + per-airport `sectionCursor` in drafts; side docs gated. |
| Custom clauses (client + admin) | **Missing** | |
| Template plain-language fields | **Partial** | `CustomEditor` types `{{name}}` + autocomplete; no field registry / chip UI. |
| Admin submission inbox | **Exists** | `AgreedServicesCharges.js` — plug-in point for clause approval. |

### Key files (today)

**Client New SGHA / workspace**
- `frontend/src/pages/Client/Home.js`
- `frontend/src/utils/clientWorkspace.js`
- `frontend/src/pages/Client/ClientDashboard.js`
- `frontend/src/pages/Client/Agreement.js`

**Agreement parts**
- `frontend/src/components/Sgha_mainagreemment.js`
- `frontend/src/components/Sgha_annexA.js`
- `frontend/src/components/Sgha_annexB.js`
- `frontend/src/components/ClientPageChrome.js`

**Admin**
- `frontend/src/pages/Admin/AgreedServicesCharges.js`
- `frontend/src/pages/AnnexA/SGHA_Add.js`
- `frontend/src/components/CustomEditor.js`

**Backend**
- `backend/Routes/ClientAnnexASubmissionRoutes.js`
- `backend/NewModels/ClientAnnexASubmission.js`
- `backend/NewModels/SubmissionVariables.js`
- `backend/Models/Temporary_Sgha.js` + `backend/Routes/TemporarySghaRoutes.js` (orphaned)
- `backend/Routes/SghaTemplateContentRoutes.js`
- `backend/services/sghaTariffSnapshot.js`

---

## 4. Suggested delivery order

Build in this order so each slice is demoable:

1. **F1 — Multi-airport New SGHA (details only)** — select many, per-airport tabs, copy tools, completion gate, single-airport mode.
2. **F2 — Drafts** — persist, Drafts page, login + New SGHA resume UX.
3. **F3 — Multi-airport Agreement + submit** — per-airport Main/A/B progress, copy Annex A/B, review screen, submit all / one.
4. **F4 — Sequential agreement review** — one section page at a time, locked list, progress.
5. **F5 — Custom clauses (client)** — propose / edit / withdraw on agreement pages.
6. **F6 — Custom clauses (admin)** — inbox column, review, approve/edit/decline, gate Complete.
7. **F7 — Admin template fields** — chips, insert/create/manage registry.
8. **F8 — Hardening** — PDF, permissions, multi-airport tariff, E2E passes, copy-review wording polish.

Each feature section below has: intent, UX checklist, data/API, files likely touched, acceptance criteria, and a checkbox todo list.

---

## 5. Feature plans

### F1 — Multi-airport New SGHA (details)

**Intent:** Let the client pick one or many airports, fill SGHA details per airport, copy field groups between airports, and only Continue when every selected airport is complete. Single-airport path stays simple.

#### UX (match prototype)
- [ ] Airport step: checkboxes (not radio), Select all, Clear, count, removable chips.
- [ ] Next: “Continue with N airports” (or singular).
- [ ] Details step: one tab per chosen airport; status chip Not started / In progress / Complete.
- [ ] Unlock rule: show Flight Type, Services For, Applicable for first; unlock company / contact / rate / template / aircraft only after ≥1 flight type and ≥1 service.
- [ ] Copy tools on details: Copy to all, Copy to some, Copy from another airport, Clear.
- [ ] Copy dialog: choose field groups + target airports; overwrite warning; Undo.
- [ ] Field groups to copy:
  - Flight type + Services for + Applicable for
  - Company + contact details (company name locked unless OD1 says otherwise)
  - Rate + template + aircraft options
- [ ] After copy: review reminder popup.
- [ ] Footer: “N of N complete”; Continue disabled until all Complete.
- [ ] Single airport: hide copy tools, tabs, counters; simpler button labels.

#### Data / API
- [ ] Keep `formData[airport_id]` as the client-side source of truth.
- [ ] Define a shared completeness helper (required fields checklist) used by status chips and Continue.
- [ ] Annex A service-type flags must become **per airport** (today `localStorage` is global — migrate key or move into `formData`).
- [ ] No new backend required for F1 if Continue still only navigates; if draft autosave lands with F2, share the payload shape now.

#### Files likely touched
- `frontend/src/pages/Client/Home.js`
- `frontend/src/utils/clientWorkspace.js` (completeness, copy helpers)
- New small components optional: `AirportMultiSelect`, `SghaCopyDialog`, `CopyReviewModal`

#### Acceptance
- [ ] Selecting 3 airports creates 3 detail tabs; completing 2 leaves Continue disabled.
- [ ] Copy to all + Undo restores previous values.
- [ ] Review popup appears after every successful copy.
- [ ] One airport: no multi chrome; Continue works as today.
- [ ] Existing single-airport happy path still reaches Agreement.

---

### F2 — Drafts

**Intent:** Half-filled multi- or single-airport work survives refresh/logout and is resumable from Drafts, login, and New SGHA.

#### UX
- [x] Sidebar: **Drafts** item with count badge.
- [x] Drafts list: one card per draft — airports + progress, last saved, next step, Resume, Delete (confirm).
- [x] Details + Agreement: “Draft autosaved …” note + **Save and exit**.
- [x] Login popup: “Welcome back. Pick up where you left off?” with latest drafts, View all, Start new.
- [x] New SGHA: “Continue a draft” banner above Choose airports.
- [x] When every airport in a draft is submitted, drop or archive the draft.

#### Data / API
- [x] Decide OD5. Recommended path:
  - New table e.g. `SghaDraft` (`draft_id`, `client_registration_id`, `payload` JSON, `current_step`, `updated_at`) **or** revive/extend `Temporary_Sgha` and **mount** its routes in `Server.js`.
- [x] Endpoints: `GET /drafts`, `GET /drafts/:id`, `PUT /drafts/:id` (upsert), `DELETE /drafts/:id`.
- [x] Payload must include: `selectedCities`, `formData`, agreement progress per airport, annex checkbox maps, proposed custom clauses (once F5 exists), `activeAirportId`, `activeDoc`, `activeSection`.
- [x] Migrate off sole reliance on `sessionStorage` `sgha_client_draft` (keep as offline cache optional).

#### Files likely touched
- `backend/Models/Temporary_Sgha.js` or new `NewModels/SghaDraft.js`
- `backend/Routes/TemporarySghaRoutes.js` or new draft routes + mount in `Server.js`
- `frontend/src/utils/clientWorkspace.js`
- New: `frontend/src/pages/Client/SghaDrafts.js`
- `frontend/src/pages/Client/ClientDashboard.js`, `Home.js`, `Agreement.js`
- Client menu / pages seed if Drafts needs a `pages` row + Client role permission

#### Acceptance
- [x] Refresh mid-details restores the same airports and field values.
- [x] Resume opens the same airport + step.
- [x] Delete removes the draft; login popup no longer lists it.
- [x] Submitted-all draft disappears from Drafts.

---

### F3 — Multi-airport Agreement + submit

**Intent:** After Continue, each airport has its own Main / Annex A / Annex B progress. Client can copy Annex A/B selections across airports and submit all or individually.

#### UX
- [x] Airport tabs (or chips) on Agreement with 3 progress dots (Main / A / B).
- [x] Annex A: “Copy from a filled SGHA” + “Copy to other airports”; copied ticks remain editable; “Copied from X — please still review” banner + review popup.
- [x] Annex A Summary modal stays per airport (after A → B).
- [x] Annex B: same copy pattern; aircraft matched by model; dialog lists unmatched rows.
- [x] Review & submit screen (multi only): list airports with readiness; **Submit all** (enabled when all ready) + per-airport Submit.
- [x] Single airport: skip review screen; final Charges page → **Submit SGHA**.

#### Data / API
- [x] One `ClientAnnexASubmission` (and variables) **per airport** on submit (aligns with today’s `client_id`+`airport_id` tariff model).
- [x] Submit-all = N create calls in one client action (transactional batch endpoint optional but nicer).
- [x] Store `form_details` per airport as today; ensure `airport_id` always set.
- [x] Per-airport Annex A checkbox state (replace global `localStorage` key).
- [x] Copy Annex B: map `aircraft_options` / `additional_charges` by stable ids or names; skip missing.

#### Files likely touched
- `frontend/src/pages/Client/Agreement.js`
- `frontend/src/components/Sgha_annexA.js`, `Sgha_annexB.js`, `Sgha_mainagreemment.js`
- `frontend/src/utils/clientWorkspace.js`, `submissionDraftHydrate.js`
- `backend/Routes/ClientAnnexASubmissionRoutes.js` (batch submit optional)
- PDF helpers if multi PDF generation needed later

#### Acceptance
- [x] Two airports → two Pending submissions with correct `airport_id` and variables.
- [x] Copy Annex A from CCU → BBI copies ticks; BBI still editable.
- [x] Submit all disabled until both agreements finished.
- [x] Single-airport submit unchanged from user POV.

---

### F4 — Sequential agreement review

**Intent:** Enforce Next Section so users cannot skip clauses. One page = one article / subsection / charges paragraph.

#### UX
- [x] Main Agreement: one article per page (no accordion open-all).
- [x] Annex A: one subsection per page; drive count from template (prototype: 10 sections × 5 subsections).
- [x] Annex B: one charges subsection per page; tables on the subsections that contain `{{aircraft_options}}` / `{{additional_charges}}` / etc.
- [x] Progress: “Section X of Y · page i of n” + progress bar.
- [x] Left section list: Done / Current / Locked; locked not clickable; earlier pages revisitable.
- [x] Next is the only forward path; Previous allowed.
- [x] Multi-airport: each airport keeps its own section cursor (also in drafts).
- [x] Copied airports: content prefilled, pages still required (D5).

#### Data / API
- [x] Prefer deriving page list from template content structure (headings / subheadings) so real templates drive OD3/OD4.
- [x] Persist `progress[airportId] = { doc, sectionKey, pageIndex }` in draft payload.
- [x] Mark doc-level Complete only after last page visited (and required ticks/tables done).

#### Files likely touched
- `frontend/src/pages/Client/Agreement.js`
- `frontend/src/components/Sgha_mainagreemment.js`
- `frontend/src/components/Sgha_annexA.js`
- `frontend/src/components/Sgha_annexB.js`
- Possibly new: `AgreementSectionPager.js`, `AgreementSectionNav.js`

#### Acceptance
- [x] Cannot jump from Article 1 to Article 5 via the list.
- [x] After visiting page N, list marks it Done and unlocks N+1.
- [x] Refresh (with drafts) restores the same page.
- [x] Tabs that previously skipped ahead are removed or reduced to display-only progress.

---

### F5 — Custom clauses (client)

**Intent:** On any Main / Annex A / Annex B page, client can propose extra clauses for admin approval.

#### UX
- [ ] “+ Propose a custom clause” on every section page.
- [ ] Inline form: title + body text.
- [ ] Pending badge on the clause; Edit / Withdraw before submit.
- [ ] Section list shows `+N` on pages with proposals; header chip = total pending for airport.
- [ ] Numbering: temporary `C1`, `C2`… per part; copy explains admin assigns final number.
- [ ] Review & submit: Custom clauses column with count + “Awaiting admin”.

#### Data / API
- [ ] New model e.g. `SubmissionCustomClause`:
  - `clause_id`, `submission_id` (nullable until submit) or draft reference
  - `airport_id` / draft airport key
  - `part` (`Main` | `AnnexA` | `AnnexB`)
  - `anchor_section_key` (page where added)
  - `title`, `body`
  - `client_temp_code` (`C1`…)
  - `status` (`pending` | `approved` | `declined` | `withdrawn`)
  - `final_number`, `admin_body`, `decline_reason`, `decided_by`, `decided_at`
- [ ] On SGHA submit, attach pending clauses to the new `submission_id`.
- [ ] Include in draft payload before submit.

#### Files likely touched
- New backend model + routes
- `Sgha_mainagreemment.js`, `Sgha_annexA.js`, `Sgha_annexB.js`, `Agreement.js`
- Client report summary later (OD8)

#### Acceptance
- [ ] Client can add multiple clauses on different pages and withdraw one.
- [ ] Submitted SGHA shows clause count in admin inbox (F6).
- [ ] Withdrawn clauses never reach admin.

---

### F6 — Admin custom clause approval

**Intent:** Submission inbox surfaces proposals; admin must decide every clause before Completing the SGHA (and thus before tariff snapshot).

#### UX
- [ ] Column: “Custom clauses” (e.g. “3 custom clauses”).
- [ ] Filter chip: “Custom clauses to review”.
- [ ] Expanded row / detail: section “Custom clauses proposed by the client” with title, part, section anchor, client text.
- [ ] Actions per clause:
  - **Approve** — editable final number (e.g. `2.4`, `1.1.5`)
  - **Edit then Approve with changes**
  - **Decline** — reason required (client-visible)
- [ ] Decisions reversible until submission Completed.
- [ ] Complete / Approve submission disabled until every clause has a decision; footer e.g. “2 approved, 1 declined”.
- [ ] After complete: client notified (reuse existing notification path if any; else status on client report).

#### Data / API
- [ ] `PATCH /submissions/:id/custom-clauses/:clauseId` { decision, final_number?, body?, decline_reason? }
- [ ] Gate in status-update / Complete path: reject Complete if any clause still `pending`.
- [ ] Approved clauses must flow into PDF / agreement view (append under anchor section with final number).
- [ ] Tariff snapshot behaviour unchanged except Complete stays blocked when clauses pending.

#### Files likely touched
- `frontend/src/pages/Admin/AgreedServicesCharges.js`
- `backend/Routes/ClientAnnexASubmissionRoutes.js`
- PDF generators (`generateSubmissionPDF.js` etc.)
- `frontend/src/pages/Client/Sgha_reportsummary.js` (outcome view)

#### Acceptance
- [ ] Complete returns error while a clause is pending.
- [ ] Approve with number shows that number on PDF.
- [ ] Decline with reason visible to client (OD8).
- [ ] Filter chip lists only submissions with undecided clauses.

---

### F7 — Admin template fields (plain language)

**Intent:** Replace raw `{{technical_landing_handling_charge}}` authoring with chips and a field picker so non-technical users can build templates.

#### UX
- [x] Existing `{{…}}` in content renders as chips (“Technical landing handling charge”).
- [x] Toolbar: **+ Insert field** → searchable list of fields.
- [x] **+ Create a new field**: display name, type (Percentage / Number / Amount / Text / Date), optional default; preview; system slug generated behind the scenes.
- [x] “Fields in this section” list: name, type, value source, usage count; rename updates all uses; delete blocked when in use.
- [x] Keep reserved structural fields: `aircraft_options`, `additional_charges`, `annex_a_selection` (still special tables at runtime).

#### Data / API
- [x] Field registry table e.g. `TemplateField` (`field_id`, `slug`, `label`, `value_type`, `value_source`, `default_value`, `template_year?`, `scope`).
- [x] Migration: scan existing template content for `{{slug}}` and seed registry.
- [x] Storage format: either keep `{{slug}}` in DB (chip is view-only) **or** store structured tokens — prefer keep `{{slug}}` for compatibility with current Annex runtime.
- [ ] Confirm OD7 for `value_source` (Company pricing vs default vs submission variable).

#### Files likely touched
- `frontend/src/components/CustomEditor.js`
- `frontend/src/pages/AnnexA/SGHA_Add.js`
- New admin Fields panel component
- New backend model + routes
- `SghaTemplateContentRoutes.js` (unchanged get/save if still storing HTML/JSON with `{{slug}}`)

#### Acceptance
- [x] Admin can insert a field without typing braces.
- [x] Creating “Surcharge percent” inserts `{{surcharge_percent}}` (or chosen slug) and shows a chip.
- [x] Rename updates every occurrence in that template.
- [x] Client agreement still fills variables as today.

---

### F8 — Hardening & cross-cutting

- [ ] **Permissions:** Drafts page, template field APIs, custom-clause APIs — Client vs Admin vs SuperAdmin. Follow the pattern already used for read-only template GETs (login enough where clients must read).
- [ ] **PDF:** Main / Annex A / Annex B / submission PDF include approved custom clauses at anchors; multi-airport = one PDF per submission.
- [ ] **Tariff:** Completing each airport submission snapshots that airport’s tariff (`sghaTariffSnapshot.js`); effective-date update-on-recomplete already fixed — keep covered by regression.
- [ ] **Copy review popup** wording consistent across details / Annex A / Annex B / final screens.
- [ ] **E2E scripts (manual):**
  - Single-airport COMP → Complete → Schedule FHR → Bill (existing guide).
  - Multi-airport two stations → copy details + Annex A → sequential walk → submit all → admin clauses → Complete both.
  - Draft kill-browser resume.
  - Template field create → appears on new client agreement.
- [ ] **Empty states:** no airports, incomplete Continue, no Additional lines on tariff (already known), clause filter empty.
- [ ] **Analytics / logging:** optional console/server logs for copy, draft save, clause decisions (no PII in public artifacts).

---

## 6. Master todo checklist (track progress)

### Phase A — Multi-airport details
- [x] A1. Multi-select airport UI + chips + counts
- [x] A2. Per-airport tabs + status chips
- [x] A3. Unlock rule for gated fields
- [x] A4. Completeness helper
- [x] A5. Copy dialog + Undo + review popup
- [x] A6. Single-airport simplified chrome
- [x] A7. Per-airport Annex A service flags (fix global localStorage)

### Phase B — Drafts
- [x] B1. Decide/implement draft persistence model + mount routes
- [x] B2. Autosave + Save and exit
- [x] B3. Drafts list page + menu + permissions
- [x] B4. Login resume popup
- [x] B5. New SGHA continue banner
- [x] B6. Clear draft after full submit

### Phase C — Multi agreement & submit
- [x] C1. Per-airport agreement progress chrome
- [x] C2. Annex A copy from/to
- [x] C3. Annex B copy from/to + unmatched aircraft handling
- [x] C4. Multi review & Submit all / one
- [x] C5. Backend batch or looped create per airport
- [x] C6. Regression: single-airport submit + PDF

### Phase D — Sequential review
- [x] D1. Page model from template structure
- [x] D2. Pager UI + locked nav + progress bar
- [x] D3. Wire Main / Annex A / Annex B
- [x] D4. Persist cursor in drafts
- [x] D5. Remove/disable skip-ahead tabs

### Phase E — Custom clauses
- [x] E1. Clause model + APIs
- [x] E2. Client propose/edit/withdraw UI
- [x] E3. Attach clauses on submit
- [x] E4. Admin inbox column + filter
- [x] E5. Approve / edit / decline UI
- [x] E6. Gate Complete on undecided clauses
- [x] E7. PDF + client outcome view

### Phase F — Template fields
- [x] F1. Field registry model + seed from existing `{{ }}`
- [x] F2. Chip rendering in editor
- [x] F3. Insert field picker
- [x] F4. Create field flow
- [x] F5. Manage / rename / safe delete
- [x] F6. Runtime compatibility check on client agreement

### Phase G — Hardening
- [ ] G1. Permissions pass
- [ ] G2. Multi-airport tariff/PDF pass
- [ ] G3. Manual E2E matrix signed off
- [ ] G4. Resolve remaining Open decisions OD1–OD8

---

## 7. Out of scope reminders

- Do not stage or commit `backend/.env`.
- Do not treat prototype placeholder section titles as production copy — prefer live `sgha_template_content`.
- FHR / Billing / Credit notes are separate; only touch them if Complete gating or PDF shared utilities require it.
- Prototype “Final screens” group is a combined demo, not a separate product surface — implement features in the real pages above instead of a tour shell.

---

## 8. How to use this doc

1. Confirm Open decisions (section 2) that block the phase you’re starting.
2. Work one Phase letter at a time; check boxes in section 6 as you go.
3. When a phase is done, smoke-test Acceptance lists in section 5.
4. Keep the artifact link as UX reference only; this repo’s code and templates are the source of truth for real section content.
