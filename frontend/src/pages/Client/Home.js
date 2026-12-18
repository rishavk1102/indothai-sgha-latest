import React, { useState, useEffect, useRef } from "react";
import { Row, Col, Badge, Form } from "react-bootstrap";
import { Checkbox } from "primereact/checkbox";
import { MultiSelect } from "primereact/multiselect";
import { useNavigate, useLocation } from "react-router-dom";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { IconField } from "primereact/iconfield";
import { InputIcon } from "primereact/inputicon";
import { InputTextarea } from "primereact/inputtextarea";
import { getSocket } from "../../context/socket";
import { useAuth } from "../../context/AuthContext";
import { TabView, TabPanel } from 'primereact/tabview';
import GifLoder from '../../interfaces/GifLoder';
import api from '../../api/axios';
import { fetchAircraftOptionsWithFallback } from "../../api/clientCatalog";
import {
  ClientBreadcrumbs,
  ClientFlowStepper,
  ClientUnauthorizedDialog,
  ClientEmptyState,
  CLIENT_HOME,
  CLIENT_ROUTES,
} from "../../components/ClientPageChrome";
import useSghaDraftAutosave from "../../hooks/useSghaDraftAutosave";
import { listSghaDrafts, getSghaDraft } from "../../api/sghaDrafts";
import {
  clearClientDraft,
  loadClientDraft,
  saveClientDraft,
  CLIENT_PAGE_PERMISSION_NAMES,
  OTHER_AIRCRAFT_SELECT_VALUE,
  isOtherAircraftSelection,
  getSelectedAircraftIds,
  formatCatalogAircraftOptionLabel,
  aircraftOptionRowId,
  buildAircraftOptionsVariable,
  SGHA_COPY_GROUPS,
  airportDetailsUnlocked,
  getAirportDetailsStatus,
  isAirportDetailsComplete,
  countCompleteAirports,
  areAllSelectedAirportsComplete,
  copyAirportFormFields,
  syncAnnexAServiceTypesFromFormAirport,
  upsertAnnexAServiceTypesForAirport,
  serviceTypesFromAirportData,
  applyServerDraftToSession,
  formatDraftAirportSummary,
  formatDraftRelativeTime,
  getDraftContinuePath,
  hasClientDraft,
} from "../../utils/clientWorkspace";
import { PAGE_PERMISSION_NAMES } from "../../utils/employeeWorkspace";
import {
  activeWorkflowSession,
  clearWorkflowSession,
  WORKFLOW_ROUTES,
} from "../../utils/sghaWorkflow";

/** Client registration fields that prefill the details form when IndoThai prepares the SGHA. */
const clientProfileFields = (client) => ({
  email: client?.email || "",
  phone_number: client?.phone || "",
  contact_person: client?.contact_person || "",
  address_line_1: client?.address1 || "",
  address_line_2: client?.address2 || "",
  city: client?.city || "",
  post_code: client?.pincode || "",
  state: client?.state || "",
  country: client?.country || "",
  pan_card_no: client?.pan || "",
  gstn: client?.gstin || "",
});

const STATUS_LABELS = {
  not_started: "Not started",
  in_progress: "In progress",
  complete: "Complete",
};

const STATUS_BADGE = {
  not_started: "secondary",
  in_progress: "warning",
  complete: "success",
};

const Home = () => {
  const { role, roleId, userId, username } = useAuth(); // Get roleId from the context
  // IndoThai staff preparing an SGHA for a client reuse this wizard.
  const [flow] = useState(() => activeWorkflowSession(role));
  const isAdminFlow = flow?.mode === "admin";
  const companyName = isAdminFlow ? flow.client?.name || "" : username;
  const homeRoute = isAdminFlow ? WORKFLOW_ROUTES.adminInbox : CLIENT_HOME;
  const PAGE_NAME = isAdminFlow
    ? PAGE_PERMISSION_NAMES.submissionsInbox
    : CLIENT_PAGE_PERMISSION_NAMES.newSgha;
  const socket = getSocket();
  const [loading, setLoading] = useState(true);  // Block UI until all fetches succeed
  const [unauthorized, setUnauthorized] = useState(false); // Show Dialog if error
  const navigate = useNavigate();
  const location = useLocation();
  const restoredRef = useRef(false);
  const [selectedCities, setSelectedCities] = useState([]);
  const [formData, setFormData] = useState({});
  const [ingredient, setIngredient] = useState('');
  const [step, setStep] = useState(1); // 1 = airport selection, 2 = add business
  const [airports, setAirports] = useState([]);
  const [yearsWithStatus, setYearsWithStatus] = useState([]); // Same as employee side: years with templates[] per year
  const [missingDraft, setMissingDraft] = useState(!!location.state?.missingDraft);
  const [aircraftOptions, setAircraftOptions] = useState([]);
  const [loadingAircraftOptions, setLoadingAircraftOptions] = useState(false);
  const [activeTabIndex, setActiveTabIndex] = useState(0);
  const [copyDialogVisible, setCopyDialogVisible] = useState(false);
  const [copyMode, setCopyMode] = useState("to_some"); // to_all | to_some | from
  const [copyGroupIds, setCopyGroupIds] = useState(["flight", "company", "pricing"]);
  const [copyTargetIds, setCopyTargetIds] = useState([]);
  const [copySourceId, setCopySourceId] = useState(null);
  const [undoSnapshot, setUndoSnapshot] = useState(null);
  const [reviewPopup, setReviewPopup] = useState(null);
  const [continueBannerDraft, setContinueBannerDraft] = useState(null);
  const [savingExit, setSavingExit] = useState(false);

  // ✅ Fetch template years with individual templates per year (same as employee side)
  useEffect(() => {
    const fetchTemplates = async () => {
      try {
        const response = await api.get('/template_years/years-with-status');
        if (response.data && response.data.data) {
          setYearsWithStatus(response.data.data);
        }
      } catch (error) {
        console.error('Error fetching template years:', error);
        setYearsWithStatus([]);
      }
    };

    fetchTemplates();
  }, []);

  useEffect(() => {
    if (role === "Client") {
      clearWorkflowSession();
    } else if (!isAdminFlow) {
      navigate(WORKFLOW_ROUTES.adminInbox, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (location.state?.startFresh) {
      clearClientDraft({ clearAnnexA: true });
      setSelectedCities([]);
      setFormData({});
      setStep(1);
      restoredRef.current = true;
      navigate(location.pathname, { replace: true, state: {} });
      return;
    }

    if (location.state?.missingDraft) {
      setMissingDraft(true);
      navigate(location.pathname, { replace: true, state: {} });
    }

    const draft = loadClientDraft();
    if (draft?.selectedCities?.length) {
      setSelectedCities(draft.selectedCities);
      if (draft.formData && typeof draft.formData === "object") {
        setFormData(draft.formData);
      }
      if (draft.wizardStep === 1 || draft.wizardStep === 2) {
        setStep(draft.wizardStep);
      }
    }
    restoredRef.current = true;
  }, [location.pathname, location.state?.startFresh, location.state?.missingDraft, navigate]);

  // Flatten to dropdown options: each option = (year, templateName). Value: "year" or "year|templateName"
  const templateOptions = (() => {
    const opts = [];
    (yearsWithStatus || []).forEach((yearRecord) => {
      const year = yearRecord.year;
      const templates = yearRecord.templates && yearRecord.templates.length > 0
        ? yearRecord.templates.filter((t) => t.hasData)
        : yearRecord.hasData ? [{ templateName: null }] : [];
      templates.forEach((t) => {
        const name = t.templateName != null && String(t.templateName).trim() !== '' ? t.templateName : null;
        opts.push({
          value: name == null ? String(year) : `${year}|${name}`,
          label: name == null ? `${year} (Default)` : `${year} - ${name}`,
        });
      });
    });
    return opts;
  })();

  // ✅ Fetch Airports with Business included
  useEffect(() => {
    if (!socket) return;

    socket.emit("fetch-all-airports", {
      role_id: roleId,
      page_name: PAGE_NAME,
    });

    socket.on("fetch-all-airports-success", (data) => {
      setAirports(data);
      setLoading(false);
    });

    socket.on("fetch-all-airports-error", (error) => {
      const isPermissionError =
        error.message?.includes("Missing role_id") ||
        error.message?.includes("Page") ||
        error.message?.includes("Permission denied");

      if (isPermissionError) {
        setUnauthorized(true);
      } else {
        setAirports([]);
        console.warn("Airport fetch error:", error.message);
      }
      setLoading(false);
    });

    return () => {
      socket.off("fetch-all-airports-success");
      socket.off("fetch-all-airports-error");
    };
  }, [socket, roleId, PAGE_NAME]);

  const selectedAirportId = selectedCities[0]?.airport_id;

  // Aircraft options (same rows as employee /dashboard/CompanyAircraft)
  useEffect(() => {
    if (!roleId) return;
    let cancelled = false;
    const loadAircraftOptions = async () => {
      setLoadingAircraftOptions(true);
      try {
        const data = await fetchAircraftOptionsWithFallback(selectedAirportId);
        if (!cancelled) {
          setAircraftOptions(Array.isArray(data) ? data : []);
        }
      } catch (err) {
        console.warn("[New SGHA] Aircraft options fetch:", err?.message || err);
        if (!cancelled) setAircraftOptions([]);
      } finally {
        if (!cancelled) setLoadingAircraftOptions(false);
      }
    };
    loadAircraftOptions();
    return () => {
      cancelled = true;
    };
  }, [roleId, selectedAirportId]);

  useEffect(() => {
    if (!restoredRef.current) return;
    if (!selectedCities.length && (!formData || Object.keys(formData).length === 0)) return;
    saveClientDraft({
      selectedCities,
      formData,
      wizardStep: step,
      stage: step === 2 ? "wizard-details" : "wizard-airport",
      aircraftOptionsCount: aircraftOptions.length,
    });
  }, [selectedCities, formData, step, aircraftOptions.length]);

  const draftPartial = {
    selectedCities,
    formData,
    wizardStep: step,
    stage: step === 2 ? "wizard-details" : "wizard-airport",
    aircraftOptionsCount: aircraftOptions.length,
  };

  const { status: draftSaveStatus, lastSavedAt, flush: flushDraft } =
    useSghaDraftAutosave({
      enabled: restoredRef.current && selectedCities.length > 0 && !isAdminFlow,
      deps: [selectedCities, formData, step, aircraftOptions.length],
      partial: draftPartial,
    });

  useEffect(() => {
    if (step !== 1 || isAdminFlow) return undefined;
    let cancelled = false;
    const loadBanner = async () => {
      try {
        const local = loadClientDraft();
        if (hasClientDraft(local) && selectedCities.length > 0) {
          if (!cancelled) setContinueBannerDraft(null);
          return;
        }
        const { data } = await listSghaDrafts();
        const latest = Array.isArray(data) && data.length ? data[0] : null;
        if (!cancelled) setContinueBannerDraft(latest);
      } catch (e) {
        if (!cancelled) setContinueBannerDraft(null);
      }
    };
    loadBanner();
    return () => {
      cancelled = true;
    };
  }, [step, selectedCities.length, isAdminFlow]);

  const handleSaveAndExit = async () => {
    setSavingExit(true);
    try {
      saveClientDraft(draftPartial);
      await flushDraft(draftPartial);
      navigate(CLIENT_ROUTES.drafts);
    } finally {
      setSavingExit(false);
    }
  };

  const resumeBannerDraft = async () => {
    if (!continueBannerDraft) return;
    try {
      const full =
        (await getSghaDraft(continueBannerDraft.draft_id)) || continueBannerDraft;
      const session = applyServerDraftToSession(full);
      navigate(getDraftContinuePath(session || full.payload || {}), {
        state: {
          resumeServerDraftId: full.draft_id,
          selectedCities: full.payload?.selectedCities,
          formData: full.payload?.formData,
          templateYear: full.payload?.templateYear,
          templateName: full.payload?.templateName,
        },
      });
    } catch (e) {
      navigate(CLIENT_ROUTES.drafts);
    }
  };

  const handleCitySelect = (airport) => {
    setSelectedCities((prev) => {
      const exists = prev.some((item) => item.airport_id === airport.airport_id);
      if (exists) {
        return prev.filter((item) => item.airport_id !== airport.airport_id);
      }
      return [...prev, airport];
    });
  };

  const handleSelectAllAirports = () => {
    setSelectedCities([...(airports || [])]);
  };

  const handleClearAirports = () => {
    setSelectedCities([]);
  };

  const handleRemoveAirportChip = (airportId) => {
    setSelectedCities((prev) =>
      prev.filter((item) => item.airport_id !== airportId),
    );
    setActiveTabIndex(0);
  };

  useEffect(() => {
    if (activeTabIndex >= selectedCities.length) {
      setActiveTabIndex(Math.max(0, selectedCities.length - 1));
    }
  }, [selectedCities.length, activeTabIndex]);


  // Step 1 -> Step 2
  const handleNextStep1 = () => {
    setStep(2);
  };

  // Back to Step 1
  const handleBack = () => {
    setStep(1);
  };

  // Step 2 -> Agreement Page (pass template year, template name, and form data from Add New SGHA)
  const handleNextStep2 = () => {
    if (
      !areAllSelectedAirportsComplete(
        formData,
        selectedCities,
        aircraftOptions.length,
      )
    ) {
      return;
    }
    const first = selectedCities.length > 0 ? formData[selectedCities[0].airport_id] : null;
    const rawYear = first?.template_year;
    const rawName = first?.template_name;
    const templateYear = (rawYear != null && rawYear !== '') ? (parseInt(String(rawYear), 10) || 2025) : 2025;
    const templateName = (rawName != null && String(rawName).trim() !== '') ? String(rawName).trim() : null;
    // Sync Annex A service flags for every selected airport; activate the first for the agreement step.
    selectedCities.forEach((airport, index) => {
      upsertAnnexAServiceTypesForAirport(
        airport.airport_id,
        serviceTypesFromAirportData(formData[airport.airport_id] || {}),
        { active: index === 0 },
      );
    });
    if (selectedCities[0]) {
      syncAnnexAServiceTypesFromFormAirport(
        formData,
        selectedCities[0].airport_id,
      );
    }
    const nextPartial = {
      selectedCities,
      formData,
      templateYear,
      templateName,
      wizardStep: 2,
      stage: "agreement",
      agreementIndex: 0,
      aircraftOptionsCount: aircraftOptions.length,
      editingSubmissionId: null,
    };
    saveClientDraft(nextPartial);
    if (!isAdminFlow) flushDraft(nextPartial);
    navigate(isAdminFlow ? WORKFLOW_ROUTES.adminAgreement : CLIENT_ROUTES.agreement, {
      state: { selectedCities, templateYear, templateName, formData },
    });
  };

  /*----------------------formsubmit------------------------*/

  const [isScheduleChecked, setIsScheduleChecked] = useState(false);
  const [isNonscheduleChecked, setIsNonscheduleChecked] = useState(false);
  const [showServicesFor, setShowServicesFor] = useState(false);
  const [showCompanyDetail, setShowCompanyDetail] = useState(false);
  const [value, setValue] = useState('');

  // Services state
  const [isCargoChecked, setIsCargoChecked] = useState(false);

  const updateAirportData = (airport_id, field, value) => {
    setFormData((prev) => ({
      ...prev,
      [airport_id]: {
        ...prev[airport_id],
        [field]: value,
      },
    }));
  };

  const handleAircraftIdsChange = (airport_id, nextIds) => {
    const ids = (nextIds || []).map(String);
    setFormData((prev) => {
      const current = prev[airport_id] || {};
      const snapshots = ids
        .filter((id) => id !== OTHER_AIRCRAFT_SELECT_VALUE)
        .map((id) => {
          const index = aircraftOptions.findIndex(
            (a, i) => String(aircraftOptionRowId(a, i)) === id,
          );
          const option = index >= 0 ? aircraftOptions[index] : null;
          if (option) return buildAircraftOptionsVariable(option);
          return (current.selected_aircrafts || []).find(
            (s) =>
              String(
                s?.aircraft_id ??
                  s?.selected_aircraft_id ??
                  s?.Aircraft_category_id,
              ) === id,
          );
        })
        .filter(Boolean);
      return {
        ...prev,
        [airport_id]: {
          ...current,
          selected_aircraft_ids: ids,
          selected_aircraft_id: ids[0] || "",
          selected_aircrafts: snapshots,
          selected_aircraft: snapshots[0] || null,
          custom_aircraft_text: ids.includes(OTHER_AIRCRAFT_SELECT_VALUE)
            ? current.custom_aircraft_text || ""
            : "",
        },
      };
    });
  };

  const handleCustomAircraftTextChange = (airport_id, text) => {
    setFormData((prev) => {
      if (!isOtherAircraftSelection(prev[airport_id])) return prev;
      return {
        ...prev,
        [airport_id]: {
          ...prev[airport_id],
          custom_aircraft_text: text,
        },
      };
    });
  };

  // Company name is the client's registered name and cannot be edited.
  useEffect(() => {
    if (!companyName || selectedCities.length === 0) return;
    setFormData((prev) => {
      let changed = false;
      const next = { ...prev };
      selectedCities.forEach((airport) => {
        const id = airport.airport_id;
        const current = next[id] || {};
        if (current.company_name !== companyName) {
          next[id] = {
            ...(isAdminFlow && !current.company_name ? clientProfileFields(flow.client) : {}),
            ...current,
            company_name: companyName,
          };
          changed = true;
        }
      });
      return changed ? next : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyName, selectedCities]);

  const patchAirportRow = (airport_id, patch) => {
    setFormData((prev) => {
      const current = prev[airport_id] || {};
      const nextRow = { ...current, ...patch };
      nextRow.showServicesFor = !!(nextRow.schedule || nextRow.nonschedule);
      nextRow.showCompanyDetail = airportDetailsUnlocked(nextRow);
      const next = { ...prev, [airport_id]: nextRow };
      syncAnnexAServiceTypesFromFormAirport(next, airport_id);
      return next;
    });
  };

  const handleFlightTypeChange = (airport_id, type, checked) => {
    patchAirportRow(airport_id, { [type]: checked });
  };

  const handleExclusiveCheckboxChange = (airport_id, type, checked) => {
    const current = formData[airport_id] || {};
    patchAirportRow(airport_id, {
      ingredient: checked ? type : "",
      isCargoChecked: current.isCargoChecked || false,
    });
  };

  const handleCargoChange = (airport_id, checked) => {
    patchAirportRow(airport_id, { isCargoChecked: checked });
  };

  const openCopyDialog = (mode) => {
    const activeAirport = selectedCities[activeTabIndex] || selectedCities[0];
    const activeId = activeAirport?.airport_id;
    setCopyMode(mode);
    setCopyGroupIds(["flight", "company", "pricing"]);
    if (mode === "from") {
      const other = selectedCities.find((a) => a.airport_id !== activeId);
      setCopySourceId(other?.airport_id ?? null);
      setCopyTargetIds(activeId != null ? [activeId] : []);
    } else {
      setCopySourceId(activeId ?? null);
      setCopyTargetIds(
        selectedCities
          .filter((a) => a.airport_id !== activeId)
          .map((a) => a.airport_id),
      );
    }
    setCopyDialogVisible(true);
  };

  const applyCopy = ({
    sourceId,
    targetIds,
    groupIds,
    reviewAirports,
    reviewKind,
  }) => {
    const { formData: next, previous } = copyAirportFormFields({
      formData,
      sourceId,
      targetIds,
      groupIds,
    });
    setUndoSnapshot({ formData: previous, fullBefore: formData });
    setFormData(next);
    targetIds.forEach((id) => syncAnnexAServiceTypesFromFormAirport(next, id));
    const kindLabel =
      reviewKind === "from"
        ? "Details were copied into this airport"
        : "Details were copied to the selected airports";
    setReviewPopup({
      title: "Copied. Please still review the agreement",
      message: `${kindLabel}. Check every section before you continue — copied values can still be wrong for that station.`,
      airports: reviewAirports,
    });
  };

  const handleCopyToAll = () => {
    const activeAirport = selectedCities[activeTabIndex] || selectedCities[0];
    if (!activeAirport) return;
    const targets = selectedCities
      .filter((a) => a.airport_id !== activeAirport.airport_id)
      .map((a) => a.airport_id);
    if (!targets.length) return;
    applyCopy({
      sourceId: activeAirport.airport_id,
      targetIds: targets,
      groupIds: ["flight", "company", "pricing"],
      reviewAirports: selectedCities.filter((a) =>
        targets.includes(a.airport_id),
      ),
      reviewKind: "to_all",
    });
  };

  const handleConfirmCopyDialog = () => {
    if (!copySourceId || !copyTargetIds.length || !copyGroupIds.length) return;
    const reviewAirports = selectedCities.filter((a) =>
      copyTargetIds.includes(a.airport_id),
    );
    applyCopy({
      sourceId: copySourceId,
      targetIds: copyTargetIds,
      groupIds: copyGroupIds,
      reviewAirports,
      reviewKind: copyMode === "from" ? "from" : "to_some",
    });
    setCopyDialogVisible(false);
  };

  const handleUndoCopy = () => {
    if (!undoSnapshot?.fullBefore) return;
    setFormData(undoSnapshot.fullBefore);
    selectedCities.forEach((airport) => {
      syncAnnexAServiceTypesFromFormAirport(
        undoSnapshot.fullBefore,
        airport.airport_id,
      );
    });
    setUndoSnapshot(null);
  };

  const handleClearAirportDetails = (airportId) => {
    setFormData((prev) => {
      const keptName = prev[airportId]?.company_name || companyName || "";
      const next = {
        ...prev,
        [airportId]: {
          company_name: keptName,
          schedule: false,
          nonschedule: false,
          showServicesFor: false,
          showCompanyDetail: false,
          ingredient: "",
          isCargoChecked: false,
          applicable_for: "",
          selected_aircraft_ids: [],
        },
      };
      syncAnnexAServiceTypesFromFormAirport(next, airportId);
      return next;
    });
  };


  const renderAircraftTypeSelect = (airportId, data, selectHeight = "50px") => {
    const selectedIds = getSelectedAircraftIds(data);
    const isOther = selectedIds.includes(OTHER_AIRCRAFT_SELECT_VALUE);
    const aircraftChoices = [
      ...aircraftOptions.map((aircraft, index) => {
        const rowId = aircraftOptionRowId(aircraft, index);
        return {
          label: formatCatalogAircraftOptionLabel(aircraft),
          value: String(rowId),
        };
      }),
      { label: "Other", value: OTHER_AIRCRAFT_SELECT_VALUE },
    ];

    return (
      <>
        <Form.Label>
          Aircraft options <sup className="text-danger">*</sup>
        </Form.Label>
        {loadingAircraftOptions ? (
          <div
            className="d-flex align-items-center text-muted"
            style={{ minHeight: selectHeight }}
            role="status"
          >
            <i className="pi pi-spin pi-spinner me-2" aria-hidden="true" />
            Loading...
          </div>
        ) : (
          <>
            <MultiSelect
              value={selectedIds}
              options={aircraftChoices}
              onChange={(e) => handleAircraftIdsChange(airportId, e.value || [])}
              placeholder="Select aircraft options"
              display="chip"
              filter
              className="w-100 aircraft-cat-multiselect"
              style={{ minHeight: selectHeight }}
            />
            {isOther && (
              <Form.Control
                className="mt-2"
                type="text"
                placeholder="Enter aircraft name"
                value={data.custom_aircraft_text || ""}
                onChange={(e) =>
                  handleCustomAircraftTextChange(airportId, e.target.value)
                }
              />
            )}
          </>
        )}
      </>
    );
  };

  const isMultiAirport = selectedCities.length > 1;
  const completeCount = countCompleteAirports(
    formData,
    selectedCities,
    aircraftOptions.length,
  );
  const allAirportsComplete = areAllSelectedAirportsComplete(
    formData,
    selectedCities,
    aircraftOptions.length,
  );

  const renderStatusBadge = (airportId) => {
    const status = getAirportDetailsStatus(
      formData,
      airportId,
      aircraftOptions.length,
    );
    return (
      <Badge bg={STATUS_BADGE[status]} className="ms-1">
        {STATUS_LABELS[status]}
      </Badge>
    );
  };

  if (unauthorized) {
    return (
      <ClientUnauthorizedDialog
        visible={unauthorized}
        message="You are not authorized to start a new SGHA. Return to Home to continue in your workspace."
      />
    );
  }

  if (loading) {
    return <div className="loderDiv"><GifLoder /></div>;
  }


  return (
    <>
      <Row>
        <Col md={12} lg={8}>
          <ClientBreadcrumbs
            backTo={homeRoute}
            backLabel={isAdminFlow ? "SGHA round trips" : "Home"}
            items={[{ label: isAdminFlow ? "Create SGHA" : "New SGHA" }]}
          />
        </Col>
      </Row>

      {isAdminFlow && (
        <div className="alert alert-info py-2 mb-3">
          Creating SGHA for <strong>{companyName}</strong>. Choose the airports and fill the details,
          then tick the agreement before sending it to the client.
        </div>
      )}

      {missingDraft && (
        <div className="client-missing-draft">
          Open a new agreement from here. Choose an airport and complete the details before continuing to the agreement.
        </div>
      )}

      {step === 1 && continueBannerDraft && selectedCities.length === 0 && (
        <div className="alert alert-warning d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <div>
            <strong>Continue unfinished draft?</strong>{" "}
            {formatDraftAirportSummary(
              continueBannerDraft.payload || continueBannerDraft,
            )}
            {continueBannerDraft.updated_at
              ? ` · saved ${formatDraftRelativeTime(continueBannerDraft.updated_at)}`
              : ""}
          </div>
          <div className="d-flex gap-2">
            <Button
              label="Continue draft"
              severity="warning"
              size="small"
              onClick={resumeBannerDraft}
            />
            <Button
              label="Start fresh"
              outlined
              severity="secondary"
              size="small"
              onClick={() => setContinueBannerDraft(null)}
            />
          </div>
        </div>
      )}

      <ClientFlowStepper
        steps={[{ label: "Choose airports" }, { label: "Agreement details" }]}
        activeIndex={step - 1}
        onSelect={(index) => {
          if (index === 0) setStep(1);
          if (index === 1 && selectedCities.length > 0) setStep(2);
        }}
      />

      {/* STEP 1 - Airport Selection (multi-select) */}
      {step === 1 && (
        <>
          <Row className="mx-0 mb-3">
            <div className="airport_list">
              <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-2">
                <h5 className="mb-0">Choose airports</h5>
                <div className="text-muted small">
                  {draftSaveStatus === "saving" || savingExit
                    ? "Saving draft…"
                    : draftSaveStatus === "saved" && lastSavedAt
                      ? `Draft autosaved ${formatDraftRelativeTime(lastSavedAt)}`
                      : draftSaveStatus === "error"
                        ? "Draft save failed — retry with Save and exit"
                        : null}
                </div>
              </div>
              <p className="text-muted mb-3">
                Select one or more airports for this SGHA session. You will fill
                details for each airport next.
              </p>
              {airports.length === 0 ? (
                <ClientEmptyState
                  icon="pi pi-map-marker"
                  title="No airports available"
                  message="Nothing is listed here yet. Return to Home and try again, or contact your handling company."
                  primaryLabel="Go to Home"
                  primaryTo={homeRoute}
                />
              ) : (
                <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
                  <Button
                    type="button"
                    size="small"
                    outlined
                    label="Select all"
                    icon="pi pi-check-square"
                    onClick={handleSelectAllAirports}
                    disabled={
                      airports.length === 0 ||
                      selectedCities.length === airports.length
                    }
                  />
                  <Button
                    type="button"
                    size="small"
                    outlined
                    severity="secondary"
                    label="Clear"
                    icon="pi pi-times"
                    onClick={handleClearAirports}
                    disabled={selectedCities.length === 0}
                  />
                  <span className="text-muted small">
                    {selectedCities.length === 0
                      ? "No airports selected"
                      : `${selectedCities.length} of ${airports.length} selected`}
                  </span>
                </div>
              )}

              {selectedCities.length > 0 && (
                <div className="d-flex flex-wrap gap-2 mb-3">
                  {selectedCities.map((airport) => (
                    <Badge
                      key={`chip-${airport.airport_id}`}
                      bg="warning"
                      text="dark"
                      className="d-inline-flex align-items-center gap-2 px-2 py-2"
                      style={{ fontSize: "0.85rem" }}
                    >
                      <span>
                        {airport.name} ({airport.iata})
                      </span>
                      <button
                        type="button"
                        aria-label={`Remove ${airport.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveAirportChip(airport.airport_id);
                        }}
                        style={{
                          border: "none",
                          background: "transparent",
                          padding: 0,
                          lineHeight: 1,
                          cursor: "pointer",
                        }}
                      >
                        <i className="pi pi-times" aria-hidden="true" />
                      </button>
                    </Badge>
                  ))}
                </div>
              )}

              <ul>
                {airports.map((airport) => {
                  const isSelected = selectedCities.some(
                    (item) => item.airport_id === airport.airport_id
                  );

                  return (
                    <li
                      key={airport.airport_id}
                      onClick={() => handleCitySelect(airport)}
                      style={{ cursor: "pointer" }}
                      className={isSelected ? "active" : ""}
                    >
                      <Checkbox
                        inputId={`airport-${airport.airport_id}`}
                        checked={isSelected}
                        onChange={() => handleCitySelect(airport)}
                        onClick={(e) => e.stopPropagation()}
                        className="locationcheckbox"
                      />

                      {airport.icon ? (
                        <img
                          src={airport.icon}
                          alt={airport.city}
                        />
                      ) : (
                        <div className="placeholder-icon">✈️</div>
                      )}

                      <h6>
                        {airport.name} <span>({airport.iata})</span>
                      </h6>
                      <Badge>{airport.city}</Badge>
                    </li>
                  );
                })}
              </ul>
            </div>
            <div className="d-flex flex-wrap justify-content-end gap-2 mt-3 ueselect">
              <Button
                severity="secondary"
                outlined
                onClick={() => navigate(homeRoute)}
                label={isAdminFlow ? "Back to SGHA round trips" : "Back to Home"}
                icon="pi pi-arrow-left"
                className="py-2 px-4"
                style={{ width: "fit-content" }}
              />
              {!isAdminFlow && (
                <Button
                  severity="secondary"
                  outlined
                  onClick={handleSaveAndExit}
                  disabled={selectedCities.length === 0 || savingExit}
                  loading={savingExit}
                  label="Save and exit"
                  icon="pi pi-save"
                  className="py-2 px-4"
                  style={{ width: "fit-content" }}
                />
              )}
              <Button
                severity="warning"
                onClick={handleNextStep1}
                disabled={selectedCities.length === 0}
                label={
                  selectedCities.length <= 1
                    ? "Next: Agreement details"
                    : `Continue with ${selectedCities.length} airports`
                }
                icon="pi pi-arrow-right"
                iconPos="right"
                className="py-2 px-4"
                style={{ width: "fit-content" }}
              />
            </div>
          </Row>
        </>
      )}

      {/* STEP 2 - Agreement details (multi-airport aware) */}
      {step === 2 && (
        <Row className="mx-0 mb-3">
          <div className="add_business ueselect">
            <h5 className="mb-2">Agreement details</h5>
            <p className="text-muted mb-3">
              {isMultiAirport
                ? "Fill flight type, services, and company details for each selected airport. Copy tools can fill other airports — still review every tab."
                : "Enter flight type, services, aircraft options, and company details for the selected airport."}
            </p>

            {isMultiAirport && (
              <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
                <Button
                  type="button"
                  size="small"
                  outlined
                  label="Copy to all airports"
                  icon="pi pi-copy"
                  onClick={handleCopyToAll}
                />
                <Button
                  type="button"
                  size="small"
                  outlined
                  label="Copy to some…"
                  icon="pi pi-share-alt"
                  onClick={() => openCopyDialog("to_some")}
                />
                <Button
                  type="button"
                  size="small"
                  outlined
                  label="Copy from another airport…"
                  icon="pi pi-download"
                  onClick={() => openCopyDialog("from")}
                />
                <Button
                  type="button"
                  size="small"
                  outlined
                  severity="secondary"
                  label="Clear this airport"
                  icon="pi pi-trash"
                  onClick={() => {
                    const active =
                      selectedCities[activeTabIndex] || selectedCities[0];
                    if (active) handleClearAirportDetails(active.airport_id);
                  }}
                />
                <Button
                  type="button"
                  size="small"
                  text
                  label="Undo last copy"
                  icon="pi pi-replay"
                  disabled={!undoSnapshot}
                  onClick={handleUndoCopy}
                />
                <span className="text-muted small ms-auto">
                  {completeCount} of {selectedCities.length} complete
                </span>
              </div>
            )}

            <div className="my-3">
              {isMultiAirport ? (
              <TabView
                activeIndex={activeTabIndex}
                onTabChange={(e) => setActiveTabIndex(e.index)}
              >
                {selectedCities.map((airport) => {
                  const data = formData[airport.airport_id] || {};
                  const unlocked = airportDetailsUnlocked(data);
                  return (
                    <TabPanel
                      key={airport.airport_id}
                      header={
                        <div className="flex align-items-center gap-2">
                          <span>
                            <b>{airport.city}</b>
                            {renderStatusBadge(airport.airport_id)}
                            <small className="d-block mt-1">
                              {airport.name} ({airport.iata})
                            </small>
                          </span>
                        </div>
                      }
                    >
                      <Row className="mx-0 mb-3">
                        {/* Flight Type */}
                        <Col md={12} lg={4}>
                          <label className="mb-2">Flight Type</label>
                          <div className="d-flex justify-content-start border gap-4 p-3 mt-1">
                            <div className="flex align-items-center">
                              <Checkbox
                                inputId={`schedule-${airport.airport_id}`}
                                checked={data.schedule || false}
                                onChange={(e) =>
                                  handleFlightTypeChange(
                                    airport.airport_id,
                                    "schedule",
                                    e.checked
                                  )
                                }
                              />
                              <label htmlFor={`schedule-${airport.airport_id}`} className="ms-2">
                                Schedule
                              </label>
                            </div>
                            <div className="flex align-items-center">
                              <Checkbox
                                inputId={`nonschedule-${airport.airport_id}`}
                                checked={data.nonschedule || false}
                                onChange={(e) =>
                                  handleFlightTypeChange(
                                    airport.airport_id,
                                    "nonschedule",
                                    e.checked
                                  )
                                }
                              />
                              <label htmlFor={`nonschedule-${airport.airport_id}`} className="ms-2">
                                Non Schedule
                              </label>
                            </div>
                          </div>
                        </Col>
                        
                        {/* Services For */}
                        {data.showServicesFor && (
                          <Col md={12} lg={4}>
                            <label className="mb-2">Services For</label>
                            <div className="d-flex justify-content-start border gap-4 p-3 mt-1">
                              <div className="flex align-items-center">
                                <Checkbox
                                  inputId={`ramp-${airport.airport_id}`}
                                  checked={data.ingredient === "Ramp"}
                                  onChange={(e) =>
                                    handleExclusiveCheckboxChange(
                                      airport.airport_id,
                                      "Ramp",
                                      e.checked
                                    )
                                  }
                                />
                                <label htmlFor={`ramp-${airport.airport_id}`} className="ms-2">
                                  Ramp
                                </label>
                              </div>
                              <div className="flex align-items-center">
                                <Checkbox
                                  inputId={`comp-${airport.airport_id}`}
                                  checked={data.ingredient === "Comp"}
                                  onChange={(e) =>
                                    handleExclusiveCheckboxChange(
                                      airport.airport_id,
                                      "Comp",
                                      e.checked
                                    )
                                  }
                                />
                                <label htmlFor={`comp-${airport.airport_id}`} className="ms-2">
                                  COMP
                                </label>
                              </div>
                              <div className="flex align-items-center">
                                <Checkbox
                                  inputId={`cargo-${airport.airport_id}`}
                                  checked={data.isCargoChecked || false}
                                  onChange={(e) =>
                                    handleCargoChange(airport.airport_id, e.checked)
                                  }
                                />
                                <label htmlFor={`cargo-${airport.airport_id}`} className="ms-2">
                                  Cargo
                                </label>
                              </div>
                            </div>
                          </Col>
                        )}
                        <Col md={12} lg={4}>
                            <Form.Label>Applicable for <sup className="text-danger">*</sup></Form.Label>
                            <Form.Select 
                              style={{height: "58px"}}
                              value={data.applicable_for || ""}
                              onChange={(e) => updateAirportData(airport.airport_id, "applicable_for", e.target.value)}
                            >
                              <option value="" disabled>Please select</option>
                              <option value="Domestic">Domestic</option>
                              <option value="International">International</option>
                            </Form.Select>
                        </Col>
                        {!unlocked && (
                          <Col md={12} className="mt-3">
                            <p className="text-muted small mb-0">
                              Select a flight type and at least one service (Ramp, COMP, or Cargo) to unlock company details, rate, template, and aircraft options.
                            </p>
                          </Col>
                        )}
                        {/* Company Details + pricing + aircraft (unlocked) */}
                        {unlocked && (
                          <Col md={12} lg={12} className="mt-3 companyDetai">
                            <Row className="mx-0">
                              <Col md={6} lg={4} className="d-flex flex-column gap-1 mb-3">
                                <label className="mb-2">
                                  Company Name <sup className="text-danger">*</sup>
                                  <i
                                    className="pi pi-lock ms-2"
                                    title="This name cannot be changed"
                                    style={{ fontSize: "12px", color: "#6c757d" }}
                                  />
                                </label>
                                <IconField iconPosition="right" className="w-100">
                                  <InputIcon
                                    className="pi pi-lock"
                                    title="This name cannot be changed"
                                  />
                                  <InputText
                                    placeholder="Company Name"
                                    value={data.company_name || companyName || ""}
                                    disabled
                                    className="w-100"
                                    title="This name cannot be changed"
                                  />
                                </IconField>
                              </Col>
                              <Col md={6} lg={4} className="d-flex flex-column gap-1 mb-3">
                                <label className="mb-2">Email <sup className="text-danger">*</sup></label>
                                <InputText
                                  placeholder="Enter Email"
                                  value={data.email || ""}
                                  onChange={(e) => updateAirportData(airport.airport_id, "email", e.target.value)}
                                />
                              </Col>
                              <Col md={6} lg={4} className="d-flex flex-column gap-1 mb-3">
                                <label className="mb-2">Phone Number <sup className="text-danger">*</sup></label>
                                <InputText
                                  placeholder="Enter Phone No."
                                  value={data.phone_number || ""}
                                  onChange={(e) => updateAirportData(airport.airport_id, "phone_number", e.target.value)}
                                />
                              </Col>
                              <Col md={6} lg={6} className="d-flex flex-column gap-1 mb-3">
                                <label className="mb-2">Address line 1 <sup className="text-danger">*</sup></label>
                                <InputText
                                  placeholder="Enter Address line 1"
                                  value={data.address_line_1 || ""}
                                  onChange={(e) => updateAirportData(airport.airport_id, "address_line_1", e.target.value)}
                                />
                              </Col>
                              <Col md={6} lg={6} className="d-flex flex-column gap-1 mb-3">
                                <label className="mb-2">Address line 2</label>
                                <InputText
                                placeholder="Enter Address line 2"
                                value={data.address_line_2 || ""}
                                onChange={(e) => updateAirportData(airport.airport_id, "address_line_2", e.target.value)}
                              />
                              </Col>
                              <Col md={6} lg={3} className="d-flex flex-column gap-1 mb-3">
                                <label className="mb-2">City <sup className="text-danger">*</sup></label>
                                <InputText
                                  placeholder="Enter City"
                                  value={data.city || ""}
                                  onChange={(e) => updateAirportData(airport.airport_id, "city", e.target.value)}
                                />
                              </Col>
                              <Col md={6} lg={3} className="d-flex flex-column gap-1 mb-3">
                                <label className="mb-2">Post Code <sup className="text-danger">*</sup></label>
                                <InputText
                                  placeholder="Enter Post Code"
                                  value={data.post_code || ""}
                                  onChange={(e) => updateAirportData(airport.airport_id, "post_code", e.target.value)}
                                />
                              </Col>
                              <Col md={6} lg={3} className="d-flex flex-column gap-1 mb-3">
                                <label className="mb-2">State <sup className="text-danger">*</sup></label>
                                <InputText
                                  placeholder="Enter State"
                                  value={data.state || ""}
                                  onChange={(e) => updateAirportData(airport.airport_id, "state", e.target.value)}
                                />
                              </Col>
                              <Col md={6} lg={3} className="d-flex flex-column gap-1 mb-3">
                                <label className="mb-2">Country <sup className="text-danger">*</sup></label>
                                <InputText
                                  placeholder="Enter Country"
                                  value={data.country || ""}
                                  onChange={(e) => updateAirportData(airport.airport_id, "country", e.target.value)}
                                />
                              </Col>
                              <Col md={12} lg={6} className="mb-3 p-0">
                                <Row className="mx-0">
                                  <Col md={6} lg={6} className="d-flex flex-column gap-1 mb-3">
                                    <label className="mb-2">Pan card No. <sup className="text-danger">*</sup></label>
                                    <InputText
                                      placeholder="Enter Pan card No."
                                      value={data.pan_card_no || ""}
                                      onChange={(e) => updateAirportData(airport.airport_id, "pan_card_no", e.target.value)}
                                    />
                                  </Col>
                                  <Col md={6} lg={6} className="d-flex flex-column gap-1 mb-3">
                                    <label className="mb-2">Gstn. <sup className="text-danger">*</sup></label>
                                    <InputText
                                      placeholder="Enter Gstn. no."
                                      value={data.gstn || ""}
                                      onChange={(e) => updateAirportData(airport.airport_id, "gstn", e.target.value)}
                                    />
                                  </Col>
                                  <Col md={6} lg={6} className="d-flex flex-column gap-1 mb-3">
                                    <label className="mb-2">Contact Person <sup className="text-danger">*</sup></label>
                                    <InputText
                                      placeholder="Enter Contact Person"
                                      value={data.contact_person || ""}
                                      onChange={(e) => updateAirportData(airport.airport_id, "contact_person", e.target.value)}
                                    />
                                  </Col>
                                  <Col md={6} lg={6} className="">
                                      <Form.Label>Rate <sup className="text-danger">*</sup></Form.Label>
                                      <Form.Select
                                        style={{height: "50px"}}
                                        value={data.rate || ""}
                                        onChange={(e) => updateAirportData(airport.airport_id, "rate", e.target.value)}
                                      >
                                        <option value="" disabled>Please select</option>
                                        <option value="INR">INR</option>
                                        <option value="USD">USD</option>
                                      </Form.Select>
                                  </Col>
                                  <Col md={6} lg={6} className="d-flex flex-column gap-1">
                                      <Form.Label>Agreement Template <sup className="text-danger">*</sup></Form.Label>
                                      <Form.Select
                                        style={{height: "50px"}}
                                        value={
                                          data.template_year != null && data.template_year !== ''
                                            ? (data.template_name != null && String(data.template_name).trim() !== ''
                                                ? `${data.template_year}|${data.template_name}`
                                                : String(data.template_year))
                                            : ""
                                        }
                                        onChange={(e) => {
                                          const v = e.target.value;
                                          if (!v) {
                                            setFormData((prev) => ({
                                              ...prev,
                                              [airport.airport_id]: { ...prev[airport.airport_id], template_year: "", template_name: null },
                                            }));
                                            return;
                                          }
                                          const pipe = v.indexOf("|");
                                          const year = pipe === -1 ? v : v.slice(0, pipe);
                                          const name = pipe === -1 ? null : v.slice(pipe + 1);
                                          setFormData((prev) => ({
                                            ...prev,
                                            [airport.airport_id]: { ...prev[airport.airport_id], template_year: year, template_name: name },
                                          }));
                                        }}
                                      >
                                        <option value="" disabled>Please select</option>
                                        {templateOptions.map((opt) => (
                                          <option key={opt.value} value={opt.value}>
                                            {opt.label}
                                          </option>
                                        ))}
                                      </Form.Select>
                                  </Col>
                                  <Col md={6} lg={6} className="d-flex flex-column gap-1">
                                    {renderAircraftTypeSelect(
                                      airport.airport_id,
                                      data,
                                    )}
                                  </Col>
                                </Row>
                              </Col>
                              <Col md={12} lg={6} className="mb-3 d-flex flex-column gap-1">
                                <label className="mb-2">Other Details</label>
                                <InputTextarea
                                  value={data.value || ""}
                                  onChange={(e) =>
                                    updateAirportData(airport.airport_id, "value", e.target.value)
                                  }
                                  rows={6}
                                />
                              </Col>
                            </Row>
                          </Col>
                        )}
                      </Row>

                    </TabPanel>
                  );
                })}
              </TabView>
              ) : (
                selectedCities[0] && (() => {
                  const airport = selectedCities[0];
                  const data = formData[airport.airport_id] || {};
                  const unlocked = airportDetailsUnlocked(data);
                  return (
                    <div key={airport.airport_id}>
                      <div className="mb-2">
                        <b>{airport.city}</b> {renderStatusBadge(airport.airport_id)}
                        <small className="d-block text-muted">
                          {airport.name} ({airport.iata})
                        </small>
                      </div>
                      <Row className="mx-0 mb-3">
                        <Col md={12} lg={4}>
                          <label className="mb-2">Flight Type</label>
                          <div className="d-flex justify-content-start border gap-4 p-3 mt-1">
                            <div className="flex align-items-center">
                              <Checkbox
                                inputId={`schedule-${airport.airport_id}`}
                                checked={data.schedule || false}
                                onChange={(e) =>
                                  handleFlightTypeChange(
                                    airport.airport_id,
                                    "schedule",
                                    e.checked,
                                  )
                                }
                              />
                              <label htmlFor={`schedule-${airport.airport_id}`} className="ms-2">
                                Schedule
                              </label>
                            </div>
                            <div className="flex align-items-center">
                              <Checkbox
                                inputId={`nonschedule-${airport.airport_id}`}
                                checked={data.nonschedule || false}
                                onChange={(e) =>
                                  handleFlightTypeChange(
                                    airport.airport_id,
                                    "nonschedule",
                                    e.checked,
                                  )
                                }
                              />
                              <label htmlFor={`nonschedule-${airport.airport_id}`} className="ms-2">
                                Non Schedule
                              </label>
                            </div>
                          </div>
                        </Col>
                        {data.showServicesFor && (
                          <Col md={12} lg={4}>
                            <label className="mb-2">Services For</label>
                            <div className="d-flex justify-content-start border gap-4 p-3 mt-1">
                              <div className="flex align-items-center">
                                <Checkbox
                                  inputId={`ramp-${airport.airport_id}`}
                                  checked={data.ingredient === "Ramp"}
                                  onChange={(e) =>
                                    handleExclusiveCheckboxChange(
                                      airport.airport_id,
                                      "Ramp",
                                      e.checked,
                                    )
                                  }
                                />
                                <label htmlFor={`ramp-${airport.airport_id}`} className="ms-2">
                                  Ramp
                                </label>
                              </div>
                              <div className="flex align-items-center">
                                <Checkbox
                                  inputId={`comp-${airport.airport_id}`}
                                  checked={data.ingredient === "Comp"}
                                  onChange={(e) =>
                                    handleExclusiveCheckboxChange(
                                      airport.airport_id,
                                      "Comp",
                                      e.checked,
                                    )
                                  }
                                />
                                <label htmlFor={`comp-${airport.airport_id}`} className="ms-2">
                                  COMP
                                </label>
                              </div>
                              <div className="flex align-items-center">
                                <Checkbox
                                  inputId={`cargo-${airport.airport_id}`}
                                  checked={data.isCargoChecked || false}
                                  onChange={(e) =>
                                    handleCargoChange(airport.airport_id, e.checked)
                                  }
                                />
                                <label htmlFor={`cargo-${airport.airport_id}`} className="ms-2">
                                  Cargo
                                </label>
                              </div>
                            </div>
                          </Col>
                        )}
                        <Col md={12} lg={4}>
                          <Form.Label>
                            Applicable for <sup className="text-danger">*</sup>
                          </Form.Label>
                          <Form.Select
                            style={{ height: "58px" }}
                            value={data.applicable_for || ""}
                            onChange={(e) =>
                              updateAirportData(
                                airport.airport_id,
                                "applicable_for",
                                e.target.value,
                              )
                            }
                          >
                            <option value="" disabled>
                              Please select
                            </option>
                            <option value="Domestic">Domestic</option>
                            <option value="International">International</option>
                          </Form.Select>
                        </Col>
                        {!unlocked && (
                          <Col md={12} className="mt-3">
                            <p className="text-muted small mb-0">
                              Select a flight type and at least one service (Ramp, COMP, or Cargo) to unlock company details, rate, template, and aircraft options.
                            </p>
                          </Col>
                        )}
                        {unlocked && (
                          <Col md={12} lg={12} className="mt-3 companyDetai">
                            <Row className="mx-0">
                              <Col md={6} lg={4} className="d-flex flex-column gap-1 mb-3">
                                <label className="mb-2">
                                  Company Name <sup className="text-danger">*</sup>
                                  <i
                                    className="pi pi-lock ms-2"
                                    title="This name cannot be changed"
                                    style={{ fontSize: "12px", color: "#6c757d" }}
                                  />
                                </label>
                                <IconField iconPosition="right" className="w-100">
                                  <InputIcon
                                    className="pi pi-lock"
                                    title="This name cannot be changed"
                                  />
                                  <InputText
                                    placeholder="Company Name"
                                    value={data.company_name || companyName || ""}
                                    disabled
                                    className="w-100"
                                    title="This name cannot be changed"
                                  />
                                </IconField>
                              </Col>
                              <Col md={6} lg={4} className="d-flex flex-column gap-1 mb-3">
                                <label className="mb-2">
                                  Email <sup className="text-danger">*</sup>
                                </label>
                                <InputText
                                  placeholder="Enter Email"
                                  value={data.email || ""}
                                  onChange={(e) =>
                                    updateAirportData(
                                      airport.airport_id,
                                      "email",
                                      e.target.value,
                                    )
                                  }
                                />
                              </Col>
                              <Col md={6} lg={4} className="d-flex flex-column gap-1 mb-3">
                                <label className="mb-2">
                                  Phone Number <sup className="text-danger">*</sup>
                                </label>
                                <InputText
                                  placeholder="Enter Phone No."
                                  value={data.phone_number || ""}
                                  onChange={(e) =>
                                    updateAirportData(
                                      airport.airport_id,
                                      "phone_number",
                                      e.target.value,
                                    )
                                  }
                                />
                              </Col>
                              <Col md={6} lg={6} className="d-flex flex-column gap-1 mb-3">
                                <label className="mb-2">
                                  Address line 1 <sup className="text-danger">*</sup>
                                </label>
                                <InputText
                                  placeholder="Enter Address line 1"
                                  value={data.address_line_1 || ""}
                                  onChange={(e) =>
                                    updateAirportData(
                                      airport.airport_id,
                                      "address_line_1",
                                      e.target.value,
                                    )
                                  }
                                />
                              </Col>
                              <Col md={6} lg={6} className="d-flex flex-column gap-1 mb-3">
                                <label className="mb-2">Address line 2</label>
                                <InputText
                                  placeholder="Enter Address line 2"
                                  value={data.address_line_2 || ""}
                                  onChange={(e) =>
                                    updateAirportData(
                                      airport.airport_id,
                                      "address_line_2",
                                      e.target.value,
                                    )
                                  }
                                />
                              </Col>
                              <Col md={6} lg={3} className="d-flex flex-column gap-1 mb-3">
                                <label className="mb-2">
                                  City <sup className="text-danger">*</sup>
                                </label>
                                <InputText
                                  placeholder="Enter City"
                                  value={data.city || ""}
                                  onChange={(e) =>
                                    updateAirportData(
                                      airport.airport_id,
                                      "city",
                                      e.target.value,
                                    )
                                  }
                                />
                              </Col>
                              <Col md={6} lg={3} className="d-flex flex-column gap-1 mb-3">
                                <label className="mb-2">
                                  Post Code <sup className="text-danger">*</sup>
                                </label>
                                <InputText
                                  placeholder="Enter Post Code"
                                  value={data.post_code || ""}
                                  onChange={(e) =>
                                    updateAirportData(
                                      airport.airport_id,
                                      "post_code",
                                      e.target.value,
                                    )
                                  }
                                />
                              </Col>
                              <Col md={6} lg={3} className="d-flex flex-column gap-1 mb-3">
                                <label className="mb-2">
                                  State <sup className="text-danger">*</sup>
                                </label>
                                <InputText
                                  placeholder="Enter State"
                                  value={data.state || ""}
                                  onChange={(e) =>
                                    updateAirportData(
                                      airport.airport_id,
                                      "state",
                                      e.target.value,
                                    )
                                  }
                                />
                              </Col>
                              <Col md={6} lg={3} className="d-flex flex-column gap-1 mb-3">
                                <label className="mb-2">
                                  Country <sup className="text-danger">*</sup>
                                </label>
                                <InputText
                                  placeholder="Enter Country"
                                  value={data.country || ""}
                                  onChange={(e) =>
                                    updateAirportData(
                                      airport.airport_id,
                                      "country",
                                      e.target.value,
                                    )
                                  }
                                />
                              </Col>
                              <Col md={12} lg={6} className="mb-3 p-0">
                                <Row className="mx-0">
                                  <Col md={6} lg={6} className="d-flex flex-column gap-1 mb-3">
                                    <label className="mb-2">
                                      Pan card No. <sup className="text-danger">*</sup>
                                    </label>
                                    <InputText
                                      placeholder="Enter Pan card No."
                                      value={data.pan_card_no || ""}
                                      onChange={(e) =>
                                        updateAirportData(
                                          airport.airport_id,
                                          "pan_card_no",
                                          e.target.value,
                                        )
                                      }
                                    />
                                  </Col>
                                  <Col md={6} lg={6} className="d-flex flex-column gap-1 mb-3">
                                    <label className="mb-2">
                                      Gstn. <sup className="text-danger">*</sup>
                                    </label>
                                    <InputText
                                      placeholder="Enter Gstn. no."
                                      value={data.gstn || ""}
                                      onChange={(e) =>
                                        updateAirportData(
                                          airport.airport_id,
                                          "gstn",
                                          e.target.value,
                                        )
                                      }
                                    />
                                  </Col>
                                  <Col md={6} lg={6} className="d-flex flex-column gap-1 mb-3">
                                    <label className="mb-2">
                                      Contact Person <sup className="text-danger">*</sup>
                                    </label>
                                    <InputText
                                      placeholder="Enter Contact Person"
                                      value={data.contact_person || ""}
                                      onChange={(e) =>
                                        updateAirportData(
                                          airport.airport_id,
                                          "contact_person",
                                          e.target.value,
                                        )
                                      }
                                    />
                                  </Col>
                                  <Col md={6} lg={6} className="">
                                    <Form.Label>
                                      Rate <sup className="text-danger">*</sup>
                                    </Form.Label>
                                    <Form.Select
                                      style={{ height: "50px" }}
                                      value={data.rate || ""}
                                      onChange={(e) =>
                                        updateAirportData(
                                          airport.airport_id,
                                          "rate",
                                          e.target.value,
                                        )
                                      }
                                    >
                                      <option value="" disabled>
                                        Please select
                                      </option>
                                      <option value="INR">INR</option>
                                      <option value="USD">USD</option>
                                    </Form.Select>
                                  </Col>
                                  <Col md={6} lg={6} className="d-flex flex-column gap-1">
                                    <Form.Label>
                                      Agreement Template <sup className="text-danger">*</sup>
                                    </Form.Label>
                                    <Form.Select
                                      style={{ height: "50px" }}
                                      value={
                                        data.template_year != null &&
                                        data.template_year !== ""
                                          ? data.template_name != null &&
                                            String(data.template_name).trim() !== ""
                                            ? `${data.template_year}|${data.template_name}`
                                            : String(data.template_year)
                                          : ""
                                      }
                                      onChange={(e) => {
                                        const v = e.target.value;
                                        if (!v) {
                                          setFormData((prev) => ({
                                            ...prev,
                                            [airport.airport_id]: {
                                              ...prev[airport.airport_id],
                                              template_year: "",
                                              template_name: null,
                                            },
                                          }));
                                          return;
                                        }
                                        const pipe = v.indexOf("|");
                                        const year = pipe === -1 ? v : v.slice(0, pipe);
                                        const name = pipe === -1 ? null : v.slice(pipe + 1);
                                        setFormData((prev) => ({
                                          ...prev,
                                          [airport.airport_id]: {
                                            ...prev[airport.airport_id],
                                            template_year: year,
                                            template_name: name,
                                          },
                                        }));
                                      }}
                                    >
                                      <option value="" disabled>
                                        Please select
                                      </option>
                                      {templateOptions.map((opt) => (
                                        <option key={opt.value} value={opt.value}>
                                          {opt.label}
                                        </option>
                                      ))}
                                    </Form.Select>
                                  </Col>
                                  <Col md={6} lg={6} className="d-flex flex-column gap-1">
                                    {renderAircraftTypeSelect(airport.airport_id, data)}
                                  </Col>
                                </Row>
                              </Col>
                              <Col md={12} lg={6} className="mb-3 d-flex flex-column gap-1">
                                <label className="mb-2">Other Details</label>
                                <InputTextarea
                                  value={data.value || ""}
                                  onChange={(e) =>
                                    updateAirportData(
                                      airport.airport_id,
                                      "value",
                                      e.target.value,
                                    )
                                  }
                                  rows={6}
                                />
                              </Col>
                            </Row>
                          </Col>
                        )}
                      </Row>
                    </div>
                  );
                })()
              )}
            </div>

            <div className="border-0 bg-transparent d-flex flex-wrap justify-content-between align-items-center gap-2 mt-3">
              <div className="text-muted small">
                {draftSaveStatus === "saving" || savingExit
                  ? "Saving draft…"
                  : draftSaveStatus === "saved" && lastSavedAt
                    ? `Draft autosaved ${formatDraftRelativeTime(lastSavedAt)}`
                    : isMultiAirport
                      ? `${completeCount} of ${selectedCities.length} airports complete`
                      : selectedCities[0]
                        ? isAirportDetailsComplete(
                            formData,
                            selectedCities[0].airport_id,
                            aircraftOptions.length,
                          )
                          ? "Ready to continue"
                          : "Complete the required fields to continue"
                        : null}
              </div>
              <div className="d-flex flex-wrap gap-2">
                <Button
                  severity="secondary"
                  onClick={handleBack}
                  label={isMultiAirport ? "Back to Choose airports" : "Back to Choose airport"}
                  icon="pi pi-arrow-left"
                  className="py-2 px-4"
                />
                {!isAdminFlow && (
                  <Button
                    severity="secondary"
                    outlined
                    onClick={handleSaveAndExit}
                    disabled={savingExit}
                    loading={savingExit}
                    label="Save and exit"
                    icon="pi pi-save"
                    className="py-2 px-4"
                  />
                )}
                <Button
                  severity="warning"
                  onClick={handleNextStep2}
                  label={
                    isMultiAirport
                      ? `Continue to Agreement (${completeCount}/${selectedCities.length})`
                      : "Continue to Agreement"
                  }
                  icon="pi pi-arrow-right"
                  iconPos="right"
                  className="py-2 px-4"
                  disabled={!allAirportsComplete}
                />
              </div>
            </div>
          </div>
        </Row>
      )}

      <Dialog
        header={
          copyMode === "from"
            ? "Copy from another airport"
            : "Copy to selected airports"
        }
        visible={copyDialogVisible}
        style={{ width: "min(560px, 95vw)" }}
        onHide={() => setCopyDialogVisible(false)}
        footer={
          <div className="d-flex justify-content-end gap-2">
            <Button
              label="Cancel"
              outlined
              severity="secondary"
              onClick={() => setCopyDialogVisible(false)}
            />
            <Button
              label="Copy"
              severity="warning"
              onClick={handleConfirmCopyDialog}
              disabled={
                !copySourceId ||
                !copyTargetIds.length ||
                !copyGroupIds.length
              }
            />
          </div>
        }
      >
        <p className="text-muted small">
          After copying you will be asked to still review the agreement for each
          airport that received the copy.
        </p>
        {copyMode === "from" ? (
          <div className="mb-3">
            <label className="mb-2 d-block">Copy from</label>
            <Form.Select
              value={copySourceId ?? ""}
              onChange={(e) =>
                setCopySourceId(
                  e.target.value === "" ? null : Number(e.target.value) || e.target.value,
                )
              }
            >
              <option value="" disabled>
                Select airport
              </option>
              {selectedCities
                .filter(
                  (a) =>
                    !copyTargetIds.length ||
                    a.airport_id !== copyTargetIds[0],
                )
                .map((a) => (
                  <option key={a.airport_id} value={a.airport_id}>
                    {a.city} ({a.iata})
                  </option>
                ))}
            </Form.Select>
          </div>
        ) : (
          <div className="mb-3">
            <label className="mb-2 d-block">Copy to</label>
            <div className="d-flex flex-column gap-2">
              {selectedCities
                .filter((a) => a.airport_id !== copySourceId)
                .map((a) => (
                  <div key={a.airport_id} className="d-flex align-items-center gap-2">
                    <Checkbox
                      inputId={`copy-target-${a.airport_id}`}
                      checked={copyTargetIds.includes(a.airport_id)}
                      onChange={(e) => {
                        setCopyTargetIds((prev) => {
                          if (e.checked) return [...prev, a.airport_id];
                          return prev.filter((id) => id !== a.airport_id);
                        });
                      }}
                    />
                    <label htmlFor={`copy-target-${a.airport_id}`}>
                      {a.city} ({a.iata})
                    </label>
                  </div>
                ))}
            </div>
          </div>
        )}
        <div className="mb-2">
          <label className="mb-2 d-block">Fields to copy</label>
          {SGHA_COPY_GROUPS.map((group) => (
            <div key={group.id} className="d-flex align-items-center gap-2 mb-2">
              <Checkbox
                inputId={`copy-group-${group.id}`}
                checked={copyGroupIds.includes(group.id)}
                onChange={(e) => {
                  setCopyGroupIds((prev) => {
                    if (e.checked) return [...prev, group.id];
                    return prev.filter((id) => id !== group.id);
                  });
                }}
              />
              <label htmlFor={`copy-group-${group.id}`}>{group.label}</label>
            </div>
          ))}
          <p className="text-muted small mb-0">
            Company name is never copied. Existing values on the target airports
            will be overwritten for the selected groups.
          </p>
        </div>
      </Dialog>

      <Dialog
        header={reviewPopup?.title || "Please review"}
        visible={!!reviewPopup}
        style={{ width: "min(480px, 95vw)" }}
        onHide={() => setReviewPopup(null)}
        footer={
          <Button
            label="I will review it"
            severity="warning"
            onClick={() => setReviewPopup(null)}
          />
        }
      >
        <p>{reviewPopup?.message}</p>
        {!!reviewPopup?.airports?.length && (
          <ul className="mb-0">
            {reviewPopup.airports.map((a) => (
              <li key={a.airport_id}>
                {a.city} ({a.iata})
              </li>
            ))}
          </ul>
        )}
      </Dialog>

    </>
  );
};

export default Home;
