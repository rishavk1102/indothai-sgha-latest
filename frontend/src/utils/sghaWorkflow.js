import api from "../api/axios";
import {
  annexAClauseKey,
  forEachAnnexAEditor,
} from "./annexASelection";
import { walkAgreementListTree } from "./nestedListHtml";
import {
  aircraftOptionRowId,
  clearClientDraft,
  persistAnnexAAirportState,
  saveClientDraft,
} from "./clientWorkspace";
import {
  formDetailsToWizardDraft,
  mergeAircraftVariableIntoDraft,
  nestedCheckboxSelectionsToAnnexAState,
} from "./submissionDraftHydrate";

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

/* ----------------------------- API ----------------------------- */

export const workflowApi = {
  clients: () => api.get("/api/sgha-workflow/clients").then((r) => r.data?.data || []),
  list: () => api.get("/api/sgha-workflow/list").then((r) => r.data?.data || []),
  get: (id) => api.get(`/api/sgha-workflow/${id}`).then((r) => r.data?.data),
  send: (body) => api.post("/api/sgha-workflow/send", body).then((r) => r.data),
  saveDraft: (body) => api.post("/api/sgha-workflow/draft", body).then((r) => r.data),
  discardDraft: (id) => api.delete(`/api/sgha-workflow/${id}`).then((r) => r.data),
  saveProgress: (id, body) =>
    api.post(`/api/sgha-workflow/${id}/progress`, body).then((r) => r.data),
  recall: (id) => api.post(`/api/sgha-workflow/${id}/recall`).then((r) => r.data),
  open: (id) => api.post(`/api/sgha-workflow/${id}/open`).then((r) => r.data),
  submit: (id, body) => api.post(`/api/sgha-workflow/${id}/submit`, body).then((r) => r.data),
  accept: (id) => api.post(`/api/sgha-workflow/${id}/accept`).then((r) => r.data),
  returnToClient: (id, note) =>
    api.post(`/api/sgha-workflow/${id}/return`, { note }).then((r) => r.data),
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
 * Load round-trip submissions (one per airport) into the agreement wizard's local
 * state, and remember the admin's baseline for highlighting changes.
 * Returns the navigation state for the Agreement page.
 */
export async function loadWorkflowIntoWizard(submissionIds, { mode, client = null }) {
  const records = await Promise.all(submissionIds.map((id) => workflowApi.get(id)));
  clearClientDraft({ clearAnnexA: true });

  const selectedCities = [];
  const formData = {};
  const annexBByAirport = {};
  const submissionsByAirport = {};
  const baselineByAirport = {};
  let templateYear = null;
  let templateName = null;

  // A client's autosaved review takes over from the proposal it is reviewing.
  const selectionsOf = (record) =>
    (mode === "review" && record.workflow?.client_progress?.checkbox_selections) ||
    record.checkbox_selections;

  records.forEach((record) => {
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
      selectedAdditionalChargeIds: [],
      otherAircraft: {
        name: other.custom_aircraft_text || "",
        region: other.custom_aircraft_region || "",
        mtow: other.custom_aircraft_mtow || "",
        limit: other.custom_aircraft_limit || "",
      },
    };
    submissionsByAirport[String(airportId)] = record.submission_id;
    const baseline = record.workflow?.baseline || {};
    baselineByAirport[String(airportId)] = {
      checkbox_selections: baseline.checkbox_selections || record.checkbox_selections,
      aircraft_options: baseline.aircraft_options || [],
      aircraft_ids: aircraftIdsFromOptions(baseline.aircraft_options),
    };
  });

  const firstId = selectedCities[0]?.airport_id;
  if (firstId != null) {
    persistAnnexAAirportState(
      firstId,
      nestedCheckboxSelectionsToAnnexAState(selectionsOf(records[0])),
    );
  }

  saveClientDraft({
    selectedCities,
    formData,
    templateYear,
    templateName,
    wizardStep: 2,
    stage: "agreement",
    // Clients start their review on Annex A (the data they are reviewing).
    agreementIndex: mode === "review" ? 1 : 0,
    activeAirportId: firstId,
    annexBByAirport,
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

  return { selectedCities, formData, templateYear, templateName };
}
