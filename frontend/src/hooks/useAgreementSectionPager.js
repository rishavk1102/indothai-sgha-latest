import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  clampPageIndex,
  getDocSectionCursor,
  upsertDocSectionCursor,
} from "../utils/agreementSectionProgress";

/**
 * Locked sequential pager cursor, persisted per airport + doc in draft progress.
 * @param {{ airportId: any, docKey: string, pages: Array<{ key: string, label: string }> }} opts
 */
export default function useAgreementSectionPager({
  airportId,
  docKey,
  pages = [],
  onCursorChange = null,
}) {
  const totalPages = pages.length;
  const [pageIndex, setPageIndex] = useState(0);
  const [maxUnlocked, setMaxUnlocked] = useState(0);
  const hydratedKeyRef = useRef("");
  const onCursorChangeRef = useRef(onCursorChange);
  onCursorChangeRef.current = onCursorChange;

  const notify = useCallback((idx, unlocked, total) => {
    if (typeof onCursorChangeRef.current !== "function") return;
    onCursorChangeRef.current({
      pageIndex: idx,
      maxUnlocked: unlocked,
      totalPages: total,
      hasVisitedAll: total <= 0 || unlocked >= Math.max(0, total - 1),
    });
  }, []);

  useEffect(() => {
    if (airportId == null || !docKey || totalPages <= 0) return;
    const hydrateKey = `${airportId}:${docKey}:${totalPages}`;
    if (hydratedKeyRef.current === hydrateKey) return;
    hydratedKeyRef.current = hydrateKey;

    const cursor = getDocSectionCursor(airportId, docKey);
    const idx = clampPageIndex(cursor.pageIndex, totalPages);
    const unlocked = clampPageIndex(
      Math.max(cursor.maxUnlocked ?? 0, idx),
      totalPages,
    );
    setPageIndex(idx);
    setMaxUnlocked(unlocked);
    upsertDocSectionCursor(airportId, docKey, {
      pageIndex: idx,
      maxUnlocked: unlocked,
      sectionKey: pages[idx]?.key ?? null,
      totalPages,
    });
    notify(idx, unlocked, totalPages);
    // Intentionally keyed by totalPages / airport / doc, not pages identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [airportId, docKey, totalPages, notify]);

  const persist = useCallback(
    (nextIndex, nextUnlocked) => {
      if (airportId == null || !docKey) return;
      const idx = clampPageIndex(nextIndex, totalPages);
      const unlocked = clampPageIndex(
        Math.max(nextUnlocked, idx),
        totalPages,
      );
      upsertDocSectionCursor(airportId, docKey, {
        pageIndex: idx,
        maxUnlocked: unlocked,
        sectionKey: pages[idx]?.key ?? null,
        totalPages,
      });
      notify(idx, unlocked, totalPages);
    },
    [airportId, docKey, pages, totalPages, notify],
  );

  const goTo = useCallback(
    (index) => {
      if (index < 0 || index > maxUnlocked) return false;
      const idx = clampPageIndex(index, totalPages);
      setPageIndex(idx);
      persist(idx, maxUnlocked);
      return true;
    },
    [maxUnlocked, persist, totalPages],
  );

  const next = useCallback(() => {
    if (totalPages <= 0 || pageIndex >= totalPages - 1) return false;
    const idx = pageIndex + 1;
    const unlocked = Math.max(maxUnlocked, idx);
    setPageIndex(idx);
    setMaxUnlocked(unlocked);
    persist(idx, unlocked);
    return true;
  }, [maxUnlocked, pageIndex, persist, totalPages]);

  const prev = useCallback(() => {
    if (pageIndex <= 0) return false;
    const idx = pageIndex - 1;
    setPageIndex(idx);
    persist(idx, maxUnlocked);
    return true;
  }, [maxUnlocked, pageIndex, persist]);

  /** Mark current page visited (unlocks next) without moving — used on mount of last page. */
  const markCurrentVisited = useCallback(() => {
    const unlocked = Math.max(maxUnlocked, pageIndex);
    if (unlocked === maxUnlocked) return;
    setMaxUnlocked(unlocked);
    persist(pageIndex, unlocked);
  }, [maxUnlocked, pageIndex, persist]);

  const hasVisitedAll =
    totalPages <= 0 || maxUnlocked >= Math.max(0, totalPages - 1);

  const currentPage = pages[pageIndex] || null;

  return useMemo(
    () => ({
      pageIndex,
      maxUnlocked,
      totalPages,
      currentPage,
      goTo,
      next,
      prev,
      markCurrentVisited,
      hasVisitedAll,
    }),
    [
      pageIndex,
      maxUnlocked,
      totalPages,
      currentPage,
      goTo,
      next,
      prev,
      markCurrentVisited,
      hasVisitedAll,
    ],
  );
}
