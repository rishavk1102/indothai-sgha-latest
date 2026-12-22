import api from "../api/axios";
import { buildAnnexASubmissionSelections } from "./annexASelection";
import {
  ANNEX_A_META_KEYS,
  buildFormDetailsAircraftFields,
  buildFormDetailsAirportFields,
  buildAircraftOptionsVariable,
  getHomeAircraftSelections,
  getSelectedAircraftIds,
  OTHER_AIRCRAFT_SELECT_VALUE,
  aircraftOptionRowId,
  sliceAnnexAAirportState,
  readAnnexAStates,
  getAnnexBSelections,
  getEditingSubmissionId,
  loadClientDraft,
} from "./clientWorkspace";
import { clausesForSubmit } from "./customClauses";
import { readPartyOverrides } from "./sghaParties";

function transformToNestedStructure(state) {
  const nested = {};
  const serviceTypes = state.serviceTypes || {
    comp: false,
    ramp: false,
    cargo: false,
  };

  if (state.serviceTypes) {
    nested.serviceTypes = state.serviceTypes;
  }

  const isSelected = (clause) => {
    if (clause === true) return true;
    if (!clause || typeof clause !== "object") return false;
    const hasServiceType =
      clause.ramp !== undefined ||
      clause.comp !== undefined ||
      clause.cargo !== undefined;
    if (
      clause.checked === true &&
      clause.ramp == null &&
      clause.comp == null &&
      clause.cargo == null
    ) {
      return true;
    }
    if (!hasServiceType) return false;
    return (
      (!!serviceTypes.ramp && clause.ramp === true) ||
      (!!serviceTypes.comp && clause.comp === true) ||
      (!!serviceTypes.cargo && clause.cargo === true)
    );
  };

  const collectSelectedClauses = (sectionObj) => {
    const sectionData = {};
    if (!sectionObj || typeof sectionObj !== "object") return sectionData;
    Object.keys(sectionObj).forEach((clauseKey) => {
      const clause = sectionObj[clauseKey];
      if (!isSelected(clause)) return;
      sectionData[clauseKey] = true;
      if (clause && typeof clause === "object" && clause.subItems) {
        Object.keys(clause.subItems).forEach((subItemKey) => {
          if (isSelected(clause.subItems[subItemKey])) {
            sectionData[subItemKey] = true;
          }
        });
      }
    });
    return sectionData;
  };

  const sectionsByNumber = {};
  Object.keys(state).forEach((key) => {
    if (ANNEX_A_META_KEYS.includes(key) || key === "byAirport") return;

    const sectionMatch = key.match(/^(\d+)\.(\d+)$/);
    if (sectionMatch) {
      const topLevelNumber = sectionMatch[1];
      if (!sectionsByNumber[topLevelNumber]) {
        sectionsByNumber[topLevelNumber] = {};
      }
      const sectionData = collectSelectedClauses(state[key]);
      if (Object.keys(sectionData).length > 0) {
        sectionsByNumber[topLevelNumber][key] = sectionData;
      }
      return;
    }

    const singleNumberMatch = key.match(/^(\d+)$/);
    if (singleNumberMatch && state[key] && typeof state[key] === "object") {
      const topLevelNumber = singleNumberMatch[1];
      if (!sectionsByNumber[topLevelNumber]) {
        sectionsByNumber[topLevelNumber] = {};
      }
      const sectionData = collectSelectedClauses(state[key]);
      if (Object.keys(sectionData).length > 0) {
        sectionsByNumber[topLevelNumber][key] = sectionData;
      }
    }
  });

  Object.keys(sectionsByNumber).forEach((topLevelNumber) => {
    if (Object.keys(sectionsByNumber[topLevelNumber]).length > 0) {
      nested[topLevelNumber] = sectionsByNumber[topLevelNumber];
    }
  });

  return nested;
}

function buildAircraftVariable({
  formData,
  selectedCities,
  selectedAircraftIds,
  otherAircraft,
  aircraftOptions,
}) {
  const homeList = getHomeAircraftSelections(formData, selectedCities) || [];
  const customText = otherAircraft?.name;
  const fromTable = (selectedAircraftIds || [])
    .map((id) => {
      if (String(id) === OTHER_AIRCRAFT_SELECT_VALUE) {
        return buildAircraftOptionsVariable({
          selected_aircraft_id: OTHER_AIRCRAFT_SELECT_VALUE,
          is_other: true,
          custom_aircraft_text: customText,
          Aircraft_name: customText,
          custom_aircraft_region: otherAircraft?.region,
          custom_aircraft_mtow: otherAircraft?.mtow,
          custom_aircraft_limit: otherAircraft?.limit,
        });
      }
      const selectedAircraft = (aircraftOptions || []).find((a, i) => {
        const rowId = aircraftOptionRowId(a, i);
        return String(rowId) === String(id);
      });
      if (selectedAircraft) return buildAircraftOptionsVariable(selectedAircraft);
      const snap = homeList.find(
        (s) => String(s.selected_aircraft_id) === String(id),
      );
      return snap || null;
    })
    .filter(Boolean);
  if (fromTable.length) return fromTable;
  return homeList.length ? homeList : null;
}

function buildFormDetailsForAirport({
  airport,
  formData,
  selectedCities,
  aircraftVar,
}) {
  const airportId = airport.airport_id;
  const data = formData?.[airportId];
  if (!data || typeof data !== "object") return null;
  const effectiveFormData = {
    ...formData,
    [airportId]: {
      ...data,
      ...(Array.isArray(aircraftVar) && aircraftVar.length
        ? {
            selected_aircraft_ids: aircraftVar.map((s) => s.selected_aircraft_id),
            selected_aircrafts: aircraftVar,
          }
        : {}),
    },
  };
  return {
    schedule: !!data.schedule,
    nonschedule: !!data.nonschedule,
    ramp: data.ingredient === "Ramp",
    comp: data.ingredient === "Comp",
    cargo: !!data.isCargoChecked,
    applicable_for: data.applicable_for || null,
    company_name: data.company_name || null,
    email: data.email || null,
    phone_number: data.phone_number || null,
    address_line_1: data.address_line_1 || null,
    address_line_2: data.address_line_2 || null,
    city: data.city || null,
    post_code: data.post_code || null,
    state: data.state || null,
    country: data.country || null,
    pan_card_no: data.pan_card_no || null,
    gstn: data.gstn || null,
    contact_person: data.contact_person || null,
    rate: data.rate || null,
    template_year: data.template_year || null,
    template_name: data.template_name || null,
    other_details: data.value || null,
    // Admin edits to the Parties block, for this SGHA only.
    parties_override: Object.keys(readPartyOverrides(data)).length
      ? readPartyOverrides(data)
      : null,
    ...buildFormDetailsAirportFields(selectedCities, effectiveFormData, airport),
    ...buildFormDetailsAircraftFields(effectiveFormData, selectedCities),
  };
}

/**
 * Annex A selections, form details and aircraft for one airport, built from the
 * agreement's local state. Shared by client submit and the admin-sent round trip.
 */
export function buildAirportSubmissionPayload({
  airport,
  formData = {},
  annexATemplateContent = null,
  annexAState = null,
  annexBSelections = null,
  aircraftOptions = [],
  draft = loadClientDraft(),
}) {
  if (!airport?.airport_id) {
    throw new Error("Airport is required");
  }
  const selectedCities = [airport];
  const airportId = airport.airport_id;
  const fullAnnex = annexAState || readAnnexAStates();
  const parsedState = sliceAnnexAAirportState(fullAnnex, airportId);

  if (!parsedState || typeof parsedState !== "object") {
    throw new Error("No Annex A selections found for this airport");
  }

  const transformedState = Array.isArray(annexATemplateContent)
    ? buildAnnexASubmissionSelections(annexATemplateContent, parsedState)
    : transformToNestedStructure(parsedState);

  const storedB =
    annexBSelections ||
    getAnnexBSelections(airportId, draft) || {
      selectedAircraftIds: getSelectedAircraftIds(formData?.[airportId] || {}),
      selectedAdditionalChargeIds:
        formData?.[airportId]?.selected_additional_charge_ids || [],
      otherAircraft: {
        name: formData?.[airportId]?.custom_aircraft_text || "",
        region: formData?.[airportId]?.custom_aircraft_region || "",
        mtow: formData?.[airportId]?.custom_aircraft_mtow || "",
        limit: formData?.[airportId]?.custom_aircraft_limit || "",
      },
    };

  const aircraftVar = buildAircraftVariable({
    formData,
    selectedCities,
    selectedAircraftIds: storedB.selectedAircraftIds,
    otherAircraft: storedB.otherAircraft,
    aircraftOptions,
  });

  if (!aircraftVar?.length) {
    throw new Error(
      "Select at least one aircraft (or Other) before submitting this airport.",
    );
  }

  const form_details = buildFormDetailsForAirport({
    airport,
    formData,
    selectedCities,
    aircraftVar,
  });

  return {
    checkbox_selections: transformedState,
    form_details,
    aircraft_options: aircraftVar,
    annexBSelections: storedB,
  };
}

/**
 * Create (or edit) one ClientAnnexASubmission for a single airport.
 */
export async function submitSghaForAirport({
  airport,
  formData = {},
  userId,
  username,
  agreementYear,
  annexATemplateContent = null,
  annexAState = null,
  annexBSelections = null,
  aircraftOptions = [],
  additionalCharges = [],
  editingSubmissionId = null,
}) {
  const draft = loadClientDraft();
  const airportId = airport?.airport_id;
  const {
    checkbox_selections: transformedState,
    form_details,
    aircraft_options: aircraftVar,
    annexBSelections: storedB,
  } = buildAirportSubmissionPayload({
    airport,
    formData,
    annexATemplateContent,
    annexAState,
    annexBSelections,
    aircraftOptions,
    draft,
  });

  // Explicit null disables amend (multi-airport create). Undefined falls back to draft edit id.
  const editId =
    editingSubmissionId === undefined
      ? getEditingSubmissionId(draft)
      : editingSubmissionId;
  let submissionId = editId;

  if (editId) {
    await api.put(`/api/client/annex-a-submissions/${editId}/edit`, {
      checkbox_selections: transformedState,
      form_details,
      editor_type: "Client",
      editor_id: userId,
      editor_name: username || "Client",
      client_registration_id: userId,
      edit_note: "Client amended submission before review",
    });
  } else {
    const response = await api.post("/api/client/annex-a-submission", {
      client_registration_id: userId,
      agreement_year: agreementYear,
      checkbox_selections: transformedState,
      form_details,
    });
    submissionId = response.data?.data?.submission_id;
  }

  if (submissionId) {
    const variables = { aircraft_options: aircraftVar };
    const chargeIds = storedB.selectedAdditionalChargeIds || [];
    if (Array.isArray(additionalCharges) && additionalCharges.length && chargeIds.length) {
      const selectedCharges = additionalCharges
        .filter((charge, i) => {
          const rowId = charge.Additional_charges_id ?? `charge-${i}`;
          return chargeIds.some((id) => String(id) === String(rowId));
        })
        .map((c) => ({
          Additional_charges_id: c.Additional_charges_id,
          Service_name: c.Service_name,
          Charge_type: c.Charge_type,
          unit_or_measure: c.unit_or_measure,
          rate_inr: c.rate_inr,
          rate_usd: c.rate_usd,
          Remarks: c.Remarks,
        }));
      if (selectedCharges.length) {
        variables.additional_charges = selectedCharges;
      }
    }
    try {
      await api.put(`/api/client/annex-a-submissions/${submissionId}/variables`, {
        variables,
      });
    } catch (varsErr) {
      console.warn("Failed to save variables (non-blocking):", varsErr);
    }

    const clauses = clausesForSubmit(airportId, draft);
    if (clauses.length) {
      try {
        await api.post(
          `/api/client/annex-a-submissions/${submissionId}/custom-clauses`,
          { clauses },
        );
      } catch (clauseErr) {
        console.warn("Failed to attach custom clauses:", clauseErr);
      }
    }
  }

  return { submissionId, airportId };
}

/**
 * Loop create for every ready airport. Continues on individual failures.
 */
export async function submitSghaForAirports(airports, options = {}) {
  const results = [];
  for (const airport of airports || []) {
    try {
      const result = await submitSghaForAirport({ ...options, airport });
      results.push({ ok: true, ...result });
    } catch (error) {
      results.push({
        ok: false,
        airportId: airport?.airport_id,
        message:
          error?.response?.data?.message ||
          error?.message ||
          "Submit failed",
      });
    }
  }
  return results;
}
