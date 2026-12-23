import DOMPurify from 'dompurify';
import { AnimatePresence, motion } from "framer-motion";
import { Badge } from 'primereact/badge';
import { Button } from 'primereact/button';
import { Checkbox } from 'primereact/checkbox';
import { Dialog } from 'primereact/dialog';
import { TabPanel, TabView } from 'primereact/tabview';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Col, Row } from "react-bootstrap";
import { useNavigate, useLocation } from "react-router-dom";
import api from '../../api/axios';
import { markSghaDraftSubmitted } from '../../api/sghaDrafts';
import {
  ClientBreadcrumbs,
  ClientFlowStepper,
  CLIENT_HOME,
  CLIENT_ROUTES,
} from '../../components/ClientPageChrome';
import Sgha_annexA from '../../components/Sgha_annexA';
import Sgha_annexB from '../../components/Sgha_annexB';
import Sgha_mainagreemment from '../../components/Sgha_mainagreemment';
import { useAuth } from '../../context/AuthContext';
import useSghaDraftAutosave from '../../hooks/useSghaDraftAutosave';
import {
  activateAnnexAAirportState,
  airportChipLabel,
  clearClientDraft,
  formatDraftRelativeTime,
  getAgreementProgress,
  getAirportAgreementProgress,
  getAnnexBSelections,
  getSelectedAirportLabel,
  getServerDraftId,
  hasClientDraft,
  loadClientDraft,
  persistAnnexAAirportState,
  readAnnexAStates,
  saveClientDraft,
  sliceAnnexAAirportState,
  upsertAirportAgreementProgress,
  upsertAnnexBSelections,
} from '../../utils/clientWorkspace';
import {
  buildAirportSubmissionPayload,
  submitSghaForAirports,
} from '../../utils/sghaAirportSubmit';
import {
  resolveCheckboxServiceFlags,
  walkAgreementListTree,
} from '../../utils/nestedListHtml';
import {
  ANNEX_A_FROM_SUBMISSION_KEY,
  annexAClauseKey,
  buildAnnexASubmissionSelections,
} from '../../utils/annexASelection';
import {
  getDocSectionCursor,
  hasVisitedAllDocSections,
  SECTION_DOC_KEYS,
} from '../../utils/agreementSectionProgress';
import {
  CLAUSE_SOURCES,
  clausesForAdminWorkflow,
  clausesForSubmit,
  getAirportCustomClauses,
  listClientPendingClauses,
  listIndoThaiClauses,
  setAirportCustomClauses,
} from '../../utils/customClauses';
import { readPartyOverrides } from '../../utils/sghaParties';
import { fetchAircraftOptionsWithFallback } from '../../api/clientCatalog';
import {
  activeWorkflowSession,
  annexAClauseTexts,
  changeCount,
  clearWorkflowSession,
  describeChanges,
  diffKeys,
  getWorkflowSession,
  selectionKeySet,
  setWorkflowSession,
  workflowApi,
  WORKFLOW_ROUTES,
} from '../../utils/sghaWorkflow';
import SghaChangeBadge, { SectionChangeSummary } from '../../components/SghaChangeBadge';

const DOC_MAIN = 0;
const DOC_ANNEX_A = 1;
const DOC_ANNEX_B = 2;
const DOC_META = {
  [DOC_MAIN]: { label: "Main Agreement" },
  [DOC_ANNEX_A]: { label: "Annex A" },
  [DOC_ANNEX_B]: { label: "Annex B" },
};

const ProgressDots = ({ progress, hasAnnexA }) => {
  const docs = hasAnnexA
    ? [
        { key: "main", done: !!progress.main },
        { key: "annexA", done: !!progress.annexA },
        { key: "annexB", done: !!progress.annexB },
      ]
    : [
        { key: "main", done: !!progress.main },
        { key: "annexB", done: !!progress.annexB },
      ];
  return (
    <span className="d-inline-flex align-items-center gap-1 ms-1" aria-hidden>
      {docs.map((d) => (
        <span
          key={d.key}
          title={d.key}
          style={{
            width: 8,
            height: 8,
            borderRadius: "50%",
            display: "inline-block",
            background: d.done ? "#198754" : "#ced4da",
          }}
        />
      ))}
    </span>
  );
};

/** Fit the agreement reader to the visible shell so the footer keeps its bottom space. */
function fitAgreementDocumentHeight(el) {
  if (!el) return;
  if (window.innerWidth <= 920) {
    el.style.height = "";
    el.style.maxHeight = "";
    return;
  }
  const main = el.closest("main.app-shell-main") || el.closest("main");
  if (!main) return;
  const mainRect = main.getBoundingClientRect();
  const rect = el.getBoundingClientRect();
  const topInMain = rect.top - mainRect.top + main.scrollTop;
  const padBottom = parseFloat(window.getComputedStyle(main).paddingBottom) || 0;
  const available = Math.floor(main.clientHeight - topInMain - padBottom - 8);
  const next = `${Math.max(360, available)}px`;
  if (el.style.height !== next) el.style.height = next;
  if (el.style.maxHeight !== next) el.style.maxHeight = next;
}

const Agreement = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { userId, username, role } = useAuth();
  // Round trip: "admin" = IndoThai preparing an SGHA to send; "review" = client reviewing it.
  const [flow] = useState(() => activeWorkflowSession(role));
  const flowMode = flow?.mode || null;
  const isAdminFlow = flowMode === "admin";
  const isReviewFlow = flowMode === "review";
  // Admin re-editing an SGHA that was already sent sees changes since that send.
  const showChanges =
    isReviewFlow ||
    (isAdminFlow && Object.keys(flow?.baselineByAirport || {}).length > 0);
  const detailsRoute = isAdminFlow
    ? WORKFLOW_ROUTES.adminNew
    : isReviewFlow
      ? WORKFLOW_ROUTES.clientInbox
      : CLIENT_ROUTES.newSgha;
  const detailsLabel = isAdminFlow
    ? "Agreement details"
    : isReviewFlow
      ? "Submission inbox"
      : "New SGHA";
  const initialDraft = (() => {
    if (location.state?.selectedCities?.length) {
      return {
        selectedCities: location.state.selectedCities,
        formData: location.state.formData || {},
        templateYear: location.state.templateYear,
        templateName: location.state.templateName,
        // A resumed draft returns where it stopped; otherwise clients start on Annex A.
        agreementIndex: Number.isInteger(location.state.agreementIndex)
          ? location.state.agreementIndex
          : isReviewFlow ? DOC_ANNEX_A : DOC_MAIN,
        activeAirportId:
          location.state.activeAirportId ?? location.state.selectedCities[0]?.airport_id,
      };
    }
    return loadClientDraft() || {};
  })();

  const [selectedCities, setSelectedCities] = useState(initialDraft.selectedCities || []);
  const [formData, setFormData] = useState(initialDraft.formData || {});
  const [missingContext] = useState(!hasClientDraft({ selectedCities: initialDraft.selectedCities }));
  const isMultiAirport = selectedCities.length > 1;
  const [activeAirportId, setActiveAirportId] = useState(
    initialDraft.activeAirportId || selectedCities[0]?.airport_id || null,
  );
  const [progressTick, setProgressTick] = useState(0);
  const [showReview, setShowReview] = useState(false);
  const [submittingAirports, setSubmittingAirports] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [submitNotice, setSubmitNotice] = useState("");
  const [annexATemplate, setAnnexATemplate] = useState(null);
  const [sendNote, setSendNote] = useState(flow?.note || "");
  const [reviewBy, setReviewBy] = useState(flow?.reviewBy || "");
  const [summaryView, setSummaryView] = useState("changes");

  // Template year: from navigation state (Add New SGHA) then sessionStorage then default
  const templateYear = (() => {
    const fromState = location.state?.templateYear ?? initialDraft.templateYear;
    if (fromState != null && fromState !== '') {
      const n = typeof fromState === 'number' ? fromState : parseInt(fromState, 10);
      if (!isNaN(n) && n >= 2000 && n <= 2100) return n;
    }
    try {
      const stored = sessionStorage.getItem('sgha_agreement_template_year');
      if (stored != null && stored !== '') {
        const n = parseInt(stored, 10);
        if (!isNaN(n) && n >= 2000 && n <= 2100) return n;
      }
    } catch (e) {
      // ignore
    }
    return 2025;
  })();

  // Template name for named templates (e.g. "Rishav Test 3") — required so Annex B/Main/Annex A load the same template as employee
  const templateName = (() => {
    const fromState = location.state?.templateName ?? initialDraft.templateName;
    if (fromState != null && typeof fromState === 'string') {
      const t = fromState.trim();
      if (t !== '') {
        console.log('[Agreement] templateName from state:', t);
        return t;
      }
    }
    try {
      const stored = sessionStorage.getItem('sgha_agreement_template_name');
      if (stored != null && typeof stored === 'string') {
        const t = stored.trim();
        if (t !== '') {
          console.log('[Agreement] templateName from sessionStorage:', t);
          return t;
        }
      }
    } catch (e) {
      // ignore
    }
    console.log('[Agreement] templateName: (none – using default template for year)');
    return null;
  })();

  console.log('[Agreement] templateYear:', templateYear, '| templateName:', templateName ?? '(null)');

  const activeAirport =
    selectedCities.find((c) => String(c.airport_id) === String(activeAirportId)) ||
    selectedCities[0] ||
    null;
  const scopedCities = useMemo(
    () => (activeAirport ? [activeAirport] : selectedCities),
    [activeAirport, selectedCities],
  );
  const airportLabel =
    getSelectedAirportLabel(scopedCities) ||
    airportChipLabel(activeAirport) ||
    "Selected airport";

  const [visibleRight, setVisibleRight] = useState(false);
    const [showAnnexASummary, setShowAnnexASummary] = useState(false);
    const [pendingIndex, setPendingIndex] = useState(null);
    const [templateData, setTemplateData] = useState(null);
    const [loadingTemplate, setLoadingTemplate] = useState(false);
    const [hasAnnexA, setHasAnnexA] = useState(true);
    const [savingExit, setSavingExit] = useState(false);
    const [sectionGateMessage, setSectionGateMessage] = useState("");

    const [activeIndex, setActiveIndex] = useState(() => {
      if (Number.isInteger(initialDraft.agreementIndex)) {
        return initialDraft.agreementIndex;
      }
      // Clients start their review on Annex A (the data they are reviewing).
      return isReviewFlow ? DOC_ANNEX_A : DOC_MAIN;
    });

    /**
     * Tab / pager order (same for admin and client review):
     * Main Agreement → Annex A → Annex B (Annex A omitted if absent).
     * Clients reviewing an SGHA simply open on Annex A first.
     */
    const docOrder = useMemo(
      () =>
        hasAnnexA
          ? [DOC_MAIN, DOC_ANNEX_A, DOC_ANNEX_B]
          : [DOC_MAIN, DOC_ANNEX_B],
      [hasAnnexA],
    );

    /** Document to open when entering/continuing an airport. */
    const entryDoc = isReviewFlow && hasAnnexA ? DOC_ANNEX_A : DOC_MAIN;

    const agreementSteps = useMemo(
      () =>
        docOrder.map((docIndex) => ({
          label: DOC_META[docIndex].label,
          docIndex,
        })),
      [docOrder],
    );

    const stepperIndex = Math.max(
      0,
      agreementSteps.findIndex((step) => step.docIndex === activeIndex),
    );

    const activeDocPos = docOrder.indexOf(activeIndex);
    const nextDoc =
      activeDocPos >= 0 && activeDocPos < docOrder.length - 1
        ? docOrder[activeDocPos + 1]
        : null;

  const refreshProgress = () => setProgressTick((n) => n + 1);

  // Multi-airport copy tools for Main Agreement, Annex A and Annex B
  const [copyModal, setCopyModal] = useState(null); // { kind: "M"|"A"|"B", mode: "from"|"to", sourceId, targetIds }
  const [resetConfirmKind, setResetConfirmKind] = useState(null); // "M" | "A" | "B" | null
  const [copyUndo, setCopyUndo] = useState(null); // { kind, srcLabel, entries: [{ id, annex, clauses, partyOverride, progress }] }
  const [copyTick, setCopyTick] = useState(0);

  const ANNEX_DOC_KEY = { M: "main", A: "annexA", B: "annexB" };
  const COPY_PART_LABEL = { M: "Main Agreement", A: "Annex A", B: "Annex B" };
  const EMPTY_ANNEX_B = {
    selectedAircraftIds: [],
    selectedAdditionalChargeIds: [],
    otherAircraft: { name: "", region: "", mtow: "", limit: "" },
  };

  /** "Annex A copied from Kolkata (CCU)" notes that still need a review, per airport. */
  const copyReviewNotes = (airportId) => {
    const p = getAirportAgreementProgress(airportId);
    const from =
      p.copiedFrom && typeof p.copiedFrom === "object" ? p.copiedFrom : {};
    return Object.keys(from)
      .filter((kind) => ANNEX_DOC_KEY[kind] && !p[ANNEX_DOC_KEY[kind]])
      .map((kind) => `${COPY_PART_LABEL[kind] || `Annex ${kind}`} copied from ${from[kind]}`);
  };

  /** Main Agreement clauses the current flow owns and overwrites when copying/resetting. */
  const mainCopyReplaces = (clause) => {
    if (!clause || String(clause.part) !== "Main") return false;
    if (isAdminFlow) return clause.source === CLAUSE_SOURCES.indothai;
    return (
      clause.source !== CLAUSE_SOURCES.indothai &&
      clause.status !== "approved" &&
      clause.status !== "declined"
    );
  };

  const uniqueClauseCodes = (existing, prefix, count) => {
    let max = 0;
    const pattern = new RegExp(`^${prefix}(\\d+)$`, "i");
    (existing || []).forEach((clause) => {
      const match = String(clause?.clientTempCode || "").match(pattern);
      if (match) max = Math.max(max, parseInt(match[1], 10));
    });
    return Array.from({ length: count }, () => `${prefix}${(max += 1)}`);
  };

  /**
   * Target Main clauses after copying/resetting: keep other document parts and
   * untouched sources. Client proposals already pending on the server are
   * withdrawn so the next submit removes them there too.
   */
  const buildMainClauseList = (current, sourceClauses = []) => {
    const retained = current.filter((clause) => !mainCopyReplaces(clause));
    const withdrawn = isAdminFlow
      ? []
      : current
          .filter(
            (clause) =>
              mainCopyReplaces(clause) &&
              (clause.status === "pending" || clause.status === "withdrawn") &&
              clause.clauseId != null,
          )
          .map((clause) =>
            clause.status === "withdrawn" ? clause : { ...clause, status: "withdrawn" },
          );
    const base = [...retained, ...withdrawn];
    if (!sourceClauses.length) return base;
    const prefix = isAdminFlow ? "IT" : "C";
    const codes = uniqueClauseCodes(base, prefix, sourceClauses.length);
    const stamp = Date.now();
    const clones = sourceClauses.map((clause, index) => ({
      ...clause,
      localId: `c_${stamp}_${index}_${Math.random().toString(36).slice(2, 6)}`,
      clauseId: null,
      part: "Main",
      clientTempCode: codes[index],
      ...(isAdminFlow
        ? {
            source: CLAUSE_SOURCES.indothai,
            status: "approved",
            declineReason: null,
          }
        : {
            source: CLAUSE_SOURCES.client,
            status: "pending",
            title: clause.title || "",
            body: clause.body || "",
            adminTitle: null,
            adminBody: null,
            finalNumber: "",
            declineReason: null,
          }),
    }));
    return [...base, ...clones];
  };

  const mainClausesForCopy = (airportId) =>
    getAirportCustomClauses(airportId).filter(
      (clause) =>
        clause &&
        clause.status !== "withdrawn" &&
        String(clause.part) === "Main" &&
        (isAdminFlow
          ? clause.source === CLAUSE_SOURCES.indothai
          : clause.source !== CLAUSE_SOURCES.indothai &&
            clause.status !== "declined"),
    );

  const docSectionFinished = (airportId, docKey) => {
    const cursor = getDocSectionCursor(airportId, docKey);
    const total = Number(cursor.totalPages) || 0;
    return total > 0 && (Number(cursor.maxUnlocked) || 0) >= total - 1;
  };

  /**
   * Only filled airports can be copy sources. A document counts as filled when
   * it is completed/reviewed, or (for Main Agreement) has real content to copy.
   * A copied-but-unreviewed target is never offered as a source.
   */
  const isCopySourceFilled = (airportId, kind) => {
    if (airportId == null) return false;
    const docKey = ANNEX_DOC_KEY[kind];
    if (!docKey) return false;
    const progress = getAirportAgreementProgress(airportId);
    if (progress[docKey] || progress.submitted) return true;
    if (progress.copiedFrom?.[kind]) return false;
    if (docSectionFinished(airportId, docKey)) return true;
    if (kind === "M") {
      if (Object.keys(readPartyOverrides(formData?.[airportId])).length > 0) {
        return true;
      }
      if (mainClausesForCopy(airportId).length > 0) return true;
    }
    return false;
  };

  const isCopyModalSourceReady = (modal) => {
    if (!modal) return false;
    if (modal.mode === "from") {
      return selectedCities.some(
        (c) =>
          String(c.airport_id) === String(modal.sourceId) &&
          String(c.airport_id) !== String(activeAirportId) &&
          isCopySourceFilled(c.airport_id, modal.kind),
      );
    }
    return isCopySourceFilled(activeAirportId, modal.kind);
  };

  const openCopyModal = (kind, mode) => {
    const others = selectedCities.filter((c) => String(c.airport_id) !== String(activeAirportId));
    if (!others.length) return;
    if (mode === "from") {
      const filled = others.filter((c) => isCopySourceFilled(c.airport_id, kind));
      setCopyModal({
        kind,
        mode,
        sourceId: filled[0]?.airport_id ?? null,
        targetIds: [activeAirportId],
      });
    } else {
      setCopyModal({
        kind,
        mode,
        sourceId: activeAirportId,
        targetIds: others.map((c) => c.airport_id),
      });
    }
  };

  const applyAgreementCopy = () => {
    if (!copyModal || !isCopyModalSourceReady(copyModal) || !copyModal.targetIds?.length) return;
    const { kind, sourceId, targetIds } = copyModal;
    const docKey = ANNEX_DOC_KEY[kind];
    const srcAirport = selectedCities.find((c) => String(c.airport_id) === String(sourceId));
    const srcLabel = airportChipLabel(srcAirport) || "another airport";
    const allA = readAnnexAStates();
    const entries = targetIds.map((tid) => {
      const progress = getAirportAgreementProgress(tid);
      if (kind === "M") {
        const row = formData?.[tid] || {};
        return {
          id: tid,
          clauses: getAirportCustomClauses(tid),
          partyOverride: row.parties_override
            ? JSON.parse(JSON.stringify(row.parties_override))
            : null,
          progress,
        };
      }
      return {
        id: tid,
        annex:
          kind === "A"
            ? sliceAnnexAAirportState(allA, tid)
            : getAnnexBSelections(tid, loadClientDraft()) || EMPTY_ANNEX_B,
        progress,
      };
    });

    if (kind === "M") {
      const sourceOverride = formData?.[sourceId]?.parties_override;
      const copyOverride =
        sourceOverride &&
        typeof sourceOverride === "object" &&
        Object.keys(sourceOverride).length > 0;
      const sourceClauses = mainClausesForCopy(sourceId);
      setFormData((prev) => {
        const next = { ...prev };
        targetIds.forEach((tid) => {
          const row = { ...(prev[tid] || {}) };
          if (copyOverride) {
            row.parties_override = JSON.parse(JSON.stringify(sourceOverride));
          } else {
            delete row.parties_override;
          }
          next[tid] = row;
        });
        return next;
      });
      targetIds.forEach((tid) => {
        const current = getAirportCustomClauses(tid);
        setAirportCustomClauses(tid, buildMainClauseList(current, sourceClauses));
      });
    } else if (kind === "A") {
      const srcState = sliceAnnexAAirportState(allA, sourceId);
      targetIds.forEach((tid) => persistAnnexAAirportState(tid, srcState));
      if (activeAirportId != null) activateAnnexAAirportState(activeAirportId);
    } else {
      const srcB = getAnnexBSelections(sourceId, loadClientDraft()) || EMPTY_ANNEX_B;
      targetIds.forEach((tid) => upsertAnnexBSelections(tid, srcB));
    }

    // A copied annex is unreviewed: reopen it at its first section.
    entries.forEach(({ id, progress }) => {
      const cursors = { ...(progress.sectionCursor || {}) };
      delete cursors[docKey];
      upsertAirportAgreementProgress(id, {
        [docKey]: false,
        ready: false,
        sectionCursor: cursors,
        copiedFrom: { ...(progress.copiedFrom || {}), [kind]: srcLabel },
      });
    });

    setCopyUndo({ kind, srcLabel, entries });
    setCopyTick((n) => n + 1);
    refreshProgress();
    setCopyModal(null);
  };

  const undoAgreementCopy = () => {
    if (!copyUndo) return;
    if (copyUndo.kind === "M") {
      copyUndo.entries.forEach(({ id, clauses, partyOverride }) => {
        setFormData((prev) => {
          const row = { ...(prev[id] || {}) };
          if (partyOverride) {
            row.parties_override = JSON.parse(JSON.stringify(partyOverride));
          } else {
            delete row.parties_override;
          }
          return { ...prev, [id]: row };
        });
        if (Array.isArray(clauses)) setAirportCustomClauses(id, clauses);
      });
    } else {
      copyUndo.entries.forEach(({ id, annex }) => {
        if (copyUndo.kind === "A") persistAnnexAAirportState(id, annex || {});
        else upsertAnnexBSelections(id, annex || EMPTY_ANNEX_B);
      });
      if (copyUndo.kind === "A" && activeAirportId != null) {
        activateAnnexAAirportState(activeAirportId);
      }
    }
    copyUndo.entries.forEach(({ id, progress }) => {
      upsertAirportAgreementProgress(id, {
        ...progress,
        copiedFrom: progress.copiedFrom ?? null,
      });
    });
    setCopyUndo(null);
    setCopyTick((n) => n + 1);
    refreshProgress();
  };

  const resetCurrentAnnex = (kind) => {
    if (activeAirportId == null) return;
    setResetConfirmKind(kind);
  };

  const confirmResetCurrentAnnex = () => {
    const kind = resetConfirmKind;
    setResetConfirmKind(null);
    if (!kind || activeAirportId == null) return;
    if (kind === "M") {
      setFormData((prev) => {
        const current = prev[activeAirportId] || {};
        if (!Object.prototype.hasOwnProperty.call(current, "parties_override")) return prev;
        const row = { ...current };
        delete row.parties_override;
        return { ...prev, [activeAirportId]: row };
      });
      setAirportCustomClauses(
        activeAirportId,
        buildMainClauseList(getAirportCustomClauses(activeAirportId), []),
      );
    } else if (kind === "A") {
      persistAnnexAAirportState(activeAirportId, {});
      activateAnnexAAirportState(activeAirportId);
    } else {
      upsertAnnexBSelections(activeAirportId, EMPTY_ANNEX_B);
    }
    const prev = getAirportAgreementProgress(activeAirportId);
    if (prev.copiedFrom?.[kind]) {
      const copiedFrom = { ...prev.copiedFrom };
      delete copiedFrom[kind];
      upsertAirportAgreementProgress(activeAirportId, { copiedFrom });
    }
    setCopyUndo(null);
    setCopyTick((n) => n + 1);
    refreshProgress();
  };

  const markDocComplete = (docKey) => {
    if (!activeAirportId) return;
    const prev = getAirportAgreementProgress(activeAirportId);
    const patch = { [docKey]: true };
    // Only mark ready when required docs are actually done (do not auto-backfill Main/A).
    const nextMain = docKey === "main" ? true : !!prev.main;
    const nextAnnexA =
      docKey === "annexA" ? true : !hasAnnexA ? true : !!prev.annexA;
    const nextAnnexB = docKey === "annexB" ? true : !!prev.annexB;
    if (nextMain && nextAnnexA && nextAnnexB) {
      patch.ready = true;
      if (!hasAnnexA) patch.annexA = true;
    }
    // Finishing a copied document counts as reviewing it.
    const kind = docKey === "main" ? "M" : docKey === "annexA" ? "A" : docKey === "annexB" ? "B" : null;
    if (kind && prev.copiedFrom?.[kind]) {
      const copiedFrom = { ...prev.copiedFrom };
      delete copiedFrom[kind];
      patch.copiedFrom = copiedFrom;
    }
    upsertAirportAgreementProgress(activeAirportId, patch);
    refreshProgress();
  };

  /** Admin only: parties block overrides for this one SGHA (airport). */
  const savePartiesOverride = (airportId, overrides) => {
    if (airportId == null) return;
    setFormData((prev) => {
      const row = { ...(prev[airportId] || {}) };
      if (overrides) row.parties_override = overrides;
      else delete row.parties_override;
      return { ...prev, [airportId]: row };
    });
  };

  /** "Continue" from a review panel: close the panel and open the first unfinished document. */
  const continueAirport = (airportId) => {
    if (airportId == null) return;
    setShowReview(false);
    if (String(airportId) !== String(activeAirportId)) {
      switchAirport(airportId);
    } else {
      const p = getAirportAgreementProgress(airportId);
      const nextDoc = !p.main
        ? DOC_MAIN
        : hasAnnexA && !p.annexA
          ? DOC_ANNEX_A
          : DOC_ANNEX_B;
      setActiveIndex(nextDoc);
    }
    setTimeout(() => window.scrollTo({ top: 0, behavior: "smooth" }), 10);
  };

  const switchAirport = (airportId) => {
    if (airportId == null) return;
    if (String(airportId) === String(activeAirportId)) {
      // "Continue" on the active airport returns to its first unfinished step.
      setShowReview(false);
      if (isReviewFlow) {
        const p = getAirportAgreementProgress(activeAirportId);
        // Prefer Annex A first, then Main Agreement, then Annex B.
        const preferred = hasAnnexA
          ? [DOC_ANNEX_A, DOC_MAIN, DOC_ANNEX_B]
          : docOrder;
        const nextStep = preferred.find((docIndex) => {
          if (docIndex === DOC_MAIN) return !p.main;
          if (docIndex === DOC_ANNEX_A) return !p.annexA;
          if (docIndex === DOC_ANNEX_B) return !p.annexB;
          return false;
        });
        if (nextStep != null) setActiveIndex(nextStep);
      }
      return;
    }
    if (activeAirportId != null) {
      activateAnnexAAirportState(activeAirportId);
    }
    activateAnnexAAirportState(airportId);
    setActiveAirportId(airportId);
    setShowReview(false);
    setActiveIndex(entryDoc);
    saveClientDraft({ activeAirportId: airportId });
  };

  const [removeAirportTarget, setRemoveAirportTarget] = useState(null);

  /** Drop airports from this agreement (and from the admin draft batch on the next autosave). */
  const dropAirports = (airportIds) => {
    const drop = new Set(airportIds.map(String));
    const remaining = selectedCities.filter((c) => !drop.has(String(c.airport_id)));
    if (!remaining.length) return;
    const without = (map) => {
      const next = { ...(map || {}) };
      drop.forEach((k) => delete next[k]);
      return next;
    };
    const draft = loadClientDraft() || {};
    saveClientDraft({
      selectedCities: remaining,
      agreementProgress: without(draft.agreementProgress),
      annexBByAirport: without(draft.annexBByAirport),
      customClausesByAirport: without(draft.customClausesByAirport),
    });
    if (flow) {
      flow.submissionsByAirport = without(flow.submissionsByAirport);
      setWorkflowSession({
        ...(getWorkflowSession() || flow),
        submissionsByAirport: flow.submissionsByAirport,
      });
    }
    setFormData((prev) => without(prev));
    setSelectedCities(remaining);
    if (drop.has(String(activeAirportId))) {
      const next = remaining[0].airport_id;
      activateAnnexAAirportState(next);
      setActiveAirportId(next);
      setActiveIndex(entryDoc);
    }
    setCopyUndo(null);
    refreshProgress();
  };

  const confirmRemoveAirport = () => {
    const target = removeAirportTarget;
    setRemoveAirportTarget(null);
    if (target) dropAirports([target.airport_id]);
  };

  useEffect(() => {
    // Ensure every selected airport has its own Annex A bucket before multi submit.
    selectedCities.forEach((city) => {
      if (city?.airport_id != null) {
        activateAnnexAAirportState(city.airport_id);
      }
    });
    if (activeAirportId != null) {
      activateAnnexAAirportState(activeAirportId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

    const annexAQueryParams =
      templateName != null && String(templateName).trim() !== ""
        ? { template_name: String(templateName).trim() }
        : {};

    const annexAHasContent = (raw) => {
      if (raw == null || raw === "") return false;
      let parsed = raw;
      if (typeof raw === "string") {
        try {
          parsed = JSON.parse(raw);
        } catch {
          return raw.trim() !== "";
        }
      }
      if (Array.isArray(parsed)) return parsed.length > 0;
      if (parsed && typeof parsed === "object") return Object.keys(parsed).length > 0;
      return Boolean(parsed);
    };

    useEffect(() => {
      if (missingContext) {
        navigate(detailsRoute, {
          replace: true,
          state: { missingDraft: true },
        });
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [missingContext, navigate]);

    const agreementDraftPartial = {
        selectedCities,
        formData,
        templateYear,
        templateName,
        wizardStep: 2,
      stage: showReview ? "agreement-review" : "agreement",
        agreementIndex: activeIndex,
      activeAirportId,
      agreementProgress: getAgreementProgress(),
    };

    useEffect(() => {
      if (!selectedCities.length) return;
      saveClientDraft(agreementDraftPartial);
    }, [selectedCities, formData, templateYear, templateName, activeIndex, activeAirportId, showReview, progressTick]);

    const { status: draftSaveStatus, lastSavedAt, flush: flushDraft } =
      useSghaDraftAutosave({
        enabled: selectedCities.length > 0 && !missingContext && !flowMode,
        deps: [selectedCities, formData, templateYear, templateName, activeIndex, activeAirportId, showReview, progressTick],
        partial: agreementDraftPartial,
      });

    // Round trip autosave: admin -> Draft rows on the server, client review -> saved progress.
    const [wfSave, setWfSave] = useState({ status: "idle", at: null });
    const wfSignatureRef = useRef("");
    const wfInFlightRef = useRef(null);
    const wfStoppedRef = useRef(false);
    const wfAircraftRef = useRef({});

    const collectWorkflowAirports = async () => {
        const airports = [];
        for (const airport of selectedCities) {
            const key = String(airport.airport_id);
            if (getAirportAgreementProgress(airport.airport_id).submitted) continue;
            const payload = await airportPayload(airport, wfAircraftRef.current);
            airports.push({
                key,
                submission_id: flow.submissionsByAirport?.[key] || null,
                checkbox_selections: payload.checkbox_selections,
                form_details: payload.form_details,
                aircraft_options: payload.aircraft_options,
                ...(isAdminFlow
                    ? { clauses: clausesForAdminWorkflow(airport.airport_id) }
                    : {}),
            });
        }
        return airports;
    };

    const persistWorkflow = async () => {
        const airports = await collectWorkflowAirports();
        if (!airports.length || wfStoppedRef.current) return;
        const position = {
            agreementIndex: activeIndex,
            activeAirportId,
            agreementProgress: getAgreementProgress(),
        };
        const body = isAdminFlow
            ? {
                  client_registration_id: flow.client?.client_registration_id,
                  agreement_year: templateYear,
                  note: sendNote.trim() || null,
                  review_by: reviewBy || null,
                  batch_id: flow.batchId || null,
                  position,
                  airports: airports.map(({ key, ...rest }) => rest),
              }
            : { airports, position };
        const signature = JSON.stringify(body);
        if (signature === wfSignatureRef.current) return;
        setWfSave((s) => ({ ...s, status: "saving" }));
        if (isAdminFlow) {
            const res = await workflowApi.saveDraft({ ...body, actor_name: username });
            const ids = { ...(flow.submissionsByAirport || {}) };
            (res.data || []).forEach((row, i) => {
                ids[airports[i].key] = row.submission_id;
            });
            // runSendToClient reads these, so later sends update the draft rows instead of duplicating them.
            flow.submissionsByAirport = ids;
            flow.batchId = res.batch_id;
            setWorkflowSession({ ...(getWorkflowSession() || flow), submissionsByAirport: ids, batchId: res.batch_id });
            wfSignatureRef.current = JSON.stringify({
                ...body,
                batch_id: res.batch_id,
                airports: body.airports.map((a, i) => ({ ...a, submission_id: ids[airports[i].key] })),
            });
        } else {
            for (const a of airports) {
                if (!a.submission_id) continue;
                await workflowApi.saveProgress(a.submission_id, {
                    checkbox_selections: a.checkbox_selections,
                    aircraft_options: a.aircraft_options,
                    position,
                });
            }
            wfSignatureRef.current = signature;
        }
        setWfSave({ status: "saved", at: new Date().toISOString() });
    };

    const saveWorkflow = async () => {
        if (!flowMode || missingContext || wfStoppedRef.current) return true;
        if (wfInFlightRef.current) await wfInFlightRef.current.catch(() => {});
        const run = persistWorkflow();
        wfInFlightRef.current = run;
        try {
            await run;
            return true;
        } catch (e) {
            console.warn("[SGHA workflow autosave]", e?.response?.data?.message || e);
            setWfSave((s) => ({ ...s, status: "error" }));
            return false;
        } finally {
            if (wfInFlightRef.current === run) wfInFlightRef.current = null;
        }
    };

    /** Wait for any autosave in flight, then stop autosaving (before send/submit). */
    const stopWorkflowAutosave = async () => {
        wfStoppedRef.current = true;
        if (wfInFlightRef.current) await wfInFlightRef.current.catch(() => {});
    };

    const saveWorkflowRef = useRef(saveWorkflow);
    saveWorkflowRef.current = saveWorkflow;

    useEffect(() => {
        if (!flowMode || missingContext) return undefined;
        const t = setTimeout(() => saveWorkflowRef.current(), 2000);
        return () => clearTimeout(t);
    }, [flowMode, missingContext, activeIndex, activeAirportId, showReview, progressTick, sendNote, reviewBy]);

    // Annex A ticks live in sessionStorage without a React state change, so also poll.
    useEffect(() => {
        if (!flowMode || missingContext) return undefined;
        const t = setInterval(() => saveWorkflowRef.current(), 20000);
        return () => clearInterval(t);
    }, [flowMode, missingContext]);

    const draftStatus = flowMode ? wfSave.status : draftSaveStatus;
    const draftSavedAt = flowMode ? wfSave.at : lastSavedAt;

    const handleSaveAndExit = async () => {
      if (flowMode) {
        setSavingExit(true);
        setSubmitError("");
        saveClientDraft(agreementDraftPartial);
        const ok = await saveWorkflow();
        setSavingExit(false);
        if (!ok) {
          setSubmitError("Could not save the draft. Check your connection and try again.");
          return;
        }
        wfStoppedRef.current = true;
        finishFlow(isAdminFlow ? WORKFLOW_ROUTES.adminInbox : WORKFLOW_ROUTES.clientInbox, {
          draftSaved: true,
        });
        return;
      }
      setSavingExit(true);
      try {
        saveClientDraft(agreementDraftPartial);
        await flushDraft(agreementDraftPartial);
        navigate(CLIENT_ROUTES.drafts);
      } finally {
        setSavingExit(false);
      }
    };

    useEffect(() => {
        if (templateYear >= 2000 && templateYear <= 2100) {
            try {
                sessionStorage.setItem('sgha_agreement_template_year', String(templateYear));
                sessionStorage.setItem('sgha_agreement_template_name', templateName != null ? templateName : '');
            } catch (e) {
                // ignore
            }
        }
    }, [templateYear, templateName]);

    useEffect(() => {
      let cancelled = false;
      const probeAnnexA = async () => {
        try {
          const url = `/sgha_template_content/get/${templateYear}/Annex A/Section Template`;
          const response = await api.get(url, { params: annexAQueryParams });
          if (cancelled) return;
          const present = annexAHasContent(response.data?.data?.content);
          setHasAnnexA(present);
          if (present) {
            const content = response.data.data.content;
            setAnnexATemplate(typeof content === "string" ? JSON.parse(content) : content);
          }
          if (!present) {
            setActiveIndex((prev) => (prev === DOC_ANNEX_A ? DOC_MAIN : prev));
          }
        } catch (error) {
          if (!cancelled) {
            setHasAnnexA(false);
            setActiveIndex((prev) => (prev === DOC_ANNEX_A ? DOC_MAIN : prev));
          }
        }
      };
      probeAnnexA();
      return () => {
        cancelled = true;
      };
    }, [templateYear, templateName]);

    // Fetch template data when dialog is shown (use selected template year)
    useEffect(() => {
        const fetchTemplateData = async () => {
            if (!showAnnexASummary || !hasAnnexA) return;
            
            try {
                setLoadingTemplate(true);
                const url = `/sgha_template_content/get/${templateYear}/Annex A/Section Template`;
                const params = annexAQueryParams;
                const response = await api.get(url, { params });

                if (response.data?.data?.content) {
                    const content = response.data.data.content;
                    const parsedContent = typeof content === 'string' 
                        ? JSON.parse(content) 
                        : content;
                    setTemplateData(parsedContent);
                }
            } catch (error) {
                console.error("Error fetching template data:", error);
                setTemplateData(null);
            } finally {
                setLoadingTemplate(false);
            }
        };

        fetchTemplateData();
    }, [showAnnexASummary, templateYear, templateName, hasAnnexA]);

    // Helper function to parse HTML exactly like Annex A does - extract items with their text and IDs
    // Parse HTML content and generate item IDs with section prefix
    // sectionKey is optional for backward compatibility but should be provided for new format
    const parseHTMLContent = (htmlString, sectionKey = null) => {
        if (!htmlString) return { items: {} };
        
        try {
            const tempDiv = document.createElement('div');
            // Keep div/p/br: clause numbers before each list are read from those lines.
            tempDiv.innerHTML = DOMPurify.sanitize(htmlString);

            const itemsMap = {};
            const staticItems = [];
            const pushStaticLines = (lines) => {
                (lines || []).forEach((line) => {
                    const text = String(line || "").replace(/\s+/g, " ").trim();
                    if (!text) return;
                    const numbered = text.match(/^(\d+(?:\.\d+){1,})\.?\s*([\s\S]*)$/);
                    staticItems.push({
                        id: `static-${staticItems.length}-${numbered?.[1] || "x"}`,
                        number: numbered ? numbered[1] : text,
                        text: numbered ? String(numbered[2] || "").trim() : text,
                        subItems: [],
                        isStatic: true,
                    });
                });
            };
            const mapNode = (node) => {
                const itemId = sectionKey
                    ? `${sectionKey}:${node.shortId}`
                    : node.shortId;
                if (node.level === 0 && node.groupHeading?.lines?.length) {
                    pushStaticLines(node.groupHeading.lines);
                }
                            const itemData = {
                                id: itemId,
                    index: node.displayIndex,
                    clauseKey: annexAClauseKey(sectionKey, node.index),
                    text: node.text,
                    subItems: node.subItems?.length
                        ? node.subItems.map(mapNode)
                        : null,
                };
                            itemsMap[itemId] = itemData;
                return itemData;
            };

            const { tree, trailingLines } = walkAgreementListTree(tempDiv, { cleanText: false });
            tree.forEach(mapNode);
            pushStaticLines(trailingLines);
            
            return { items: itemsMap, staticItems };
        } catch (error) {
            console.error('Error parsing HTML content:', error);
            return { items: {}, staticItems: [] };
        }
    };

    // Function to format Annex A summary from per-airport localStorage + template data
    const getAnnexASummary = () => {
        console.log('[Summary] getAnnexASummary called for airport', activeAirportId);
        const root = readAnnexAStates();
        if (!root || !Object.keys(root).length) {
            console.log('[Summary] No saved states, returning empty');
            return { serviceTypes: [], sections: [] };
        }

        try {
            const states = sliceAnnexAAirportState(root, activeAirportId);
            console.log('[Summary] Parsed states:', {
                hasServiceTypes: !!states.serviceTypes,
                serviceTypes: states.serviceTypes,
                sectionKeys: Object.keys(states).filter(k => k !== 'serviceTypes'),
                hasTemplateData: !!templateData,
                templateDataType: Array.isArray(templateData) ? 'array' : typeof templateData
            });
            
            const summary = {
                serviceTypes: [],
                sections: []
            };

            // Get service types
            if (states.serviceTypes) {
                if (states.serviceTypes.comp) summary.serviceTypes.push('COMP');
                if (states.serviceTypes.ramp) summary.serviceTypes.push('Ramp');
                if (states.serviceTypes.cargo) summary.serviceTypes.push('Cargo');
            }
            
            console.log('[Summary] Service types:', summary.serviceTypes);

            if (!templateData || !Array.isArray(templateData)) {
                // Fallback to just showing numbers if template data not available
                const sectionLabels = {
                    '1.1': '1.1 Representation',
                    '1.2': '1.2 Management and Administrative Functions',
                    '1.3': '1.3 Passenger Services',
                    '1.4': '1.4 Station Management'
                };

                // Get selected service types
                const selectedServiceTypes = states.serviceTypes || {
                    comp: false,
                    ramp: false,
                    cargo: false
                };

                console.log('[Summary] Processing states with sections:', Object.keys(states).filter(k => k !== 'serviceTypes'));
                console.log('[Summary] Selected service types for filtering:', selectedServiceTypes);
                
                Object.keys(states).forEach(sectionKey => {
                    if (sectionKey !== 'serviceTypes' && states[sectionKey]) {
                        const section = states[sectionKey];
                        const checkedItems = [];
                        console.log(`[Summary] Processing section ${sectionKey}:`, section);

                        Object.keys(section).forEach(itemKey => {
                            const item = section[itemKey];
                            if (!item) return;
                            
                            // Prefer new format (ramp/comp/cargo); accept legacy 'checked' for backward compatibility
                            let isItemChecked = false;
                            if (item.checked === true) {
                                isItemChecked = true;
                            } else if (item.ramp !== undefined || item.comp !== undefined || item.cargo !== undefined) {
                                const hasRamp = selectedServiceTypes.ramp && item.ramp === true;
                                const hasComp = selectedServiceTypes.comp && item.comp === true;
                                const hasCargo = selectedServiceTypes.cargo && item.cargo === true;
                                isItemChecked = hasRamp || hasComp || hasCargo;
                            }
                            
                            if (isItemChecked) {
                                const itemLabel = itemKey.includes('-main') 
                                    ? itemKey.replace('-main', '') 
                                    : itemKey;
                                checkedItems.push({ number: itemLabel, text: itemLabel });
                                
                                if (item.subItems) {
                                    Object.keys(item.subItems).forEach(subItemKey => {
                                        const subItem = item.subItems[subItemKey];
                                        
                                        let isSubItemChecked = false;
                                        if (subItem.checked === true) {
                                            isSubItemChecked = true;
                                        } else if (subItem.ramp !== undefined || subItem.comp !== undefined || subItem.cargo !== undefined) {
                                            const hasRamp = selectedServiceTypes.ramp && subItem.ramp === true;
                                            const hasComp = selectedServiceTypes.comp && subItem.comp === true;
                                            const hasCargo = selectedServiceTypes.cargo && subItem.cargo === true;
                                            isSubItemChecked = hasRamp || hasComp || hasCargo;
                                        }
                                        
                                        if (isSubItemChecked) {
                                            checkedItems.push({ 
                                                number: subItemKey, 
                                                text: subItemKey,
                                                isSubItem: true 
                                            });
                                        }
                                    });
                                }
                            }
                        });

                        if (checkedItems.length > 0) {
                            summary.sections.push({
                                section: sectionLabels[sectionKey] || sectionKey,
                                items: checkedItems
                            });
                        }
                    }
                });
                return summary;
            }

            // Parse template data to find ALL sections and their content dynamically
            const sectionMap = {};
            let currentSection = null;
            let currentMainSection = null;
            let mainSectionHeading = null;

            console.log('[Summary] Parsing template data, length:', templateData.length);
            
            templateData.forEach((field, index) => {
                // Check if we're entering a main section (1, 2, 3, 4, 5, 6, 7, 8)
                if (field.type === 'heading_no') {
                    const sectionNum = String(field.value);
                    if (['1', '2', '3', '4', '5', '6', '7', '8'].includes(sectionNum)) {
                        if (index + 1 < templateData.length && templateData[index + 1].type === 'heading') {
                            currentMainSection = sectionNum;
                            mainSectionHeading = templateData[index + 1].value;
                            console.log('[Summary] Entered Section', sectionNum, 'at index', index, 'Main heading:', mainSectionHeading);
                            return;
                        }
                    }
                    
                    // Also handle heading_no with decimal values (like 2.1, 3.1) as subsections
                    if (sectionNum.includes('.') && currentMainSection) {
                        const nextField = index + 1 < templateData.length ? templateData[index + 1] : null;
                        if (nextField && nextField.type === 'subheading') {
                            currentSection = sectionNum;
                            const subheadingText = nextField.value || '';
                            
                            if (!sectionMap[currentSection]) {
                                const sectionLabel = mainSectionHeading 
                                    ? `${mainSectionHeading} - ${currentSection} ${subheadingText}`
                                    : `${currentSection} ${subheadingText}`;
                                sectionMap[currentSection] = {
                                    label: sectionLabel,
                                    mainHeading: mainSectionHeading,
                                    subheading: subheadingText,
                                    editorContent: null,
                                    checkboxConfig: null
                                };
                                console.log('[Summary] Found subsection via heading_no:', currentSection, 'title:', subheadingText);
                            }
                            return;
                        }
                    }
                }

                // Check if this is a subheading_no field (subsections like 1.1, 2.1, 3.1, etc.)
                if (field.type === 'subheading_no' && currentMainSection) {
                    const headingNo = String(field.value);
                    // Check if it's a valid subsection (contains a decimal point)
                    if (headingNo.includes('.')) {
                        currentSection = headingNo;
                        const nextField = index + 1 < templateData.length ? templateData[index + 1] : null;
                        const subheadingText = (nextField && nextField.type === 'subheading') ? nextField.value : '';
                        
                        console.log('[Summary] Found subheading section:', currentSection, 'at index', index, 'title:', subheadingText);
                        if (!sectionMap[currentSection]) {
                            const sectionLabel = mainSectionHeading 
                                ? `${mainSectionHeading} - ${currentSection} ${subheadingText}`
                                : `${currentSection} ${subheadingText}`;
                            sectionMap[currentSection] = {
                                label: sectionLabel,
                                mainHeading: mainSectionHeading,
                                subheading: subheadingText,
                                editorContent: null,
                                checkboxConfig: null
                            };
                        } else if (subheadingText && !sectionMap[currentSection].subheading) {
                            sectionMap[currentSection].subheading = subheadingText;
                            sectionMap[currentSection].label = mainSectionHeading 
                                ? `${mainSectionHeading} - ${currentSection} ${subheadingText}`
                                : `${currentSection} ${subheadingText}`;
                        }
                    }
                    return;
                }

                // Also handle standalone subheading field
                if (field.type === 'subheading' && currentMainSection) {
                    let headingNo = null;
                    for (let i = index - 1; i >= 0; i--) {
                        if (templateData[i].type === 'heading_no' || templateData[i].type === 'subheading_no') {
                            headingNo = String(templateData[i].value);
                            break;
                        }
                    }
                    
                    if (headingNo && headingNo.includes('.')) {
                        if (!sectionMap[headingNo]) {
                            currentSection = headingNo;
                            const subheadingText = field.value || '';
                            console.log('[Summary] Found subheading section (standalone):', currentSection, 'at index', index, 'title:', subheadingText);
                            const sectionLabel = mainSectionHeading 
                                ? `${mainSectionHeading} - ${currentSection} ${subheadingText}`
                                : `${currentSection} ${subheadingText}`;
                            sectionMap[currentSection] = {
                                label: sectionLabel,
                                mainHeading: mainSectionHeading,
                                subheading: subheadingText,
                                editorContent: null,
                                checkboxConfig: null
                            };
                        }
                    }
                    return;
                }

                // Find editor content and checkboxConfig for current section
                if (field.type === 'editor' && currentSection && currentMainSection) {
                    console.log('[Summary] Found editor content for section', currentSection, 'length:', field.value?.length);
                    if (sectionMap[currentSection]) {
                        sectionMap[currentSection].editorContent = field.value;
                        if (field.checkboxConfig && typeof field.checkboxConfig === 'object') {
                            sectionMap[currentSection].checkboxConfig = field.checkboxConfig;
                        }
                    }
                }
            });
            
            console.log('[Summary] Section map created:', Object.keys(sectionMap), sectionMap);

            const sectionOrder = (a, b) => {
                const aParts = a.split('.').map(Number);
                const bParts = b.split('.').map(Number);
                for (let i = 0; i < Math.max(aParts.length, bParts.length); i++) {
                    if (aParts[i] === undefined) return -1;
                    if (bParts[i] === undefined) return 1;
                    if (aParts[i] !== bParts[i]) return aParts[i] - bParts[i];
                }
                return 0;
            };
            // Include ALL sections: from template (sectionMap) and from saved state, so nothing is missing
            const stateSectionKeys = Object.keys(states).filter((k) => k !== 'serviceTypes' && states[k] && typeof states[k] === 'object');
            const allSectionKeysSet = new Set([...Object.keys(sectionMap), ...stateSectionKeys]);
            const sortedSectionKeys = Array.from(allSectionKeysSet).sort(sectionOrder);
            
            console.log('[Summary] Section keys (template + state):', sortedSectionKeys);
            
            // Get selected service types for checking item selection
            const selectedServiceTypes = states.serviceTypes || {
                comp: false,
                ramp: false,
                cargo: false
            };
            
            const restoredFromSubmission = !!states[ANNEX_A_FROM_SUBMISSION_KEY];
            
            // Helper function to check if an item is selected (new format ramp/comp/cargo or legacy checked)
            const isItemSelected = (item) => {
                if (!item || typeof item !== 'object') return false;
                if (item.checked === true) return true;
                if (item.ramp !== undefined || item.comp !== undefined || item.cargo !== undefined) {
                    const hasRamp = selectedServiceTypes.ramp && item.ramp === true;
                    const hasComp = selectedServiceTypes.comp && item.comp === true;
                    const hasCargo = selectedServiceTypes.cargo && item.cargo === true;
                    return hasRamp || hasComp || hasCargo;
                }
                return false;
            };

            // Helper: is item selected by default in template (checkboxConfig) for current service types
            // Missing config defaults to all checked (same as Setup Checkboxes).
            const isDefaultSelectedInTemplate = (checkboxConfig, itemId, sectionKey, itemNum) => {
                const possibleKeys = itemNum
                    ? [
                        itemId,
                        `${sectionKey}:item-${itemNum}`,
                        `${sectionKey}:f0:item-${itemNum}`,
                        `item-${itemNum}`,
                        ...Object.keys(checkboxConfig || {}).filter((k) => k.endsWith(`:item-${itemNum}`) || k === `item-${itemNum}`)
                    ]
                    : [itemId];
                let configEntry = null;
                for (const k of possibleKeys) {
                    if (checkboxConfig && checkboxConfig[k] != null) {
                        configEntry = checkboxConfig[k];
                        break;
                    }
                }
                const config = resolveCheckboxServiceFlags(configEntry);
                return (selectedServiceTypes.ramp && config.ramp) || (selectedServiceTypes.comp && config.comp) || (selectedServiceTypes.cargo && config.cargo);
            };

            const sectionLabelsFallback = {
                '1.1': '1.1 Representation',
                '1.2': '1.2 Administrative Functions',
                '1.3': '1.3 Supervision and/or Coordination',
                '1.4': '1.4 Station Management'
            };
            
            // Iterate through ALL sections (from template + state)
            sortedSectionKeys.forEach(sectionKey => {
                const sectionInfo = sectionMap[sectionKey] || {
                    label: sectionLabelsFallback[sectionKey] || sectionKey,
                    editorContent: null,
                    checkboxConfig: null
                };
                const checkedItems = [];
                const sectionStates = states[sectionKey] || {};
                const checkboxConfig = (sectionInfo && sectionInfo.checkboxConfig) || {};
                
                // Parse the HTML content for this section to get item text (real clause content)
                const parsedContent = parseHTMLContent(sectionInfo.editorContent, sectionKey);
                const itemsMap = parsedContent?.items || {};
                const staticItems = parsedContent?.staticItems || [];
                
                console.log('[Summary] Processing section', sectionKey, {
                    label: sectionInfo.label,
                    hasEditorContent: !!sectionInfo.editorContent,
                    itemsMapCount: Object.keys(itemsMap).length,
                    staticCount: staticItems.length,
                    savedStateKeys: Object.keys(sectionStates)
                });
                
                const addedItemIds = new Set();
                const consumedSavedKeys = new Set(); // keys from sectionStates already matched in main loop (avoid duplicate in fallback)
                const itemsArray = Object.values(itemsMap);

                // Static clauses (no checkbox) always belong in the summary.
                staticItems.forEach((item) => {
                    checkedItems.push(item);
                    addedItemIds.add(item.id);
                });
                
                // Add items that are selected (saved state OR default in template); use template text for display
                itemsArray.forEach((parsedItem, arrayIndex) => {
                    if (!parsedItem) return;
                    const itemId = parsedItem.id || parsedItem.index;
                    const itemNum = itemId && String(itemId).match(/item-(\d+)/)?.[1];
                    const rawText = parsedItem.text && String(parsedItem.text).trim();
                    const displayText = rawText || (itemNum ? `Item ${itemNum}` : String(itemId));
                    if (addedItemIds.has(itemId)) return;
                    
                    // Check if this item is selected in saved states
                    // Annex A uses "sectionKey:f0:item-N" (with field index) or legacy "sectionKey:item-N"
                    let savedItemState = sectionStates[itemId];
                    if (savedItemState) consumedSavedKeys.add(itemId);
                    
                    if (!savedItemState && itemNum) {
                        const prefixedKey = `${sectionKey}:item-${itemNum}`;
                        savedItemState = sectionStates[prefixedKey];
                        if (savedItemState) consumedSavedKeys.add(prefixedKey);
                        if (!savedItemState) {
                            const matchingKey = Object.keys(sectionStates).find(
                                (key) => key.startsWith(`${sectionKey}:f`) && key.endsWith(`:item-${itemNum}`)
                            );
                            if (matchingKey) {
                                savedItemState = sectionStates[matchingKey];
                                consumedSavedKeys.add(matchingKey);
                            }
                        }
                        if (!savedItemState && sectionStates[`item-${itemNum}`]) {
                            savedItemState = sectionStates[`item-${itemNum}`];
                            consumedSavedKeys.add(`item-${itemNum}`);
                        }
                    }
                    if (!savedItemState && parsedItem.arrayIndex !== undefined) {
                        const possibleKeys = Object.keys(sectionStates).filter((key) =>
                            key.includes(':item-') || key.startsWith('item-')
                        );
                        const sortedKeys = possibleKeys.sort((a, b) => {
                            const aNum = parseInt(a.match(/item-(\d+)/)?.[1] || '0');
                            const bNum = parseInt(b.match(/item-(\d+)/)?.[1] || '0');
                            return aNum - bNum;
                        });
                        if (parsedItem.arrayIndex < sortedKeys.length) {
                            const posKey = sortedKeys[parsedItem.arrayIndex];
                            savedItemState = sectionStates[posKey];
                            if (savedItemState) consumedSavedKeys.add(posKey);
                        }
                    }
                    
                    if (!savedItemState && parsedItem.clauseKey && sectionStates[parsedItem.clauseKey]) {
                        savedItemState = sectionStates[parsedItem.clauseKey];
                        consumedSavedKeys.add(parsedItem.clauseKey);
                    }
                    
                    const isSelectedInSavedState = isItemSelected(savedItemState);
                    const isDefaultSelected =
                        !savedItemState &&
                        !restoredFromSubmission &&
                        isDefaultSelectedInTemplate(checkboxConfig, itemId, sectionKey, itemNum);
                    const isMainItemSelected = isSelectedInSavedState || isDefaultSelected;
                    
                    // Also check for sub-items selection
                    let hasSelectedSubItems = false;
                    const selectedSubItems = [];
                    
                    if (parsedItem.subItems && Array.isArray(parsedItem.subItems)) {
                        parsedItem.subItems.forEach(parsedSubItem => {
                            if (!parsedSubItem || !parsedSubItem.text || !parsedSubItem.text.trim()) {
                                return;
                            }
                            
                            const subItemId = parsedSubItem.id || parsedSubItem.index;
                            
                            // Check saved state for sub-item (Sgha_annexA may use sectionKey:f0:item-N)
                            let subItemState = null;
                            if (savedItemState && savedItemState.subItems) {
                                subItemState = savedItemState.subItems[subItemId];
                                if (!subItemState && typeof subItemId === 'string') {
                                    const subNum = subItemId.match(/item-(\d+)/)?.[1];
                                    if (subNum) {
                                        const subKey = Object.keys(savedItemState.subItems).find(
                                            (k) => k.endsWith(`:item-${subNum}`) || k === `item-${subNum}`
                                        );
                                        if (subKey) subItemState = savedItemState.subItems[subKey];
                                    }
                                }
                            }
                            if (!subItemState) {
                                subItemState = sectionStates[subItemId];
                                if (!subItemState && typeof subItemId === 'string') {
                                    const subNum = subItemId.match(/item-(\d+)/)?.[1];
                                    if (subNum) {
                                        const subKey = Object.keys(sectionStates).find(
                                            (k) => k.endsWith(`:item-${subNum}`) || k === `item-${subNum}`
                                        );
                                        if (subKey) subItemState = sectionStates[subKey];
                                    }
                                }
                            }
                            if (!subItemState && parsedSubItem.clauseKey) {
                                subItemState = sectionStates[parsedSubItem.clauseKey] || null;
                            }
                            const subItemNum = typeof subItemId === 'string'
                                ? subItemId.match(/item-(\d+)/)?.[1]
                                : null;
                            const subDefaultSelected =
                                !subItemState &&
                                !restoredFromSubmission &&
                                isDefaultSelectedInTemplate(checkboxConfig, subItemId, sectionKey, subItemNum);
                            
                            if (isItemSelected(subItemState) || subDefaultSelected) {
                                hasSelectedSubItems = true;
                                if (!addedItemIds.has(subItemId)) {
                                    addedItemIds.add(subItemId);
                                    selectedSubItems.push({
                                        id: parsedSubItem.id,
                                        number: parsedSubItem.index || subItemId,
                                        text: parsedSubItem.text.trim(),
                                        subItems: []
                                    });
                                }
                            }
                        });
                    }
                    
                    // Only add if main item is selected OR has selected sub-items; use template text for display
                    if (isMainItemSelected || hasSelectedSubItems) {
                        addedItemIds.add(itemId);
                        const itemToAdd = {
                            id: parsedItem.id,
                            number: parsedItem.index || String(arrayIndex + 1),
                            text: displayText,
                            subItems: selectedSubItems
                        };
                        checkedItems.push(itemToAdd);
                    }
                });
                
                // Sort items by their hierarchical number
                const sortItems = (items) => {
                    items.sort((a, b) => {
                        const aParts = (a.number || '').split('.').map(part => {
                            const num = parseInt(part);
                            return isNaN(num) ? part : num;
                        });
                        const bParts = (b.number || '').split('.').map(part => {
                            const num = parseInt(part);
                            return isNaN(num) ? part : num;
                        });
                        
                        for (let i = 0; i < Math.max(aParts.length, bParts.length); i++) {
                            const aVal = aParts[i];
                            const bVal = bParts[i];
                            
                            if (aVal === undefined) return -1;
                            if (bVal === undefined) return 1;
                            
                            if (typeof aVal === 'number' && typeof bVal === 'number') {
                                if (aVal !== bVal) return aVal - bVal;
                            } else if (typeof aVal === 'string' && typeof bVal === 'string') {
                                const comparison = aVal.localeCompare(bVal);
                                if (comparison !== 0) return comparison;
                            } else {
                                if (typeof aVal === 'number') return -1;
                                if (typeof bVal === 'number') return 1;
                            }
                        }
                        return 0;
                    });
                    
                    items.forEach(item => {
                        if (item.subItems && item.subItems.length > 0) {
                            sortItems(item.subItems);
                        }
                    });
                };
                
                sortItems(checkedItems);
                
                // Fallback: add any saved-state keys we didn't match to template (avoid duplicates via consumedSavedKeys)
                Object.keys(sectionStates).forEach((savedKey) => {
                    const isItemFormat = savedKey.startsWith('item-') || savedKey.includes(':item-');
                    if (!isItemFormat || consumedSavedKeys.has(savedKey)) return;
                    const savedItemState = sectionStates[savedKey];
                    if (isItemSelected(savedItemState)) {
                        const itemMatch = savedKey.match(/item-(\d+)/);
                        const itemNum = itemMatch ? itemMatch[1] : savedKey;
                        const matchingTemplateItem = itemsArray.find((item) => {
                            const id = item.id || item.index;
                            const n = id && String(id).match(/item-(\d+)/)?.[1];
                            return n === itemNum;
                        });
                        const text = matchingTemplateItem && (matchingTemplateItem.text && String(matchingTemplateItem.text).trim()) ? matchingTemplateItem.text.trim() : `Item ${itemNum}`;
                        checkedItems.push({
                            id: savedKey,
                            number: itemNum,
                            text,
                            subItems: []
                        });
                        addedItemIds.add(savedKey);
                    }
                });
                
                // Re-sort after adding fallback items
                sortItems(checkedItems);
                
                console.log(`[Summary] Final items for ${sectionKey}:`, checkedItems.length);

                // Keep sections that have checked items and/or static (no-checkbox) text.
                if (checkedItems.length > 0) {
                    summary.sections.push({
                        section: sectionInfo.label || sectionKey,
                        items: checkedItems
                    });
                }
            });
            
            console.log(`[Summary] Final summary:`, {
                serviceTypes: summary.serviceTypes,
                sectionsCount: summary.sections.length,
                totalItems: summary.sections.reduce((sum, sec) => sum + sec.items.length, 0)
            });

            return summary;
        } catch (error) {
            console.error('Error parsing Annex A states:', error);
            return { serviceTypes: [], sections: [] };
        }
    };

    // Get current summary - recalculated when dialog is shown; uses template when loaded, else fallback from localStorage
    const annexASummary = useMemo(() => {
        if (!showAnnexASummary) {
            return { serviceTypes: [], sections: [] };
        }
        // Always compute summary: getAnnexASummary() uses templateData when available, else fallback (so content shows immediately)
        const summary = getAnnexASummary();
        console.log('[Summary] Summary calculated:', {
            serviceTypesCount: summary.serviceTypes.length,
            sectionsCount: summary.sections.length,
            hasTemplateData: !!templateData,
            loadingTemplate
        });
        return summary;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [showAnnexASummary, templateData, loadingTemplate]);

    /** True when every page of a doc was actually unlocked (template loaded). */
    const hasFinishedDoc = (airportId, docKey) => {
        if (airportId == null) return false;
        const cursor = getDocSectionCursor(airportId, docKey);
        const total = Number(cursor.totalPages) || 0;
        return total > 0 && (Number(cursor.maxUnlocked) || 0) >= total - 1;
    };

    const canOpenDoc = (index) => {
        // Clients reviewing an SGHA move freely between documents.
        if (isReviewFlow) return true;
        // Always allow revisiting earlier / current docs.
        if (index <= activeIndex) return true;
        const mainDone =
            !!getAirportAgreementProgress(activeAirportId).main ||
            hasVisitedAllDocSections(activeAirportId, SECTION_DOC_KEYS.main);
        if (index === DOC_ANNEX_A) return mainDone;
        if (index === DOC_ANNEX_B) {
            if (!mainDone) return false;
            if (!hasAnnexA) return true;
            return (
                !!getAirportAgreementProgress(activeAirportId).annexA ||
                hasVisitedAllDocSections(activeAirportId, SECTION_DOC_KEYS.annexA)
            );
        }
        return true;
    };

    const handleClick = (index) => {
        if (isReviewFlow) {
            if (index === activeIndex) return;
            // Leaving a finished document counts it as reviewed.
            if (
                activeIndex === DOC_ANNEX_A &&
                hasFinishedDoc(activeAirportId, SECTION_DOC_KEYS.annexA)
            ) {
                markDocComplete("annexA");
            }
            if (
                activeIndex === DOC_MAIN &&
                hasFinishedDoc(activeAirportId, SECTION_DOC_KEYS.main)
            ) {
                markDocComplete("main");
            }
            if (!hasAnnexA && index === DOC_ANNEX_A) {
                setActiveIndex(DOC_ANNEX_B);
                return;
            }
            setActiveIndex(index);
            return;
        }
        if (!hasAnnexA && index === DOC_ANNEX_A) {
            if (!canOpenDoc(DOC_ANNEX_B)) {
                setSectionGateMessage(
                    "Finish every Main Agreement article (Next section) before opening Annex B.",
                );
                return;
            }
            setActiveIndex(DOC_ANNEX_B);
            return;
        }
        if (!canOpenDoc(index)) {
            setSectionGateMessage(
                index === DOC_ANNEX_A
                    ? "Finish every Main Agreement article before opening Annex A."
                    : "Finish prior document sections before opening Annex B.",
            );
            return;
        }
        // If clicking on Annex B from Annex A, show summary
        if (hasAnnexA && index === DOC_ANNEX_B && activeIndex === DOC_ANNEX_A) {
            if (!hasVisitedAllDocSections(activeAirportId, SECTION_DOC_KEYS.annexA)) {
                setSectionGateMessage(
                    "Finish every Annex A subsection (Next section) before continuing.",
                );
                return;
            }
            setPendingIndex(index);
            setShowAnnexASummary(true);
        } else {
            setActiveIndex(index);
        }
    };

    const handleNext = () => {
        if (nextDoc == null) return;
        if (isReviewFlow) {
            // Leaving Annex A shows the summary of changes (no section gate for reviewers).
            if (activeIndex === DOC_ANNEX_A) {
                setPendingIndex(nextDoc);
            setShowAnnexASummary(true);
                return;
            }
            if (
                activeIndex === DOC_MAIN &&
                hasFinishedDoc(activeAirportId, SECTION_DOC_KEYS.main)
            ) {
                markDocComplete("main");
            }
            setActiveIndex(nextDoc);
            return;
        }
        if (hasAnnexA && activeIndex === DOC_ANNEX_A) {
            if (!hasVisitedAllDocSections(activeAirportId, SECTION_DOC_KEYS.annexA)) {
                setSectionGateMessage(
                    "Finish every Annex A subsection (use Next section) before continuing to Annex B.",
                );
                return;
            }
            setPendingIndex(nextDoc);
            setShowAnnexASummary(true);
            return;
        }
        if (activeIndex === DOC_MAIN) {
            if (!hasVisitedAllDocSections(activeAirportId, SECTION_DOC_KEYS.main)) {
                setSectionGateMessage(
                    "Finish every Main Agreement article (use Next section) before continuing.",
                );
                return;
            }
            markDocComplete("main");
            setActiveIndex(nextDoc);
            return;
        }
        setActiveIndex(nextDoc);
    };

    const handleConfirmSummary = () => {
        markDocComplete("annexA");
        setShowAnnexASummary(false);
        if (pendingIndex !== null) {
            setActiveIndex(pendingIndex);
            setPendingIndex(null);
        }
    };

    /** Open the Review & submit panel; count the current doc as reviewed if finished. */
    const openReviewPanel = () => {
        if (isReviewFlow) {
            if (
                activeIndex === DOC_ANNEX_A &&
                hasFinishedDoc(activeAirportId, SECTION_DOC_KEYS.annexA)
            ) {
                markDocComplete("annexA");
            }
            if (
                activeIndex === DOC_MAIN &&
                hasFinishedDoc(activeAirportId, SECTION_DOC_KEYS.main)
            ) {
                markDocComplete("main");
            }
        }
        setShowReview(true);
    };

    const handleAirportAnnexBComplete = () => {
        markDocComplete("annexB");
        if (!isMultiAirport && !flowMode) return;
        const draft = loadClientDraft();
        const nextIncomplete = selectedCities.find((c) => {
            if (String(c.airport_id) === String(activeAirportId)) return false;
            return !getAirportAgreementProgress(c.airport_id, draft).ready;
        });
        if (nextIncomplete) {
            switchAirport(nextIncomplete.airport_id);
            return;
        }
        setShowReview(true);
    };

    const runSubmitAirports = async (airportsToSubmit) => {
        if (!airportsToSubmit?.length) return;
        setSubmittingAirports(true);
        setSubmitError("");
        setSubmitNotice("");
        try {
            const results = await submitSghaForAirports(airportsToSubmit, {
                formData,
                userId,
                username,
                agreementYear: templateYear,
                annexATemplateContent: templateData,
                // Prefer create for multi-airport; single-edit id is only for amend flows.
                editingSubmissionId: isMultiAirport
                  ? null
                  : undefined,
            });
            const failed = results.filter((r) => !r.ok);
            results.filter((r) => r.ok).forEach((r) => {
                upsertAirportAgreementProgress(r.airportId, {
                    submitted: true,
                    submissionId: r.submissionId,
                    ready: true,
                    main: true,
                    annexA: true,
                    annexB: true,
                });
            });
            refreshProgress();
            if (failed.length && failed.length === results.length) {
                setSubmitError(failed[0].message || "Submit failed");
                return;
            }
            const allSubmitted = selectedCities.every(
                (c) => getAirportAgreementProgress(c.airport_id).submitted,
            );
            const submittedThisBatch =
                airportsToSubmit.length === selectedCities.length &&
                failed.length === 0;
            if (!isMultiAirport || allSubmitted || submittedThisBatch) {
                const draftId = getServerDraftId(loadClientDraft());
                if (draftId) {
                    try {
                        await markSghaDraftSubmitted(draftId);
                    } catch (e) {
                        console.warn("mark draft submitted failed", e);
                    }
                }
                clearClientDraft({ clearAnnexA: true });
                navigate(CLIENT_ROUTES.submissions, {
                    replace: true,
                    state: {
                        justSubmitted: true,
                        highlightSubmissionId: results.find((r) => r.ok)?.submissionId || null,
                    },
                });
            } else if (failed.length) {
                setSubmitError(
                    `${failed.length} airport(s) failed. Fix and retry those rows.`,
                );
            } else {
                setSubmitNotice(
                    `Submitted ${airportsToSubmit.map(airportChipLabel).join(", ")}. ` +
                        "Finish the other airports and submit them when ready.",
                );
            }
        } catch (e) {
            setSubmitError(e?.response?.data?.message || e?.message || "Submit failed");
        } finally {
            setSubmittingAirports(false);
        }
    };

    const handleCancelSummary = () => {
        setShowAnnexASummary(false);
        setPendingIndex(null);
    };

    // Annex A edits are saved to localStorage by the Annex A screen; recount changes when they land.
    useEffect(() => {
        if (!showChanges) return undefined;
        const onAnnexA = () => refreshProgress();
        window.addEventListener("annexAStatesUpdated", onAnnexA);
        return () => window.removeEventListener("annexAStatesUpdated", onAnnexA);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [showChanges]);

    const clauseTexts = useMemo(
        () => (Array.isArray(annexATemplate) ? annexAClauseTexts(annexATemplate) : {}),
        [annexATemplate],
    );

    /** Client changes per airport compared with what IndoThai sent: { [airportId]: { annexA, annexB, total } } */
    const reviewChanges = useMemo(() => {
        if (!showChanges || !Array.isArray(annexATemplate)) return {};
        const all = readAnnexAStates();
        const result = {};
        selectedCities.forEach((city) => {
            const key = String(city.airport_id);
            const base = flow?.baselineByAirport?.[key];
            if (!base) return;
            const state = sliceAnnexAAirportState(all, city.airport_id);
            const annexA = diffKeys(
                selectionKeySet(base.checkbox_selections),
                selectionKeySet(buildAnnexASubmissionSelections(annexATemplate, state)),
            );
            const annexB = diffKeys(
                base.aircraft_ids || [],
                (getAnnexBSelections(city.airport_id)?.selectedAircraftIds || []).map(String),
            );
            result[key] = { annexA, annexB, total: changeCount(annexA) + changeCount(annexB) };
        });
        return result;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [showChanges, annexATemplate, selectedCities, progressTick, activeIndex, showReview, showAnnexASummary]);

    const airportChangeBadge = (airportId) => {
        const c = reviewChanges[String(airportId)];
        if (!c) return null;
        return (
            <SghaChangeBadge
                added={c.annexA.added.length + c.annexB.added.length}
                removed={c.annexA.removed.length + c.annexB.removed.length}
            />
        );
    };

    const airportPayload = async (airport, aircraftCache = null) => {
        const cacheKey = String(airport.airport_id);
        let aircraftOptions = aircraftCache?.[cacheKey];
        if (!aircraftOptions) {
            try {
                aircraftOptions = await fetchAircraftOptionsWithFallback(airport.airport_id);
                if (aircraftCache) aircraftCache[cacheKey] = aircraftOptions;
            } catch (e) {
                aircraftOptions = [];
            }
        }
        return buildAirportSubmissionPayload({
            airport,
            formData,
            annexATemplateContent: annexATemplate,
            aircraftOptions,
        });
    };

    const isAirportReady = (airportId) => {
        const p = getAirportAgreementProgress(airportId);
        return !!(p.ready || (p.main && p.annexB && (!hasAnnexA || p.annexA)));
    };

    const finishFlow = (route, state) => {
        clearClientDraft({ clearAnnexA: true });
        clearWorkflowSession();
        navigate(route, { replace: true, state });
    };

    const runSendToClient = async (airportsToSend) => {
        if (!airportsToSend?.length) return;
        setSubmittingAirports(true);
        setSubmitError("");
        setSubmitNotice("");
        await stopWorkflowAutosave();
        try {
            const airports = [];
            for (const airport of airportsToSend) {
                const payload = await airportPayload(airport);
                airports.push({
                    submission_id: flow.submissionsByAirport?.[String(airport.airport_id)] || null,
                    checkbox_selections: payload.checkbox_selections,
                    form_details: payload.form_details,
                    aircraft_options: payload.aircraft_options,
                    clauses: clausesForAdminWorkflow(airport.airport_id),
                });
            }
            await workflowApi.send({
                client_registration_id: flow.client?.client_registration_id,
                agreement_year: templateYear,
                note: sendNote.trim() || null,
                review_by: reviewBy || null,
                airports,
                actor_name: username,
            });
            if (airportsToSend.length >= selectedCities.length) {
                finishFlow(WORKFLOW_ROUTES.adminInbox, { justSent: flow.client?.name || true });
                return;
            }
            // Sent rows left the draft; keep working on the rest.
            const left = selectedCities.length - airportsToSend.length;
            dropAirports(airportsToSend.map((a) => a.airport_id));
            setSubmitNotice(
                `Sent ${airportsToSend.map(airportChipLabel).join(", ")} to ${flow.client?.name || "the client"}. ` +
                    `${left} airport${left > 1 ? "s" : ""} still in this draft.`,
            );
            wfSignatureRef.current = "";
            wfStoppedRef.current = false;
        } catch (e) {
            wfStoppedRef.current = false;
            setSubmitError(e?.response?.data?.message || e?.message || "Send failed");
        } finally {
            setSubmittingAirports(false);
        }
    };

    const runSubmitReview = async (airportsToSubmit) => {
        if (!airportsToSubmit?.length) return;
        setSubmittingAirports(true);
        setSubmitError("");
        setSubmitNotice("");
        await stopWorkflowAutosave();
        try {
            for (const airport of airportsToSubmit) {
                const key = String(airport.airport_id);
                const submissionId = flow.submissionsByAirport?.[key];
                const payload = await airportPayload(airport);
                const clauses = clausesForSubmit(airport.airport_id, loadClientDraft());
                if (clauses.length) {
                    await api.post(`/api/client/annex-a-submissions/${submissionId}/custom-clauses`, {
                        clauses,
                    });
                }
                await workflowApi.submit(submissionId, {
                    checkbox_selections: payload.checkbox_selections,
                    form_details: payload.form_details,
                    aircraft_options: payload.aircraft_options,
                    client_changes: describeChanges({
                        baseline: flow.baselineByAirport?.[key],
                        checkboxSelections: payload.checkbox_selections,
                        aircraftOptions: payload.aircraft_options,
                        clauseTexts,
                    }),
                    actor_name: username,
                });
                upsertAirportAgreementProgress(airport.airport_id, {
                    submitted: true,
                    submissionId,
                    ready: true,
                });
            }
            refreshProgress();
            const allSubmitted = selectedCities.every(
                (c) => getAirportAgreementProgress(c.airport_id).submitted,
            );
            if (allSubmitted) {
                finishFlow(WORKFLOW_ROUTES.clientInbox, { justSubmitted: true });
            } else {
                const left = selectedCities.filter(
                    (c) => !getAirportAgreementProgress(c.airport_id).submitted,
                ).length;
                setSubmitNotice(
                    `Submitted ${airportsToSubmit.map(airportChipLabel).join(", ")} to IndoThai. ` +
                        `${left} airport${left > 1 ? "s" : ""} left — your progress on them is saved.`,
                );
                wfStoppedRef.current = false;
            }
        } catch (e) {
            wfStoppedRef.current = false;
            refreshProgress();
            setSubmitError(e?.response?.data?.message || e?.message || "Submit failed");
        } finally {
            setSubmittingAirports(false);
        }
    };

    const docPartRef = useRef(null);
    useLayoutEffect(() => {
        fitAgreementDocumentHeight(docPartRef.current);
    });
    useEffect(() => {
        const onResize = () => fitAgreementDocumentHeight(docPartRef.current);
        window.addEventListener("resize", onResize);
        const main = docPartRef.current?.closest("main.app-shell-main");
        const ro =
            main && typeof ResizeObserver !== "undefined"
                ? new ResizeObserver(onResize)
                : null;
        if (ro) ro.observe(main);
        return () => {
            window.removeEventListener("resize", onResize);
            if (ro) ro.disconnect();
        };
    }, []);

    if (missingContext) {
        return null;
    }
    
    const changeFooterNote =
        showChanges && reviewChanges[String(activeAirportId)] ? (
            <>
                {airportChipLabel(activeAirport)}:{" "}
                {reviewChanges[String(activeAirportId)]?.total ? (
                    <>
                        {airportChangeBadge(activeAirportId)}{" "}
                        {isAdminFlow
                            ? "since last sent to the client"
                            : "compared with IndoThai's version"}
                    </>
                ) : (
                    "no changes yet"
                )}
            </>
        ) : null;

    return (
        <div className="sgha-agreement-page">
            <Row>
                <Col md={12} lg={10}>
                    <ClientBreadcrumbs
                        backTo={detailsRoute}
                        backLabel={detailsLabel}
                        items={[
                            { label: "Home", to: isAdminFlow ? WORKFLOW_ROUTES.adminInbox : CLIENT_HOME },
                            { label: detailsLabel, to: detailsRoute },
                            { label: isReviewFlow ? "Review SGHA" : "Agreement" },
                        ]}
                    />
                </Col>
            </Row>
            {isAdminFlow && (
                <div className="alert alert-warning py-2">
                    Preparing this SGHA for <strong>{flow.client?.name || "the client"}</strong>.
                    Your ticks become IndoThai's proposal, which the client reviews and can change.
                </div>
            )}
            {isReviewFlow && (flow.returnNote || flow.note) && (
                <div className={`alert py-2 ${flow.returnNote ? "alert-danger" : "alert-info"}`}>
                    {flow.returnNote ? (
                        <>
                            <strong>Returned by IndoThai:</strong> “{flow.returnNote}”
                        </>
                    ) : (
                        <>
                            <strong>Note from IndoThai:</strong> “{flow.note}”
                        </>
                    )}
                </div>
            )}
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                <div className="d-flex flex-wrap align-items-center gap-2">
                    {!isMultiAirport ? (
                <span className="client-airport-chip">
                    <i className="pi pi-map-marker" />
                    {airportLabel}
                            {airportChangeBadge(activeAirportId)}
                </span>
                    ) : (
                        selectedCities.map((airport) => {
                            const prog = getAirportAgreementProgress(airport.airport_id);
                            const active =
                                String(airport.airport_id) === String(activeAirportId);
                            const copyNotes = copyReviewNotes(airport.airport_id);
                            const canRemove = !isReviewFlow && !prog.submitted;
                            return (
                                <span key={airport.airport_id} className="btn-group btn-group-sm">
                                    <button
                                        type="button"
                                        className={`btn btn-sm d-inline-flex align-items-center gap-1 ${
                                          active ? "btn-warning" : "btn-outline-secondary"
                                        }`}
                                        title={copyNotes.length ? `${copyNotes.join(" · ")} — needs review` : undefined}
                                        onClick={() => switchAirport(airport.airport_id)}
                                    >
                                        <i className={`pi ${prog.ready ? "pi-check" : "pi-map-marker"}`} />
                                        {airportChipLabel(airport)}
                                        <ProgressDots progress={prog} hasAnnexA={hasAnnexA} />
                                        {copyNotes.length > 0 && (
                                            <i className="pi pi-exclamation-circle text-danger" aria-label="Copied, needs review" />
                                        )}
                                        {airportChangeBadge(airport.airport_id)}
                                    </button>
                                    {canRemove && (
                                        <button
                                            type="button"
                                            className={`btn btn-sm ${active ? "btn-warning" : "btn-outline-secondary"}`}
                                            title={`Remove ${airportChipLabel(airport)}`}
                                            aria-label={`Remove ${airportChipLabel(airport)}`}
                                            onClick={() => setRemoveAirportTarget(airport)}
                                        >
                                            <i className="pi pi-times" style={{ fontSize: "0.7rem" }} />
                                        </button>
                                    )}
                                </span>
                            );
                        })
                    )}
                    {(isMultiAirport || flowMode) && (
                        <Button
                            type="button"
                            size="small"
                            outlined
                            severity={showReview ? "warning" : "secondary"}
                            label={isAdminFlow ? "Review & send" : "Review & submit"}
                            icon="pi pi-list"
                            onClick={openReviewPanel}
                        />
                    )}
            </div>
                <div className="d-flex flex-wrap align-items-center gap-2">
                    <span className="text-muted small">
                        {draftStatus === "saving" || savingExit
                            ? "Saving draft…"
                            : draftStatus === "saved" && draftSavedAt
                              ? `Draft autosaved ${formatDraftRelativeTime(draftSavedAt)}`
                              : draftStatus === "error"
                                ? "Draft save failed — retry with Save and exit"
                                : null}
                    </span>
                    <Button
                        label={isAdminFlow ? "Save draft and exit" : "Save and exit"}
                        icon="pi pi-save"
                        outlined
                        severity="secondary"
                        className="py-2"
                        loading={savingExit}
                        disabled={submittingAirports}
                        onClick={handleSaveAndExit}
                    />
                </div>
            </div>
            {submitError && !showReview && (
                <div className="alert alert-danger py-2 mb-3">{submitError}</div>
            )}

            {showReview && isAdminFlow ? (
                <div className="border rounded p-3 mb-3 bg-white">
                    <h5 className="mb-2">Send to {flow.client?.name || "client"}</h5>
                    <p className="text-muted mb-3">
                        These selections become IndoThai's proposal. The client reviews them,
                        changes what they need and submits back to you. Each airport is its own SGHA:
                        send the finished ones now and the rest stay in this draft.
                    </p>
                    {submitError && (
                        <div className="alert alert-danger py-2">{submitError}</div>
                    )}
                    {submitNotice && (
                        <div className="alert alert-success py-2">{submitNotice}</div>
                    )}
                    <div className="d-flex flex-column gap-2 mb-3">
                        {selectedCities.map((airport) => {
                            const prog = getAirportAgreementProgress(airport.airport_id);
                            const ready = isAirportReady(airport.airport_id);
                            const clauseCount = listIndoThaiClauses(airport.airport_id).length;
                            const copyNotes = copyReviewNotes(airport.airport_id);
                            return (
                                <div
                                    key={`send-${airport.airport_id}`}
                                    className="d-flex flex-wrap justify-content-between align-items-center gap-2 border-bottom pb-2"
                                >
                                    <div>
                                        <strong>{airportChipLabel(airport)}</strong>
                                        <ProgressDots progress={prog} hasAnnexA={hasAnnexA} />
                                        <div className="text-muted small">
                                            {ready ? "Ready to send" : "Not finished — open the airport to continue"}
                                        </div>
                                        {reviewChanges[String(airport.airport_id)] && (
                                            <div className="text-muted small">
                                                {reviewChanges[String(airport.airport_id)].total ? (
                                                    <>
                                                        {airportChangeBadge(airport.airport_id)} since last sent
                                                    </>
                                                ) : (
                                                    "No changes since last sent"
                                                )}
                                            </div>
                                        )}
                                        {copyNotes.map((note) => (
                                            <div key={note} className="small text-danger">
                                                <i className="pi pi-exclamation-circle me-1" />
                                                {note} — needs review
                                            </div>
                                        ))}
                                        {clauseCount > 0 && (
                                            <div className="text-muted small">
                                                {clauseCount} IndoThai custom clause
                                                {clauseCount > 1 ? "s" : ""} will be sent as approved
                                            </div>
                                        )}
                                    </div>
                                    <div className="d-flex gap-2">
                                        {selectedCities.length > 1 && (
                                            <Button
                                                label="Remove"
                                                size="small"
                                                text
                                                severity="danger"
                                                disabled={submittingAirports}
                                                onClick={() => setRemoveAirportTarget(airport)}
                                            />
                                        )}
                                        {ready ? (
                                            <Button
                                                label="Send this airport"
                                                size="small"
                                                outlined
                                                severity="warning"
                                                disabled={submittingAirports || (!annexATemplate && hasAnnexA)}
                                                onClick={() => runSendToClient([airport])}
                                            />
                                        ) : (
                                            <Button
                                                label="Continue"
                                                size="small"
                                                outlined
                                                onClick={() => continueAirport(airport.airport_id)}
                                            />
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                    <label className="form-label fw-semibold" htmlFor="sgha-send-note">
                        Note to the client <span className="text-muted fw-normal">(optional)</span>
                    </label>
                    <textarea
                        id="sgha-send-note"
                        className="form-control mb-2"
                        rows={3}
                        value={sendNote}
                        onChange={(e) => setSendNote(e.target.value)}
                    />
                    <div className="d-flex flex-wrap align-items-end gap-3 mb-3">
                        <div>
                            <label className="form-label fw-semibold" htmlFor="sgha-review-by">
                                Review by
                            </label>
                            <input
                                id="sgha-review-by"
                                type="date"
                                className="form-control"
                                value={reviewBy}
                                onChange={(e) => setReviewBy(e.target.value)}
                            />
                        </div>
                        <span className="text-muted small">
                            The client sees it in their Submission inbox. You can recall it until they submit.
                        </span>
                    </div>
                    <div className="d-flex flex-wrap gap-2 justify-content-end">
                        <Button
                            label="Back to agreement"
                            outlined
                            severity="secondary"
                            onClick={() => setShowReview(false)}
                        />
                        {(() => {
                            const readyCities = selectedCities.filter((c) => isAirportReady(c.airport_id));
                            const allReady = readyCities.length === selectedCities.length;
                            return (
                                <Button
                                    label={
                                        allReady
                                            ? `Send to client (${readyCities.length})`
                                            : `Send ${readyCities.length} ready of ${selectedCities.length}`
                                    }
                                    icon="pi pi-send"
                                    severity="warning"
                                    loading={submittingAirports}
                                    disabled={
                                        submittingAirports ||
                                        (!annexATemplate && hasAnnexA) ||
                                        !readyCities.length
                                    }
                                    onClick={() => runSendToClient(readyCities)}
                                />
                            );
                        })()}
                    </div>
                </div>
            ) : showReview && isReviewFlow ? (
                <div className="border rounded p-3 mb-3 bg-white">
                    <h5 className="mb-2">Review and submit</h5>
                    <p className="text-muted mb-3">
                        Send your changes back to IndoThai. An airport with no changes is accepted as they sent it.
                        You can submit airports one at a time — the rest keep your progress.
                    </p>
                    {submitError && (
                        <div className="alert alert-danger py-2">{submitError}</div>
                    )}
                    {submitNotice && (
                        <div className="alert alert-success py-2">{submitNotice}</div>
                    )}
                    <div className="table-responsive mb-3">
                        <table className="table table-sm align-middle mb-0">
                            <thead>
                                <tr>
                                    <th>Airport</th>
                                    <th>Annex A changes</th>
                                    <th>Annex B changes</th>
                                    <th>Custom clauses</th>
                                    <th>Status</th>
                                    <th />
                                </tr>
                            </thead>
                            <tbody>
                                {selectedCities.map((airport) => {
                                    const prog = getAirportAgreementProgress(airport.airport_id);
                                    const ready = isAirportReady(airport.airport_id);
                                    const c = reviewChanges[String(airport.airport_id)];
                                    const clauseCount = listClientPendingClauses(airport.airport_id).length;
                                    const indoThaiClauseCount = listIndoThaiClauses(airport.airport_id).length;
                                    const changed = (c?.total || 0) + clauseCount > 0;
                                    return (
                                        <tr key={`submit-${airport.airport_id}`}>
                                            <td>
                                                <strong>{airportChipLabel(airport)}</strong>
                                                <ProgressDots progress={prog} hasAnnexA={hasAnnexA} />
                                            </td>
                                            <td>
                                                <SghaChangeBadge
                                                    added={c?.annexA.added.length || 0}
                                                    removed={c?.annexA.removed.length || 0}
                                                    emptyLabel="No changes"
                                                />
                                            </td>
                                            <td>
                                                <SghaChangeBadge
                                                    added={c?.annexB.added.length || 0}
                                                    removed={c?.annexB.removed.length || 0}
                                                    emptyLabel="No changes"
                                                />
                                            </td>
                                            <td>
                                                {clauseCount ? (
                                                    <span className="small">{clauseCount} · Awaiting IndoThai</span>
                                                ) : (
                                                    <span className="text-muted small">None</span>
                                                )}
                                                {indoThaiClauseCount > 0 && (
                                                    <div className="small text-muted">
                                                        {indoThaiClauseCount} IndoThai clause{indoThaiClauseCount > 1 ? "s" : ""}
                                                    </div>
                                                )}
                                            </td>
                                            <td className="small">
                                                {prog.submitted
                                                    ? changed
                                                        ? "Changes submitted"
                                                        : "Accepted as sent"
                                                    : !ready
                                                      ? "Not reviewed yet"
                                                      : changed
                                                        ? `${(c?.total || 0) + clauseCount} change(s)`
                                                        : "No changes"}
                                                {!prog.submitted &&
                                                    copyReviewNotes(airport.airport_id).map((note) => (
                                                        <div key={note} className="text-danger">
                                                            {note} — needs review
                                                        </div>
                                                    ))}
                                            </td>
                                            <td className="text-end">
                                                {prog.submitted ? (
                                                    <span className="text-muted small">With IndoThai</span>
                                                ) : !ready ? (
                                                    <Button
                                                        label="Continue"
                                                        size="small"
                                                        outlined
                                                        onClick={() => continueAirport(airport.airport_id)}
                                                    />
                                                ) : (
                                                    <Button
                                                        label={changed ? "Submit changes" : "Accept as sent"}
                                                        size="small"
                                                        severity={changed ? "warning" : "secondary"}
                                                        outlined={!changed}
                                                        loading={submittingAirports}
                                                        onClick={() => runSubmitReview([airport])}
                                                    />
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                    <div className="d-flex flex-wrap gap-2 justify-content-end">
                        <Button
                            label="Back to the agreement"
                            outlined
                            severity="secondary"
                            onClick={() => setShowReview(false)}
                        />
                        {(() => {
                            const left = selectedCities.filter(
                                (c) => !getAirportAgreementProgress(c.airport_id).submitted,
                            );
                            const readyLeft = left.filter((c) => isAirportReady(c.airport_id));
                            return (
                                <Button
                                    label={
                                        readyLeft.length === left.length
                                            ? `Submit all (${left.length})`
                                            : `Submit ${readyLeft.length} ready of ${left.length}`
                                    }
                                    icon="pi pi-send"
                                    severity="warning"
                                    loading={submittingAirports}
                                    disabled={
                                        submittingAirports ||
                                        (!annexATemplate && hasAnnexA) ||
                                        !readyLeft.length
                                    }
                                    onClick={() => runSubmitReview(readyLeft)}
                                />
                            );
                        })()}
                    </div>
                </div>
            ) : showReview && isMultiAirport ? (
                <div className="border rounded p-3 mb-3 bg-white">
                    <h5 className="mb-2">Review & submit</h5>
                    <p className="text-muted mb-3">
                        Each airport becomes its own Pending submission. Submit the ready ones now
                        and come back for the rest, or remove an airport you no longer need.
                    </p>
                    {submitError && (
                        <div className="alert alert-danger py-2">{submitError}</div>
                    )}
                    {submitNotice && (
                        <div className="alert alert-success py-2">{submitNotice}</div>
                    )}
                    <div className="d-flex flex-column gap-2 mb-3">
                        {selectedCities.map((airport) => {
                            const prog = getAirportAgreementProgress(airport.airport_id);
                            const ready = isAirportReady(airport.airport_id);
                            const copyNotes = prog.submitted ? [] : copyReviewNotes(airport.airport_id);
                            return (
                                <div
                                    key={`review-${airport.airport_id}`}
                                    className="d-flex flex-wrap justify-content-between align-items-center gap-2 border-bottom pb-2"
                                >
                                    <div>
                                        <strong>{airportChipLabel(airport)}</strong>
                                        <ProgressDots progress={prog} hasAnnexA={hasAnnexA} />
                                        <div className="text-muted small">
                                            {prog.submitted
                                                ? "Submitted"
                                                : ready
                                                  ? "Ready to submit"
                                                  : "Not finished — open the airport tab to continue"}
                                        </div>
                                        {copyNotes.map((note) => (
                                            <div key={note} className="small text-danger">
                                                <i className="pi pi-exclamation-circle me-1" />
                                                {note} — needs review
                                            </div>
                                        ))}
                                        {(() => {
                                            const clauseCount = listClientPendingClauses(
                                              airport.airport_id,
                                            ).length;
                                            const indoThaiClauseCount = listIndoThaiClauses(
                                              airport.airport_id,
                                            ).length;
                                            if (!clauseCount && !indoThaiClauseCount) return null;
                                            return (
                                              <div className="small mt-1">
                                                {clauseCount > 0 && (
                                                  <>Custom clauses: {clauseCount} · Awaiting admin</>
                                                )}
                                                {clauseCount > 0 && indoThaiClauseCount > 0 && <br />}
                                                {indoThaiClauseCount > 0 && (
                                                  <>IndoThai clauses: {indoThaiClauseCount}</>
                                                )}
                                              </div>
                                            );
                                        })()}
                                    </div>
                                    <div className="d-flex gap-2">
                                        {!prog.submitted && selectedCities.length > 1 && (
                                            <Button
                                                label="Remove"
                                                size="small"
                                                text
                                                severity="danger"
                                                disabled={submittingAirports}
                                                onClick={() => setRemoveAirportTarget(airport)}
                                            />
                                        )}
                                        {!ready && !prog.submitted && (
                                            <Button
                                                label="Continue"
                                                size="small"
                                                outlined
                                                onClick={() => continueAirport(airport.airport_id)}
                                            />
                                        )}
                                        {ready && !prog.submitted && (
                                            <Button
                                                label="Submit"
                                                size="small"
                                                severity="warning"
                                                loading={submittingAirports}
                                                onClick={() => runSubmitAirports([airport])}
                                            />
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                    <div className="d-flex flex-wrap gap-2 justify-content-end">
                        <Button
                            label="Back to agreement"
                            outlined
                            severity="secondary"
                            onClick={() => setShowReview(false)}
                        />
                        {(() => {
                            const readyCities = selectedCities.filter(
                                (c) =>
                                    isAirportReady(c.airport_id) &&
                                    !getAirportAgreementProgress(c.airport_id).submitted,
                            );
                            return (
                                <Button
                                    label={`Submit all ready (${readyCities.length})`}
                                    icon="pi pi-send"
                                    severity="warning"
                                    loading={submittingAirports}
                                    disabled={submittingAirports || !readyCities.length}
                                    onClick={() => runSubmitAirports(readyCities)}
                                />
                            );
                        })()}
                    </div>
                </div>
            ) : (
            <>
            <ClientFlowStepper
                steps={agreementSteps}
                activeIndex={stepperIndex}
                onSelect={(index) => handleClick(agreementSteps[index]?.docIndex)}
            />
            {isMultiAirport && (() => {
                const kind =
                    activeIndex === DOC_MAIN ? "M" : activeIndex === DOC_ANNEX_A ? "A" : "B";
                const kindLabel = COPY_PART_LABEL[kind];
                const activeProg = getAirportAgreementProgress(activeAirportId);
                const copiedFrom = activeProg[ANNEX_DOC_KEY[kind]]
                    ? null
                    : activeProg.copiedFrom?.[kind];
                const undoHere = copyUndo?.kind === kind ? copyUndo : null;
                return (
                    <>
                        <div className="sgha-copybar">
                            <span className="sgha-copybar-lbl">
                                {kindLabel} copy tools
                            </span>
                            <Button
                                type="button"
                                size="small"
                                severity="warning"
                                label="Copy from a filled SGHA…"
                                icon="pi pi-download"
                                onClick={() => openCopyModal(kind, "from")}
                            />
                            <Button
                                type="button"
                                size="small"
                                outlined
                                severity="secondary"
                                label="Copy to other airports…"
                                icon="pi pi-copy"
                                onClick={() => openCopyModal(kind, "to")}
                            />
                            <Button
                                type="button"
                                size="small"
                                text
                                severity="secondary"
                                label="Reset"
                                className="ms-auto"
                                onClick={() => resetCurrentAnnex(kind)}
                            />
                        </div>
                        {undoHere && (
                            <div className="sgha-copy-banner d-flex flex-wrap align-items-center gap-2">
                                <span>
                                    Copied {kindLabel} from <strong>{undoHere.srcLabel}</strong> to{" "}
                                    {undoHere.entries.length} airport{undoHere.entries.length > 1 ? "s" : ""}.
                                    Each one has to be reviewed before it can be sent.
                                </span>
                                <span className="ms-auto d-inline-flex gap-1">
                                    <Button
                                        type="button"
                                        size="small"
                                        text
                                        severity="warning"
                                        label="Undo copy"
                                        icon="pi pi-undo"
                                        onClick={undoAgreementCopy}
                                    />
                                    <Button
                                        type="button"
                                        size="small"
                                        text
                                        severity="secondary"
                                        icon="pi pi-times"
                                        aria-label="Dismiss"
                                        onClick={() => setCopyUndo(null)}
                                    />
                                </span>
                            </div>
                        )}
                        {copiedFrom && (
                            <div className="sgha-copy-banner">
                                <i className="pi pi-exclamation-circle me-1" />
                                Copied from <strong>{copiedFrom}</strong> — needs review. Go through each section
                                and change anything that differs at <strong>{airportLabel}</strong>.
                            </div>
                        )}
                    </>
                );
            })()}
            <Row className="mt-2 mx-0">
                <TabView>
                    <TabPanel 
                        header={
                            <div className="flex align-items-center gap-2">
                                <span>{airportLabel}</span>
                            </div>
                        }
                    >
                        <div className="mx-0 mt-0 documentPart" ref={docPartRef}>
                            {/* Left Menu — ordered per flow; admin locks forward docs until prior sections visited */}
                            <div className="side-div">
                                <ul>
                                {docOrder.map((docIndex) => {
                                    const locked = !canOpenDoc(docIndex);
                                    return (
                                        <li key={docIndex}>
                                    <a
                                    href="#!"
                                            className={`${activeIndex === docIndex ? "active" : ""} ${
                                              locked ? "text-muted" : ""
                                            }`}
                                            onClick={(e) => {
                                              e.preventDefault();
                                              handleClick(docIndex);
                                            }}
                                            title={
                                              locked
                                                ? docIndex === DOC_ANNEX_A
                                                  ? "Locked until Main Agreement sections are finished"
                                                  : "Locked until prior document sections are finished"
                                                : undefined
                                            }
                                            >
                                            {locked ? (
                                              <i className="pi pi-lock me-1" style={{ fontSize: 11 }} />
                                            ) : null}
                                            {DOC_META[docIndex].label}
                                    </a>
                                </li>
                                    );
                                })}
                                </ul>
                                
                            </div>

                            {/* Right Content — fixed height; article body scrolls inside */}
                            <div className="main-div">
                                <div className="main-div__scroll">
                                <AnimatePresence mode="wait">
                                {activeIndex === DOC_MAIN && (
                                    <motion.div
                                    key="main"
                                    initial={{ x: 100, opacity: 0 }}
                                    animate={{ x: 0, opacity: 1 }}
                                    exit={{ x: -100, opacity: 0 }}
                                    transition={{ duration: 0.4 }}
                                    className="content-box"
                                    >
                                    <Sgha_mainagreemment
                                      key={`main-${activeAirportId}`}
                                      templateYear={templateYear}
                                      templateName={templateName}
                                      selectedCities={scopedCities}
                                      formData={formData}
                                      airportId={activeAirportId}
                                      onSectionCursorChange={refreshProgress}
                                      canEditParties={isAdminFlow}
                                      onPartiesChange={(overrides) =>
                                        savePartiesOverride(activeAirport?.airport_id ?? activeAirportId, overrides)
                                      }
                                      nextDocLabel={nextDoc != null ? DOC_META[nextDoc].label : null}
                                      onNextDoc={nextDoc != null ? handleNext : null}
                                      footerNote={changeFooterNote}
                                    />

                                    </motion.div>
                                )}


                                {hasAnnexA && activeIndex === DOC_ANNEX_A && (
                                    <motion.div
                                    key={`annex-a-${activeAirportId}-${copyTick}`}
                                    initial={{ x: 100, opacity: 0 }}
                                    animate={{ x: 0, opacity: 1 }}
                                    exit={{ x: -100, opacity: 0 }}
                                    transition={{ duration: 0.4 }}
                                    className="content-box"
                                    >
                                    <Sgha_annexA
                                      templateYear={templateYear}
                                      templateName={templateName}
                                      airportId={activeAirportId}
                                      airports={selectedCities}
                                      formData={formData}
                                      onSectionCursorChange={refreshProgress}
                                      reviewBaseline={
                                        showChanges
                                          ? flow?.baselineByAirport?.[String(activeAirportId)]
                                              ?.checkbox_selections || null
                                          : null
                                      }
                                      reviewAudience={isAdminFlow ? "admin" : "client"}
                                      lockServiceTypes={isReviewFlow}
                                      hideIntro={isReviewFlow}
                                      nextDocLabel={nextDoc != null ? DOC_META[nextDoc].label : null}
                                      onNextDoc={nextDoc != null ? handleNext : null}
                                      footerNote={changeFooterNote}
                                    />

                                    </motion.div>
                                )}



                                {activeIndex === DOC_ANNEX_B && (
                                    <motion.div
                                    key={`annex-b-${activeAirportId}-${copyTick}`}
                                    initial={{ x: 100, opacity: 0 }}
                                    animate={{ x: 0, opacity: 1 }}
                                    exit={{ x: -100, opacity: 0 }}
                                    transition={{ duration: 0.4 }}
                                    className="content-box"
                                    >
                                    <Sgha_annexB
                                      templateYear={templateYear}
                                      templateName={templateName}
                                      formData={formData}
                                      selectedCities={scopedCities}
                                      airports={selectedCities}
                                      airportId={activeAirportId}
                                      multiMode={isMultiAirport || !!flowMode}
                                      onAirportComplete={handleAirportAnnexBComplete}
                                      onSectionCursorChange={refreshProgress}
                                      reviewBaselineAircraftIds={
                                        isReviewFlow
                                          ? flow.baselineByAirport?.[String(activeAirportId)]
                                              ?.aircraft_ids || []
                                          : showChanges
                                            ? flow?.baselineByAirport?.[String(activeAirportId)]
                                                ?.aircraft_ids || null
                                            : null
                                      }
                                      keepOwnAircraft={isReviewFlow}
                                      footerNote={changeFooterNote}
                                    />

                                    </motion.div>
                                )}
                                </AnimatePresence>
                                </div>

                            </div>
                        </div>
                    </TabPanel>
                </TabView>
            </Row>
            </>
            )}
            <Dialog
                visible={!!sectionGateMessage}
                onHide={() => setSectionGateMessage("")}
                header="Finish this section first"
                style={{ width: "28rem" }}
                modal
                className="sgha-agreement-dialog"
                footer={
                    <Button
                        label="OK"
                        severity="warning"
                        onClick={() => setSectionGateMessage("")}
                        autoFocus
                    />
                }
            >
                <p className="mb-0">{sectionGateMessage}</p>
            </Dialog>
            {/* Annex A Summary Dialog */}
            <Dialog
                visible={showAnnexASummary}
                onHide={handleCancelSummary}
                header={`Annex A Summary — ${airportLabel}`}
                style={{ width: '80vw', maxWidth: '900px' }}
                modal
                className="annex-a-summary-dialog sgha-agreement-dialog"
                footer={
                    <div>
                        <Button 
                            label="Cancel" 
                            icon="pi pi-times" 
                            onClick={handleCancelSummary} 
                            className="p-button-text" 
                        />
                        <Button 
                            label={
                                pendingIndex != null
                                    ? `Continue to ${DOC_META[pendingIndex].label}`
                                    : "Continue"
                            }
                            icon="pi pi-check" 
                            onClick={handleConfirmSummary} 
                            autoFocus 
                            severity="warning"
                        />
                    </div>
                }
            >
                <style>{`
                    /* Complete CSS for Annex A Summary Dialog - Aggressive selectors with !important */
                    /* Target PrimeReact Dialog structure */
                    .annex-a-summary-dialog .p-dialog-content .legal-section .clauses,
                    .annex-a-summary-dialog .legal-section .clauses {
                        list-style: none !important;
                        padding-left: 0 !important;
                        margin: 0.25rem 0 0 !important;
                    }
                    
                    .annex-a-summary-dialog .p-dialog-content .legal-section .clause,
                    .annex-a-summary-dialog .legal-section .clause {
                        margin: 0.35rem 0 !important;
                        font-size: 13px !important;
                    }
                    
                    .annex-a-summary-dialog .p-dialog-content .legal-section .num,
                    .annex-a-summary-dialog .legal-section .num {
                        font-weight: 600 !important;
                        margin-right: 0.35rem !important;
                        white-space: nowrap !important;
                        font-size: 13px !important;
                    }
                    
                    .annex-a-summary-dialog .p-dialog-content .legal-section .clause > .num,
                    .annex-a-summary-dialog .legal-section .clause > .num {
                        display: inline-block !important;
                        min-width: 3.2rem !important;
                    }
                    
                    /* CRITICAL: Nested sub-items indentation - Override .p-dialog-content ul padding-left: 0 */
                    .annex-a-summary-dialog .p-dialog-content .legal-section .sub,
                    .annex-a-summary-dialog .p-dialog-content .legal-section .sub.alpha,
                    .annex-a-summary-dialog .p-dialog-content .legal-section .sub.decimal,
                    .annex-a-summary-dialog .legal-section .sub,
                    .annex-a-summary-dialog .legal-section .sub.alpha,
                    .annex-a-summary-dialog .legal-section .sub.decimal {
                        list-style: none !important;
                        padding-left: 3.5rem !important;
                        margin-top: 0.5rem !important;
                    }
                    
                    /* Target nested ol inside clause div with multiple selector variations */
                    .annex-a-summary-dialog .p-dialog-content .legal-section .clause > div > ol.sub,
                    .annex-a-summary-dialog .p-dialog-content .legal-section .clause > div > ol.sub.alpha,
                    .annex-a-summary-dialog .p-dialog-content .legal-section .clause > div > ol.sub.decimal,
                    .annex-a-summary-dialog .legal-section .clause > div > ol.sub,
                    .annex-a-summary-dialog .legal-section .clause > div > ol.sub.alpha,
                    .annex-a-summary-dialog .legal-section .clause > div > ol.sub.decimal,
                    .annex-a-summary-dialog .p-dialog-content ol.sub,
                    .annex-a-summary-dialog .p-dialog-content ol.sub.alpha {
                        padding-left: 3.5rem !important;
                        margin-top: 0.5rem !important;
                        list-style: none !important;
                    }
                    
                    .annex-a-summary-dialog .p-dialog-content .legal-section .sub li,
                    .annex-a-summary-dialog .legal-section .sub li {
                        margin: 0.2rem 0 !important;
                        font-size: 13px !important;
                    }
                    
                    .annex-a-summary-dialog .p-dialog-content .legal-section .sub .num,
                    .annex-a-summary-dialog .legal-section .sub .num {
                        margin-right: 0.35rem !important;
                        font-size: 13px !important;
                    }
                `}</style>
                <div className="annex-a-summary-content" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
                    {isReviewFlow && (() => {
                        const diff = reviewChanges[String(activeAirportId)]?.annexA || { added: [], removed: [] };
                        const rows = [
                            ...diff.added.map((key) => ({ key, state: "add" })),
                            ...diff.removed.map((key) => ({ key, state: "rem" })),
                        ];
                        return (
                            <>
                                <p className="text-muted small mb-2">
                                    Only what you changed from IndoThai's version. Everything else stays as they proposed.
                                </p>
                                <div className="btn-group mb-3" role="group">
                                    <button
                                        type="button"
                                        className={`btn btn-sm ${summaryView === "changes" ? "btn-warning" : "btn-outline-secondary"}`}
                                        onClick={() => setSummaryView("changes")}
                                    >
                                        Your changes ({rows.length})
                                    </button>
                                    <button
                                        type="button"
                                        className={`btn btn-sm ${summaryView === "all" ? "btn-warning" : "btn-outline-secondary"}`}
                                        onClick={() => setSummaryView("all")}
                                    >
                                        Everything
                                    </button>
                                </div>
                                {summaryView === "changes" && (
                                    rows.length ? (
                                        <SectionChangeSummary
                                            changes={{
                                                annexA: {
                                                    added: diff.added.map((key) => ({ key, text: clauseTexts[key] || "" })),
                                                    removed: diff.removed.map((key) => ({ key, text: clauseTexts[key] || "" })),
                                                },
                                            }}
                                        />
                                    ) : (
                                        <div className="alert alert-light border">
                                            No changes. {airportLabel} will be accepted as IndoThai sent it.
                                        </div>
                                    )
                                )}
                            </>
                        );
                    })()}
                    {(!isReviewFlow || summaryView === "all") && (
                    <>
                    <h5 className="mb-3">Summary of Items in Annex A</h5>
                    
                    {loadingTemplate && annexASummary.sections.length === 0 && annexASummary.serviceTypes.length === 0 && (
                        <div className="text-center p-4">
                            <i className="pi pi-spin pi-spinner me-2"></i>
                            Loading summary...
                        </div>
                    )}
                    {(annexASummary.sections.length > 0 || annexASummary.serviceTypes.length > 0) && (
                        <>
                            {loadingTemplate && (
                                <p className="text-muted small mb-2">
                                    <i className="pi pi-spin pi-spinner me-1"></i> Loading full item text from template...
                                </p>
                            )}
                            {/* Service Types */}
                            {annexASummary.serviceTypes.length > 0 && (
                                <div className="mb-4">
                                    <h6 className="text-primary mb-2">Service Types:</h6>
                                    <div className="d-flex gap-2 flex-wrap">
                                        {annexASummary.serviceTypes.map((type, idx) => (
                                            <Badge key={idx} value={type} severity="info" className="me-2" />
                                        ))}
                                    </div>
                                </div>
                            )}

                            {/* Sections */}
                            {annexASummary.sections.length > 0 && (
                                <div>
                                    <h6 className="text-primary mb-3">Sections and Items:</h6>
                                    {annexASummary.sections.map((sectionData, idx) => {
                                        // Render items recursively using simple nested HTML structure
                                        const renderItems = (items, level = 0) => {
                                            if (!items || items.length === 0) return null;
                                            
                                            const listClass = level === 0 ? 'clauses' : level === 1 ? 'sub alpha' : 'sub decimal';
                                            
                                            // Apply inline style for nested lists as final fallback (highest specificity)
                                            const listStyle = level > 0 ? {
                                                listStyle: 'none',
                                                paddingLeft: '3.5rem',
                                                marginTop: '0.5rem'
                                            } : {};
                                            
                                            return (
                                                <ol className={listClass} style={listStyle}>
                                                    {items.map((item, itemIdx) => {
                                                        // If item has sub-items, use simple nested structure
                                                        if (item.subItems && item.subItems.length > 0) {
                                                            return (
                                                                <li key={itemIdx} className={level === 0 ? "clause d-flex align-items-start gap-2" : "d-flex align-items-start gap-2"}>
                                                                    <i className="pi pi-check-circle text-success me-2" style={{ marginTop: '2px', flexShrink: 0 }}></i>
                                                                    <div>
                                                                        <span>
                                                                            <span className="num">{item.number}</span> {item.text}
                                                                        </span>
                                                                        {renderItems(item.subItems, level + 1)}
                                                                    </div>
                                                                </li>
                                                            );
                                                        } else {
                                                            // Item without sub-items
                                                            return (
                                                                <li key={itemIdx} className={level === 0 ? "clause d-flex align-items-start gap-2" : "d-flex align-items-start gap-2"}>
                                                                    <i className="pi pi-check-circle text-success me-2" style={{ marginTop: '2px', flexShrink: 0 }}></i>
                                                                    <div>
                                                                        <span>
                                                                            <span className="num">{item.number}</span> {item.text}
                                                                        </span>
                                                                    </div>
                                                                </li>
                                                            );
                                                        }
                                                    })}
                                                </ol>
                                            );
                                        };
                                        
                                        return (
                                            <div key={idx} className="mb-4 p-3 border rounded legal-section" style={{ backgroundColor: '#f8f9fa' }}>
                                                <h6 className="mb-3 text-dark fw-bold">{sectionData.section}</h6>
                                                {renderItems(sectionData.items, 0)}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </>
                            )}
                        </>
                    )}
                </div>
            </Dialog>

            <Dialog
                header={
                    copyModal
                        ? copyModal.mode === "to"
                            ? `Copy ${airportLabel} ${COPY_PART_LABEL[copyModal.kind] || ""} to other airports`
                            : `Copy ${COPY_PART_LABEL[copyModal.kind] || ""} into ${airportLabel}`
                        : ""
                }
                visible={!!copyModal}
                style={{ width: "min(520px, 95vw)" }}
                className="sgha-agreement-dialog"
                onHide={() => setCopyModal(null)}
                footer={
                    <div className="d-flex justify-content-end gap-2">
                        <Button
                            label="Cancel"
                            outlined
                            severity="secondary"
                            onClick={() => setCopyModal(null)}
                        />
                        <Button
                            label={
                                copyModal?.mode === "to"
                                    ? `Copy to ${copyModal.targetIds?.length || 0} airport${copyModal.targetIds?.length === 1 ? "" : "s"}`
                                    : `Copy ${COPY_PART_LABEL[copyModal?.kind] || ""}`
                            }
                            severity="warning"
                            disabled={!isCopyModalSourceReady(copyModal) || !copyModal?.targetIds?.length}
                            onClick={applyAgreementCopy}
                        />
                    </div>
                }
            >
                {copyModal && (() => {
                    const others = selectedCities.filter((c) => String(c.airport_id) !== String(activeAirportId));
                    const isTo = copyModal.mode === "to";
                    const kindLabel = COPY_PART_LABEL[copyModal.kind] || "";
                    const filledOthers = others.filter((c) =>
                        isCopySourceFilled(c.airport_id, copyModal.kind),
                    );
                    const sourceFilled = isCopyModalSourceReady(copyModal);
                    const ready = sourceFilled;
                    return (
                        <div>
                            {ready && (
                                <p className="text-muted small mb-2">
                                    {isTo
                                        ? copyModal.kind === "M"
                                            ? `Choose the airports that should start from ${airportLabel}'s Main Agreement parties and custom clauses.`
                                            : `Choose the airports that should start from ${airportLabel}'s Annex ${copyModal.kind} selection.`
                                        : `Choose a filled SGHA to start from.`}
                                    {" "}You can edit everything afterwards, and you will be asked to review it after copying.
                                </p>
                            )}
                            {isTo ? (
                                sourceFilled ? (
                                    <div>
                                        <div className="sgha-copy-sec">
                                            <span>Copy to</span>
                                            <Button
                                                type="button"
                                                size="small"
                                                text
                                                label={copyModal.targetIds.length === others.length ? "Clear" : "Select all"}
                                                onClick={() =>
                                                    setCopyModal((prev) => ({
                                                        ...prev,
                                                        targetIds:
                                                            prev.targetIds.length === others.length
                                                                ? []
                                                                : others.map((c) => c.airport_id),
                                                    }))
                                                }
                                            />
                                        </div>
                                        <div className="d-flex flex-column gap-2">
                                            {others.map((c) => {
                                                const checked = copyModal.targetIds.includes(c.airport_id);
                                                return (
                                                    <label
                                                        key={c.airport_id}
                                                        className={`sgha-copy-row ${checked ? "is-on" : ""}`}
                                                    >
                                                        <span className="d-flex align-items-center gap-2">
                                                            <Checkbox
                                                                checked={checked}
                                                                onChange={(e) =>
                                                                    setCopyModal((prev) => ({
                                                                        ...prev,
                                                                        targetIds: e.checked
                                                                            ? [...prev.targetIds, c.airport_id]
                                                                            : prev.targetIds.filter((id) => id !== c.airport_id),
                                                                    }))
                                                                }
                                                            />
                                                            <strong>{airportChipLabel(c)}</strong>
                                                        </span>
                                                    </label>
                                                );
                                            })}
                                        </div>
                                    </div>
                                ) : (
                                    <div className="sgha-copy-empty">
                                        Nothing filled in {kindLabel} at{" "}
                                        <strong>{airportLabel}</strong> yet. Fill it in first,
                                        then copy it to other airports.
                                    </div>
                                )
                            ) : (
                                <div>
                                    <div className="sgha-copy-sec">
                                        <span>Copy from a filled SGHA</span>
                                    </div>
                                    {filledOthers.length === 0 ? (
                                        <div className="sgha-copy-empty">
                                            No other airport has a filled {kindLabel} yet. Fill in{" "}
                                            {kindLabel} at another airport first, then copy it here.
                                        </div>
                                    ) : (
                                        <div className="d-flex flex-column gap-2">
                                            {filledOthers.map((c) => {
                                                const selected = String(copyModal.sourceId) === String(c.airport_id);
                                                return (
                                                    <label
                                                        key={c.airport_id}
                                                        className={`sgha-copy-row ${selected ? "is-on" : ""}`}
                                                    >
                                                        <span className="d-flex align-items-center gap-2">
                                                            <input
                                                                type="radio"
                                                                name="agreement-copy-source"
                                                                checked={selected}
                                                                onChange={() =>
                                                                    setCopyModal((prev) => ({ ...prev, sourceId: c.airport_id }))
                                                                }
                                                            />
                                                            <strong>{airportChipLabel(c)}</strong>
                                                        </span>
                                                    </label>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>
                            )}
                            {ready && (
                                <div className="sgha-copy-warn">
                                    {copyModal.kind === "M"
                                        ? `Existing Main Agreement parties and ${
                                              isAdminFlow ? "IndoThai" : "pending"
                                          } custom clauses on the target airport(s) will be overwritten. You can still edit everything afterwards.`
                                        : `Existing Annex ${copyModal.kind} selections on the target airport(s) will be overwritten. You can still edit every item afterwards.`}
                                </div>
                            )}
                        </div>
                    );
                })()}
            </Dialog>

            <Dialog
                header={`Reset ${COPY_PART_LABEL[resetConfirmKind] || ""}`}
                visible={!!resetConfirmKind}
                style={{ width: "min(420px, 94vw)" }}
                className="sgha-agreement-dialog"
                onHide={() => setResetConfirmKind(null)}
                footer={
                    <div className="d-flex justify-content-end gap-2">
                        <Button
                            label="Cancel"
                            outlined
                            severity="secondary"
                            onClick={() => setResetConfirmKind(null)}
                        />
                        <Button
                            label={
                                resetConfirmKind === "M"
                                    ? "Clear Main Agreement"
                                    : "Clear selections"
                            }
                            severity="danger"
                            onClick={confirmResetCurrentAnnex}
                        />
                    </div>
                }
            >
                <p className="mb-0">
                    {resetConfirmKind === "M" ? (
                        <>
                            Clear the Parties edits and{" "}
                            {isAdminFlow ? "IndoThai" : "pending"} Main Agreement custom clauses
                            for <strong>{airportLabel}</strong>?
                        </>
                    ) : (
                        <>
                            Clear all Annex {resetConfirmKind} selections for{" "}
                            <strong>{airportLabel}</strong>?
                        </>
                    )}
                </p>
            </Dialog>

            <Dialog
                header="Remove airport"
                visible={!!removeAirportTarget}
                style={{ width: "min(440px, 94vw)" }}
                className="sgha-agreement-dialog"
                onHide={() => setRemoveAirportTarget(null)}
                footer={
                    <div className="d-flex justify-content-end gap-2">
                        <Button
                            label="Keep it"
                            outlined
                            severity="secondary"
                            onClick={() => setRemoveAirportTarget(null)}
                        />
                        <Button
                            label="Remove airport"
                            severity="danger"
                            onClick={confirmRemoveAirport}
                        />
                    </div>
                }
            >
                <p className="mb-0">
                    Remove <strong>{airportChipLabel(removeAirportTarget)}</strong> from this
                    agreement? Its selections and custom clauses are discarded. The other airports
                    are not affected.
                </p>
            </Dialog>
        </div>
    );
};

export default Agreement;