import {
  getAirportAgreementProgress,
  upsertAirportAgreementProgress,
} from "./clientWorkspace";

export const SECTION_DOC_KEYS = {
  main: "main",
  annexA: "annexA",
  annexB: "annexB",
};

export function emptySectionCursor() {
  return {
    pageIndex: 0,
    maxUnlocked: 0,
    sectionKey: null,
    totalPages: 0,
  };
}

export function getDocSectionCursor(
  airportId,
  docKey,
  draft,
) {
  const progress = getAirportAgreementProgress(airportId, draft);
  const cursors =
    progress.sectionCursor && typeof progress.sectionCursor === "object"
      ? progress.sectionCursor
      : {};
  const raw = cursors[docKey];
  return { ...emptySectionCursor(), ...(raw && typeof raw === "object" ? raw : {}) };
}

export function upsertDocSectionCursor(airportId, docKey, patch = {}) {
  if (airportId == null || !docKey) return null;
  const prevProgress = getAirportAgreementProgress(airportId);
  const cursors = {
    ...(prevProgress.sectionCursor && typeof prevProgress.sectionCursor === "object"
      ? prevProgress.sectionCursor
      : {}),
  };
  const prev = { ...emptySectionCursor(), ...(cursors[docKey] || {}) };
  const next = { ...prev, ...patch };
  const pageIndex = Math.max(0, Number(next.pageIndex) || 0);
  const maxUnlocked = Math.max(
    pageIndex,
    Number(next.maxUnlocked) || 0,
    Number(prev.maxUnlocked) || 0,
  );
  cursors[docKey] = {
    ...next,
    pageIndex,
    maxUnlocked,
    totalPages: Math.max(0, Number(next.totalPages) || 0),
    sectionKey: next.sectionKey ?? null,
  };
  return upsertAirportAgreementProgress(airportId, { sectionCursor: cursors });
}

/** True when every page for this doc was unlocked (visited via Next). */
export function hasVisitedAllDocSections(airportId, docKey, draft) {
  const cursor = getDocSectionCursor(airportId, docKey, draft);
  const total = Number(cursor.totalPages) || 0;
  // Template not loaded yet — don't block doc nav.
  if (total <= 0) return true;
  return (Number(cursor.maxUnlocked) || 0) >= total - 1;
}

export function clampPageIndex(index, totalPages) {
  if (!totalPages || totalPages <= 0) return 0;
  return Math.max(0, Math.min(Number(index) || 0, totalPages - 1));
}
