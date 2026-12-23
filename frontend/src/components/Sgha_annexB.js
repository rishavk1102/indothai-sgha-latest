import DOMPurify from "dompurify";
import { Button } from "primereact/button";
import { Checkbox } from "primereact/checkbox";
import { Chip } from "primereact/chip";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Table } from "react-bootstrap";
import { useNavigate } from "react-router-dom";
import api from "../api/axios";
import { fetchAircraftOptionsWithFallback } from "../api/clientCatalog";
import AgreementBodyHtml from "./AgreementBodyHtml";
import AgreementSectionPager from "./AgreementSectionPager";
import ProposeCustomClause from "./ProposeCustomClause";
import { CustomClauseNavBadge, useSectionCustomClauses } from "./SghaChangeBadge";
import { sghaChangeRowStyle } from "./SghaChangeBadge";
import { useAuth } from "../context/AuthContext";
import { getSocket } from "../context/socket";
import CustomToast from "./CustomToast";
import useAgreementSectionPager from "../hooks/useAgreementSectionPager";
import { CLAUSE_PARTS } from "../utils/customClauses";
import {
  aircraftOptionRowId,
  airportChipLabel,
  buildAircraftOptionsVariable,
  buildFormDetailsAircraftFields,
  buildFormDetailsAirportFields,
  clearClientDraft,
  copyAnnexBSelectionsBetweenAirports,
  getAnnexBSelections,
  getEditingSubmissionId,
  getServerDraftId,
  loadClientDraft,
  getHomeAircraftSelections,
  getSelectedAircraftIds,
  getSelectedAirportCity,
  getSelectedAirportLabel,
  getSelectedAirportOffice,
  OTHER_AIRCRAFT_SELECT_VALUE,
  upsertAnnexBSelections,
} from "../utils/clientWorkspace";
import { SECTION_DOC_KEYS } from "../utils/agreementSectionProgress";
import { selectHandlingCompany } from "../utils/sghaClauseParser";
import { readPartyOverrides } from "../utils/sghaParties";
import {
  buildAnnexASubmissionSelections,
  forEachAnnexAEditor,
  isAnnexAFlagsSelected,
  resolveAnnexAItemFlags,
} from "../utils/annexASelection";
import { shouldShowClientPrices } from "../utils/submissionDraftHydrate";
import { walkAgreementListTree } from "../utils/nestedListHtml";
import { CLIENT_ROUTES } from "./ClientPageChrome";
import { markSghaDraftSubmitted } from "../api/sghaDrafts";
import { Dialog } from "primereact/dialog";
import { MultiSelect } from "primereact/multiselect";

function formatAnnexBHeading(headingNo, title) {
  const no = String(headingNo || "").trim();
  const heading = String(title || "").trim();
  if (!no) return heading;
  if (/^\d{1,2}$/.test(no)) {
    return heading ? `Paragraph ${no}: ${heading}` : `Paragraph ${no}`;
  }
  return heading ? `${no} ${heading}` : no;
}

const Sgha_annexB = ({
  templateYear = 2025,
  templateName = null,
  formData = {},
  selectedCities = [],
  airports = [],
  multiMode = false,
  onAirportComplete = null,
  airportId = null,
  onSectionCursorChange = null,
  reviewBaselineAircraftIds = null,
  keepOwnAircraft = false,
  footerNote = null,
}) => {
  const { role, roleId, userId, username } = useAuth();
  const [showPrices, setShowPrices] = useState(role !== "Client");
  const agreementYear =
    templateYear >= 2000 && templateYear <= 2100 ? Number(templateYear) : 2025;
  const navigate = useNavigate();
  const socket = getSocket();
  const toastRef = useRef(null);
  const [visibleRight, setVisibleRight] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [copyDialogVisible, setCopyDialogVisible] = useState(false);
  const [copyMode, setCopyMode] = useState("to");
  const [copyTargets, setCopyTargets] = useState([]);
  const [copySourceId, setCopySourceId] = useState(null);
  const [unmatchedAircraft, setUnmatchedAircraft] = useState([]);
  const [copiedBanner, setCopiedBanner] = useState(null);

  useEffect(() => {
    if (role !== "Client") {
      setShowPrices(true);
      return undefined;
    }
    const sid = getEditingSubmissionId();
    if (!sid) {
      setShowPrices(false);
      return undefined;
    }
    let cancelled = false;
    api
      .get(`/api/client/annex-a-submissions/${sid}/details`)
      .then((res) => {
        if (!cancelled) {
          setShowPrices(shouldShowClientPrices(res.data?.data));
        }
      })
      .catch(() => {
        if (!cancelled) setShowPrices(false);
      });
    return () => {
      cancelled = true;
    };
  }, [role]);

  const firstAirportId = selectedCities[0]?.airport_id;
  const airportForm = (firstAirportId && formData[firstAirportId]) || {};
  // Admin edits to the Parties block (this SGHA only) win over the records.
  const partyOverrides = readPartyOverrides(airportForm);
  const clientCompanyName =
    partyOverrides.carrier_name ||
    airportForm.company_name ||
    username ||
    "";
  const clientOffice =
    partyOverrides.carrier_office ||
    [airportForm.city, airportForm.country || airportForm.state]
      .filter(Boolean)
      .join(", ");
  const [defaultHandlingName, setHandlingCompanyName] = useState("");
  const handlingCompanyName = partyOverrides.handling_name || defaultHandlingName;
  const handlingOffice =
    partyOverrides.handling_office ||
    getSelectedAirportOffice(selectedCities, formData) ||
    "Selected airport";

  useEffect(() => {
    let cancelled = false;
    const loadHandlingCompany = async () => {
      try {
        const airportFields = buildFormDetailsAirportFields(selectedCities, formData);
        if (!airportFields.airport_id && !airportFields.airport_city) {
          if (!cancelled) setHandlingCompanyName("");
          return;
        }
        const businessResponse = await api.get("/business/fetch_businesses_test", {
          params: { limit: 100 },
        });
        const matched = selectHandlingCompany(
          businessResponse.data?.data || [],
          { form_details: airportFields },
        );
        if (!cancelled) {
          setHandlingCompanyName(matched?.name || "");
        }
      } catch (error) {
        console.error("Error fetching handling company:", error);
        if (!cancelled) setHandlingCompanyName("");
      }
    };
    loadHandlingCompany();
    return () => {
      cancelled = true;
    };
  }, [selectedCities, formData]);

  const isClientNameVariable = (variableName) => {
    const n = String(variableName || "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, "_");
    return [
      "company_name",
      "client_name",
      "company",
      "name",
      "carrier_name",
    ].includes(n);
  };

  // State for cards
  const [currentCardIndex, setCurrentCardIndex] = useState(0);

  // State for vertical stepper
  const [activeIndex, setActiveIndex] = useState(0);

  // State for template data
  const [templateData, setTemplateData] = useState(null);
  const [loadingTemplate, setLoadingTemplate] = useState(true);
  const [parsedSections, setParsedSections] = useState([]);

  // State for aircraft options
  const [aircraftOptions, setAircraftOptions] = useState([]);
  const [loadingAircraftOptions, setLoadingAircraftOptions] = useState(false);
  // Picks already saved (or copied) for this airport win over the details-form seed.
  // Seeding state from them avoids a mount-time save of the seed clobbering the draft.
  const [storedAnnexB] = useState(() => getAnnexBSelections(selectedCities[0]?.airport_id));
  const [selectedAircraftIds, setSelectedAircraftIds] = useState(() => {
    if (Array.isArray(storedAnnexB?.selectedAircraftIds)) {
      return storedAnnexB.selectedAircraftIds.map(String);
    }
    const airportId = selectedCities[0]?.airport_id;
    return airportId != null
      ? getSelectedAircraftIds(formData?.[airportId] || {})
      : [];
  });

  // "Other" aircraft typed by the client here. Kept in the submission only (never added
  // to the aircraft catalog); admin sees it in submission details and adds it by hand.
  const otherSeed = (firstAirportId != null && formData?.[firstAirportId]) || {};
  const [otherAircraft, setOtherAircraft] = useState(() => {
    const src =
      storedAnnexB?.otherAircraft && typeof storedAnnexB.otherAircraft === "object"
        ? storedAnnexB.otherAircraft
        : {
            name: otherSeed.custom_aircraft_text,
            region: otherSeed.custom_aircraft_region,
            mtow: otherSeed.custom_aircraft_mtow,
            limit: otherSeed.custom_aircraft_limit,
          };
    return {
      name: src.name || "",
      region: src.region || "",
      mtow: src.mtow || "",
      limit: src.limit || "",
    };
  });
  const otherSeedKey = [
    otherSeed.custom_aircraft_text,
    otherSeed.custom_aircraft_region,
    otherSeed.custom_aircraft_mtow,
    otherSeed.custom_aircraft_limit,
  ].join("\u0001");
  const lastOtherSeedKey = useRef(otherSeedKey);
  useEffect(() => {
    if (lastOtherSeedKey.current === otherSeedKey) return;
    lastOtherSeedKey.current = otherSeedKey;
    setOtherAircraft({
      name: otherSeed.custom_aircraft_text || "",
      region: otherSeed.custom_aircraft_region || "",
      mtow: otherSeed.custom_aircraft_mtow || "",
      limit: otherSeed.custom_aircraft_limit || "",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [otherSeedKey]);

  // formData with the Annex B "Other" inputs applied on top of the New SGHA values.
  const effectiveFormData =
    firstAirportId != null
      ? {
          ...formData,
          [firstAirportId]: {
            ...(formData?.[firstAirportId] || {}),
            custom_aircraft_text: otherAircraft.name,
            custom_aircraft_region: otherAircraft.region,
            custom_aircraft_mtow: otherAircraft.mtow,
            custom_aircraft_limit: otherAircraft.limit,
          },
        }
      : formData;

  const resolveAircraftOptionsVariable = () => {
    const homeList =
      getHomeAircraftSelections(effectiveFormData, selectedCities) || [];
    const customText = otherAircraft.name;
    const fromTable = (selectedAircraftIds || [])
      .map((id) => {
        if (String(id) === OTHER_AIRCRAFT_SELECT_VALUE) {
          return buildAircraftOptionsVariable({
            selected_aircraft_id: OTHER_AIRCRAFT_SELECT_VALUE,
            is_other: true,
            custom_aircraft_text: customText,
            Aircraft_name: customText,
            custom_aircraft_region: otherAircraft.region,
            custom_aircraft_mtow: otherAircraft.mtow,
            custom_aircraft_limit: otherAircraft.limit,
          });
        }
        const selectedAircraft = aircraftOptions.find((a, i) => {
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
  };

  // Keyed by value: the parent rebuilds selectedCities every render, and re-syncing
  // then would wipe aircraft ticked (or copied) on this page.
  const formAircraftKey = (() => {
    const airportId = selectedCities[0]?.airport_id;
    return airportId != null
      ? getSelectedAircraftIds(formData?.[airportId] || {}).map(String).join(",")
      : "";
  })();
  const lastFormAircraftKey = useRef(formAircraftKey);
  useEffect(() => {
    // Review mode keeps the client's own ticks. The details-form list is only the
    // starting proposal, and copying it again would wipe an aircraft they added.
    if (keepOwnAircraft) return;
    if (lastFormAircraftKey.current === formAircraftKey) return;
    lastFormAircraftKey.current = formAircraftKey;
    const ids = formAircraftKey ? formAircraftKey.split(",") : [];
    setSelectedAircraftIds((prev) => {
      const same =
        prev.length === ids.length && prev.every((id, i) => String(id) === String(ids[i]));
      return same ? prev : ids;
    });
  }, [formAircraftKey, keepOwnAircraft]);

  // State for additional charges
  const [additionalCharges, setAdditionalCharges] = useState([]);
  const [loadingAdditionalCharges, setLoadingAdditionalCharges] =
    useState(false);
  // Multi-select: selected additional charge ids (for additional_charges variable)
  const savedAdditionalChargeIds = (() => {
    const airportId = selectedCities[0]?.airport_id;
    const ids =
      airportId != null ? formData?.[airportId]?.selected_additional_charge_ids : null;
    return Array.isArray(ids) ? ids : [];
  })();
  const savedAdditionalChargeKey = savedAdditionalChargeIds.join(",");
  const [selectedAdditionalChargeIds, setSelectedAdditionalChargeIds] = useState(() =>
    Array.isArray(storedAnnexB?.selectedAdditionalChargeIds)
      ? storedAnnexB.selectedAdditionalChargeIds.map(String)
      : savedAdditionalChargeIds,
  );

  // Edit sessions can load formData after mount; take the saved ticks once they arrive.
  const lastAdditionalChargeKey = useRef(savedAdditionalChargeKey);
  useEffect(() => {
    if (lastAdditionalChargeKey.current === savedAdditionalChargeKey) return;
    lastAdditionalChargeKey.current = savedAdditionalChargeKey;
    if (!savedAdditionalChargeKey) return;
    setSelectedAdditionalChargeIds(savedAdditionalChargeKey.split(","));
  }, [savedAdditionalChargeKey]);

  // Restore Annex B picks from draft when switching airports
  useEffect(() => {
    const airportId = selectedCities[0]?.airport_id;
    if (airportId == null) return;
    const stored = getAnnexBSelections(airportId);
    if (!stored) return;
    if (Array.isArray(stored.selectedAircraftIds)) {
      setSelectedAircraftIds(stored.selectedAircraftIds.map(String));
    }
    if (Array.isArray(stored.selectedAdditionalChargeIds)) {
      setSelectedAdditionalChargeIds(
        stored.selectedAdditionalChargeIds.map(String),
      );
    }
    if (stored.otherAircraft && typeof stored.otherAircraft === "object") {
      setOtherAircraft({
        name: stored.otherAircraft.name || "",
        region: stored.otherAircraft.region || "",
        mtow: stored.otherAircraft.mtow || "",
        limit: stored.otherAircraft.limit || "",
      });
    }
  }, [selectedCities[0]?.airport_id]);

  // Persist Annex B selections into the client draft (per airport)
  useEffect(() => {
    const airportId = selectedCities[0]?.airport_id;
    if (airportId == null) return;
    upsertAnnexBSelections(airportId, {
      selectedAircraftIds,
      selectedAdditionalChargeIds,
      otherAircraft,
    });
  }, [
    selectedCities[0]?.airport_id,
    selectedAircraftIds,
    selectedAdditionalChargeIds,
    otherAircraft,
  ]);

  // State for Annex A checkbox states - initialize from localStorage if available
  const [annexAStates, setAnnexAStates] = useState(() => {
    try {
      const savedStates = localStorage.getItem("sgha_annex_a_states");
      if (savedStates) {
        const parsed = JSON.parse(savedStates);
        return parsed;
      }
    } catch (error) {
      console.error("[Annex B] Error initializing from localStorage:", error);
    }
    return null;
  });

  // Load Annex A checkbox states from localStorage
  useEffect(() => {
    let lastStateString = null;

    const loadAnnexAStates = () => {
      const savedStates = localStorage.getItem("sgha_annex_a_states");

      // Only update if state has actually changed
      if (savedStates === lastStateString) {
        return; // No change, skip update
      }

      lastStateString = savedStates;

      if (savedStates) {
        try {
          const parsed = JSON.parse(savedStates);
          // Ensure serviceTypes exist
          if (!parsed.serviceTypes) {
            parsed.serviceTypes = {
              comp: true,
              ramp: false,
              cargo: false,
            };
          }
          setAnnexAStates(parsed);
        } catch (error) {
          console.error("[Annex B] Error parsing Annex A states:", error);
        }
      } else {
        // Only update if state was not null before
        setAnnexAStates((prev) => {
          if (prev !== null) {
            return null;
          }
          return prev;
        });
      }
    };

    // Load initially
    loadAnnexAStates();

    // Listen for storage changes (when Annex A updates)
    const handleStorageChange = (e) => {
      if (e.key === "sgha_annex_a_states") {
        lastStateString = null; // Reset to force update
        loadAnnexAStates();
      }
    };

    window.addEventListener("storage", handleStorageChange);

    // Also listen for custom event (for same-tab updates)
    const handleCustomStorage = () => {
      lastStateString = null; // Reset to force update
      loadAnnexAStates();
    };

    window.addEventListener("annexAStatesUpdated", handleCustomStorage);

    // Removed setInterval polling - event listeners should handle all updates
    // If needed, can add a manual refresh mechanism instead

    return () => {
      window.removeEventListener("storage", handleStorageChange);
      window.removeEventListener("annexAStatesUpdated", handleCustomStorage);
    };
  }, []);

  // Memoize checked items grouped by section for table display
  const annexASelectionsBySection = useMemo(() => {
    if (!annexAStates) {
      return {};
    }

    const sectionsData = {};

    // Get selected service types
    const selectedServiceTypes = annexAStates.serviceTypes || {
      comp: true,
      ramp: false,
      cargo: false,
    };

    // Helper to check if item is selected based on service types
    const isItemSelected = (item) => {
      if (!item) return false;

      // Old format: checked property
      if (item.checked === true) return true;

      // New format: ramp/comp/cargo properties
      const hasServiceTypeProps =
        item.ramp !== undefined ||
        item.comp !== undefined ||
        item.cargo !== undefined;
      if (hasServiceTypeProps) {
        if (selectedServiceTypes.ramp && item.ramp !== false) return true;
        if (selectedServiceTypes.comp && item.comp !== false) return true;
        if (selectedServiceTypes.cargo && item.cargo !== false) return true;
      }

      return false;
    };

    // Process each section (1.1, 1.2, 2.1, 2.2, etc.)
    Object.keys(annexAStates).forEach((sectionKey) => {
      // Skip serviceTypes
      if (sectionKey === "serviceTypes") return;

      const section = annexAStates[sectionKey];
      if (!section || typeof section !== "object") return;

      // Get all selected items in this section
      const sectionItems = [];

      Object.keys(section).forEach((itemKey) => {
        const item = section[itemKey];

        // Check if main item is selected
        if (isItemSelected(item)) {
          const hasSubItems =
            item.subItems && Object.keys(item.subItems).length > 0;

          if (hasSubItems) {
            // Get selected sub-items
            const selectedSubItems = Object.keys(item.subItems)
              .filter((subKey) => isItemSelected(item.subItems[subKey]))
              .map((subKey) => {
                // Extract letter from sub-item key (e.g., "1.1.1.a" -> "a" or "1.1.0.1.a" -> "a")
                const match = subKey.match(/\.([a-z])$/i);
                return match ? match[1] : null;
              })
              .filter(Boolean)
              .sort();

            if (selectedSubItems.length > 0) {
              // Normalize itemKey to display format (remove fieldIndex if present, e.g., "1.1.0.1" -> "1.1.1")
              let displayKey = itemKey;
              // If key has format like "1.1.0.1", convert to "1.1.1"
              const keyMatch = itemKey.match(/^(\d+\.\d+)\.\d+\.(\d+)$/);
              if (keyMatch) {
                displayKey = `${keyMatch[1]}.${keyMatch[2]}`;
              }

              // Format: "1.1.1 (a, b)" or "1.1.1 (a)"
              const subItemsStr =
                selectedSubItems.length === 1
                  ? `(${selectedSubItems[0]})`
                  : `(${selectedSubItems.join(", ")})`;
              sectionItems.push(`${displayKey} ${subItemsStr}`);
            } else {
              // Main item selected but no sub-items selected
              // Normalize itemKey
              let displayKey = itemKey;
              const keyMatch = itemKey.match(/^(\d+\.\d+)\.\d+\.(\d+)$/);
              if (keyMatch) {
                displayKey = `${keyMatch[1]}.${keyMatch[2]}`;
              }
              sectionItems.push(displayKey);
            }
          } else {
            // No sub-items, just add the main item
            // Normalize itemKey
            let displayKey = itemKey;
            const keyMatch = itemKey.match(/^(\d+\.\d+)\.\d+\.(\d+)$/);
            if (keyMatch) {
              displayKey = `${keyMatch[1]}.${keyMatch[2]}`;
            }
            sectionItems.push(displayKey);
          }
        }
      });

      // Sort items by their numeric value for proper grouping
      sectionItems.sort((a, b) => {
        const aMatch = a.match(/^(\d+\.\d+\.\d+)/);
        const bMatch = b.match(/^(\d+\.\d+\.\d+)/);
        if (aMatch && bMatch) {
          const aParts = aMatch[1].split(".").map(Number);
          const bParts = bMatch[1].split(".").map(Number);
          for (let i = 0; i < Math.max(aParts.length, bParts.length); i++) {
            if (aParts[i] !== bParts[i]) {
              return (aParts[i] || 0) - (bParts[i] || 0);
            }
          }
        }
        return a.localeCompare(b);
      });

      // Group consecutive items (e.g., "1.1.2-1.1.4")
      if (sectionItems.length > 0) {
        const grouped = [];
        let rangeStart = null;
        let rangeEnd = null;

        sectionItems.forEach((item, index) => {
          const match = item.match(/^(\d+\.\d+\.\d+)/);

          if (!match) {
            // Item with sub-items or special format, add as is
            if (rangeStart !== null) {
              // Close current range
              if (rangeStart === rangeEnd) {
                grouped.push(sectionItems[rangeStart]);
              } else {
                const startMatch =
                  sectionItems[rangeStart].match(/^(\d+\.\d+\.\d+)/);
                const endMatch =
                  sectionItems[rangeEnd].match(/^(\d+\.\d+\.\d+)/);
                if (startMatch && endMatch) {
                  const startBase = startMatch[1].substring(
                    0,
                    startMatch[1].lastIndexOf("."),
                  );
                  const startNum = startMatch[1].split(".").pop();
                  const endNum = endMatch[1].split(".").pop();
                  grouped.push(`${startBase}.${startNum}-${endNum}`);
                } else {
                  grouped.push(...sectionItems.slice(rangeStart, rangeEnd + 1));
                }
              }
              rangeStart = null;
              rangeEnd = null;
            }
            grouped.push(item);
            return;
          }

          const itemBase = match[1].substring(0, match[1].lastIndexOf("."));
          const itemNum = parseInt(match[1].split(".").pop());

          if (rangeStart === null) {
            // Start new range
            rangeStart = index;
            rangeEnd = index;
          } else {
            const prevMatch = sectionItems[rangeEnd].match(/^(\d+\.\d+\.\d+)/);
            if (prevMatch) {
              const prevBase = prevMatch[1].substring(
                0,
                prevMatch[1].lastIndexOf("."),
              );
              const prevNum = parseInt(prevMatch[1].split(".").pop());

              // Check if consecutive and same parent
              if (itemBase === prevBase && itemNum === prevNum + 1) {
                // Extend range
                rangeEnd = index;
              } else {
                // Close current range and start new one
                if (rangeStart === rangeEnd) {
                  grouped.push(sectionItems[rangeStart]);
                } else {
                  const startMatch =
                    sectionItems[rangeStart].match(/^(\d+\.\d+\.\d+)/);
                  const endMatch =
                    sectionItems[rangeEnd].match(/^(\d+\.\d+\.\d+)/);
                  if (startMatch && endMatch) {
                    const startBase = startMatch[1].substring(
                      0,
                      startMatch[1].lastIndexOf("."),
                    );
                    const startNum = startMatch[1].split(".").pop();
                    const endNum = endMatch[1].split(".").pop();
                    grouped.push(`${startBase}.${startNum}-${endNum}`);
                  } else {
                    grouped.push(
                      ...sectionItems.slice(rangeStart, rangeEnd + 1),
                    );
                  }
                }
                rangeStart = index;
                rangeEnd = index;
              }
            }
          }
        });

        // Close any remaining range
        if (rangeStart !== null) {
          if (rangeStart === rangeEnd) {
            grouped.push(sectionItems[rangeStart]);
          } else {
            const startMatch =
              sectionItems[rangeStart].match(/^(\d+\.\d+\.\d+)/);
            const endMatch = sectionItems[rangeEnd].match(/^(\d+\.\d+\.\d+)/);
            if (startMatch && endMatch) {
              const startBase = startMatch[1].substring(
                0,
                startMatch[1].lastIndexOf("."),
              );
              const startNum = startMatch[1].split(".").pop();
              const endNum = endMatch[1].split(".").pop();
              grouped.push(`${startBase}.${startNum}-${endNum}`);
            } else {
              grouped.push(...sectionItems.slice(rangeStart, rangeEnd + 1));
            }
          }
        }

        // Store grouped items by section
        if (grouped.length > 0) {
          sectionsData[sectionKey] = grouped;
        }
      }
    });

    return sectionsData;
  }, [annexAStates]);

  // Memoize checked items to recalculate when annexAStates changes (for backward compatibility)
  const checkedItemsFromAnnexA = useMemo(() => {
    const allItems = [];
    Object.values(annexASelectionsBySection).forEach((sectionItems) => {
      allItems.push(...sectionItems);
    });
    return allItems;
  }, [annexASelectionsBySection]);

  // 8 Steps
  const steps = [
    { label: "1.1 Representation" },
    { label: "1.2 Administrative Functions" },
    { label: "1.3 Supervision and/or Coordination" },
    { label: "1.4 Station Management" },
    // { label: "Step 5" },
    // { label: "Step 6" },
    // { label: "Step 7" },
    // { label: "Step 8" }
  ];

  // Card navigation
  const nextCard = () => {
    if (currentCardIndex < 2) {
      setCurrentCardIndex((prev) => prev + 1);
    }
  };

  const prevCard = () => {
    if (currentCardIndex > 0) {
      setCurrentCardIndex((prev) => prev - 1);
    }
  };

  // Stepper navigation
  const nextStep = () => {
    if (activeIndex < steps.length - 1) {
      setActiveIndex((prev) => prev + 1);
    }
  };

  const prevStep = () => {
    if (activeIndex > 0) {
      setActiveIndex((prev) => prev - 1);
    }
  };

  const resolvedAirportId =
    airportId ?? selectedCities[0]?.airport_id ?? null;

  const customClauseCounts = useSectionCustomClauses(resolvedAirportId, CLAUSE_PARTS.annexB);

  // Charges pages come only from template data — no fallback list
  const annexBPages = useMemo(() => {
    if (!parsedSections.length) return [];
    const seen = {};
    return parsedSections.map((section, index) => {
      const heading = String(
        section.heading || section.label || `Step ${index + 1}`,
      ).trim();
      const withNo = section.headingNo
        ? formatAnnexBHeading(section.headingNo, heading)
        : heading;
      const keyBase = withNo.toLowerCase();
      seen[keyBase] = (seen[keyBase] || 0) + 1;
      const label = seen[keyBase] > 1 ? `${withNo} (${seen[keyBase]})` : withNo;
      const anchorKey = String(section.headingNo || section.id || index + 1);
      const c = customClauseCounts.get(anchorKey);
      return {
        key: String(section.headingNo || section.id || `b-${index}`),
        label,
        sectionIndex: index,
        badge: c ? <CustomClauseNavBadge active={c.active} removed={c.removed} /> : null,
      };
    });
  }, [parsedSections, customClauseCounts]);

  const annexBPager = useAgreementSectionPager({
    airportId: resolvedAirportId,
    docKey: SECTION_DOC_KEYS.annexB,
    pages: annexBPages,
    onCursorChange: onSectionCursorChange,
  });

  // Keep legacy activeIndex in sync with locked pager cursor
  useEffect(() => {
    if (annexBPager.pageIndex !== activeIndex) {
      setActiveIndex(annexBPager.pageIndex);
    }
  }, [annexBPager.pageIndex, activeIndex]);

  const items = annexBPages;

  // Show toast message helper
  const showMessage = (severity, detail) => {
    const summary = severity.charAt(0).toUpperCase() + severity.slice(1);
    toastRef.current?.show(severity, summary, detail);
  };

  const handleNext = async () => {
    if (activeIndex < items.length - 1) {
      annexBPager.next();
    } else {
      // Submit button clicked - save Annex A selections to database
      if (isSubmitting) {
        return; // Prevent multiple submissions
      }

      if (
        (selectedAircraftIds || []).some(
          (id) => String(id) === OTHER_AIRCRAFT_SELECT_VALUE,
        ) &&
        !String(otherAircraft.name || "").trim()
      ) {
        showMessage(
          "warn",
          "Please enter the aircraft name in the Other row of the aircraft table.",
        );
        return;
      }

      if (!resolveAircraftOptionsVariable()?.length) {
        showMessage(
          "warn",
          "Please select at least one aircraft category (or choose Other and enter a custom category) in New SGHA agreement details.",
        );
        return;
      }

      setIsSubmitting(true);

      try {
        const airportId = selectedCities[0]?.airport_id;
        upsertAnnexBSelections(airportId, {
          selectedAircraftIds,
          selectedAdditionalChargeIds,
          otherAircraft,
        });

        // Multi-airport: mark this airport ready and let Agreement show review / next airport
        if (multiMode && typeof onAirportComplete === "function") {
          showMessage(
            "success",
            "Airport marked ready. Continue other airports or open Review & submit.",
          );
          onAirportComplete({
            airportId,
            selectedAircraftIds,
            selectedAdditionalChargeIds,
            otherAircraft,
          });
          setIsSubmitting(false);
          return;
        }

        // Get the latest state from Annex A (from localStorage - includes all modifications)
        const latestAnnexAState = localStorage.getItem("sgha_annex_a_states");

        if (!latestAnnexAState) {
          showMessage(
            "warn",
            "No Annex A selections found. Please complete Annex A first.",
          );
          setIsSubmitting(false);
          return;
        }

        // Parse the state
        let parsedState;
        try {
          parsedState = JSON.parse(latestAnnexAState);
        } catch (parseError) {
          console.error("Error parsing Annex A state:", parseError);
          showMessage(
            "error",
            "Invalid Annex A data. Please refresh and try again.",
          );
          setIsSubmitting(false);
          return;
        }

        // Validate that we have some data
        if (!parsedState || typeof parsedState !== "object") {
          showMessage(
            "warn",
            "Annex A selections are empty. Please complete Annex A first.",
          );
          setIsSubmitting(false);
          return;
        }

        // Log the original state to debug
        console.log(
          "Original Annex A state keys:",
          Object.keys(parsedState).filter((k) => k !== "serviceTypes"),
        );

        // Transform the state to nested structure: { "1": { "1.1": { "1.1.1": true } }, "2": { "2.1": { "2.1.1": true } } }
        // Selection rule matches Annex A summary: ramp/comp/cargo === true for active service types
        // (legacy checked-only objects still count).
        const transformToNestedStructure = (state) => {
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
            if (key === "serviceTypes") return;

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
        };

        const transformedState = Array.isArray(annexATemplateContent)
          ? buildAnnexASubmissionSelections(annexATemplateContent, parsedState)
          : transformToNestedStructure(parsedState);

        console.log("Transformed Annex A state:", transformedState);
        console.log(
          "Transformed sections:",
          Object.keys(transformedState).filter((k) => k !== "serviceTypes"),
        );

        // Build form_details from Add New SGHA (first selected airport's data) so it is saved and shown in list
        let form_details = null;
        if (
          selectedCities &&
          selectedCities.length > 0 &&
          formData &&
          typeof formData === "object"
        ) {
          const firstAirportId = selectedCities[0].airport_id;
          const firstData = formData[firstAirportId];
          if (firstData && typeof firstData === "object") {
            form_details = {
              schedule: !!firstData.schedule,
              nonschedule: !!firstData.nonschedule,
              ramp: firstData.ingredient === "Ramp",
              comp: firstData.ingredient === "Comp",
              cargo: !!firstData.isCargoChecked,
              applicable_for: firstData.applicable_for || null,
              company_name: firstData.company_name || null,
              email: firstData.email || null,
              phone_number: firstData.phone_number || null,
              address_line_1: firstData.address_line_1 || null,
              address_line_2: firstData.address_line_2 || null,
              city: firstData.city || null,
              post_code: firstData.post_code || null,
              state: firstData.state || null,
              country: firstData.country || null,
              pan_card_no: firstData.pan_card_no || null,
              gstn: firstData.gstn || null,
              contact_person: firstData.contact_person || null,
              rate: firstData.rate || null,
              template_year: firstData.template_year || null,
              template_name: firstData.template_name || null,
              other_details: firstData.value || null,
              ...buildFormDetailsAirportFields(selectedCities, formData),
              ...buildFormDetailsAircraftFields(
                (() => {
                  // Keep form_details in step with the aircraft ticked on this page.
                  const list = resolveAircraftOptionsVariable() || [];
                  if (!list.length) return effectiveFormData;
                  return {
                    ...effectiveFormData,
                    [firstAirportId]: {
                      ...(effectiveFormData[firstAirportId] || {}),
                      selected_aircraft_ids: list.map((s) => s.selected_aircraft_id),
                      selected_aircrafts: list,
                    },
                  };
                })(),
                selectedCities,
              ),
            };
          }
        }

        const editingSubmissionId = getEditingSubmissionId(loadClientDraft());
        let submissionId = editingSubmissionId;

        if (editingSubmissionId) {
          const response = await api.put(
            `/api/client/annex-a-submissions/${editingSubmissionId}/edit`,
            {
              checkbox_selections: transformedState,
              form_details,
              editor_type: "Client",
              editor_id: userId,
              editor_name: username || "Client",
              client_registration_id: userId,
              edit_note: "Client amended submission before review",
            },
          );
          if (response.data?.message) {
            showMessage("success", "Your submission has been updated.");
            console.log("✅ Annex A submission updated:", response.data);
          } else {
            showMessage("success", "Submission updated successfully!");
          }
        } else {
          const response = await api.post("/api/client/annex-a-submission", {
            client_registration_id: userId,
            agreement_year: agreementYear,
            checkbox_selections: transformedState,
            form_details,
          });

          if (response.data && response.data.message) {
            showMessage("success", "Annex A selections saved successfully!");
            console.log("✅ Annex A submission saved:", response.data);
          } else {
            showMessage("success", "Submission completed successfully!");
          }

          submissionId = response.data?.data?.submission_id;
        }
        if (submissionId) {
          const variables = {};
          const aircraftVar = resolveAircraftOptionsVariable();
          if (aircraftVar?.length) {
            variables.aircraft_options = aircraftVar;
          }
          if (
            Array.isArray(additionalCharges) &&
            additionalCharges.length > 0 &&
            selectedAdditionalChargeIds.length > 0
          ) {
            const selectedCharges = additionalCharges
              .filter((charge, i) => {
                const rowId = charge.Additional_charges_id ?? `charge-${i}`;
                return selectedAdditionalChargeIds.some(
                  (id) => String(id) === String(rowId),
                );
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
            if (selectedCharges.length > 0) {
              variables.additional_charges = selectedCharges;
            }
          }
          if (Object.keys(variables).length > 0) {
            try {
              await api.put(
                `/api/client/annex-a-submissions/${submissionId}/variables`,
                { variables },
              );
            } catch (varsErr) {
              console.error(
                "Failed to save variables (non-blocking):",
                varsErr,
              );
            }
          }

          try {
            const { clausesForSubmit } = await import("../utils/customClauses");
            const clauses = clausesForSubmit(selectedCities[0]?.airport_id);
            if (clauses.length) {
              await api.post(
                `/api/client/annex-a-submissions/${submissionId}/custom-clauses`,
                { clauses },
              );
            }
          } catch (clauseErr) {
            console.warn("Failed to attach custom clauses:", clauseErr);
          }
        }

        const draftId = getServerDraftId(loadClientDraft());
        if (draftId) {
          try {
            await markSghaDraftSubmitted(draftId);
          } catch (draftErr) {
            console.warn(
              "Failed to mark SGHA draft submitted (non-blocking):",
              draftErr?.response?.data?.message || draftErr,
            );
          }
        }
        clearClientDraft({ clearAnnexA: true });
        navigate(CLIENT_ROUTES.submissions, {
          replace: true,
          state: {
            justSubmitted: true,
            highlightSubmissionId: submissionId || null,
          },
        });
      } catch (error) {
        console.error("Error saving Annex A submission:", error);

        // Handle different error types
        if (error.response) {
          const status = error.response.status;
          const message =
            error.response.data?.message || "Failed to save submission";

          if (status === 429) {
            // Throttling error
            const retryAfter = error.response.data?.retryAfter || 5;
            showMessage(
              "warn",
              `Please wait ${retryAfter} second(s) before submitting again.`,
            );
          } else if (status === 401) {
            showMessage(
              "error",
              "Authentication required. Please log in again.",
            );
          } else if (status === 400) {
            showMessage("error", message);
          } else {
            showMessage("error", `Failed to save submission: ${message}`);
          }
        } else if (error.request) {
          showMessage(
            "error",
            "Network error. Please check your connection and try again.",
          );
        } else {
          showMessage(
            "error",
            "An unexpected error occurred. Please try again.",
          );
        }
      } finally {
        setIsSubmitting(false);
      }
    }
  };

  /*--------------show hide comment box-------------*/

  const [showInput, setShowInput] = useState(false);
  const [comment, setComment] = useState("");

  const handleAddClick = () => {
    setShowInput(true);
  };

  const handleCancel = () => {
    setShowInput(false);
    setComment(""); // clear input
  };

  const handleSend = () => {
    console.log("Comment submitted:", comment);
    setComment("");
    setShowInput(false);
  };

  // Fetch template data for Annex B (use selected agreement year + template_name for named templates)
  useEffect(() => {
    const fetchTemplateData = async () => {
      try {
        setLoadingTemplate(true);
        const urlB = `/sgha_template_content/get/${agreementYear}/Annex B/Section Template`;
        const params =
          templateName != null && String(templateName).trim() !== ""
            ? { template_name: String(templateName).trim() }
            : {};
        console.log("[Annex B] fetch:", urlB, "params:", params);
        const response = await api.get(urlB, { params });

        const hasContent = !!response.data?.data?.content;
        console.log(
          "[Annex B] response:",
          response.status,
          "| data.data:",
          response.data?.data ? "present" : "null",
          "| has content:",
          hasContent,
        );
        if (!hasContent && response.data?.data !== undefined) {
          console.log(
            "[Annex B] template row found but content empty/null. Full data:",
            response.data?.data,
          );
        }

        if (response.data?.data?.content) {
          const content = response.data.data.content;
          const parsedContent =
            typeof content === "string" ? JSON.parse(content) : content;

          setTemplateData(parsedContent);
          const types = Array.isArray(parsedContent)
            ? parsedContent.slice(0, 10).map((i) => i?.type)
            : typeof parsedContent === "object"
              ? Object.keys(parsedContent)
              : [];
          console.log("[Annex B] content structure (first 10 types):", types);

          // Parse the content to extract sections with headings and editor content
          let sections = parseTemplateContent(parsedContent);
          if (sections.length === 0 && Array.isArray(parsedContent)) {
            const editors = parsedContent.filter(
              (i) => i && (i.type === "editor" || i.type === "text"),
            );
            if (editors.length > 0) {
              sections = editors.map((item, i) => ({
                headingNo: String(i + 1),
                heading:
                  item.type === "editor"
                    ? "Section " + (i + 1)
                    : item.value?.slice(0, 50) || "Content",
                editor: {
                  value: item.value || "",
                  checkboxConfig: {},
                  commentConfig: {},
                },
                index: i,
              }));
              console.log(
                "[Annex B] fallback: created",
                sections.length,
                "sections from editor/text items",
              );
            }
          }
          setParsedSections(sections);
          console.log(
            "[Annex B] parsed sections count:",
            sections?.length ?? 0,
          );
          console.log(
            "[Annex B] charge step labels:",
            sections.map((s) => s.heading || s.label || "(untitled)"),
          );
          const basicStep = sections.findIndex((s) =>
            /basic handling charges/i.test(String(s.heading || "")),
          );
          if (basicStep >= 0) {
            console.log(
              "[Annex B] Basic Handling Charges is step index",
              basicStep,
              "(0-based; use Next or click the stepper)",
            );
          }
        } else {
          // No template data, use default items
          setParsedSections([]);
        }
      } catch (error) {
        console.error(
          "[Annex B] Error fetching template:",
          error?.response?.status,
          error?.response?.data ?? error.message,
        );
        setParsedSections([]);
      } finally {
        setLoadingTemplate(false);
      }
    };

    fetchTemplateData();
  }, [agreementYear, templateName]);

  // Whether the current year's template includes additional charges ({{ additional_charges }})
  const templateHasAdditionalChargesSection = useMemo(() => {
    if (!templateData) return false;
    const content = Array.isArray(templateData) ? templateData : [templateData];
    const additionalVarRegex = /\{\{\s*additional_charges\s*\}\}/i;
    for (const item of content) {
      if (
        item &&
        item.type === "editor" &&
        typeof item.value === "string" &&
        additionalVarRegex.test(item.value)
      ) {
        return true;
      }
    }
    return false;
  }, [templateData]);

  // Helper function to parse template content into structured sections
  const parseTemplateContent = (content) => {
    if (!content) return [];

    const sections = [];
    let currentSection = null;
    let processedIndices = new Set();

    // If content is an array of fields
    if (Array.isArray(content)) {
      content.forEach((item, index) => {
        if (
          !item ||
          typeof item !== "object" ||
          !item.type ||
          processedIndices.has(index)
        ) {
          return;
        }

        // Handle heading_no + heading pairs (main sections/stepper items)
        if (item.type === "heading_no") {
          const nextItem = content[index + 1];
          // heading_no can be followed by 'heading' (PARAGRAPH 1 style) or 'subheading' (1.1, 1.2 style from PDF/editor)
          const titleItem =
            nextItem &&
            (nextItem.type === "heading" || nextItem.type === "subheading")
              ? nextItem
              : null;
          if (titleItem) {
            currentSection = {
              headingNo: String(item.value),
              heading: titleItem.value ?? "",
              editor: null,
              id: item.id || titleItem.id,
              index: sections.length,
            };
            sections.push(currentSection);
            processedIndices.add(index);
            processedIndices.add(index + 1);
            return;
          }
        }

        // Handle subheading_no + subheading pairs (alternative format)
        if (item.type === "subheading_no") {
          const nextItem = content[index + 1];
          if (nextItem && nextItem.type === "subheading") {
            // Start a new section
            currentSection = {
              headingNo: String(item.value),
              heading: nextItem.value,
              editor: null,
              id: item.id || nextItem.id,
              index: sections.length,
            };
            sections.push(currentSection);
            processedIndices.add(index);
            processedIndices.add(index + 1);
            return;
          }
        }

        // Standalone subheading immediately before editor (e.g. "Basic Handling Charges")
        if (item.type === "subheading") {
          const nextItem = content[index + 1];
          if (nextItem?.type === "editor") {
            currentSection = {
              headingNo: "",
              heading: String(item.value ?? "").trim(),
              editor: null,
              id: item.id || nextItem.id,
              index: sections.length,
            };
            sections.push(currentSection);
            processedIndices.add(index);
            return;
          }
        }

        // Handle editor content - attach to current section, or create section if none (editor-only content)
        if (item.type === "editor") {
          if (!currentSection) {
            currentSection = {
              headingNo: String(sections.length + 1),
              heading: "Section " + (sections.length + 1),
              editor: {
                value: item.value || "",
                checkboxConfig: item.checkboxConfig || {},
                commentConfig: item.commentConfig || {},
              },
              id: item.id,
              index: sections.length,
            };
            sections.push(currentSection);
          } else if (!currentSection.editor) {
            currentSection.editor = {
              value: item.value || "",
              checkboxConfig: item.checkboxConfig || {},
              commentConfig: item.commentConfig || {},
            };
          } else if (item.value) {
            const existingValue = currentSection.editor.value || "";
            currentSection.editor.value =
              existingValue + (existingValue ? "<br/>" : "") + item.value;
          }
          processedIndices.add(index);
        }

        // Handle text content - attach to current section, or create section if none
        if (item.type === "text") {
          if (!currentSection) {
            currentSection = {
              headingNo: String(sections.length + 1),
              heading: "Section " + (sections.length + 1),
              editor: {
                value: item.value || "",
                checkboxConfig: {},
                commentConfig: {},
              },
              id: item.id,
              index: sections.length,
            };
            sections.push(currentSection);
          } else {
            if (!currentSection.editor) {
              currentSection.editor = {
                value: item.value || "",
                checkboxConfig: {},
                commentConfig: {},
              };
            } else if (item.value) {
              const existingValue = currentSection.editor.value || "";
              currentSection.editor.value =
                existingValue + (existingValue ? "<br/>" : "") + item.value;
            }
          }
          processedIndices.add(index);
        }
      });
    }

    // If content is an object with section keys
    if (content && typeof content === "object" && !Array.isArray(content)) {
      Object.keys(content).forEach((key, index) => {
        const sectionData = content[key];
        sections.push({
          headingNo: key,
          heading:
            sectionData?.heading || sectionData?.title || `Section ${key}`,
          editor:
            sectionData?.editor ||
            (sectionData?.content ? { value: sectionData.content } : null),
          index: index,
        });
      });
    }

    return sections;
  };

  // Section number to name mapping - dynamically built from template data
  const sectionNames = useMemo(() => {
    const names = {
      1.1: "Representation",
      1.2: "Administrative Functions",
      1.3: "Supervision and/or Coordination",
      1.4: "Station Management",
    };

    // Add from parsedSections (Annex B) if available
    if (parsedSections && Array.isArray(parsedSections)) {
      parsedSections.forEach((section) => {
        if (section.subsections) {
          section.subsections.forEach((sub) => {
            if (sub.subheadingNo && !names[sub.subheadingNo]) {
              names[sub.subheadingNo] =
                sub.subheading || `Section ${sub.subheadingNo}`;
            }
          });
        }
      });
    }

    return names;
  }, [parsedSections]);

  // Fetch additional charges
  useEffect(() => {
    if (!socket || !roleId) {
      console.log(
        "[Annex B] Socket or roleId not available for additional charges",
      );
      return;
    }

    // Set up listeners first
    const handleSuccess = (data) => {
      console.log(
        "[Annex B] Additional charges fetched successfully:",
        data?.length || 0,
        "items",
      );
      if (data && Array.isArray(data)) {
        setAdditionalCharges(data);
      } else {
        setAdditionalCharges([]);
      }
      setLoadingAdditionalCharges(false);
    };

    const handleNoContent = () => {
      console.log("[Annex B] No additional charges found");
      setAdditionalCharges([]);
      setLoadingAdditionalCharges(false);
    };

    const handleError = (error) => {
      console.error("[Annex B] Error fetching additional charges:", error);
      setAdditionalCharges([]);
      setLoadingAdditionalCharges(false);
    };

    const handleUpdate = () => {
      console.log("[Annex B] Additional charges updated, refetching...");
      fetchAdditionalCharges();
    };

    // Register listeners
    socket.on("view-new-additional-charges-success", handleSuccess);
    socket.on("view-new-additional-charges-no-content", handleNoContent);
    socket.on("view-new-additional-charges-error", handleError);
    socket.on("additional-charges-updated", handleUpdate);

    const fetchAdditionalCharges = () => {
      setLoadingAdditionalCharges(true);
      console.log("[Annex B] Fetching additional charges with roleId:", roleId);

      // Try to get business and airport from localStorage or context if available
      // For now, we'll try to fetch without filters, but backend requires them
      // So we'll need to handle the error gracefully
      const payload = {
        role_id: roleId,
        page_name: "Additional Charges",
        sortOrder: "ASC",
        limit: 1000,
        searchTerm: "",
        // Note: Business_id and Airport_id are required by backend
        // If not provided, it will return an error which we handle gracefully
      };

      console.log(
        "[Annex B] Emitting view-new-additional-charges with payload:",
        payload,
      );
      socket.emit("view-new-additional-charges", payload);
    };

    // Check if socket is connected
    if (socket.connected) {
      fetchAdditionalCharges();
    } else {
      console.log(
        "[Annex B] Socket not connected for additional charges, waiting...",
      );
      const onConnect = () => {
        console.log(
          "[Annex B] Socket connected, fetching additional charges...",
        );
        fetchAdditionalCharges();
      };
      socket.on("connect", onConnect);

      const timeoutId = setTimeout(() => {
        if (socket.connected) {
          fetchAdditionalCharges();
        }
      }, 1000);

      return () => {
        socket.off("connect", onConnect);
        clearTimeout(timeoutId);
        socket.off("view-new-additional-charges-success", handleSuccess);
        socket.off("view-new-additional-charges-no-content", handleNoContent);
        socket.off("view-new-additional-charges-error", handleError);
        socket.off("additional-charges-updated", handleUpdate);
      };
    }

    return () => {
      socket.off("view-new-additional-charges-success", handleSuccess);
      socket.off("view-new-additional-charges-no-content", handleNoContent);
      socket.off("view-new-additional-charges-error", handleError);
      socket.off("additional-charges-updated", handleUpdate);
    };
  }, [socket, roleId]);

  // Function to render Additional Charges table (with checkboxes for user to select)
  const renderAdditionalChargesTable = () => {
    const chargeColSpan = showPrices ? 7 : 5;
    if (loadingAdditionalCharges) {
      return (
        <Table bordered className="mb-0 mt-4">
          <tbody>
            <tr>
              <td colSpan={chargeColSpan} className="text-center text-muted">
                Loading additional charges...
              </td>
            </tr>
          </tbody>
        </Table>
      );
    }

    if (!additionalCharges || additionalCharges.length === 0) {
      return (
        <Table bordered className="mb-0 mt-4">
          <tbody>
            <tr>
              <td colSpan={chargeColSpan} className="text-center text-muted">
                No additional charges available
              </td>
            </tr>
          </tbody>
        </Table>
      );
    }

    const toggleAdditionalCharge = (rowId) => {
      setSelectedAdditionalChargeIds((prev) => {
        const key = String(rowId);
        const next = prev.filter((id) => String(id) !== key);
        if (next.length === prev.length) return [...prev, rowId];
        return next;
      });
    };

    return (
      <Table bordered className="mb-0 mt-4">
        <thead>
          <tr className="table-primary">
            <th style={{ width: "80px" }} className="text-center">
              Select
            </th>
            <th style={{ width: "100px" }}>Serial. No.</th>
            <th>Service</th>
            <th>Applicable for</th>
            <th>Unit of Measure</th>
            {showPrices && <th style={{ width: "120px" }}>Rate</th>}
            {showPrices && <th>Remarks</th>}
          </tr>
        </thead>
        <tbody>
          {additionalCharges.map((charge, index) => {
            const rowId = charge.Additional_charges_id ?? `charge-${index}`;
            const isChecked = selectedAdditionalChargeIds.some(
              (id) => String(id) === String(rowId),
            );
            return (
              <tr key={charge.Additional_charges_id || index}>
                <td className="align-middle text-center">
                  <Checkbox
                    inputId={`additional-charge-select-${rowId}`}
                    checked={isChecked}
                    onChange={() => toggleAdditionalCharge(rowId)}
                  />
                </td>
                <td>{index + 1}</td>
                <td>{charge.Service_name || "-"}</td>
                <td>{charge.Charge_type || "-"}</td>
                <td>{charge.unit_or_measure || "-"}</td>
                {showPrices && (
                  <td className="align-middle">
                    ₹ {charge.rate_inr ?? "-"}
                    <br />
                    $ {charge.rate_usd ?? "-"}
                  </td>
                )}
                {showPrices && (
                  <td className="align-middle">{charge.Remarks || "-"}</td>
                )}
              </tr>
            );
          })}
        </tbody>
      </Table>
    );
  };

  // Function to render Aircraft Options table (multi-select categories)
  const renderAircraftOptionsTable = () => {
    const priceColSpan = showPrices ? 7 : 5;

    if (loadingAircraftOptions) {
      return (
        <Table bordered className="mb-0 mt-4">
          <tbody>
            <tr>
              <td colSpan={priceColSpan} className="text-center text-muted">
                <i className="pi pi-spin pi-spinner me-2" aria-hidden="true" />
                Loading...
              </td>
            </tr>
          </tbody>
        </Table>
      );
    }

    if (!aircraftOptions || aircraftOptions.length === 0) {
      return (
        <Table bordered className="mb-0 mt-4">
          <tbody>
            <tr>
              <td colSpan={priceColSpan} className="text-center text-muted">
                No aircraft options available
              </td>
            </tr>
          </tbody>
        </Table>
      );
    }

    const isSelected = (rowId) =>
      (selectedAircraftIds || []).some((id) => String(id) === String(rowId));

    const toggleAircraftId = (rowId) => {
      setSelectedAircraftIds((prev) => {
        const key = String(rowId);
        const next = (prev || []).filter((id) => String(id) !== key);
        if (next.length === (prev || []).length) return [...(prev || []), key];
        return next;
      });
    };

    const otherSelected = isSelected(OTHER_AIRCRAFT_SELECT_VALUE);
    const updateOtherAircraft = (field, value) =>
      setOtherAircraft((prev) => ({ ...prev, [field]: value }));

    // Client review: compare each row with the aircraft IndoThai proposed.
    const rowChange = (rowId) => {
      if (!Array.isArray(reviewBaselineAircraftIds)) return null;
      const inBaseline = reviewBaselineAircraftIds.some((id) => String(id) === String(rowId));
      const selected = isSelected(rowId);
      if (selected && !inBaseline) return "add";
      if (!selected && inBaseline) return "rem";
      return null;
    };
    const changeTag = (rowId) => {
      const state = rowChange(rowId);
      if (!state) return null;
      return (
        <span className="d-inline-flex align-items-center gap-2 mt-1">
          {state === "add" && (
            <span className="badge rounded-pill text-bg-success">Added by you</span>
          )}
          <button
            type="button"
            className="btn btn-link btn-sm p-0"
            onClick={() => toggleAircraftId(rowId)}
          >
            Undo
          </button>
        </span>
      );
    };
    const rowStyle = (rowId) => sghaChangeRowStyle(rowChange(rowId));

    return (
      <Table bordered className="mb-0 mt-4">
        <thead>
          <tr className="table-primary">
            <th style={{ width: "80px" }} className="text-center">
              Select
            </th>
            <th>Aircraft Company</th>
            <th style={{ width: "120px" }}>Region</th>
            <th>MOTW</th>
            <th style={{ width: "140px" }}>Limit Per Incident</th>
            {showPrices && <th>Price per Limit (INR)</th>}
            {showPrices && <th>Price per Limit (USD)</th>}
          </tr>
        </thead>
        <tbody>
          {aircraftOptions.map((aircraft, index) => {
            const rowId = String(aircraftOptionRowId(aircraft, index));
            return (
              <tr key={rowId} style={rowStyle(rowId)}>
                <td className="align-middle text-center">
                  <Checkbox
                    inputId={`aircraft-option-select-${rowId}`}
                    checked={isSelected(rowId)}
                    onChange={() => toggleAircraftId(rowId)}
                  />
                </td>
                <td>
                  <span className="d-flex flex-column gap-1">
                    <b>{aircraft.Company_name || "—"}</b>
                    <small>
                      Aircraft Name : <b>{aircraft.Aircraft_name || "—"}</b>
                    </small>
                    <small>
                      Model/Make : <b>{aircraft.Aircraft_model || "—"}</b>
                    </small>
                    {changeTag(rowId)}
                  </span>
                </td>
                <td className="align-middle">{aircraft.Flight_type || "—"}</td>
                <td className="align-middle">{aircraft.MTOW || "—"}</td>
                <td className="align-middle">
                  {aircraft.Limit_per_incident ?? "—"}
                </td>
                {showPrices && (
                  <td className="align-middle">
                    {aircraft.Price_per_Limit_inr != null
                      ? `₹ ${aircraft.Price_per_Limit_inr}`
                      : "—"}
                  </td>
                )}
                {showPrices && (
                  <td className="align-middle">
                    {aircraft.Price_per_Limit_usd != null
                      ? `$ ${aircraft.Price_per_Limit_usd}`
                      : "—"}
                  </td>
                )}
              </tr>
            );
          })}
          <tr style={rowStyle(OTHER_AIRCRAFT_SELECT_VALUE)}>
            <td className="align-middle text-center">
              <Checkbox
                inputId="aircraft-option-select-other"
                checked={otherSelected}
                onChange={() => toggleAircraftId(OTHER_AIRCRAFT_SELECT_VALUE)}
              />
            </td>
            <td>
              <label htmlFor="aircraft-other-name" className="mb-0">
                Other
                {otherSelected && <sup className="text-danger"> *</sup>}
              </label>
              {changeTag(OTHER_AIRCRAFT_SELECT_VALUE)}
              {otherSelected && (
                <input
                  id="aircraft-other-name"
                  type="text"
                  className="form-control form-control-sm mt-2"
                  placeholder="Enter aircraft name"
                  value={otherAircraft.name}
                  onChange={(e) => updateOtherAircraft("name", e.target.value)}
                />
              )}
            </td>
            {["region", "mtow", "limit"].map((field) => (
              <td className="align-middle" key={field}>
                {otherSelected && field === "region" ? (
                  <select
                    className="form-select form-select-sm"
                    aria-label="Other aircraft region"
                    value={otherAircraft.region}
                    onChange={(e) => updateOtherAircraft("region", e.target.value)}
                  >
                    <option value="">Region</option>
                    <option value="Domestic">Domestic</option>
                    <option value="International">International</option>
                  </select>
                ) : otherSelected ? (
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    placeholder={
                      field === "region"
                        ? "Region"
                        : field === "mtow"
                          ? "MOTW"
                          : "Limit"
                    }
                    aria-label={`Other aircraft ${field}`}
                    value={otherAircraft[field]}
                    onChange={(e) => updateOtherAircraft(field, e.target.value)}
                  />
                ) : (
                  "—"
                )}
              </td>
            ))}
            {showPrices && <td className="align-middle">—</td>}
            {showPrices && <td className="align-middle">—</td>}
          </tr>
        </tbody>
      </Table>
    );
  };

  // State for Annex A template content
  const [annexATemplateContent, setAnnexATemplateContent] = useState(null);
  const [loadingAnnexAContent, setLoadingAnnexAContent] = useState(true);

  // Fetch Annex A template content
  useEffect(() => {
    const fetchAnnexAContent = async () => {
      try {
        setLoadingAnnexAContent(true);
        const urlA = `/sgha_template_content/get/${agreementYear}/Annex A/Section Template`;
        const paramsA =
          templateName != null && String(templateName).trim() !== ""
            ? { template_name: String(templateName).trim() }
            : {};
        console.log("[Annex B → Annex A] fetch:", urlA, "params:", paramsA);
        const response = await api.get(urlA, { params: paramsA });
        console.log(
          "[Annex B → Annex A] response:",
          response.status,
          "| has content:",
          !!response.data?.data?.content,
        );

        if (response.data?.data?.content) {
          const content = response.data.data.content;
          const parsedContent =
            typeof content === "string" ? JSON.parse(content) : content;
          setAnnexATemplateContent(parsedContent);
        }
      } catch (error) {
        console.error("Error fetching Annex A template content:", error);
      } finally {
        setLoadingAnnexAContent(false);
      }
    };

    fetchAnnexAContent();
  }, [agreementYear, templateName]);

  // Parse Annex A content into sections with all items
  const annexAAllSections = useMemo(() => {
    if (!annexATemplateContent || !Array.isArray(annexATemplateContent)) {
      return [];
    }

    const sections = [];
    let currentMainSection = null;
    let currentSubsection = null;
    let mainSectionHeading = null;

    annexATemplateContent.forEach((item, index) => {
      if (!item || typeof item !== "object" || !item.type) return;

      // Handle main sections (1, 2, 3, etc.)
      if (item.type === "heading_no") {
        const sectionNum = String(item.value);
        const nextItem = annexATemplateContent[index + 1];

        if (
          ["1", "2", "3", "4", "5", "6", "7", "8"].includes(sectionNum) &&
          nextItem?.type === "heading"
        ) {
          currentMainSection = {
            sectionNo: sectionNum,
            heading: nextItem.value,
            subsections: [],
          };
          sections.push(currentMainSection);
          mainSectionHeading = nextItem.value;
          currentSubsection = null;
          return;
        }

        // Handle subsections (1.1, 2.1, etc.)
        if (
          sectionNum.includes(".") &&
          currentMainSection &&
          nextItem?.type === "subheading"
        ) {
          currentSubsection = {
            subheadingNo: sectionNum,
            subheading: nextItem.value,
            items: [],
          };
          currentMainSection.subsections.push(currentSubsection);
          return;
        }
      }

      // Handle subheading_no
      if (item.type === "subheading_no" && currentMainSection) {
        const nextItem = annexATemplateContent[index + 1];
        if (nextItem?.type === "subheading") {
          currentSubsection = {
            subheadingNo: String(item.value),
            subheading: nextItem.value,
            items: [],
          };
          currentMainSection.subsections.push(currentSubsection);
        }
        return;
      }

      // Handle editor content - parse items from HTML
      if (item.type === "editor" && currentSubsection && item.value) {
        const tempDiv = document.createElement("div");
        tempDiv.innerHTML = DOMPurify.sanitize(item.value);

        const listItems = tempDiv.querySelectorAll("li");
        let itemCounter = 1;

        listItems.forEach((li) => {
          const text = li.textContent?.trim();
          if (text) {
            currentSubsection.items.push({
              number: itemCounter,
              text: text.substring(0, 100) + (text.length > 100 ? "..." : ""),
            });
            itemCounter++;
          }
        });
      }
    });

    return sections;
  }, [annexATemplateContent]);

  // Rows for {{annex_a_selection}}: same checked state as the Annex A screen.
  // A box with no saved click still counts when the template default is checked.
  const selectedAnnexARows = useMemo(() => {
    if (!Array.isArray(annexATemplateContent)) return [];

    const states = annexAStates || {};
    const selectedServiceTypes = states.serviceTypes || {
      comp: false,
      ramp: false,
      cargo: false,
    };
    if (
      !selectedServiceTypes.ramp &&
      !selectedServiceTypes.comp &&
      !selectedServiceTypes.cargo
    ) {
      return [];
    }

    const rows = [];

    forEachAnnexAEditor(
      annexATemplateContent,
      ({ html, checkboxConfig, sectionKey, sectionName }) => {
        const root = document.createElement("div");
        root.innerHTML = html;
        const { flat } = walkAgreementListTree(root, { cleanText: true });
        const labels = [];
        const listed = new Set();
        flat.forEach((node) => {
          if (!node.displayIndex) return;
          // A listed parent already covers its children
          if (node.parentShortId && listed.has(node.parentShortId)) {
            listed.add(node.shortId);
            return;
          }
          const flags = resolveAnnexAItemFlags(
            states,
            sectionKey,
            node,
            0,
            checkboxConfig,
          );
          if (isAnnexAFlagsSelected(flags, selectedServiceTypes)) {
            labels.push(String(node.displayIndex));
            listed.add(node.shortId);
          }
        });
        if (labels.length > 0) {
          const existing = rows.find((row) => row.sortKey === sectionKey);
          if (existing) existing.selectedItems.push(...labels);
          else {
            rows.push({
              sectionName: sectionName || `Section ${sectionKey}`,
              sortKey: sectionKey,
              selectedItems: labels,
            });
          }
        }
      },
    );

    rows.sort((a, b) => {
      const aParts = String(a.sortKey || "").split(".").map(Number);
      const bParts = String(b.sortKey || "").split(".").map(Number);
      for (let i = 0; i < Math.max(aParts.length, bParts.length); i += 1) {
        if ((aParts[i] || 0) !== (bParts[i] || 0)) {
          return (aParts[i] || 0) - (bParts[i] || 0);
        }
      }
      return 0;
    });
    return rows;
  }, [annexATemplateContent, annexAStates]);

  // Extended section names including Annex A template data
  const extendedSectionNames = useMemo(() => {
    const names = { ...sectionNames };

    // Add section names from Annex A template content
    if (annexAAllSections && Array.isArray(annexAAllSections)) {
      annexAAllSections.forEach((mainSection) => {
        if (mainSection.subsections) {
          mainSection.subsections.forEach((sub) => {
            if (sub.subheadingNo && !names[sub.subheadingNo]) {
              names[sub.subheadingNo] =
                sub.subheading || `Section ${sub.subheadingNo}`;
            }
          });
        }
      });
    }

    return names;
  }, [sectionNames, annexAAllSections]);

  const renderAnnexASelectionTable = () => {
    if (selectedAnnexARows.length === 0) {
      return (
        <Table bordered className="mb-0 mt-4">
          <tbody>
            <tr>
              <td className="text-center text-muted">
                No Annex A services selected yet.
              </td>
            </tr>
          </tbody>
        </Table>
      );
    }

    return (
      <Table bordered className="mb-0 mt-4">
        <thead>
          <tr>
            <th style={{ width: "180px" }}>Section</th>
            <th>Selected Items</th>
          </tr>
        </thead>
        <tbody>
          {selectedAnnexARows.map((row) => (
            <tr key={row.sortKey}>
              <th style={{ width: "180px" }}>{row.sectionName}</th>
              <td>
                <div className="d-flex flex-wrap gap-2">
                  {row.selectedItems.map((item, index) => (
                    <Chip key={`${item}-${index}`} label={item} />
                  ))}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </Table>
    );
  };

  // Reserved variables that should not be replaced with underscores
  const RESERVED_VARIABLES = [
    "aircraft_options",
    "additional_charges",
    "annex_a_selection",
  ];

  const selectedAirportId = selectedCities[0]?.airport_id;

  // Aircraft options (employee /dashboard/CompanyAircraft)
  useEffect(() => {
    if (!roleId) return;
    let cancelled = false;
    const load = async () => {
      setLoadingAircraftOptions(true);
      try {
        const data = await fetchAircraftOptionsWithFallback(selectedAirportId);
        if (!cancelled) {
          setAircraftOptions(Array.isArray(data) ? data : []);
        }
      } catch (error) {
        console.error("[Annex B] Error fetching aircraft options:", error);
        if (!cancelled) setAircraftOptions([]);
      } finally {
        if (!cancelled) setLoadingAircraftOptions(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [roleId, selectedAirportId]);

  // Function to replace non-reserved variables with underscores
  const replaceVariablesWithUnderscores = (htmlContent) => {
    if (!htmlContent || typeof htmlContent !== "string") {
      return htmlContent;
    }

    // Replace all variables in double curly braces, except reserved ones
    let processedContent = htmlContent;

    // Match all variables in double curly braces: {{variable_name}}
    const variableRegex = /\{\{([^}]+)\}\}/g;

    processedContent = processedContent.replace(
      variableRegex,
      (match, variableName) => {
        // Check if it's a reserved variable
        if (RESERVED_VARIABLES.includes(variableName.trim())) {
          // Keep reserved variables as is
          return match;
        }
        if (isClientNameVariable(variableName)) {
          return clientCompanyName || "________";
        }
        // Replace non-reserved variables with underscores
        return "________";
      },
    );

    return processedContent;
  };

  // Function to check if content has a specific variable
  const hasVariable = (htmlContent, variableName) => {
    if (!htmlContent || typeof htmlContent !== "string") {
      return false;
    }
    return htmlContent.includes(`{{${variableName}}}`);
  };

  // Check if content has any {{ variable }} placeholder
  const hasAnyVariable = (htmlContent) => {
    if (!htmlContent || typeof htmlContent !== "string") return false;
    return /\{\{[^}]+\}\}/.test(htmlContent);
  };

  // Function to split content by ALL variables and return parts with markers.
  // Reserved variables (annex_a_selection, aircraft_options, additional_charges) get their tables;
  // any other {{ var }} gets a simple Variable/Value table.
  const splitByVariables = (htmlContent) => {
    if (!htmlContent || typeof htmlContent !== "string") {
      return [];
    }
    const result = [];
    // Match ALL variables: {{ anything }}
    const variableRegex = /\{\{([^}]+)\}\}/g;
    let match;
    let lastIndex = 0;

    while ((match = variableRegex.exec(htmlContent)) !== null) {
      const variableName = (match[1] || "").trim();
      // Content before this variable
      if (match.index > lastIndex) {
        const beforeContent = htmlContent.substring(lastIndex, match.index);
        if (beforeContent.trim()) {
          result.push({
            content: DOMPurify.sanitize(beforeContent),
            needsAnnexTable: false,
            needsAircraftTable: false,
            needsAdditionalChargesTable: false,
            needsVariableTable: false,
          });
        }
      }
      // Marker for this variable: reserved tables or generic variable table
      if (variableName === "annex_a_selection") {
        result.push({
          content: "",
          needsAnnexTable: true,
          needsAircraftTable: false,
          needsAdditionalChargesTable: false,
          needsVariableTable: false,
        });
      } else if (variableName === "aircraft_options") {
        result.push({
          content: "",
          needsAnnexTable: false,
          needsAircraftTable: true,
          needsAdditionalChargesTable: false,
          needsVariableTable: false,
        });
      } else if (variableName === "additional_charges") {
        result.push({
          content: "",
          needsAnnexTable: false,
          needsAircraftTable: false,
          needsAdditionalChargesTable: true,
          needsVariableTable: false,
        });
      } else {
        result.push({
          content: "",
          needsAnnexTable: false,
          needsAircraftTable: false,
          needsAdditionalChargesTable: false,
          needsVariableTable: true,
          variableName,
        });
      }
      lastIndex = variableRegex.lastIndex;
    }
    // Remaining content after last variable
    if (lastIndex < htmlContent.length) {
      const remainingContent = htmlContent.substring(lastIndex);
      if (remainingContent.trim()) {
        result.push({
          content: DOMPurify.sanitize(remainingContent),
          needsAnnexTable: false,
          needsAircraftTable: false,
          needsAdditionalChargesTable: false,
          needsVariableTable: false,
        });
      }
    }
    if (result.length === 0) {
      result.push({
        content: DOMPurify.sanitize(htmlContent),
        needsAnnexTable: false,
        needsAircraftTable: false,
        needsAdditionalChargesTable: false,
        needsVariableTable: false,
      });
    }
    return result;
  };

  /*-----------------Add remove table column---------------------*/

  const [rows, setRows] = useState([
    // { subSection: "3.4.1 (a)(c)1", description: "GPU", perUnit: "", rate: "" },
    // { subSection: "3.4.1 (a)(c)5", description: "Air Starter Unit", perUnit: "", rate: "" },
  ]);

  // Add new row (empty inputs)
  const addRow = () => {
    setRows([
      ...rows,
      { subSection: "", description: "", perUnit: "", rate: "" },
    ]);
  };

  // Remove row
  const removeRow = (index) => {
    setRows(rows.filter((_, i) => i !== index));
  };

  // Handle input change
  const handleChange = (rowIndex, key, value) => {
    const updatedRows = [...rows];
    updatedRows[rowIndex][key] = value;
    setRows(updatedRows);
  };

  const activeAirportId = selectedCities[0]?.airport_id;
  const otherAirports = (airports || []).filter(
    (a) =>
      a?.airport_id != null &&
      String(a.airport_id) !== String(activeAirportId),
  );
  const showCopyTools = multiMode && otherAirports.length > 0;

  const applyAnnexBCopy = () => {
    if (copyMode === "to") {
      const targets = copyTargets || [];
      if (!targets.length || activeAirportId == null) return;
      upsertAnnexBSelections(activeAirportId, {
        selectedAircraftIds,
        selectedAdditionalChargeIds,
        otherAircraft,
      });
      const allUnmatched = [];
      targets.forEach((targetId) => {
        const result = copyAnnexBSelectionsBetweenAirports({
          sourceAirportId: activeAirportId,
          targetAirportId: targetId,
          sourceFormData: formData,
          targetFormData: formData,
          sourceSelections: {
            selectedAircraftIds,
            selectedAdditionalChargeIds,
            otherAircraft,
          },
          targetAircraftOptions: aircraftOptions,
        });
        (result.unmatched || []).forEach((row) => {
          allUnmatched.push({
            ...row,
            targetAirportId: targetId,
          });
        });
      });
      setUnmatchedAircraft(allUnmatched);
      setCopiedBanner(
        `Copied Annex B picks to ${targets.length} airport(s). Review each airport.`,
      );
    } else if (copySourceId != null && activeAirportId != null) {
      const result = copyAnnexBSelectionsBetweenAirports({
        sourceAirportId: copySourceId,
        targetAirportId: activeAirportId,
        sourceFormData: formData,
        targetFormData: formData,
        targetAircraftOptions: aircraftOptions,
      });
      const next = result.copied || {};
      if (Array.isArray(next.selectedAircraftIds)) {
        setSelectedAircraftIds(next.selectedAircraftIds.map(String));
      }
      if (Array.isArray(next.selectedAdditionalChargeIds)) {
        setSelectedAdditionalChargeIds(
          next.selectedAdditionalChargeIds.map(String),
        );
      }
      if (next.otherAircraft) {
        setOtherAircraft({
          name: next.otherAircraft.name || "",
          region: next.otherAircraft.region || "",
          mtow: next.otherAircraft.mtow || "",
          limit: next.otherAircraft.limit || "",
        });
      }
      setUnmatchedAircraft(result.unmatched || []);
      setCopiedBanner(
        `Copied from ${airportChipLabel(
          otherAirports.find(
            (a) => String(a.airport_id) === String(copySourceId),
          ),
        )} — please still review.`,
      );
    }
    setCopyDialogVisible(false);
  };

  const partiesIntro = {
    label: "Parties & services",
    content: (
        <div className="border rounded bg-white p-3">
          <div className="d-flex flex-column align-items-center gap-2 mb-3">
            <h6>IATA STANDARD GROUND HANDLING AGREEMENT ANNEX B — {getSelectedAirportCity(selectedCities) || getSelectedAirportLabel(selectedCities) || "Selected airport"}</h6>
            <div className="d-flex gap-4">
              <div className="d-flex align-items-center">
                <Checkbox
                  inputId="ingredient1"
                  name="servic"
                  value="Comp"
                  checked={annexAStates?.serviceTypes?.comp || false}
                  disabled
                />
                <label htmlFor="ingredient1" className="ms-2">
                  <b>COMP</b>
                </label>
              </div>
    
              <div className="d-flex align-items-center">
                <Checkbox
                  inputId="ingredient2"
                  name="servic"
                  value="Ramp"
                  checked={annexAStates?.serviceTypes?.ramp || false}
                  disabled
                />
                <label htmlFor="ingredient2" className="ms-2">
                  <b>Ramp</b>
                </label>
              </div>
            </div>
          </div>
              <Table borderless>
                <tbody>
                  <tr>
                    <td>
                      <h6>Agreed Services and Charges</h6>
                      <span>
                        to the Standard Ground Handling Agreement (SGHA) of
                        January 2023
                      </span>
                    </td>
                  </tr>
                  <tr>
                    <td className="d-flex align-items-center gap-2">
                      <span>between: </span>
                      <b className="mb-0">{clientCompanyName || "Carrier"}</b>
                      <i
                        className="pi pi-lock text-muted"
                        title="This name cannot be changed"
                        style={{ fontSize: "12px" }}
                      />
                    </td>
                  </tr>
                  <tr>
                    <td className="">
                      <span>having its principal office at:</span>
                      <b className="mb-0">{clientOffice || "—"}</b>
                    </td>
                  </tr>
                  <tr>
                    <td>hereinafter referred to as the 'Carrier'</td>
                  </tr>
                  <tr>
                    <td className="d-flex align-items-center gap-2">
                      <span>and:</span>
                      <b className="mb-0">{handlingCompanyName}</b>
                    </td>
                  </tr>
                  <tr>
                    <td className="">
                      <span>having its principal office at·</span>
                      <b className="mb-0">{handlingOffice}</b>
                    </td>
                  </tr>
                  <tr>
                    <td>
                      hereinafter referred to as the 'Handling Company'. The Carrier
                      and/or the Handling Company may hereinafter be referred to as
                      the "Party(ies)" effective from:
                    </td>
                  </tr>
        
                  <tr>
                    <td className="">
                      <span>This Annex BX.X for </span>
                      <b className="mb-0"></b>
                    </td>
                  </tr>
                  <tr>
                    <td className="">
                      <span>the location(s) :</span>
                      <b className="mb-0"></b>
                    </td>
                  </tr>
                  <tr>
                    <td className="">
                      <span>is valid from:</span>
                      <b className="mb-0"></b>
                    </td>
                  </tr>
                  <tr>
                    <td className="">
                      <span>and replaces : </span>
                      <b className="mb-0"></b>
                    </td>
                  </tr>
                </tbody>
              </Table>
        </div>
    ),
  };

  return (
    <>
      {copiedBanner && (
        <div className="alert alert-warning py-2 d-flex justify-content-between align-items-center gap-2">
          <span>{copiedBanner}</span>
          <Button
            label="Dismiss"
            text
            size="small"
            onClick={() => setCopiedBanner(null)}
          />
        </div>
      )}
      {unmatchedAircraft.length > 0 && (
        <div className="alert alert-info py-2">
          <strong>Unmatched aircraft after copy:</strong>
          <ul className="mb-0 mt-1">
            {unmatchedAircraft.map((row, i) => (
              <li key={`unmatched-${i}`}>
                {row.Aircraft_name ||
                  row.Aircraft_model ||
                  row.Category_name ||
                  row.selected_aircraft_id ||
                  "Aircraft"}
                {row.targetAirportId
                  ? ` → airport ${row.targetAirportId}`
                  : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
      {false && showCopyTools && (
        <div className="d-flex flex-wrap gap-2 mb-2">
          <Button
            label="Copy to other airports"
            icon="pi pi-copy"
            size="small"
            outlined
            onClick={() => {
              setCopyMode("to");
              setCopyTargets(otherAirports.map((a) => a.airport_id));
              setCopyDialogVisible(true);
            }}
          />
          <Button
            label="Copy from a filled SGHA"
            icon="pi pi-download"
            size="small"
            outlined
            onClick={() => {
              setCopyMode("from");
              setCopySourceId(otherAirports[0]?.airport_id || null);
              setCopyDialogVisible(true);
            }}
          />
        </div>
      )}
      <Dialog
        header={
          copyMode === "to"
            ? "Copy Annex B to airports"
            : "Copy Annex B from airport"
        }
        visible={copyDialogVisible}
        style={{ width: "min(480px, 95vw)" }}
        onHide={() => setCopyDialogVisible(false)}
        footer={
          <div className="d-flex justify-content-end gap-2">
            <Button
              label="Cancel"
              outlined
              severity="secondary"
              onClick={() => setCopyDialogVisible(false)}
            />
            <Button label="Copy" severity="warning" onClick={applyAnnexBCopy} />
          </div>
        }
      >
        {copyMode === "to" ? (
          <MultiSelect
            value={copyTargets}
            options={otherAirports.map((a) => ({
              label: airportChipLabel(a),
              value: a.airport_id,
            }))}
            onChange={(e) => setCopyTargets(e.value || [])}
            placeholder="Select airports"
            className="w-100"
            display="chip"
          />
        ) : (
          <select
            className="form-select"
            value={copySourceId ?? ""}
            onChange={(e) => setCopySourceId(e.target.value || null)}
          >
            {otherAirports.map((a) => (
              <option key={a.airport_id} value={a.airport_id}>
                {airportChipLabel(a)}
              </option>
            ))}
          </select>
        )}
      </Dialog>
      <div className="annex-b comSty">
            <>
              {loadingTemplate ? (
                <div className="text-center p-4">
                  <p>Loading template data...</p>
                </div>
              ) : items.length > 0 ? (
                <AgreementSectionPager
                  intro={partiesIntro}
                  pages={items}
                  pageIndex={activeIndex}
                  maxUnlockedIndex={annexBPager.maxUnlocked}
                  docLabel="Annex B"
                  layout="sidebar"
                  footerNote={footerNote}
                  onSelect={(index) => annexBPager.goTo(index)}
                  onPrev={() => annexBPager.prev()}
                  onNext={handleNext}
                  nextDisabled={isSubmitting}
                  nextLabel={
                    activeIndex === items.length - 1
                      ? isSubmitting
                        ? multiMode
                          ? "Saving..."
                          : "Submitting..."
                        : multiMode
                          ? "Finish this airport"
                          : "Submit"
                      : undefined
                  }
                >
                  <div className="p-2 rounded">
                    {parsedSections.map(
                      (section, sectionIndex) =>
                        sectionIndex === activeIndex && (
                          <div key={section.id || sectionIndex}>
                            {section.headingNo && (
                              <h6>
                                {/^\d{1,2}$/.test(
                                  String(section.headingNo).trim(),
                                ) ? (
                                  <>
                                    <span className="me-2">
                                      Paragraph {section.headingNo}:
                                    </span>
                                    <b>{section.heading}</b>
                                  </>
                                ) : (
                                  <>
                                    <span className="me-2">
                                      {section.headingNo}
                                    </span>
                                    <b>{section.heading}</b>
                                  </>
                                )}
                              </h6>
                            )}
                            {!section.headingNo && section.heading && (
                              <h6>
                                <b>{section.heading}</b>
                              </h6>
                            )}
                            <hr />
                            {section.editor &&
                              section.editor.value &&
                              (() => {
                                const hasAnyVar = hasAnyVariable(
                                  section.editor.value,
                                );
                                if (hasAnyVar) {
                                  const parts = splitByVariables(
                                    section.editor.value,
                                  );
                                  return (
                                    <div className="mt-4">
                                      {parts.map((partObj, partIndex) => (
                                        <React.Fragment key={partIndex}>
                                          {partObj.needsAnnexTable &&
                                            renderAnnexASelectionTable()}
                                          {partObj.needsAircraftTable &&
                                            renderAircraftOptionsTable()}
                                          {partObj.needsVariableTable &&
                                            partObj.variableName && (
                                              <Table
                                                bordered
                                                size="sm"
                                                className="mb-3 mt-2"
                                              >
                                                <thead>
                                                  <tr>
                                                    <th
                                                      style={{ width: "200px" }}
                                                    >
                                                      Variable
                                                    </th>
                                                    <th>Value</th>
                                                  </tr>
                                                </thead>
                                                <tbody>
                                                  <tr>
                                                    <td>
                                                      {partObj.variableName.replace(
                                                        /_/g,
                                                        " ",
                                                      )}
                                                    </td>
                                                    <td>
                                                      {isClientNameVariable(
                                                        partObj.variableName,
                                                      ) ? (
                                                        <span
                                                          className="border-bottom d-inline-block"
                                                          style={{
                                                            minWidth: "200px",
                                                          }}
                                                          title="This name cannot be changed"
                                                        >
                                                          {clientCompanyName ||
                                                            "—"}
                                                          <i
                                                            className="pi pi-lock text-muted ms-2"
                                                            style={{
                                                              fontSize: "12px",
                                                            }}
                                                          />
                                                        </span>
                                                      ) : (
                                                        <span
                                                          className="border-bottom d-inline-block"
                                                          style={{
                                                            minWidth: "200px",
                                                          }}
                                                        >
                                                          ________________
                                                        </span>
                                                      )}
                                                    </td>
                                                  </tr>
                                                </tbody>
                                              </Table>
                                            )}
                                          {partObj.content &&
                                            partObj.content.trim() && (
                                              <AgreementBodyHtml
                                                content={partObj.content}
                                              />
                                            )}
                                        </React.Fragment>
                                      ))}
                                    </div>
                                  );
                                }
                                return (
                                  <AgreementBodyHtml
                                    content={replaceVariablesWithUnderscores(
                                      section.editor.value,
                                    )}
                                    className="mt-4 sgha-doc-html"
                                  />
                                );
                              })()}
                            {!section.editor && (
                              <p className="mt-4 text-muted">
                                No content available for this section.
                              </p>
                            )}
                            <ProposeCustomClause
                              airportId={resolvedAirportId}
                              part={CLAUSE_PARTS.annexB}
                              anchorSectionKey={String(
                                section.headingNo || section.id || activeIndex + 1,
                              )}
                              onChange={onSectionCursorChange}
                            />
                          </div>
                        ),
                    )}
                  </div>
                </AgreementSectionPager>
              ) : (
                <div className="p-4 text-center text-muted">
                  <p className="mb-0">
                    No template content available for the selected template
                    (Year {agreementYear}
                    {templateName ? ` – ${templateName}` : ""}).
                  </p>
                  <p className="small mt-2 mb-0">
                    Annex B data is loaded only from the template you selected
                    on the previous step.
                  </p>
                </div>
              )}

              {items.length === 0 && (
                <div className="d-flex justify-content-end gap-3 mt-4">
                  <Button
                    label={
                      isSubmitting
                        ? multiMode
                          ? "Saving..."
                          : "Submitting..."
                        : multiMode
                          ? "Finish this airport"
                          : "Submit"
                    }
                    icon={
                      isSubmitting
                        ? "pi pi-spin pi-spinner"
                        : multiMode
                          ? "pi pi-check"
                          : "pi pi-send"
                    }
                    iconPos="right"
                    onClick={handleNext}
                    className="py-2"
                    severity="warning"
                    disabled={isSubmitting}
                  />
                </div>
              )}
            </>
      </div>
      <CustomToast ref={toastRef} />
    </>
  );
};

export default Sgha_annexB;
