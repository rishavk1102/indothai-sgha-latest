import { useEffect, useRef, useState } from "react";
import { upsertSghaDraft } from "../api/sghaDrafts";
import {
  buildServerDraftPayload,
  getServerDraftId,
  loadClientDraft,
  saveClientDraft,
} from "../utils/clientWorkspace";

/**
 * Debounced server draft upsert. Keeps sessionStorage as the hot cache.
 */
export default function useSghaDraftAutosave({
  enabled = true,
  deps = [],
  partial = {},
  delayMs = 800,
} = {}) {
  const [status, setStatus] = useState("idle"); // idle | saving | saved | error
  const [lastSavedAt, setLastSavedAt] = useState(null);
  const timerRef = useRef(null);
  const savingRef = useRef(false);

  const flush = async (overridePartial = {}) => {
    if (!enabled) return null;
    // After submit/clear, do not recreate a draft from a stale timer.
    const live = loadClientDraft();
    if (!live || !Array.isArray(live.selectedCities) || live.selectedCities.length === 0) {
      setStatus("idle");
      return null;
    }
    savingRef.current = true;
    setStatus("saving");
    try {
      const payload = buildServerDraftPayload({ ...partial, ...overridePartial });
      if (
        !Array.isArray(payload.selectedCities) ||
        payload.selectedCities.length === 0
      ) {
        setStatus("idle");
        return null;
      }
      const draftId = getServerDraftId(loadClientDraft());
      const saved = await upsertSghaDraft({
        draftId,
        payload,
        current_step: payload.stage || "wizard-airport",
        wizard_step: payload.wizardStep || 1,
      });
      if (saved?.draft_id && loadClientDraft()?.selectedCities?.length) {
        saveClientDraft({
          ...payload,
          serverDraftId: saved.draft_id,
        });
      }
      setLastSavedAt(new Date().toISOString());
      setStatus("saved");
      return saved;
    } catch (e) {
      console.warn("[SGHA draft autosave]", e?.response?.data?.message || e);
      setStatus("error");
      return null;
    } finally {
      savingRef.current = false;
    }
  };

  useEffect(() => {
    if (!enabled) return undefined;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      flush();
    }, delayMs);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return {
    status,
    lastSavedAt,
    flush,
    isSaving: status === "saving" || savingRef.current,
  };
}
