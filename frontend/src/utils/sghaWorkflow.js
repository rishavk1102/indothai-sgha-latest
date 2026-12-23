import api from "../api/axios";
import {
  annexAClauseKey,
  forEachAnnexAEditor,
} from "./annexASelection";
import { walkAgreementListTree } from "./nestedListHtml";
import {
  aircraftOptionRowId,
  clearClientDraft,
  loadClientDraft,
  persistAnnexAAirportState,
  saveClientDraft,
} from "./clientWorkspace";
import {
  formDetailsToWizardDraft,
  mergeAircraftVariableIntoDraft,
  nestedCheckboxSelectionsToAnnexAState,
} from "./submissionDraftHydrate";
import {
  CLAUSE_SOURCES,
  clauseFromServer,
  getCustomClausesByAirport,
} from "./customClauses";

/** Admin-sent SGHA round trip (backend: /api/sgha-workflow). */
export const WORKFLOW_ROUTES = {
  adminInbox: "/dashboard/sgha_round_trip",
  adminNew: "/dashboard/sgha_round_trip/new",
  adminAgreement: "/dashboard/sgha_round_trip/agreement",
  clientInbox: "/dashboard/sgha_inbox",
};

export const WORKFLOW_LABELS = {
  Draft: "IndoThai draft",
  Sent: "Sent to client",
  Reviewing: "Client reviewing",
  ChangesSubmitted: "Changes submitted",
  Returned: "Returned to client",
  Completed: "Completed",
};

/** Client inbox wording: the same status from the client's side. */
export const CLIENT_WORKFLOW_LABELS = {
  Sent: "To review",
  Reviewing: "Reviewing",
  Returned: "Returned by IndoThai",
  ChangesSubmitted: "Changes submitted",
  Completed: "Completed",
};

export const WORKFLOW_SEVERITY = {
  Draft: "secondary",
  Sent: "info",
  Reviewing: "warning",
  ChangesSubmitted: "warning",
  Returned: "danger",
  Completed: "success",
};

export const CLIENT_REVIEWABLE = ["Sent", "Reviewing", "Returned"];

export function clientInboxTab(status) {
  if (CLIENT_REVIEWABLE.includes(status)) return "review";
  if (status === "ChangesSubmitted") return "submitted";
  if (status === "Completed") return "completed";
  return "all";
}

export const ENDED_STATUSES = ["Suspended", "Cancelled", "Expired"];

/** Submitted by the client on their own, outside the IndoThai send/review flow. */
export const isClientSubmitted = (row) => !row.workflow_status;

/** Staff inbox stage: draft | client | decide | active | ended. */
export function sghaStage(row) {
  const ws = row.workflow_status;
  if (ws === "Draft") return "draft";
  if (ws === "Sent" || ws === "Reviewing" || ws === "Returned") return "client";
  if (ws === "ChangesSubmitted") return "decide";
  if (ENDED_STATUSES.includes(row.status)) return "ended";
  if (ws === "Completed" || row.status === "Completed") return "active";
  return "decide";
}

/* ----------------------------- API ----------------------------- */

export const workflowApi = {
  clients: () => api.get("/api/sgha-workflow/clients").then((r) => r.data?.data || []),
  list: () => api.get("/api/sgha-workflow/list").then((r) => r.data?.data || []),
  /** Staff only: round-trip SGHAs plus ones the client submitted directly. */
  listAll: () =>
    api.get("/api/sgha-workflow/list", { params: { scope: "all" } }).then((r) => r.data?.data || []),
  get: (id) => api.get(`/api/sgha-workflow/${id}`).then((r) => r.data?.data),
  send: (body) => api.post("/api/sgha-workflow/send", body).then((r) => r.data),
  saveDraft: (body) => api.post("/api/sgha-workflow/draft", body).then((r) => r.data),
  discardDraft: (id) => api.delete(`/api/sgha-workflow/${id}`).then((r) => r.data),
  saveProgress: (id, body) =>
    api.post(`/api/sgha-workflow/${id}/progress`, body).then((r) => r.data),
  recall: (id) => api.post(`/api/sgha-workflow/${id}/recall`).then((r) => r.data),
  open: (id) => api.post(`/api/sgha-workflow/${id}/open`).then((r) => r.data),
  submit: (id, body) => api.post(`/api/sgha-workflow/${id}/submit`, body).then((r) => r.data),
  accept: (id, body = {}) => api.post(`/api/sgha-workflow/${id}/accept`, body).then((r) => r.data),
  returnToClient: (id, note) =>
    api.post(`/api/sgha-workflow/${id}/return`, { note }).then((r) => r.data),
  addClause: (id, body) =>
    api.post(`/api/sgha-workflow/${id}/custom-clauses`, body).then((r) => r.data),
  updateClause: (id, clauseId, body) =>
    api
      .patch(`/api/sgha-workflow/${id}/custom-clauses/${clauseId}`, body)
      .then((r) => r.data),
  deleteClause: (id, clauseId, body = {}) =>
    api
      .delete(`/api/sgha-workflow/${id}/custom-clauses/${clauseId}`, {
        data: body,
      })
      .then((r) => r.data),
};

/** Lifecycle, dates, pricing and edit history shared by both SGHA flows. */
export const agreementTermsApi = {
  pricing: (id) =>
    api
      .get(`/api/client/annex-a-submissions/${id}/variables/template`)
      .then((r) => ({
        values: r.data?.data?.variables || {},
        fields: r.data?.data?.templateVariables || [],
      })),
  savePricing: (id, variables) =>
    api.put(`/api/client/annex-a-submissions/${id}/variables`, { variables }).then((r) => r.data),
  setStatus: (id, body) =>
    api.put(`/api/client/annex-a-submissions/${id}/status`, body).then((r) => r.data),
  editHistory: (id) =>
    api.get(`/api/client/annex-a-submissions/${id}/history`).then((r) => r.data?.data || []),
};

/* --------------------------- Session --------------------------- */

const SESSION_KEY = "sgha_workflow_session";

/**
 * Marks the agreement wizard as part of the round trip.
 * { mode: "admin" | "review", client: { client_registration_id, name, ... },
 *   submissionsByAirport: { [airportId]: submissionId },
 *   baselineByAirport: { [airportId]: { checkbox_selections, aircraft_ids, aircraft_options } } }
 */
export function getWorkflowSession() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

export function setWorkflowSession(session) {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function clearWorkflowSession() {
  sessionStorage.removeItem(SESSION_KEY);
}

/** Session for the current page, if the role matches it (an employee never sees a client review). */
export function activeWorkflowSession(role) {
  const session = getWorkflowSession();
  if (!session) return null;
  const isClient = role === "Client";
  if (session.mode === "review" && isClient) return session;
  if (session.mode === "admin" && !isClient) return session;
  return null;
}

/* ---------------------------- Diffs ---------------------------- */

/** Clause keys ("1.1.3") selected in a nested checkbox_selections payload. */
export function selectionKeySet(nested) {
  const keys = new Set();
  if (!nested || typeof nested !== "object") return keys;
  Object.keys(nested).forEach((topKey) => {
    if (topKey === "serviceTypes" || topKey.startsWith("_")) return;
    const top = nested[topKey];
    if (!top || typeof top !== "object") return;
    Object.values(top).forEach((section) => {
      if (!section || typeof section !== "object") return;
      Object.keys(section).forEach((clauseKey) => {
        if (section[clauseKey] === true) keys.add(clauseKey);
      });
    });
  });
  return keys;
}

const clauseOrder = (a, b) => {
  const pa = String(a).split(".");
  const pb = String(b).split(".");
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    if (pa[i] === undefined) return -1;
    if (pb[i] === undefined) return 1;
    const na = parseInt(pa[i], 10);
    const nb = parseInt(pb[i], 10);
    if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
    if (pa[i] !== pb[i]) return pa[i].localeCompare(pb[i]);
  }
  return 0;
};

export function diffKeys(baseline, current) {
  const base = baseline instanceof Set ? baseline : new Set(baseline || []);
  const now = current instanceof Set ? current : new Set(current || []);
  return {
    added: [...now].filter((k) => !base.has(k)).sort(clauseOrder),
    removed: [...base].filter((k) => !now.has(k)).sort(clauseOrder),
  };
}

export function changeCount(diff) {
  if (!diff) return 0;
  return (diff.added?.length || 0) + (diff.removed?.length || 0);
}

/** Clause key -> plain text for every Annex A list item in the template. */
export function annexAClauseTexts(templateContent) {
  const texts = {};
  forEachAnnexAEditor(templateContent, ({ html, sectionKey }) => {
    const root = document.createElement("div");
    root.innerHTML = html;
    const { flat } = walkAgreementListTree(root, { cleanText: true });
    flat.forEach((node) => {
      const key = annexAClauseKey(sectionKey, node.index);
      if (key) texts[key] = String(node.text || "").replace(/\s+/g, " ").trim();
    });
  });
  return texts;
}

export function aircraftIdsFromOptions(options) {
  let list = options;
  if (typeof list === "string") {
    try {
      list = JSON.parse(list);
    } catch (e) {
      return [];
    }
  }
  if (!list) return [];
  return (Array.isArray(list) ? list : [list])
    .map((item, i) => String(item?.selected_aircraft_id ?? aircraftOptionRowId(item, i)))
    .filter(Boolean);
}

export function aircraftLabel(item) {
  if (!item) return "Aircraft";
  const name = item.Aircraft_name || item.Category_name || item.custom_aircraft_text || "Aircraft";
  const extra = [item.Aircraft_model, item.Flight_type].filter(Boolean).join(" · ");
  return extra ? `${name} (${extra})` : name;
}

/** Changes the client made, with text, as stored on the submission for IndoThai to review. */
export function describeChanges({ baseline, checkboxSelections, aircraftOptions, clauseTexts = {} }) {
  const annexA = diffKeys(
    selectionKeySet(baseline?.checkbox_selections),
    selectionKeySet(checkboxSelections),
  );
  const baseAircraft = baseline?.aircraft_options || [];
  const annexB = diffKeys(aircraftIdsFromOptions(baseAircraft), aircraftIdsFromOptions(aircraftOptions));
  const aircraftById = new Map();
  [...baseAircraft, ...(aircraftOptions || [])].forEach((item, i) => {
    aircraftById.set(String(item?.selected_aircraft_id ?? aircraftOptionRowId(item, i)), item);
  });
  const clause = (key) => ({ key, text: clauseTexts[key] || "" });
  const aircraft = (id) => ({ id, label: aircraftLabel(aircraftById.get(id)) });
  return {
    annexA: { added: annexA.added.map(clause), removed: annexA.removed.map(clause) },
    annexB: { added: annexB.added.map(aircraft), removed: annexB.removed.map(aircraft) },
  };
}

/* ----------------------- Load into the wizard ----------------------- */

/**
 * Refresh custom clauses on an existing client review draft using what is on
 * the server now (IndoThai may add/delete clauses or decide proposals after
 * sending). Local unsaved proposals and a pending local withdrawal are kept.
 */
export async function refreshWorkflowClausesIntoDraft(session) {
  const entries = Object.entries(session?.submissionsByAirport || {});
  if (!entries.length) return;
  const lists = await Promise.all(
    entries.map(([, id]) =>
      api
        .get(`/api/client/annex-a-submissions/${id}/custom-clauses`)
        .then((res) => res.data?.data || []),
    ),
  );
  const draft = loadClientDraft();
  if (!draft) return;
  const map = getCustomClausesByAirport(draft);

  entries.forEach(([airportId], index) => {
    const local = Array.isArray(map[airportId]) ? map[airportId] : [];
    const serverRows = (lists[index] || []).filter(
      (row) => row && row.status !== "withdrawn",
    );
    const localClient = local.filter(
      (c) => c && c.source !== CLAUSE_SOURCES.indothai,
    );
    const localByClauseId = new Map(
      localClient
        .filter((c) => c.clauseId != null)
        .map((c) => [Number(c.clauseId), c]),
    );
    const mergedClient = [];

    serverRows.forEach((row) => {
      if (row.source === CLAUSE_SOURCES.indothai) return;
      const id = Number(row.clause_id);
      const localClause = localByClauseId.get(id);
      if (localClause && row.status === "pending") {
        mergedClient.push({
          ...localClause,
          adminTitle: row.admin_title || localClause.adminTitle || null,
          adminBody: row.admin_body || localClause.adminBody || null,
          finalNumber: row.final_number || localClause.finalNumber || "",
          declineReason: row.decline_reason || null,
        });
      } else {
        const mapped = clauseFromServer(row);
        if (mapped) mergedClient.push(mapped);
      }
    });

    localClient.forEach((localClause) => {
      // Server-backed rows are already merged (or deleted) above.
      if (localClause.clauseId != null) return;
      if (localClause.status !== "withdrawn") mergedClient.push(localClause);
    });

    const serverIndoThai = serverRows
      .filter((row) => row.source === CLAUSE_SOURCES.indothai)
      .map(clauseFromServer)
      .filter(Boolean);

    map[airportId] = [...mergedClient, ...serverIndoThai];
  });

  saveClientDraft({ customClausesByAirport: map });
}

/**
 * Clear the client's local "submitted" flag for airports that IndoThai has
 * made reviewable again (Returned/Reviewing), so a returned SGHA can be
 * edited and resubmitted from the same browser session.
 */
export function reopenWorkflowReviewInDraft(session, submissionIds = []) {
  const draft = loadClientDraft();
  if (!draft) return;
  const reopen = new Set(
    (Array.isArray(submissionIds) ? submissionIds : [])
      .map((id) => Number(id))
      .filter((id) => Number.isFinite(id)),
  );
  if (!reopen.size) return;
  const progress =
    draft.agreementProgress && typeof draft.agreementProgress === "object"
      ? { ...draft.agreementProgress }
      : {};
  let changed = false;
  Object.entries(session?.submissionsByAirport || {}).forEach(
    ([airportId, submissionId]) => {
      if (!reopen.has(Number(submissionId))) return;
      const row = progress[airportId];
      if (row?.submitted) {
        progress[airportId] = { ...row, submitted: false };
        changed = true;
      }
    },
  );
  if (changed) saveClientDraft({ agreementProgress: progress });
}

/**
 * Load round-trip submissions (one per airport) into the agreement wizard's local
 * state, and remember the admin's baseline for highlighting changes.
 * Returns the navigation state for the Agreement page.
 */
export async function loadWorkflowIntoWizard(submissionIds, { mode, client = null }) {
  const [records, clauseLists] = await Promise.all([
    Promise.all(submissionIds.map((id) => workflowApi.get(id))),
    Promise.all(
      submissionIds.map((id) =>
        api
          .get(`/api/client/annex-a-submissions/${id}/custom-clauses`)
          .then((res) => res.data?.data || []),
      ),
    ),
  ]);
  clearClientDraft({ clearAnnexA: true });

  const selectedCities = [];
  const formData = {};
  const annexBByAirport = {};
  const customClausesByAirport = {};
  const submissionsByAirport = {};
  const baselineByAirport = {};
  let templateYear = null;
  let templateName = null;

  // A client's autosaved review takes over from the proposal it is reviewing.
  const selectionsOf = (record) =>
    (mode === "review" && record.workflow?.client_progress?.checkbox_selections) ||
    record.checkbox_selections;

  records.forEach((record, index) => {
    const progress = mode === "review" ? record.workflow?.client_progress : null;
    const variables = progress?.aircraft_options
      ? { ...(record.variables || {}), aircraft_options: progress.aircraft_options }
      : record.variables || {};
    let wizard = formDetailsToWizardDraft(record.form_details, record.agreement_year);
    wizard = mergeAircraftVariableIntoDraft(wizard, variables);
    const airport = wizard.selectedCities[0];
    const airportId = airport.airport_id;
    selectedCities.push(airport);
    formData[airportId] = wizard.formData[airportId];
    templateYear = templateYear ?? wizard.templateYear;
    templateName = templateName ?? wizard.templateName;

    persistAnnexAAirportState(
      airportId,
      nestedCheckboxSelectionsToAnnexAState(selectionsOf(record)),
    );
    const aircraftIds = aircraftIdsFromOptions(variables.aircraft_options);
    const other = formData[airportId];
    annexBByAirport[String(airportId)] = {
      selectedAircraftIds: aircraftIds,
      selectedAdditionalChargeIds: Array.isArray(other.selected_additional_charge_ids)
        ? other.selected_additional_charge_ids.map(String)
        : [],
      otherAircraft: {
        name: other.custom_aircraft_text || "",
        region: other.custom_aircraft_region || "",
        mtow: other.custom_aircraft_mtow || "",
        limit: other.custom_aircraft_limit || "",
      },
    };
    submissionsByAirport[String(airportId)] = record.submission_id;
    customClausesByAirport[String(airportId)] = (clauseLists[index] || [])
      .filter((row) => row && row.status !== "withdrawn")
      .map(clauseFromServer)
      .filter(Boolean);
    // A never-sent admin draft has nothing to compare against.
    if (mode !== "review" && !record.workflow?.sent_at) return;
    const baseline = record.workflow?.baseline || {};
    baselineByAirport[String(airportId)] = {
      checkbox_selections: baseline.checkbox_selections || record.checkbox_selections,
      aircraft_options: baseline.aircraft_options || [],
      aircraft_ids: aircraftIdsFromOptions(baseline.aircraft_options),
    };
  });

  const firstId = selectedCities[0]?.airport_id;
  const saved =
    (mode === "review"
      ? records[0]?.workflow?.client_progress?.position
      : records[0]?.workflow?.position) || null;
  const savedAirportId = selectedCities.some(
    (c) => String(c.airport_id) === String(saved?.activeAirportId),
  )
    ? saved.activeAirportId
    : firstId;
  // Clients start their review on Annex A (the data they are reviewing).
  const agreementIndex = Number.isInteger(saved?.agreementIndex)
    ? saved.agreementIndex
    : mode === "review" ? 1 : 0;

  if (savedAirportId != null) {
    const record = records[selectedCities.findIndex((c) => String(c.airport_id) === String(savedAirportId))];
    persistAnnexAAirportState(
      savedAirportId,
      nestedCheckboxSelectionsToAnnexAState(selectionsOf(record || records[0])),
    );
  }

  // Recalled SGHAs were already completed and sent, so keep all three docs unlocked
  // for editing instead of forcing the admin to click through every section again.
  // The section cursors must be fully unlocked too, or the pagers stay pinned at
  // the Parties intro ("Continue to Article 1") and the doc gates block navigation.
  // Only maxUnlocked is raised; pageIndex is kept so the draft reopens where the
  // admin left it (the pager clamps it once the template loads).
  const agreementProgress =
    saved?.agreementProgress && typeof saved.agreementProgress === "object"
      ? { ...saved.agreementProgress }
      : {};
  if (mode !== "review") {
    records.forEach((record, index) => {
      if (!record.workflow?.sent_at) return;
      const key = String(selectedCities[index]?.airport_id ?? "");
      if (!key) return;
      const prev = agreementProgress[key] || {};
      const prevCursors =
        prev.sectionCursor && typeof prev.sectionCursor === "object"
          ? prev.sectionCursor
          : {};
      const seed = (docKey) => ({
        ...(prevCursors[docKey] || {}),
        maxUnlocked: Number.MAX_SAFE_INTEGER,
        totalPages: Math.max(
          Number(prevCursors[docKey]?.totalPages) || 0,
          Number.MAX_SAFE_INTEGER,
        ),
      });
      agreementProgress[key] = {
        ...prev,
        main: true,
        annexA: true,
        annexB: true,
        ready: true,
        sectionCursor: {
          ...prevCursors,
          main: seed("main"),
          annexA: seed("annexA"),
          annexB: seed("annexB"),
        },
      };
    });
  }

  saveClientDraft({
    selectedCities,
    formData,
    templateYear,
    templateName,
    wizardStep: 2,
    stage: "agreement",
    agreementIndex,
    activeAirportId: savedAirportId,
    agreementProgress,
    annexBByAirport,
    customClausesByAirport,
    editingSubmissionId: null,
  });

  setWorkflowSession({
    mode,
    client,
    submissionsByAirport,
    baselineByAirport,
    batchId: records[0]?.workflow?.batch_id || null,
    reviewBy: records[0]?.workflow?.review_by || null,
    note: records[0]?.workflow?.note || null,
    returnNote: records[0]?.workflow?.return_note || null,
  });

  return {
    selectedCities,
    formData,
    templateYear,
    templateName,
    agreementIndex,
    activeAirportId: savedAirportId,
  };
}
