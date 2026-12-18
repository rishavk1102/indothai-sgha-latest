export const CLIENT_ROUTES = {
  hub: "/dashboard/ClientDashboard",
  newSgha: "/dashboard/home",
  agreement: "/dashboard/agreement",
  submissions: "/dashboard/reportsummary",
  agreements: "/dashboard/sgha_list",
  drafts: "/dashboard/sgha_drafts",
};

export const CLIENT_HOME = CLIENT_ROUTES.hub;

/** Must match `pages.name` in the database for socket/API permission checks. */
export const CLIENT_PAGE_PERMISSION_NAMES = {
  hub: "CLIENT_HOME",
  newSgha: "CLIENT_NEW_SGHA",
  agreement: "CLIENT_NEW_SGHA",
  submissions: "CLIENT_SUBMISSIONS",
  agreements: "CLIENT_AGREEMENTS",
  drafts: "CLIENT_DRAFTS",
};

export const SHOW_DRAFT_RESUME_KEY = "sgha_show_draft_resume";

const DRAFT_KEY = "sgha_client_draft";
const TEMPLATE_YEAR_KEY = "sgha_agreement_template_year";
const TEMPLATE_NAME_KEY = "sgha_agreement_template_name";
const ANNEX_A_KEY = "sgha_annex_a_states";

const CLIENT_MENU_CORE = [
  {
    key: "hub",
    path: CLIENT_ROUTES.hub,
    name: "Home",
    icon_url: "FiHome",
    match: ["clientdashboard", "client dashboard"],
  },
  {
    key: "sghaInbox",
    path: "/dashboard/sgha_inbox",
    name: "Submission inbox",
    icon_url: "FiMail",
    match: ["sgha_inbox"],
    pathExact: ["/dashboard/sgha_inbox"],
  },
  {
    key: "newSgha",
    path: CLIENT_ROUTES.newSgha,
    name: "New SGHA",
    icon_url: "FiFilePlus",
    match: ["add new sgha", "new sgha"],
    pathExact: ["/dashboard/home"],
  },
  {
    key: "drafts",
    path: CLIENT_ROUTES.drafts,
    name: "Drafts",
    icon_url: "FiSave",
    match: ["sgha_drafts", "drafts", "client_drafts"],
    pathExact: ["/dashboard/sgha_drafts"],
  },
  {
    key: "submissions",
    path: CLIENT_ROUTES.submissions,
    name: "My Submissions",
    icon_url: "FiInbox",
    match: ["reportsummary", "report summary", "my submissions"],
  },
];

const CLIENT_MENU_AGREEMENTS = {
  key: "agreements",
  path: CLIENT_ROUTES.agreements,
  name: "Agreements",
  icon_url: "FiFileText",
  match: ["sgha_list", "sgha agreement list", "agreement list", "agreements sent"],
};

function safeParse(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

function normalizePath(path) {
  return String(path || "").trim().toLowerCase().replace(/\/+$/, "");
}

function pageMatchesItem(page, item) {
  const path = normalizePath(page.path);
  const name = String(page.name || "").toLowerCase();
  const canonical = normalizePath(item.path);

  if (path === canonical) return true;
  if (item.pathExact && item.pathExact.some((p) => path === normalizePath(p))) {
    return true;
  }
  return (item.match || []).some((token) => {
    const t = String(token).toLowerCase();
    return path.includes(t) || name.includes(t);
  });
}

export function loadClientDraft() {
  try {
    const draft = safeParse(sessionStorage.getItem(DRAFT_KEY));
    if (!draft || typeof draft !== "object") return null;
    return draft;
  } catch (e) {
    return null;
  }
}

export function saveClientDraft(partial) {
  try {
    const current = loadClientDraft() || {};
    const next = {
      ...current,
      ...partial,
      updatedAt: new Date().toISOString(),
    };
    if (
      Object.prototype.hasOwnProperty.call(partial, "editingSubmissionId") &&
      (partial.editingSubmissionId == null || partial.editingSubmissionId === "")
    ) {
      delete next.editingSubmissionId;
    }
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(next));

    if (next.templateYear != null && next.templateYear !== "") {
      sessionStorage.setItem(TEMPLATE_YEAR_KEY, String(next.templateYear));
    }
    if (next.templateName !== undefined) {
      sessionStorage.setItem(
        TEMPLATE_NAME_KEY,
        next.templateName != null ? String(next.templateName) : "",
      );
    }
    return next;
  } catch (e) {
    return null;
  }
}

export function getEditingSubmissionId(draft = loadClientDraft()) {
  const id = draft?.editingSubmissionId;
  if (id == null || id === "") return null;
  const n = parseInt(String(id), 10);
  return Number.isNaN(n) || n <= 0 ? null : n;
}

/** Restore wizard + Annex A local state when reopening a pending submission for edit. */
export function persistClientEditSession({
  selectedCities,
  formData,
  templateYear,
  templateName,
  annexAState,
  editingSubmissionId,
  agreementIndex = 0,
}) {
  saveClientDraft({
    selectedCities,
    formData,
    templateYear,
    templateName,
    agreementIndex,
    editingSubmissionId,
  });
  if (annexAState && typeof annexAState === "object") {
    localStorage.setItem(ANNEX_A_KEY, JSON.stringify(annexAState));
    window.dispatchEvent(new Event("annexAStatesUpdated"));
  }
}

export function clearClientDraft({ clearAnnexA = false } = {}) {
  try {
    sessionStorage.removeItem(DRAFT_KEY);
    sessionStorage.removeItem(TEMPLATE_YEAR_KEY);
    sessionStorage.removeItem(TEMPLATE_NAME_KEY);
    if (clearAnnexA) {
      localStorage.removeItem(ANNEX_A_KEY);
      window.dispatchEvent(new Event("annexAStatesUpdated"));
    }
  } catch (e) {
    // ignore storage errors
  }
}

export function hasClientDraft(draft = loadClientDraft()) {
  return Array.isArray(draft?.selectedCities) && draft.selectedCities.length > 0;
}

export function isClientWizardComplete(draft = loadClientDraft()) {
  if (!hasClientDraft(draft)) return false;
  const aircraftCount = Number(draft.aircraftOptionsCount) || 0;
  return areAllSelectedAirportsComplete(
    draft.formData || {},
    draft.selectedCities || [],
    aircraftCount,
  );
}

export function getDraftContinuePath(draft = loadClientDraft()) {
  if (!hasClientDraft(draft)) return CLIENT_ROUTES.newSgha;
  const stage = String(draft.stage || draft.current_step || "");
  if (
    stage === "agreement" ||
    stage.startsWith("agreement") ||
    isClientWizardComplete(draft)
  ) {
    return CLIENT_ROUTES.agreement;
  }
  return CLIENT_ROUTES.newSgha;
}

/** Build API payload + local session fields for a server draft row. */
export function applyServerDraftToSession(serverDraft) {
  if (!serverDraft) return null;
  const payload =
    serverDraft.payload && typeof serverDraft.payload === "object"
      ? serverDraft.payload
      : {};
  const next = saveClientDraft({
    ...payload,
    serverDraftId: serverDraft.draft_id,
    stage: serverDraft.current_step || payload.stage || "wizard-airport",
    wizardStep: serverDraft.wizard_step || payload.wizardStep || 1,
    updatedAt: serverDraft.updated_at || new Date().toISOString(),
  });
  if (payload.annexAStates && typeof payload.annexAStates === "object") {
    try {
      localStorage.setItem(ANNEX_A_KEY, JSON.stringify(payload.annexAStates));
      window.dispatchEvent(new Event("annexAStatesUpdated"));
    } catch (e) {
      // ignore
    }
  }
  return next;
}

export function readAnnexAStatesForDraft() {
  return safeParse(localStorage.getItem(ANNEX_A_KEY)) || {};
}

export function buildServerDraftPayload(partial = {}) {
  const current = loadClientDraft() || {};
  const merged = { ...current, ...partial };
  return {
    selectedCities: merged.selectedCities || [],
    formData: merged.formData || {},
    templateYear: merged.templateYear ?? null,
    templateName: merged.templateName ?? null,
    wizardStep: merged.wizardStep ?? 1,
    stage: merged.stage || "wizard-airport",
    agreementIndex: merged.agreementIndex ?? 0,
    activeAirportId: merged.activeAirportId ?? null,
    aircraftOptionsCount: merged.aircraftOptionsCount ?? 0,
    editingSubmissionId: merged.editingSubmissionId ?? null,
    agreementProgress: merged.agreementProgress || {},
    annexBByAirport: merged.annexBByAirport || {},
    customClausesByAirport: merged.customClausesByAirport || {},
    annexAStates: readAnnexAStatesForDraft(),
  };
}

export function getServerDraftId(draft = loadClientDraft()) {
  const id = draft?.serverDraftId;
  if (id == null || id === "") return null;
  const n = parseInt(String(id), 10);
  return Number.isNaN(n) || n <= 0 ? null : n;
}

export function formatDraftAirportSummary(draftOrPayload = {}) {
  const cities = Array.isArray(draftOrPayload.selectedCities)
    ? draftOrPayload.selectedCities
    : Array.isArray(draftOrPayload.payload?.selectedCities)
      ? draftOrPayload.payload.selectedCities
      : [];
  if (!cities.length) return "No airports";
  return cities
    .map((c) => c.city || c.iata || c.name)
    .filter(Boolean)
    .join(", ");
}

export function formatDraftRelativeTime(iso) {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const diff = Date.now() - t;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function getSelectedAirport(selectedCities) {
  if (!Array.isArray(selectedCities) || selectedCities.length === 0) return null;
  return selectedCities[0];
}

export function getSelectedAirportCity(selectedCities) {
  const airport = getSelectedAirport(selectedCities);
  return airport?.city || airport?.name || "";
}

export function getSelectedAirportLabel(selectedCities) {
  const airport = getSelectedAirport(selectedCities);
  if (!airport) return "";
  const city = airport.city || airport.name || "Selected airport";
  return airport.iata ? `${city} (${airport.iata})` : city;
}

export function getSelectedAirportOffice(selectedCities, formData = {}) {
  const airport = getSelectedAirport(selectedCities);
  const data = airport ? formData?.[airport.airport_id] || {} : {};
  const city = airport?.city || data.city || "";
  const country = airport?.country || data.country || "IN";
  if (city) return `${city}, ${country}`;
  return "";
}

export function buildFormDetailsAirportFields(
  selectedCities,
  formData = {},
  airportOverride = null,
) {
  const airport = airportOverride || getSelectedAirport(selectedCities);
  if (!airport) return {};
  const data = formData?.[airport.airport_id] || {};
  return {
    airport_id: airport.airport_id || null,
    airport_name: airport.name || null,
    airport_city: airport.city || data.city || null,
    airport_iata: airport.iata || null,
    airport_country: airport.country || data.country || null,
  };
}

export const OTHER_AIRCRAFT_SELECT_VALUE = "__other__";

/** Label for aircraft category dropdown rows. */
export function formatAircraftCategoryOptionLabel(category) {
  if (!category || typeof category !== "object") return "Category";
  const name =
    category.Category_name ??
    category.category_name ??
    category.name ??
    "";
  return String(name).trim() || "Category";
}

/** Aircraft options (CompanyAircraft) dropdown / PDF label. */
export function formatCompanyAircraftOptionLabel(aircraft) {
  if (!aircraft || typeof aircraft !== "object") return "Aircraft";
  const label = [
    aircraft.Aircraft_name,
    aircraft.Aircraft_model,
    aircraft.Flight_type,
    aircraft.Company_name,
  ]
    .filter(Boolean)
    .join(" · ");
  return label || aircraft.Category_name || "Aircraft";
}

/** New SGHA picker: Aircraft options catalog. */
export function formatCatalogAircraftOptionLabel(item) {
  if (!item || typeof item !== "object") return "Aircraft";
  if (item.aircraft_id != null || item.Aircraft_name || item.Aircraft_model) {
    return formatCompanyAircraftOptionLabel(item);
  }
  return formatAircraftCategoryOptionLabel(item);
}

export function aircraftOptionRowId(aircraft, index = 0) {
  if (!aircraft || typeof aircraft !== "object") return `aircraft-${index}`;
  if (aircraft.aircraft_id != null) return String(aircraft.aircraft_id);
  if (aircraft.selected_aircraft_id != null) {
    return String(aircraft.selected_aircraft_id);
  }
  if (aircraft.Aircraft_category_id != null) {
    return String(aircraft.Aircraft_category_id);
  }
  return `aircraft-${index}`;
}

/** @deprecated Use aircraftOptionRowId. */
export function aircraftCategoryRowId(item, index = 0) {
  return aircraftOptionRowId(item, index);
}

export function getSelectedAircraftIds(data = {}) {
  if (Array.isArray(data.selected_aircraft_ids) && data.selected_aircraft_ids.length) {
    return data.selected_aircraft_ids.map((id) => String(id));
  }
  if (data.selected_aircraft_id != null && String(data.selected_aircraft_id) !== "") {
    return [String(data.selected_aircraft_id)];
  }
  return [];
}

export function isOtherAircraftSelection(data) {
  return getSelectedAircraftIds(data).includes(OTHER_AIRCRAFT_SELECT_VALUE);
}

/** Snapshot from New SGHA picker (Aircraft options row or custom Other). */
export function buildAircraftOptionsVariable(aircraft) {
  if (!aircraft || typeof aircraft !== "object") return null;
  const id =
    aircraft.aircraft_id ??
    aircraft.selected_aircraft_id ??
    aircraft.Aircraft_category_id ??
    aircraft.aircraft_category_id ??
    null;
  const customText = String(
    aircraft.custom_aircraft_text ||
      aircraft.Aircraft_name ||
      aircraft.Category_name ||
      "",
  ).trim();
  if (
    aircraft.is_other ||
    id === OTHER_AIRCRAFT_SELECT_VALUE ||
    (id == null && customText)
  ) {
    if (!customText) return null;
    // Region / MOTW / limit are free text typed by the client on Annex B. They live
    // only in the submission (never in the aircraft catalog); admin adds them manually.
    const clean = (v) => {
      const s = String(v ?? "").trim();
      return s || null;
    };
    return {
      selected_aircraft_id: OTHER_AIRCRAFT_SELECT_VALUE,
      is_other: true,
      custom_aircraft_text: customText,
      aircraft_id: null,
      Aircraft_category_id: null,
      Category_name: customText,
      Company_name: null,
      Aircraft_name: customText,
      Aircraft_model: null,
      Flight_type: clean(aircraft.custom_aircraft_region ?? aircraft.Flight_type),
      MTOW: clean(aircraft.custom_aircraft_mtow ?? aircraft.MTOW),
      Limit_per_incident: clean(
        aircraft.custom_aircraft_limit ?? aircraft.Limit_per_incident,
      ),
      Price_per_Limit_inr: null,
      Price_per_Limit_usd: null,
    };
  }
  if (id == null || id === "") return null;
  const name = aircraft.Aircraft_name ?? aircraft.Category_name ?? null;
  return {
    selected_aircraft_id: id,
    is_other: false,
    aircraft_id: aircraft.aircraft_id ?? id,
    Aircraft_category_id: aircraft.Aircraft_category_id ?? null,
    Category_name: aircraft.Category_name ?? name,
    Company_name: aircraft.Company_name ?? null,
    Aircraft_name: name,
    Aircraft_model: aircraft.Aircraft_model ?? null,
    Flight_type: aircraft.Flight_type ?? null,
    MTOW: aircraft.MTOW ?? null,
    Limit_per_incident: aircraft.Limit_per_incident ?? null,
    Price_per_Limit_inr: aircraft.Price_per_Limit_inr ?? null,
    Price_per_Limit_usd: aircraft.Price_per_Limit_usd ?? null,
  };
}

export function getHomeAircraftSelections(formData = {}, selectedCities = []) {
  const airport = getSelectedAirport(selectedCities);
  if (!airport) return [];
  const data = formData?.[airport.airport_id] || {};
  const ids = getSelectedAircraftIds(data);
  if (!ids.length) return [];

  const snapshots = Array.isArray(data.selected_aircrafts)
    ? data.selected_aircrafts
    : data.selected_aircraft
      ? [data.selected_aircraft]
      : [];

  return ids
    .map((id) => {
      if (id === OTHER_AIRCRAFT_SELECT_VALUE) {
        return buildAircraftOptionsVariable({
          selected_aircraft_id: OTHER_AIRCRAFT_SELECT_VALUE,
          is_other: true,
          custom_aircraft_text: data.custom_aircraft_text,
          Aircraft_name: data.custom_aircraft_text,
          custom_aircraft_region: data.custom_aircraft_region,
          custom_aircraft_mtow: data.custom_aircraft_mtow,
          custom_aircraft_limit: data.custom_aircraft_limit,
        });
      }
      const snap = snapshots.find(
        (s) =>
          String(
            s?.selected_aircraft_id ?? s?.aircraft_id ?? s?.Aircraft_category_id,
          ) === String(id),
      );
      if (snap) return buildAircraftOptionsVariable(snap);
      return buildAircraftOptionsVariable({
        aircraft_id: id,
        selected_aircraft_id: id,
        Aircraft_name: data.aircraft_name,
        Aircraft_model: data.aircraft_model,
        Company_name: data.aircraft_company_name,
        Flight_type: data.aircraft_flight_type,
        MTOW: data.aircraft_mtow,
        Limit_per_incident: data.aircraft_limit_per_incident,
      });
    })
    .filter(Boolean);
}

/** @deprecated Use getHomeAircraftSelections; still returns the list (array). */
export function getHomeAircraftSelection(formData = {}, selectedCities = []) {
  const list = getHomeAircraftSelections(formData, selectedCities);
  return list.length ? list : null;
}

export function hasValidAircraftForAirport(
  formData = {},
  airportId,
  aircraftOptionsCount = 0,
) {
  if (airportId == null) return false;
  const data = formData?.[airportId] || {};
  const ids = getSelectedAircraftIds(data);
  if (!ids.length) return false;
  if (ids.includes(OTHER_AIRCRAFT_SELECT_VALUE)) {
    const customOk = !!String(data.custom_aircraft_text || "").trim();
    if (!customOk && ids.length === 1) return false;
    if (!customOk) return ids.some((id) => id !== OTHER_AIRCRAFT_SELECT_VALUE);
  }
  return true;
}

/** Field groups used by multi-airport copy tools on New SGHA. */
export const SGHA_COPY_GROUPS = [
  {
    id: "flight",
    label: "Flight type, services & applicable for",
    fields: [
      "schedule",
      "nonschedule",
      "showServicesFor",
      "ingredient",
      "isCargoChecked",
      "showCompanyDetail",
      "applicable_for",
    ],
  },
  {
    id: "company",
    label: "Company & contact details",
    fields: [
      "email",
      "phone_number",
      "address_line_1",
      "address_line_2",
      "city",
      "post_code",
      "state",
      "country",
      "pan_card_no",
      "gstn",
      "contact_person",
      "value",
    ],
  },
  {
    id: "pricing",
    label: "Rate, template & aircraft options",
    fields: [
      "rate",
      "template_year",
      "template_name",
      "selected_aircraft_ids",
      "selected_aircraft_id",
      "custom_aircraft_text",
      "custom_aircraft_region",
      "custom_aircraft_mtow",
      "custom_aircraft_limit",
    ],
  },
];

export function airportDetailsUnlocked(data = {}) {
  const hasFlight = !!(data.schedule || data.nonschedule);
  const hasService = !!(
    (data.ingredient && String(data.ingredient).trim()) ||
    data.isCargoChecked
  );
  return hasFlight && hasService;
}

export function serviceTypesFromAirportData(data = {}) {
  return {
    ramp: data.ingredient === "Ramp",
    comp: data.ingredient === "Comp",
    cargo: !!data.isCargoChecked,
  };
}

export function isAirportDetailsComplete(
  formData = {},
  airportId,
  aircraftOptionsCount = 0,
) {
  if (airportId == null) return false;
  const data = formData?.[airportId] || {};
  if (!(data.schedule || data.nonschedule)) return false;
  if (!((data.ingredient && String(data.ingredient).trim()) || data.isCargoChecked)) {
    return false;
  }
  if (!String(data.applicable_for || "").trim()) return false;
  if (!airportDetailsUnlocked(data)) return false;
  if (
    !hasValidAircraftForAirport(formData, airportId, aircraftOptionsCount)
  ) {
    return false;
  }
  return !!(
    String(data.company_name || "").trim() &&
    String(data.email || "").trim() &&
    String(data.phone_number || "").trim() &&
    String(data.address_line_1 || "").trim() &&
    String(data.city || "").trim() &&
    String(data.post_code || "").trim() &&
    String(data.state || "").trim() &&
    String(data.country || "").trim() &&
    String(data.pan_card_no || "").trim() &&
    String(data.gstn || "").trim() &&
    String(data.contact_person || "").trim() &&
    String(data.rate || "").trim() &&
    data.template_year != null &&
    String(data.template_year).trim() !== ""
  );
}

/** not_started | in_progress | complete */
export function getAirportDetailsStatus(
  formData = {},
  airportId,
  aircraftOptionsCount = 0,
) {
  if (isAirportDetailsComplete(formData, airportId, aircraftOptionsCount)) {
    return "complete";
  }
  const data = formData?.[airportId] || {};
  const touched = !!(
    data.schedule ||
    data.nonschedule ||
    data.ingredient ||
    data.isCargoChecked ||
    String(data.applicable_for || "").trim() ||
    String(data.email || "").trim() ||
    getSelectedAircraftIds(data).length > 0 ||
    String(data.template_year || "").trim()
  );
  return touched ? "in_progress" : "not_started";
}

export function countCompleteAirports(
  formData = {},
  selectedCities = [],
  aircraftOptionsCount = 0,
) {
  if (!Array.isArray(selectedCities) || !selectedCities.length) return 0;
  return selectedCities.filter((airport) =>
    isAirportDetailsComplete(
      formData,
      airport.airport_id,
      aircraftOptionsCount,
    ),
  ).length;
}

export function areAllSelectedAirportsComplete(
  formData = {},
  selectedCities = [],
  aircraftOptionsCount = 0,
) {
  if (!Array.isArray(selectedCities) || !selectedCities.length) return false;
  return selectedCities.every((airport) =>
    isAirportDetailsComplete(
      formData,
      airport.airport_id,
      aircraftOptionsCount,
    ),
  );
}

/**
 * Copy selected field groups from one airport's form row to others.
 * Company name is never copied. Returns { formData, previous }.
 */
export function copyAirportFormFields({
  formData = {},
  sourceId,
  targetIds = [],
  groupIds = ["flight", "company", "pricing"],
} = {}) {
  const source = formData?.[sourceId] || {};
  const fields = SGHA_COPY_GROUPS.filter((g) => groupIds.includes(g.id)).flatMap(
    (g) => g.fields,
  );
  const previous = {};
  const next = { ...formData };
  targetIds.forEach((targetId) => {
    if (String(targetId) === String(sourceId)) return;
    previous[targetId] = { ...(formData[targetId] || {}) };
    const row = { ...(formData[targetId] || {}) };
    fields.forEach((field) => {
      if (Object.prototype.hasOwnProperty.call(source, field)) {
        row[field] = source[field];
      } else if (field in source) {
        row[field] = source[field];
      } else {
        // still copy undefined clears? skip missing keys
      }
    });
    // Keep company_name locked on the target
    if (formData[targetId]?.company_name != null) {
      row.company_name = formData[targetId].company_name;
    }
    row.showServicesFor = !!(row.schedule || row.nonschedule);
    row.showCompanyDetail = airportDetailsUnlocked(row);
    next[targetId] = row;
  });
  return { formData: next, previous };
}

export function readAnnexAStates() {
  return safeParse(localStorage.getItem(ANNEX_A_KEY)) || {};
}

export function writeAnnexAStates(states) {
  try {
    localStorage.setItem(ANNEX_A_KEY, JSON.stringify(states || {}));
    window.dispatchEvent(new Event("annexAStatesUpdated"));
  } catch (e) {
    // ignore
  }
}

/** Persist per-airport Annex A service flags; also mirrors active airport to legacy serviceTypes. */
export function upsertAnnexAServiceTypesForAirport(airportId, serviceTypes, { active = true } = {}) {
  if (airportId == null) return;
  const states = readAnnexAStates();
  const byAirport = {
    ...(states.serviceTypesByAirport || {}),
    [String(airportId)]: {
      ramp: !!serviceTypes?.ramp,
      comp: !!serviceTypes?.comp,
      cargo: !!serviceTypes?.cargo,
    },
  };
  const next = {
    ...states,
    serviceTypesByAirport: byAirport,
  };
  if (active) {
    next.serviceTypes = byAirport[String(airportId)];
  }
  writeAnnexAStates(next);
  return next;
}

export function syncAnnexAServiceTypesFromFormAirport(formData = {}, airportId) {
  if (airportId == null) return null;
  return upsertAnnexAServiceTypesForAirport(
    airportId,
    serviceTypesFromAirportData(formData[airportId] || {}),
    { active: true },
  );
}

export function resolveAnnexAServiceTypes(states = {}, airportId = null) {
  const key = airportId != null ? String(airportId) : null;
  if (key && states.serviceTypesByAirport?.[key]) {
    return states.serviceTypesByAirport[key];
  }
  return (
    states.serviceTypes || {
      ramp: false,
      comp: false,
      cargo: false,
    }
  );
}

export function hasValidHomeAircraftSelection(
  formData = {},
  selectedCities = [],
  aircraftOptionsCount = 0,
) {
  const airport = getSelectedAirport(selectedCities);
  if (!airport) return true;
  return hasValidAircraftForAirport(
    formData,
    airport.airport_id,
    aircraftOptionsCount,
  );
}

export function buildFormDetailsAircraftFields(formData = {}, selectedCities = []) {
  const list = getHomeAircraftSelections(formData, selectedCities);
  if (!list.length) return {};
  const first = list[0];
  const other = list.find((s) => s.is_other);
  return {
    selected_aircraft_ids: list.map((s) => s.selected_aircraft_id),
    selected_aircrafts: list,
    selected_aircraft_id: first.selected_aircraft_id,
    aircraft_is_other: !!other,
    custom_aircraft_text: other?.custom_aircraft_text ?? null,
    custom_aircraft_region: other?.Flight_type ?? null,
    custom_aircraft_mtow: other?.MTOW ?? null,
    custom_aircraft_limit: other?.Limit_per_incident ?? null,
    aircraft_category_id: first.Aircraft_category_id ?? null,
    aircraft_category_name: list
      .map((s) => s.Category_name || s.Aircraft_name)
      .filter(Boolean)
      .join(", "),
    aircraft_company_name: first.Company_name,
    aircraft_name: first.Aircraft_name,
    aircraft_model: first.Aircraft_model,
    aircraft_flight_type: first.Flight_type,
    aircraft_mtow: first.MTOW,
    aircraft_limit_per_incident: first.Limit_per_incident,
    aircraft_price_inr: first.Price_per_Limit_inr,
    aircraft_price_usd: first.Price_per_Limit_usd,
  };
}

/**
 * Aircraft lines for submission details (admin + client). A client-typed "Other"
 * aircraft is marked custom, since it is not in the aircraft catalog.
 */
export function formatFormDetailsAircraft(fd) {
  const list = Array.isArray(fd?.selected_aircrafts) ? fd.selected_aircrafts : [];
  return list
    .map((a) => {
      if (!a || typeof a !== "object") return null;
      if (a.is_other) {
        const detail = [
          a.Flight_type && `Region: ${a.Flight_type}`,
          a.MTOW && `MOTW: ${a.MTOW}`,
          a.Limit_per_incident && `Limit: ${a.Limit_per_incident}`,
        ].filter(Boolean);
        const name = a.custom_aircraft_text || a.Aircraft_name || "Other";
        return `${name} (custom, not in catalog)${detail.length ? ` – ${detail.join(", ")}` : ""}`;
      }
      return (
        [a.Company_name, a.Aircraft_name, a.Aircraft_model]
          .filter(Boolean)
          .join(" ") || a.Category_name || null
      );
    })
    .filter(Boolean);
}

export function getPrincipalOfficeLabel(clientDetails, submission) {
  if (clientDetails) {
    const parts = [clientDetails.city, clientDetails.state, clientDetails.country].filter(
      Boolean,
    );
    if (parts.length) return parts.join(", ");
  }
  const fd = submission?.form_details;
  if (fd && typeof fd === "object") {
    if (fd.airport_city) {
      return [fd.airport_city, fd.airport_country || "IN"].filter(Boolean).join(", ");
    }
    const parts = [fd.city, fd.state, fd.country].filter(Boolean);
    if (parts.length) return parts.join(", ");
  }
  return "";
}

export function buildClientMenu(fetchedPages = []) {
  const pages = Array.isArray(fetchedPages) ? fetchedPages : [];

  const resolveItem = (item, index) => {
    const match = pages.find((page) => pageMatchesItem(page, item));
    return {
      page_id: match?.page_id || `client-menu-${item.key}`,
      name: item.name,
      path: item.path,
      icon_url: match?.icon_url || item.icon_url,
      order_index: index,
      menu_group: null,
      show_in_menu: true,
    };
  };

  const menu = CLIENT_MENU_CORE.map((item, index) => resolveItem(item, index));

  const agreementsMatch = pages.find((page) =>
    pageMatchesItem(page, CLIENT_MENU_AGREEMENTS),
  );
  if (agreementsMatch) {
    menu.push(resolveItem(CLIENT_MENU_AGREEMENTS, menu.length));
  }

  return menu.filter((page, index, list) => {
    return list.findIndex((p) => p.path === page.path) === index;
  });
}

/** Keys that are not clause/section state on the Annex A localStorage blob. */
export const ANNEX_A_META_KEYS = [
  "serviceTypes",
  "serviceTypesByAirport",
  "byAirport",
  "activeAirportId",
];

export function emptyAgreementDocProgress() {
  return {
    main: false,
    annexA: false,
    annexB: false,
    ready: false,
    submitted: false,
    submissionId: null,
    copiedFrom: null,
    /** Per-doc sequential review cursor: { main|annexA|annexB: { pageIndex, maxUnlocked, sectionKey, totalPages } } */
    sectionCursor: {},
  };
}

export function getAgreementProgress(draft = loadClientDraft()) {
  const raw = draft?.agreementProgress;
  return raw && typeof raw === "object" ? { ...raw } : {};
}

export function getAirportAgreementProgress(
  airportId,
  draft = loadClientDraft(),
) {
  const key = airportId != null ? String(airportId) : null;
  if (!key) return emptyAgreementDocProgress();
  const row = getAgreementProgress(draft)[key];
  return { ...emptyAgreementDocProgress(), ...(row || {}) };
}

export function upsertAirportAgreementProgress(airportId, patch = {}) {
  if (airportId == null) return loadClientDraft();
  const key = String(airportId);
  const draft = loadClientDraft() || {};
  const prev = getAgreementProgress(draft);
  const nextRow = {
    ...emptyAgreementDocProgress(),
    ...(prev[key] || {}),
    ...patch,
  };
  if (nextRow.main && nextRow.annexA && nextRow.annexB) {
    nextRow.ready = true;
  }
  return saveClientDraft({
    agreementProgress: {
      ...prev,
      [key]: nextRow,
    },
  });
}

export function isAirportAgreementReady(airportId, draft = loadClientDraft()) {
  const p = getAirportAgreementProgress(airportId, draft);
  return !!(p.ready || (p.main && p.annexA && p.annexB));
}

export function areAllAirportsAgreementReady(
  selectedCities = [],
  draft = loadClientDraft(),
) {
  if (!Array.isArray(selectedCities) || selectedCities.length === 0) return false;
  return selectedCities.every((c) =>
    isAirportAgreementReady(c.airport_id, draft),
  );
}

export function sliceAnnexAAirportState(fullState = {}, airportId = null) {
  const key = airportId != null ? String(airportId) : null;
  const byAirport = fullState?.byAirport || {};
  if (key && byAirport[key] && typeof byAirport[key] === "object") {
    const sliced = { ...byAirport[key] };
    if (!sliced.serviceTypes) {
      sliced.serviceTypes =
        fullState.serviceTypesByAirport?.[key] ||
        fullState.serviceTypes || {
          ramp: false,
          comp: false,
          cargo: false,
        };
    }
    return sliced;
  }
  // Legacy flat blob = active/global airport state
  const legacy = { ...fullState };
  ANNEX_A_META_KEYS.forEach((k) => {
    if (k !== "serviceTypes") delete legacy[k];
  });
  delete legacy.byAirport;
  delete legacy.serviceTypesByAirport;
  delete legacy.activeAirportId;
  return legacy;
}

export function persistAnnexAAirportState(airportId, airportState = {}) {
  const key = airportId != null ? String(airportId) : null;
  const current = readAnnexAStates();
  const clean = { ...airportState };
  ANNEX_A_META_KEYS.forEach((k) => {
    if (k !== "serviceTypes") delete clean[k];
  });
  delete clean.byAirport;
  delete clean.serviceTypesByAirport;
  delete clean.activeAirportId;

  if (!key) {
    writeAnnexAStates({ ...current, ...clean });
    return clean;
  }

  const byAirport = {
    ...(current.byAirport || {}),
    [key]: clean,
  };
  const serviceTypesByAirport = {
    ...(current.serviceTypesByAirport || {}),
    [key]: clean.serviceTypes || {
      ramp: false,
      comp: false,
      cargo: false,
    },
  };
  writeAnnexAStates({
    ...clean,
    byAirport,
    serviceTypesByAirport,
    activeAirportId: airportId,
    serviceTypes: serviceTypesByAirport[key],
  });
  return clean;
}

export function activateAnnexAAirportState(airportId) {
  const sliced = sliceAnnexAAirportState(readAnnexAStates(), airportId);
  persistAnnexAAirportState(airportId, sliced);
  return sliced;
}

export function copyAnnexAStateBetweenAirports({
  sourceAirportId,
  targetAirportIds = [],
}) {
  const source = sliceAnnexAAirportState(
    readAnnexAStates(),
    sourceAirportId,
  );
  const targets = (targetAirportIds || []).filter(
    (id) => id != null && String(id) !== String(sourceAirportId),
  );
  targets.forEach((id) => {
    persistAnnexAAirportState(id, {
      ...JSON.parse(JSON.stringify(source)),
    });
    // Copied content still needs review; do not mark annexA/ready complete.
    upsertAirportAgreementProgress(id, {
      copiedFrom: sourceAirportId,
    });
  });
  return { sourceAirportId, targetAirportIds: targets };
}

export function getAnnexBSelections(airportId, draft = loadClientDraft()) {
  const key = airportId != null ? String(airportId) : null;
  const map = draft?.annexBByAirport || {};
  if (!key) return null;
  return map[key] || null;
}

export function upsertAnnexBSelections(airportId, selections = {}) {
  if (airportId == null) return loadClientDraft();
  const key = String(airportId);
  const draft = loadClientDraft() || {};
  const prev = draft.annexBByAirport || {};
  return saveClientDraft({
    annexBByAirport: {
      ...prev,
      [key]: {
        ...(prev[key] || {}),
        ...selections,
        updatedAt: new Date().toISOString(),
      },
    },
  });
}

/**
 * Copy Annex B aircraft/charge picks. Match aircraft by model (or id).
 * Returns { copied, unmatched } where unmatched are source rows with no target match.
 */
export function copyAnnexBSelectionsBetweenAirports({
  sourceAirportId,
  targetAirportId,
  sourceFormData = {},
  targetFormData = {},
  sourceSelections = null,
  targetAircraftOptions = [],
}) {
  const sourceSel =
    sourceSelections ||
    getAnnexBSelections(sourceAirportId) || {
      selectedAircraftIds: getSelectedAircraftIds(
        sourceFormData?.[sourceAirportId] || {},
      ),
      selectedAdditionalChargeIds:
        sourceFormData?.[sourceAirportId]?.selected_additional_charge_ids || [],
      otherAircraft: {
        name: sourceFormData?.[sourceAirportId]?.custom_aircraft_text || "",
        region: sourceFormData?.[sourceAirportId]?.custom_aircraft_region || "",
        mtow: sourceFormData?.[sourceAirportId]?.custom_aircraft_mtow || "",
        limit: sourceFormData?.[sourceAirportId]?.custom_aircraft_limit || "",
      },
    };

  const sourceHome =
    getHomeAircraftSelections(sourceFormData, [
      { airport_id: sourceAirportId },
    ]) || [];
  const unmatched = [];
  const matchedIds = [];

  (sourceSel.selectedAircraftIds || []).forEach((rawId) => {
    const id = String(rawId);
    if (id === OTHER_AIRCRAFT_SELECT_VALUE) {
      matchedIds.push(OTHER_AIRCRAFT_SELECT_VALUE);
      return;
    }
    const snap =
      sourceHome.find((s) => String(s.selected_aircraft_id) === id) || null;
    const model = String(
      snap?.Aircraft_model || snap?.Aircraft_name || snap?.Category_name || "",
    )
      .trim()
      .toLowerCase();
    const byId = (targetAircraftOptions || []).find(
      (a, i) => aircraftOptionRowId(a, i) === id,
    );
    if (byId) {
      matchedIds.push(id);
      return;
    }
    const byModel = model
      ? (targetAircraftOptions || []).find((a) => {
          const label = [
            a.Aircraft_model,
            a.Aircraft_name,
            a.Category_name,
          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
          return label.includes(model) || model.includes(
            String(a.Aircraft_model || "").toLowerCase(),
          );
        })
      : null;
    if (byModel) {
      matchedIds.push(aircraftOptionRowId(byModel));
      return;
    }
    unmatched.push(
      snap || {
        selected_aircraft_id: id,
        Aircraft_name: id,
      },
    );
  });

  const nextSel = {
    selectedAircraftIds: [...new Set(matchedIds)],
    selectedAdditionalChargeIds: [
      ...(sourceSel.selectedAdditionalChargeIds || []),
    ],
    otherAircraft: { ...(sourceSel.otherAircraft || {}) },
  };
  upsertAnnexBSelections(targetAirportId, nextSel);
  // Copied Annex B still needs Finish/review; do not mark annexB/ready complete.
  upsertAirportAgreementProgress(targetAirportId, {
    copiedFrom: sourceAirportId,
  });
  return { copied: nextSel, unmatched };
}

export function airportChipLabel(airport) {
  if (!airport) return "Airport";
  const city = airport.city || airport.name || "Airport";
  return airport.iata ? `${city} (${airport.iata})` : city;
}
