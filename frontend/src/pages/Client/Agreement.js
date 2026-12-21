import DOMPurify from 'dompurify';
import { AnimatePresence, motion } from "framer-motion";
import { Badge } from 'primereact/badge';
import { Button } from 'primereact/button';
import { Dialog } from 'primereact/dialog';
import { TabPanel, TabView } from 'primereact/tabview';
import React, { useEffect, useMemo, useState } from "react";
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
  readAnnexAStates,
  saveClientDraft,
  sliceAnnexAAirportState,
  upsertAirportAgreementProgress,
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
  hasVisitedAllDocSections,
  SECTION_DOC_KEYS,
} from '../../utils/agreementSectionProgress';
import { clausesForSubmit, listActiveAirportClauses } from '../../utils/customClauses';
import { fetchAircraftOptionsWithFallback } from '../../api/clientCatalog';
import {
  activeWorkflowSession,
  annexAClauseTexts,
  changeCount,
  clearWorkflowSession,
  describeChanges,
  diffKeys,
  selectionKeySet,
  workflowApi,
  WORKFLOW_ROUTES,
} from '../../utils/sghaWorkflow';
import SghaChangeBadge, { sghaChangeStyle } from '../../components/SghaChangeBadge';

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

const Agreement = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { userId, username, role } = useAuth();
  // Round trip: "admin" = IndoThai preparing an SGHA to send; "review" = client reviewing it.
  const [flow] = useState(() => activeWorkflowSession(role));
  const flowMode = flow?.mode || null;
  const isAdminFlow = flowMode === "admin";
  const isReviewFlow = flowMode === "review";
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
        agreementIndex: 0,
        activeAirportId: location.state.selectedCities[0]?.airport_id,
      };
    }
    return loadClientDraft() || {};
  })();

  const [selectedCities] = useState(initialDraft.selectedCities || []);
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
  const [annexATemplate, setAnnexATemplate] = useState(null);
  const [sendNote, setSendNote] = useState(flow?.note || "");
  const [reviewBy, setReviewBy] = useState("");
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
  const scopedCities = activeAirport ? [activeAirport] : selectedCities;
  const airportLabel =
    getSelectedAirportLabel(scopedCities) ||
    airportChipLabel(activeAirport) ||
    "Selected airport";
  const DOC_MAIN = 0;
  const DOC_ANNEX_A = 1;
  const DOC_ANNEX_B = 2;

  const goToNewSgha = () => {
    navigate(detailsRoute);
  };

  const [visibleRight, setVisibleRight] = useState(false);
    const [showAnnexASummary, setShowAnnexASummary] = useState(false);
    const [pendingIndex, setPendingIndex] = useState(null);
    const [templateData, setTemplateData] = useState(null);
    const [loadingTemplate, setLoadingTemplate] = useState(false);
    const [hasAnnexA, setHasAnnexA] = useState(true);
    const [savingExit, setSavingExit] = useState(false);
    const [sectionGateMessage, setSectionGateMessage] = useState("");

    const [activeIndex, setActiveIndex] = useState(
      Number.isInteger(initialDraft.agreementIndex) ? initialDraft.agreementIndex : 0
    );

  const refreshProgress = () => setProgressTick((n) => n + 1);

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
    if (airportId == null || String(airportId) === String(activeAirportId)) return;
    if (activeAirportId != null) {
      activateAnnexAAirportState(activeAirportId);
    }
    activateAnnexAAirportState(airportId);
    setActiveAirportId(airportId);
    setShowReview(false);
    setActiveIndex(DOC_MAIN);
    saveClientDraft({ activeAirportId: airportId });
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

    const agreementSteps = useMemo(
      () =>
        hasAnnexA
          ? [
              { label: "Main Agreement", docIndex: DOC_MAIN },
              { label: "Annex A", docIndex: DOC_ANNEX_A },
              { label: "Annex B", docIndex: DOC_ANNEX_B },
            ]
          : [
              { label: "Main Agreement", docIndex: DOC_MAIN },
              { label: "Annex B", docIndex: DOC_ANNEX_B },
            ],
      [hasAnnexA],
    );

    const stepperIndex = Math.max(
      0,
      agreementSteps.findIndex((step) => step.docIndex === activeIndex),
    );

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

    const handleSaveAndExit = async () => {
      if (flowMode) {
        saveClientDraft(agreementDraftPartial);
        navigate(isAdminFlow ? WORKFLOW_ROUTES.adminInbox : WORKFLOW_ROUTES.clientInbox);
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
            setActiveIndex((prev) => (prev === DOC_ANNEX_A ? DOC_ANNEX_B : prev));
          }
        } catch (error) {
          if (!cancelled) setHasAnnexA(false);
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

    const canOpenDoc = (index) => {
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
        if (hasAnnexA && activeIndex === DOC_ANNEX_A) {
            if (!hasVisitedAllDocSections(activeAirportId, SECTION_DOC_KEYS.annexA)) {
                setSectionGateMessage(
                    "Finish every Annex A subsection (use Next section) before continuing to Annex B.",
                );
                return;
            }
            setPendingIndex(DOC_ANNEX_B);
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
            setActiveIndex(hasAnnexA ? DOC_ANNEX_A : DOC_ANNEX_B);
            return;
        }
        setActiveIndex(DOC_ANNEX_B);
    };

    const handlePrev = () => {
        if (activeIndex === DOC_ANNEX_B) {
            setActiveIndex(hasAnnexA ? DOC_ANNEX_A : DOC_MAIN);
            return;
        }
        setActiveIndex(DOC_MAIN);
    };

    const handleConfirmSummary = () => {
        markDocComplete("annexA");
        setShowAnnexASummary(false);
        if (pendingIndex !== null) {
            setActiveIndex(pendingIndex);
            setPendingIndex(null);
        }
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
        setSubmittingAirports(true);
        setSubmitError("");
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
        if (!isReviewFlow) return undefined;
        const onAnnexA = () => refreshProgress();
        window.addEventListener("annexAStatesUpdated", onAnnexA);
        return () => window.removeEventListener("annexAStatesUpdated", onAnnexA);
    }, [isReviewFlow]);

    const clauseTexts = useMemo(
        () => (Array.isArray(annexATemplate) ? annexAClauseTexts(annexATemplate) : {}),
        [annexATemplate],
    );

    /** Client changes per airport compared with what IndoThai sent: { [airportId]: { annexA, annexB, total } } */
    const reviewChanges = useMemo(() => {
        if (!isReviewFlow || !Array.isArray(annexATemplate)) return {};
        const all = readAnnexAStates();
        const result = {};
        selectedCities.forEach((city) => {
            const key = String(city.airport_id);
            const base = flow.baselineByAirport?.[key];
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
    }, [isReviewFlow, annexATemplate, selectedCities, progressTick, activeIndex, showReview, showAnnexASummary]);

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

    const airportPayload = async (airport) => {
        let aircraftOptions = [];
        try {
            aircraftOptions = await fetchAircraftOptionsWithFallback(airport.airport_id);
        } catch (e) {
            aircraftOptions = [];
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

    const runSendToClient = async () => {
        setSubmittingAirports(true);
        setSubmitError("");
        try {
            const airports = [];
            for (const airport of selectedCities) {
                const payload = await airportPayload(airport);
                airports.push({
                    submission_id: flow.submissionsByAirport?.[String(airport.airport_id)] || null,
                    checkbox_selections: payload.checkbox_selections,
                    form_details: payload.form_details,
                    aircraft_options: payload.aircraft_options,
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
            finishFlow(WORKFLOW_ROUTES.adminInbox, { justSent: flow.client?.name || true });
        } catch (e) {
            setSubmitError(e?.response?.data?.message || e?.message || "Send failed");
        } finally {
            setSubmittingAirports(false);
        }
    };

    const runSubmitReview = async (airportsToSubmit) => {
        setSubmittingAirports(true);
        setSubmitError("");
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
            }
        } catch (e) {
            refreshProgress();
            setSubmitError(e?.response?.data?.message || e?.message || "Submit failed");
        } finally {
            setSubmittingAirports(false);
        }
    };

    if (missingContext) {
        return null;
    }
    

    return (
        <>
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
                            return (
                                <button
                                    key={airport.airport_id}
                                    type="button"
                                    className={`btn btn-sm d-inline-flex align-items-center gap-1 ${
                                      active ? "btn-warning" : "btn-outline-secondary"
                                    }`}
                                    onClick={() => switchAirport(airport.airport_id)}
                                >
                                    <i className={`pi ${prog.ready ? "pi-check" : "pi-map-marker"}`} />
                                    {airportChipLabel(airport)}
                                    <ProgressDots progress={prog} hasAnnexA={hasAnnexA} />
                                    {airportChangeBadge(airport.airport_id)}
                                </button>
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
                            onClick={() => setShowReview(true)}
                        />
                    )}
                </div>
                <div className="d-flex flex-wrap align-items-center gap-2">
                    <span className="text-muted small">
                        {draftSaveStatus === "saving" || savingExit
                            ? "Saving draft…"
                            : draftSaveStatus === "saved" && lastSavedAt
                              ? `Draft autosaved ${formatDraftRelativeTime(lastSavedAt)}`
                              : draftSaveStatus === "error"
                                ? "Draft save failed"
                                : null}
                    </span>
                    {!isAdminFlow && (
                        <Button
                            label="Save and exit"
                            icon="pi pi-save"
                            outlined
                            severity="secondary"
                            className="py-2"
                            loading={savingExit}
                            onClick={handleSaveAndExit}
                        />
                    )}
                </div>
            </div>

            {showReview && isAdminFlow ? (
                <div className="border rounded p-3 mb-3 bg-white">
                    <h5 className="mb-2">Send to {flow.client?.name || "client"}</h5>
                    <p className="text-muted mb-3">
                        These selections become IndoThai's proposal. The client reviews them,
                        changes what they need and submits back to you. Each airport is its own SGHA.
                    </p>
                    {submitError && (
                        <div className="alert alert-danger py-2">{submitError}</div>
                    )}
                    <div className="d-flex flex-column gap-2 mb-3">
                        {selectedCities.map((airport) => {
                            const prog = getAirportAgreementProgress(airport.airport_id);
                            const ready = isAirportReady(airport.airport_id);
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
                                    </div>
                                    {!ready && (
                                        <Button
                                            label="Continue"
                                            size="small"
                                            outlined
                                            onClick={() => continueAirport(airport.airport_id)}
                                        />
                                    )}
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
                        <Button
                            label={`Send to client (${selectedCities.length})`}
                            icon="pi pi-send"
                            severity="warning"
                            loading={submittingAirports}
                            disabled={
                                submittingAirports ||
                                (!annexATemplate && hasAnnexA) ||
                                selectedCities.some((c) => !isAirportReady(c.airport_id))
                            }
                            onClick={runSendToClient}
                        />
                    </div>
                </div>
            ) : showReview && isReviewFlow ? (
                <div className="border rounded p-3 mb-3 bg-white">
                    <h5 className="mb-2">Review and submit</h5>
                    <p className="text-muted mb-3">
                        Send your changes back to IndoThai. An airport with no changes is accepted as they sent it.
                    </p>
                    {submitError && (
                        <div className="alert alert-danger py-2">{submitError}</div>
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
                                    const clauseCount = listActiveAirportClauses(airport.airport_id).length;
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
                            return (
                                <Button
                                    label={`Submit all (${left.length})`}
                                    icon="pi pi-send"
                                    severity="warning"
                                    loading={submittingAirports}
                                    disabled={
                                        submittingAirports ||
                                        (!annexATemplate && hasAnnexA) ||
                                        !left.length ||
                                        left.some((c) => !isAirportReady(c.airport_id))
                                    }
                                    onClick={() => runSubmitReview(left)}
                                />
                            );
                        })()}
                    </div>
                </div>
            ) : showReview && isMultiAirport ? (
                <div className="border rounded p-3 mb-3 bg-white">
                    <h5 className="mb-2">Review & submit</h5>
                    <p className="text-muted mb-3">
                        Each airport becomes its own Pending submission. Submit all when every airport is ready, or submit one at a time.
                    </p>
                    {submitError && (
                        <div className="alert alert-danger py-2">{submitError}</div>
                    )}
                    <div className="d-flex flex-column gap-2 mb-3">
                        {selectedCities.map((airport) => {
                            const prog = getAirportAgreementProgress(airport.airport_id);
                            const ready = !!(prog.ready || (prog.main && prog.annexB && (!hasAnnexA || prog.annexA)));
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
                                        {(() => {
                                            const clauseCount = listActiveAirportClauses(
                                              airport.airport_id,
                                            ).length;
                                            if (!clauseCount) return null;
                                            return (
                                              <div className="small mt-1">
                                                Custom clauses: {clauseCount} · Awaiting admin
                                              </div>
                                            );
                                        })()}
                                    </div>
                                    <div className="d-flex gap-2">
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
                        <Button
                            label="Submit all ready"
                            icon="pi pi-send"
                            severity="warning"
                            loading={submittingAirports}
                            disabled={
                                submittingAirports ||
                                selectedCities.some((c) => {
                                    const p = getAirportAgreementProgress(
                                      c.airport_id,
                                    );
                                    return !p.ready && !p.submitted;
                                }) ||
                                selectedCities.every((c) =>
                                    getAirportAgreementProgress(c.airport_id)
                                      .submitted,
                                )
                            }
                            onClick={() => {
                                const readyCities = selectedCities.filter(
                                  (c) => {
                                    const p = getAirportAgreementProgress(
                                      c.airport_id,
                                    );
                                    return !!p.ready && !p.submitted;
                                  },
                                );
                                runSubmitAirports(readyCities);
                            }}
                        />
                    </div>
                </div>
            ) : (
            <>
            <ClientFlowStepper
                steps={agreementSteps}
                activeIndex={stepperIndex}
                onSelect={(index) => handleClick(agreementSteps[index]?.docIndex)}
            />
            <Row className="mt-2 mx-0">
                <TabView>
                    <TabPanel 
                        header={
                            <div className="flex align-items-center gap-2">
                                <span>{airportLabel}</span>
                            </div>
                        }
                    >
                        <div className="mx-0 mt-0 documentPart">
                            {/* Left Menu — forward docs locked until prior sections visited */}
                            <div className="side-div">
                                <ul>
                                <li>
                                    <a
                                    href="#!"
                                    className={activeIndex === 0 ? "active" : ""}
                                    onClick={() => handleClick(0)}
                                    >
                                    Main Agreement
                                    </a>
                                </li>
                                {hasAnnexA && (
                                <li>
                                    <a
                                    href="#!"
                                    className={`${activeIndex === DOC_ANNEX_A ? "active" : ""} ${
                                      !canOpenDoc(DOC_ANNEX_A) ? "text-muted" : ""
                                    }`}
                                    onClick={(e) => {
                                      e.preventDefault();
                                      handleClick(DOC_ANNEX_A);
                                    }}
                                    title={
                                      !canOpenDoc(DOC_ANNEX_A)
                                        ? "Locked until Main Agreement sections are finished"
                                        : undefined
                                    }
                                    >
                                    {!canOpenDoc(DOC_ANNEX_A) ? (
                                      <i className="pi pi-lock me-1" style={{ fontSize: 11 }} />
                                    ) : null}
                                    Annex A
                                    </a>
                                </li>
                                )}
                                <li>
                                    <a
                                    href="#!"
                                    className={`${activeIndex === 2 ? "active" : ""} ${
                                      !canOpenDoc(DOC_ANNEX_B) ? "text-muted" : ""
                                    }`}
                                    onClick={(e) => {
                                      e.preventDefault();
                                      handleClick(DOC_ANNEX_B);
                                    }}
                                    title={
                                      !canOpenDoc(DOC_ANNEX_B)
                                        ? "Locked until prior document sections are finished"
                                        : undefined
                                    }
                                    >
                                    {!canOpenDoc(DOC_ANNEX_B) ? (
                                      <i className="pi pi-lock me-1" style={{ fontSize: 11 }} />
                                    ) : null}
                                    Annex B
                                    </a>
                                </li>
                                </ul>
                                
                            </div>

                            {/* Right Content — fixed height; article body scrolls inside */}
                            <div className="main-div">
                                <div className="main-div__scroll">
                                <AnimatePresence mode="wait">
                                {activeIndex === 0 && (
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
                                    />

                                    </motion.div>
                                )}


                                {hasAnnexA && activeIndex === DOC_ANNEX_A && (
                                    <motion.div
                                    key={`annex-a-${activeAirportId}`}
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
                                        isReviewFlow
                                          ? flow.baselineByAirport?.[String(activeAirportId)]
                                              ?.checkbox_selections || null
                                          : null
                                      }
                                      lockServiceTypes={isReviewFlow}
                                    />

                                    </motion.div>
                                )}



                                {activeIndex === 2 && (
                                    <motion.div
                                    key={`annex-b-${activeAirportId}`}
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
                                          : null
                                      }
                                    />

                                    </motion.div>
                                )}
                                </AnimatePresence>
                                </div>

                                {/* Navigation Buttons stay pinned under the scroll pane */}
                                <div className="nav-buttons d-flex justify-content-end align-items-center gap-2">
                                    {isReviewFlow && (
                                        <span className="text-muted small me-auto">
                                            {airportChipLabel(activeAirport)}:{" "}
                                            {reviewChanges[String(activeAirportId)]?.total ? (
                                                <>
                                                    {airportChangeBadge(activeAirportId)} compared with IndoThai's version
                                                </>
                                            ) : (
                                                "no changes yet"
                                            )}
                                        </span>
                                    )}
                                    {activeIndex === 0 && (
                                        <Button
                                            onClick={goToNewSgha}
                                            icon="pi pi-arrow-left"
                                            className="py-2 me-2"
                                            severity="secondary"
                                            label={`Back to ${detailsLabel}`}
                                            iconPos="left"
                                        />
                                    )}
                                    {activeIndex === DOC_ANNEX_A && (
                                        <Button
                                            onClick={handlePrev}
                                            icon="pi pi-arrow-left"
                                            className="py-2 me-2"
                                            severity="secondary"
                                            label="Back to Main Agreement"
                                            iconPos="left"
                                        />
                                    )}
                                    {activeIndex === DOC_ANNEX_B && (
                                        <Button
                                            onClick={handlePrev}
                                            icon="pi pi-arrow-left"
                                            className="py-2 me-2"
                                            severity="secondary"
                                            label={hasAnnexA ? "Back to Annex A" : "Back to Main Agreement"}
                                            iconPos="left"
                                        />
                                    )}

                                    {activeIndex !== DOC_ANNEX_B && (
                                        <Button
                                            onClick={handleNext}
                                            icon="pi pi-arrow-right"
                                            className="py-2"
                                            severity="warning"
                                            label={
                                              activeIndex === DOC_MAIN && hasAnnexA
                                                ? "Next: Annex A"
                                                : "Next: Annex B"
                                            }
                                            iconPos="right"
                                        />
                                    )}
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
                className="annex-a-summary-dialog"
                footer={
                    <div>
                        <Button 
                            label="Cancel" 
                            icon="pi pi-times" 
                            onClick={handleCancelSummary} 
                            className="p-button-text" 
                        />
                        <Button 
                            label="Continue to Annex B" 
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
                                        <div className="d-flex flex-column gap-2">
                                            {rows.map((row) => (
                                                <div
                                                    key={`${row.state}-${row.key}`}
                                                    className="d-flex align-items-start gap-2"
                                                    style={sghaChangeStyle(row.state)}
                                                >
                                                    <span className="num fw-semibold">{row.key}</span>
                                                    <span className="flex-grow-1">{clauseTexts[row.key] || ""}</span>
                                                    {row.state === "add" && (
                                                        <span className="badge rounded-pill text-bg-success">Added by you</span>
                                                    )}
                                                </div>
                                            ))}
                                        </div>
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
        </>
    );
};

export default Agreement;