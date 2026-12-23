import {
  loadClientDraft,
  saveClientDraft,
} from "./clientWorkspace";

export const CLAUSE_PARTS = {
  main: "Main",
  annexA: "AnnexA",
  annexB: "AnnexB",
};

export const CLAUSE_SOURCES = {
  client: "client",
  indothai: "indothai",
};

export function effectiveClauseTitle(clause) {
  return clause?.adminTitle || clause?.title || "";
}

export function effectiveClauseBody(clause) {
  return clause?.adminBody || clause?.body || "";
}

export function clauseNumberLabel(clause) {
  if (clause?.finalNumber) return clause.finalNumber;
  if (clause?.final_number) return clause.final_number;
  return clause?.clientTempCode || "";
}

export function emptyClause({
  part,
  anchorSectionKey = null,
  title = "",
  body = "",
  clientTempCode = "C1",
  source = CLAUSE_SOURCES.client,
  status = "pending",
  finalNumber = "",
  adminTitle = null,
  adminBody = null,
  clauseId = null,
  declineReason = null,
} = {}) {
  return {
    localId: `c_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    clauseId,
    part: part || CLAUSE_PARTS.main,
    anchorSectionKey,
    title,
    body,
    adminTitle,
    adminBody,
    finalNumber,
    clientTempCode,
    status,
    source: source === CLAUSE_SOURCES.indothai ? CLAUSE_SOURCES.indothai : CLAUSE_SOURCES.client,
    declineReason,
  };
}

/** Convert a backend SubmissionCustomClause row into the local wizard shape. */
export function clauseFromServer(row) {
  if (!row) return null;
  return {
    localId: row.clause_id != null ? `srv_${row.clause_id}` : `srv_${Date.now()}`,
    clauseId: row.clause_id ?? null,
    part: row.part || CLAUSE_PARTS.main,
    anchorSectionKey: row.anchor_section_key || null,
    title: row.title || "",
    body: row.body || "",
    adminTitle: row.admin_title || null,
    adminBody: row.admin_body || null,
    finalNumber: row.final_number || "",
    clientTempCode: row.client_temp_code || "C1",
    status: row.status || "pending",
    source:
      row.source === CLAUSE_SOURCES.indothai
        ? CLAUSE_SOURCES.indothai
        : CLAUSE_SOURCES.client,
    declineReason: row.decline_reason || null,
  };
}

export function getCustomClausesByAirport(draft = loadClientDraft()) {
  const raw = draft?.customClausesByAirport;
  return raw && typeof raw === "object" ? { ...raw } : {};
}

export function getAirportCustomClauses(airportId, draft = loadClientDraft()) {
  if (airportId == null) return [];
  const key = String(airportId);
  const map = getCustomClausesByAirport(draft);
  return Array.isArray(map[key]) ? [...map[key]] : [];
}

export const CUSTOM_CLAUSES_CHANGED_EVENT = "sgha:custom-clauses-changed";

export function setAirportCustomClauses(airportId, clauses = []) {
  if (airportId == null) return loadClientDraft();
  const key = String(airportId);
  const map = getCustomClausesByAirport();
  const next = saveClientDraft({
    customClausesByAirport: {
      ...map,
      [key]: Array.isArray(clauses) ? clauses : [],
    },
  });
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(CUSTOM_CLAUSES_CHANGED_EVENT, { detail: { airportId: key } }),
    );
  }
  return next;
}

/** Count active and removed (server-backed withdrawn) custom clauses per section key. */
export function countCustomClausesBySection(airportId, part, draft = loadClientDraft()) {
  const counts = new Map();
  if (airportId == null) return counts;
  const partNorm = String(part || "").toLowerCase();
  getAirportCustomClauses(airportId, draft).forEach((c) => {
    if (!c) return;
    if (partNorm && String(c.part || "").toLowerCase() !== partNorm) return;
    const key = c.anchorSectionKey == null ? "" : String(c.anchorSectionKey).trim();
    if (!key) return;
    const entry = counts.get(key) || { active: 0, removed: 0 };
    if (c.status === "withdrawn") {
      if (c.clauseId) entry.removed += 1;
    } else {
      entry.active += 1;
    }
    if (entry.active || entry.removed) counts.set(key, entry);
  });
  return counts;
}

export function listActiveAirportClauses(airportId, draft = loadClientDraft()) {
  return getAirportCustomClauses(airportId, draft).filter(
    (c) => c && c.status !== "withdrawn",
  );
}

/** Approved clauses authored by IndoThai while preparing/sending the SGHA. */
export function listIndoThaiClauses(airportId, draft = loadClientDraft()) {
  return listActiveAirportClauses(airportId, draft).filter(
    (c) => c.source === CLAUSE_SOURCES.indothai && c.status === "approved",
  );
}

/** Client proposals still waiting for IndoThai's decision. */
export function listClientPendingClauses(airportId, draft = loadClientDraft()) {
  return listActiveAirportClauses(airportId, draft).filter(
    (c) => c.source !== CLAUSE_SOURCES.indothai && c.status === "pending",
  );
}

export function nextTempCode(
  airportId,
  draft = loadClientDraft(),
  prefix = "C",
) {
  const existing = getAirportCustomClauses(airportId, draft);
  let max = 0;
  const pattern = new RegExp(`^${prefix}(\\d+)$`, "i");
  existing.forEach((c) => {
    const m = String(c.clientTempCode || "").match(pattern);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  });
  return `${prefix}${max + 1}`;
}

export function addAirportCustomClause(airportId, partial = {}) {
  const list = getAirportCustomClauses(airportId);
  const source =
    partial.source === CLAUSE_SOURCES.indothai
      ? CLAUSE_SOURCES.indothai
      : CLAUSE_SOURCES.client;
  const clause = emptyClause({
    ...partial,
    source,
    status:
      partial.status ||
      (source === CLAUSE_SOURCES.indothai ? "approved" : "pending"),
    clientTempCode:
      partial.clientTempCode ||
      nextTempCode(
        airportId,
        loadClientDraft(),
        source === CLAUSE_SOURCES.indothai ? "IT" : "C",
      ),
  });
  list.push(clause);
  setAirportCustomClauses(airportId, list);
  return clause;
}

export function updateAirportCustomClause(airportId, localId, patch = {}) {
  const list = getAirportCustomClauses(airportId).map((c) =>
    c.localId === localId ? { ...c, ...patch } : c,
  );
  setAirportCustomClauses(airportId, list);
  return list.find((c) => c.localId === localId) || null;
}

export function withdrawAirportCustomClause(airportId, localId) {
  return updateAirportCustomClause(airportId, localId, { status: "withdrawn" });
}

/**
 * Payload shape for the submit attach API: client proposals (never IndoThai's
 * clauses). Server-backed rows include their clause_id so editing or
 * withdrawing an existing proposal updates it instead of duplicating it.
 */
export function clausesForSubmit(airportId, draft = loadClientDraft()) {
  return getAirportCustomClauses(airportId, draft)
    .filter(
      (c) =>
        c &&
        c.source !== CLAUSE_SOURCES.indothai &&
        (c.status === "pending" ||
          (c.status === "withdrawn" && Boolean(c.clauseId))),
    )
    .map((c) => ({
      clause_id: c.clauseId || undefined,
      part: c.part,
      anchorSectionKey: c.anchorSectionKey,
      title: c.title,
      body: c.body,
      clientTempCode: c.clientTempCode,
      status: c.status,
    }));
}

/** Payload shape for admin /draft and /send (IndoThai clauses only). */
export function clausesForAdminWorkflow(airportId, draft = loadClientDraft()) {
  return listActiveAirportClauses(airportId, draft)
    .filter((c) => c.source === CLAUSE_SOURCES.indothai)
    .map((c) => ({
      clause_id: c.clauseId || undefined,
      part: c.part,
      anchor_section_key: c.anchorSectionKey || null,
      title: c.title,
      body: c.body,
      final_number: c.finalNumber || "",
      client_temp_code: c.clientTempCode,
    }));
}
