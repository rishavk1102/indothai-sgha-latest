import {
  loadClientDraft,
  saveClientDraft,
} from "./clientWorkspace";

export const CLAUSE_PARTS = {
  main: "Main",
  annexA: "AnnexA",
  annexB: "AnnexB",
};

export function emptyClause({
  part,
  anchorSectionKey = null,
  title = "",
  body = "",
  clientTempCode = "C1",
} = {}) {
  return {
    localId: `c_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    part: part || CLAUSE_PARTS.main,
    anchorSectionKey,
    title,
    body,
    clientTempCode,
    status: "pending",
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

export function setAirportCustomClauses(airportId, clauses = []) {
  if (airportId == null) return loadClientDraft();
  const key = String(airportId);
  const map = getCustomClausesByAirport();
  return saveClientDraft({
    customClausesByAirport: {
      ...map,
      [key]: Array.isArray(clauses) ? clauses : [],
    },
  });
}

export function listActiveAirportClauses(airportId, draft = loadClientDraft()) {
  return getAirportCustomClauses(airportId, draft).filter(
    (c) => c && c.status !== "withdrawn",
  );
}

export function nextTempCode(airportId, draft = loadClientDraft()) {
  const existing = getAirportCustomClauses(airportId, draft);
  let max = 0;
  existing.forEach((c) => {
    const m = String(c.clientTempCode || "").match(/^C(\d+)$/i);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  });
  return `C${max + 1}`;
}

export function addAirportCustomClause(airportId, partial = {}) {
  const list = getAirportCustomClauses(airportId);
  const clause = emptyClause({
    ...partial,
    clientTempCode: partial.clientTempCode || nextTempCode(airportId),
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

/** Payload shape for POST attach API (excludes withdrawn). */
export function clausesForSubmit(airportId, draft = loadClientDraft()) {
  return listActiveAirportClauses(airportId, draft)
    .filter((c) => c.status === "pending")
    .map((c) => ({
      part: c.part,
      anchorSectionKey: c.anchorSectionKey,
      title: c.title,
      body: c.body,
      clientTempCode: c.clientTempCode,
      status: c.status,
    }));
}
