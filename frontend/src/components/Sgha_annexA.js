import DOMPurify from "dompurify";
import { Accordion, AccordionTab } from "primereact/accordion";
import { Button } from "primereact/button";
import { Checkbox } from "primereact/checkbox";
import { Steps } from "primereact/steps";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Card, Table } from "react-bootstrap";
import api from "../api/axios";
import { stringLooksLikeHtml } from "../utils/agreementDocFormat";
import { walkAgreementListTree } from "../utils/nestedListHtml";
import {
  annexAClauseKey,
  buildAnnexASubmissionSelections,
  resolveAnnexAItemFlags,
} from "../utils/annexASelection";
import { diffKeys, selectionKeySet } from "../utils/sghaWorkflow";
import AgreementBodyHtml from "./AgreementBodyHtml";
import SghaChangeBadge, { CustomClauseNavBadge, SghaChangeLegend, sghaChangeStyle, useSectionCustomClauses } from "./SghaChangeBadge";
import AgreementSectionPager from "./AgreementSectionPager";
import ProposeCustomClause from "./ProposeCustomClause";
import { useAppMessageDialog } from "../hooks/useAppMessageDialog";
import useAgreementSectionPager from "../hooks/useAgreementSectionPager";
import { Dialog } from "primereact/dialog";
import { MultiSelect } from "primereact/multiselect";
import {
  activateAnnexAAirportState,
  airportChipLabel,
  copyAnnexAStateBetweenAirports,
  persistAnnexAAirportState,
  readAnnexAStates,
  sliceAnnexAAirportState,
} from "../utils/clientWorkspace";
import { SECTION_DOC_KEYS } from "../utils/agreementSectionProgress";
import { CLAUSE_PARTS } from "../utils/customClauses";

/** Rich text from template editor: keep block/line structure when rendering client-side */
const AGREEMENT_DOC_PURIFY = {
  ALLOWED_TAGS: [
    "p",
    "br",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "ul",
    "ol",
    "li",
    "strong",
    "em",
    "b",
    "i",
    "u",
    "div",
    "span",
    "sub",
    "sup",
    "blockquote",
    "a",
    "table",
    "thead",
    "tbody",
    "tfoot",
    "tr",
    "th",
    "td",
  ],
  ALLOWED_ATTR: ["href", "target", "rel", "class", "colspan", "rowspan"],
};

const sanitizeAgreementDocHtml = (html) =>
  DOMPurify.sanitize(html == null ? "" : String(html), AGREEMENT_DOC_PURIFY);

/** Single clause line: HTML from template vs plain text (preserve newlines, markdown tables) */
const AnnexRichLine = ({ value }) => {
  if (value == null || value === "") return null;
  const s = typeof value === "string" ? value : String(value);
  if (stringLooksLikeHtml(s)) {
    return (
      <div
        className="sgha-doc-html d-inline-block align-top"
        dangerouslySetInnerHTML={{ __html: sanitizeAgreementDocHtml(s) }}
      />
    );
  }
  return (
    <AgreementBodyHtml
      content={s}
      className="sgha-doc-html d-inline-block align-top"
    />
  );
};

const Sgha_annexA = ({
  templateYear = 2025,
  templateName = null,
  airportId = null,
  onSectionCursorChange = null,
  airports = [],
  formData = null,
  reviewBaseline = null,
  reviewAudience = "client",
  lockServiceTypes = false,
  hideIntro = false,
  nextDocLabel = null,
  onNextDoc = null,
  footerNote = null,
}) => {
  const { showDialog, messageDialog } = useAppMessageDialog();
  const [visibleRight, setVisibleRight] = useState(false);
  const [copyDialogVisible, setCopyDialogVisible] = useState(false);
  const [copyMode, setCopyMode] = useState("to"); // to | from
  const [copyTargets, setCopyTargets] = useState([]);
  const [copySourceId, setCopySourceId] = useState(null);
  const [copiedBanner, setCopiedBanner] = useState(null);
  // State for cards
  const [currentCardIndex, setCurrentCardIndex] = useState(0);

  // State for vertical stepper
  const [activeIndex, setActiveIndex] = useState(0);

  // State for template data
  const [templateData, setTemplateData] = useState(null);
  const [loadingTemplate, setLoadingTemplate] = useState(true);
  const [section1Content, setSection1Content] = useState(null);

  // State for table row data
  const [tableRowData, setTableRowData] = useState(null);
  const [loadingTableRow, setLoadingTableRow] = useState(false);

  // Version key to force reset of old localStorage data
  // Increment this when changing the default state structure
  // Version 3: Fixed section keys to use actual subsection numbers instead of array indices
  // Version 4: Fixed item ID format to be section-specific (sectionKey:item-N) to prevent ID collisions
  // Item ID now includes field index (sectionKey:f{fieldIndex}:item-N) with legacy key fallback for migration
  const ANNEX_A_STATE_VERSION = 4;

  // Check and clear old localStorage data BEFORE component renders
  // This runs once during module initialization
  (() => {
    try {
      const savedVersion = localStorage.getItem("sgha_annex_a_version");
      // No version yet means a fresh browser, not old data: the states there were
      // just written by the current code (e.g. a loaded SGHA) and must be kept.
      if (!savedVersion) {
        localStorage.setItem("sgha_annex_a_version", String(ANNEX_A_STATE_VERSION));
      } else if (parseInt(savedVersion) < ANNEX_A_STATE_VERSION) {
        console.log(
          "[Annex A] Clearing old localStorage data (version upgrade from",
          savedVersion,
          "to",
          ANNEX_A_STATE_VERSION,
          ")",
        );
        localStorage.removeItem("sgha_annex_a_states");
        localStorage.setItem(
          "sgha_annex_a_version",
          String(ANNEX_A_STATE_VERSION),
        );
      }
    } catch (e) {
      console.error("[Annex A] Error checking version:", e);
    }
  })();

  const getDefaultServiceTypes = (resolvedId) => {
    const ing = String(formData?.[resolvedId]?.ingredient || "").toLowerCase();
    return {
      comp: ing === "comp",
      ramp: ing === "ramp",
      cargo: false,
    };
  };

  // Default state structure - autofills Ramp/COMP from Agreement details when present
  const getDefaultState = (resolvedId = airportId) => ({
    serviceTypes: getDefaultServiceTypes(resolvedId),
    // No section items by default - they are added when user checks them
  });

  // Initialize from per-airport Annex A state (falls back to legacy flat blob).
  const [checkboxStates, setCheckboxStates] = useState(() => {
    let resolvedAirportId = airportId;
    try {
      if (resolvedAirportId == null) {
        try {
          const draftRaw = sessionStorage.getItem("sgha_client_draft");
          const draft = draftRaw ? JSON.parse(draftRaw) : null;
          resolvedAirportId =
            draft?.activeAirportId ?? draft?.selectedCities?.[0]?.airport_id ?? null;
        } catch (e) {
          resolvedAirportId = null;
        }
      }
      const sliced = sliceAnnexAAirportState(readAnnexAStates(), resolvedAirportId);
      const fallbackTypes = getDefaultServiceTypes(resolvedAirportId);
      if (sliced && Object.keys(sliced).length) {
        const st = sliced.serviceTypes || {};
        const serviceTypes =
          st.ramp || st.comp
            ? { comp: !!st.comp, ramp: !!st.ramp, cargo: false }
            : fallbackTypes;
        return { ...sliced, serviceTypes };
      }
    } catch (error) {
      console.error("[Annex A] Error initializing from localStorage:", error);
    }
    return getDefaultState(resolvedAirportId);
  });

  // Client review: IndoThai's selections, and what the client changed from them.
  const baselineKeys = useMemo(
    () => (reviewBaseline ? selectionKeySet(reviewBaseline) : null),
    [reviewBaseline],
  );
  const reviewDiff = useMemo(() => {
    if (!baselineKeys || !Array.isArray(templateData)) return null;
    return diffKeys(
      baselineKeys,
      selectionKeySet(buildAnnexASubmissionSelections(templateData, checkboxStates)),
    );
  }, [baselineKeys, templateData, checkboxStates]);

  // Checkbox change handlers - For 1.1, 1.2, 1.3, and 1.4 sections
  const handleServiceTypeChange = (serviceType, checked) => {
    setCheckboxStates((prev) => {
      const newServiceTypes = {
        ...prev.serviceTypes,
        [serviceType]: checked,
      };

      // Ramp and COMP are mutually exclusive
      if (serviceType === "ramp" && checked) {
        // If Ramp is checked, uncheck COMP
        newServiceTypes.comp = false;
      } else if (serviceType === "comp" && checked) {
        // If COMP is checked, uncheck Ramp
        newServiceTypes.ramp = false;
      }

      // Cargo is independent - no special handling needed
      // But ensure at least one of Ramp or COMP is always selected
      if (serviceType === "ramp" && !checked && !newServiceTypes.comp) {
        // If unchecking Ramp and COMP is not checked, keep Ramp checked
        newServiceTypes.ramp = true;
      } else if (serviceType === "comp" && !checked && !newServiceTypes.ramp) {
        // If unchecking COMP and Ramp is not checked, keep COMP checked
        newServiceTypes.comp = true;
      }

      const next = {
        ...prev,
        serviceTypes: newServiceTypes,
      };
      setTimeout(() => {
        if (saveCheckboxStatesRef.current) {
          saveCheckboxStatesRef.current(next);
        }
      }, 0);
      return next;
    });
  };

  // Note: saveCheckboxStates will be defined later, but we'll use it via ref
  const saveCheckboxStatesRef = useRef(null);

  // Helper function to recursively update all sub-items (for checked property)
  const updateSubItemsRecursively = (subItems, checked, clauseId = null) => {
    if (!subItems || typeof subItems !== "object") {
      return {};
    }

    const updatedSubItems = {};
    Object.keys(subItems).forEach((subItemId) => {
      const subItem = subItems[subItemId];
      // Ensure we preserve the structure
      const updatedSubItem = {
        ...subItem,
        checked: checked,
      };

      // Recursively update nested sub-items if they exist
      if (subItem.subItems && typeof subItem.subItems === "object") {
        updatedSubItem.subItems = updateSubItemsRecursively(
          subItem.subItems,
          checked,
          subItemId,
        );
      }

      updatedSubItems[subItemId] = updatedSubItem;
    });
    return updatedSubItems;
  };

  // Helper function to recursively update all sub-items (for ramp/comp/cargo properties)
  const updateSubItemsRecursivelyServiceType = (
    subItems,
    serviceType,
    checked,
  ) => {
    if (!subItems || typeof subItems !== "object") {
      return {};
    }

    const updatedSubItems = {};
    Object.keys(subItems).forEach((subItemId) => {
      const subItem = subItems[subItemId];
      updatedSubItems[subItemId] = {
        ...subItem,
        [serviceType]: checked,
        // Preserve other service types
        ramp: serviceType === "ramp" ? checked : subItem.ramp === true,
        comp: serviceType === "comp" ? checked : subItem.comp === true,
        cargo: serviceType === "cargo" ? checked : subItem.cargo === true,
        // Recursively update nested sub-items if they exist
        subItems: subItem.subItems
          ? updateSubItemsRecursivelyServiceType(
              subItem.subItems,
              serviceType,
              checked,
            )
          : undefined,
      };
    });
    return updatedSubItems;
  };

  // Helper function to recursively update child items stored separately in state (for parsed HTML items)
  const updateChildItemsInState = (
    state,
    sectionKey,
    childItemsArray,
    serviceType,
    checked,
  ) => {
    if (
      !childItemsArray ||
      !Array.isArray(childItemsArray) ||
      childItemsArray.length === 0
    ) {
      return state;
    }

    const updated = { ...state };
    if (!updated[sectionKey]) {
      updated[sectionKey] = {};
    } else {
      updated[sectionKey] = { ...updated[sectionKey] };
    }

    childItemsArray.forEach((childItem) => {
      if (childItem && childItem.id) {
        const childState = updated[sectionKey][childItem.id] || {
          ramp: childItem.ramp === true,
          comp: childItem.comp === true,
          cargo: childItem.cargo === true,
          subItems: {},
        };

        updated[sectionKey][childItem.id] = {
          ...childState,
          [serviceType]: checked,
          // Preserve other service types
          ramp: serviceType === "ramp" ? checked : childState.ramp === true,
          comp: serviceType === "comp" ? checked : childState.comp === true,
          cargo: serviceType === "cargo" ? checked : childState.cargo === true,
          // Recursively update nested sub-items
          subItems: childState.subItems
            ? updateSubItemsRecursivelyServiceType(
                childState.subItems,
                serviceType,
                checked,
              )
            : {},
        };

        // Recursively update child items of this child
        if (
          childItem.subItems &&
          Array.isArray(childItem.subItems) &&
          childItem.subItems.length > 0
        ) {
          Object.assign(
            updated,
            updateChildItemsInState(
              updated,
              sectionKey,
              childItem.subItems,
              serviceType,
              checked,
            ),
          );
        }
      }
    });

    return updated;
  };

  const handleCheckboxChange = (
    section,
    clauseId,
    checked,
    subItemsArray = null,
  ) => {
    setCheckboxStates((prev) => {
      const currentItem = prev[section]?.[clauseId] || {};
      let existingSubItems = currentItem.subItems || {};

      // If subItemsArray is provided and sub-items don't exist yet, initialize them
      if (
        subItemsArray &&
        Array.isArray(subItemsArray) &&
        subItemsArray.length > 0
      ) {
        if (Object.keys(existingSubItems).length === 0) {
          existingSubItems = subItemsArray.reduce((acc, subItem, idx) => {
            const subItemId = `${clauseId}.${String.fromCharCode(97 + idx)}`;
            acc[subItemId] = { checked: false };
            return acc;
          }, {});
        }
      }

      const newState = {
        ...prev,
        [section]: {
          ...(prev[section] || {}),
          [clauseId]: {
            ...currentItem,
            checked: checked,
            // Automatically update all sub-items to match parent's checked state
            subItems: updateSubItemsRecursively(
              existingSubItems,
              checked,
              clauseId,
            ),
          },
        },
      };

      // Save immediately
      setTimeout(() => {
        if (saveCheckboxStatesRef.current) {
          saveCheckboxStatesRef.current(newState);
        }
      }, 0);

      return newState;
    });
  };

  const handleSubItemChange = (section, parentClause, subItemId, checked) => {
    setCheckboxStates((prev) => {
      const newState = {
        ...prev,
        [section]: {
          ...(prev[section] || {}),
          [parentClause]: {
            ...(prev[section]?.[parentClause] || {}),
            subItems: {
              ...(prev[section]?.[parentClause]?.subItems || {}),
              [subItemId]: { checked: checked },
            },
          },
        },
      };

      // Save immediately
      setTimeout(() => {
        if (saveCheckboxStatesRef.current) {
          saveCheckboxStatesRef.current(newState);
        }
      }, 0);

      return newState;
    });
  };

  // Use ref to track if component has mounted and loaded initial state
  const isInitialMount = useRef(true);
  const hasLoadedInitialState = useRef(false);
  const checkboxStatesRef = useRef(checkboxStates);
  const isSavingRef = useRef(false); // Prevent infinite loop

  // Keep ref in sync with state
  useEffect(() => {
    checkboxStatesRef.current = checkboxStates;
  }, [checkboxStates]);

  // Save checkbox states to localStorage (scoped per airport when airportId is set)
  const saveCheckboxStates = useCallback((statesToSave = null) => {
    // Never skip a write: a skipped save loses the user's latest tick.
    isSavingRef.current = true;
    try {
      const states = statesToSave || checkboxStatesRef.current;
      if (airportId != null) {
        persistAnnexAAirportState(airportId, states);
      } else {
        localStorage.setItem("sgha_annex_a_states", JSON.stringify(states));
        window.dispatchEvent(new CustomEvent("annexAStatesUpdated"));
      }
      console.log("[Annex A] Checkbox states saved:", states);
    } finally {
      // Reset flag after a short delay to allow state updates to complete
      setTimeout(() => {
        isSavingRef.current = false;
      }, 100);
    }
  }, [airportId]);

  // Store save function in ref so it can be accessed by handlers defined earlier
  saveCheckboxStatesRef.current = saveCheckboxStates;

  // Load checkbox states from localStorage
  const loadCheckboxStates = useCallback(() => {
    try {
      if (airportId != null) {
        const sliced = activateAnnexAAirportState(airportId);
        const st = sliced.serviceTypes || {};
        const serviceTypes =
          st.ramp || st.comp
            ? { comp: !!st.comp, ramp: !!st.ramp, cargo: false }
            : getDefaultServiceTypes(airportId);
        const loadedState = {
          ...getDefaultState(airportId),
          ...sliced,
          serviceTypes,
        };
        setCheckboxStates(loadedState);
        hasLoadedInitialState.current = true;
        return;
      }
      const savedStates = localStorage.getItem("sgha_annex_a_states");
      if (savedStates) {
        const parsed = JSON.parse(savedStates);
        if (!parsed.serviceTypes) {
          parsed.serviceTypes = {
            comp: false,
            ramp: false,
            cargo: false,
          };
        }
        const loadedState = {
          serviceTypes: parsed.serviceTypes,
          ...parsed,
        };
        setCheckboxStates(loadedState);
        hasLoadedInitialState.current = true;
      } else {
        setCheckboxStates(getDefaultState());
        hasLoadedInitialState.current = true;
      }
    } catch (error) {
      console.error("[Annex A] Error loading checkbox states:", error);
      setCheckboxStates(getDefaultState());
      hasLoadedInitialState.current = true;
    }
  }, [airportId]);

  // Load states on mount and whenever the active airport changes
  useEffect(() => {
    loadCheckboxStates();
    isInitialMount.current = false;
    setCopiedBanner(null);

    // Only listen for storage events (cross-tab updates)
    // Don't listen to annexAStatesUpdated event - it causes infinite loops
    // Annex B will listen to that event, but Annex A should only respond to actual storage changes
    const handleStorageChange = (e) => {
      if (e.key === "sgha_annex_a_states" && !isSavingRef.current) {
        console.log(
          "[Annex A] Storage changed (cross-tab), reloading states...",
        );
        loadCheckboxStates();
      }
    };

    window.addEventListener("storage", handleStorageChange);

    return () => {
      window.removeEventListener("storage", handleStorageChange);
    };
  }, [loadCheckboxStates]);

  // Auto-save checkbox states whenever they change (with debounce to avoid too many saves)
  useEffect(() => {
    // Skip saving on initial mount or before initial state is loaded
    if (isInitialMount.current || !hasLoadedInitialState.current) {
      return;
    }

    const timeoutId = setTimeout(() => saveCheckboxStates(), 100);

    return () => clearTimeout(timeoutId);
  }, [checkboxStates, saveCheckboxStates]);

  // Fetch template data for selected year Annex A
  useEffect(() => {
    const fetchTemplateData = async () => {
      try {
        setLoadingTemplate(true);
        const url = `/sgha_template_content/get/${templateYear}/Annex A/Section Template`;
        const params =
          templateName != null && String(templateName).trim() !== ""
            ? { template_name: String(templateName).trim() }
            : {};
        console.log("[Annex A] fetch:", url, "params:", params);
        const response = await api.get(url, { params });
        console.log(
          "[Annex A] response:",
          response.status,
          "| has content:",
          !!response.data?.data?.content,
        );

        if (response.data?.data?.content) {
          const content = response.data.data.content;
          const parsedContent =
            typeof content === "string" ? JSON.parse(content) : content;
          setTemplateData(parsedContent);

          // Use the full content for parsing - don't filter it here
          // The parseTemplateContent function will handle extracting Section 1
          if (Array.isArray(parsedContent)) {
            setSection1Content(parsedContent);
          } else if (parsedContent && typeof parsedContent === "object") {
            // If it's an object, check if it has a section1 property or use the whole object
            setSection1Content(parsedContent.section1 || parsedContent);
          } else {
            setSection1Content(parsedContent);
          }
        }
      } catch (error) {
        console.error("Error fetching template data:", error);
        // If no template exists, we'll fall back to static content
        setSection1Content(null);
      } finally {
        setLoadingTemplate(false);
      }
    };

    fetchTemplateData();
  }, [templateYear, templateName]);

  // Fetch table row data with row_id 2 for Section 1
  useEffect(() => {
    const fetchTableRow = async () => {
      try {
        setLoadingTableRow(true);
        const response = await api.get(
          `/annxroutes/table-row/2/Section Template`,
        );

        if (response.data?.data) {
          setTableRowData(response.data.data);
        }
      } catch (error) {
        if (error?.response?.status !== 404) {
          console.error("Error fetching table row data:", error);
        }
        setTableRowData(null);
      } finally {
        setLoadingTableRow(false);
      }
    };

    fetchTableRow();
  }, []);

  // Helper function to get default title for a section
  const getDefaultTitle = (sectionKey) => {
    const defaults = {
      1.1: "Representation",
      1.2: "Administrative Functions",
      1.3: "Supervision and/or Coordination",
      1.4: "Station Management",
    };
    return defaults[sectionKey] || "";
  };

  // Helper function to parse template content into structured sections
  const parseTemplateContent = (content) => {
    if (!content) return null;

    // If content is an array of fields
    if (Array.isArray(content)) {
      const sections = {}; // Dynamic sections object - only create sections that exist

      let currentSection = null;
      let inSection1 = false; // Track if we're in Section 1 (heading "1")

      content.forEach((field, index) => {
        // First, check if this is the main heading "1" (Section 1)
        if (
          field.type === "heading_no" &&
          (field.value === "1" || field.value === 1)
        ) {
          // Check if next field is heading type with "MANAGEMENT AND ADMINISTRATIVE FUNCTIONS"
          if (
            index + 1 < content.length &&
            content[index + 1].type === "heading"
          ) {
            inSection1 = true;
            // Skip these fields as they're just section markers
            return;
          }
        }

        // Check if this is a subheading field (1.1, 1.2, 1.3, 1.4) - these are the stepper items
        if (field.type === "subheading" && inSection1) {
          // Find the heading_no that precedes this subheading
          let headingNo = null;
          for (let i = index - 1; i >= 0; i--) {
            if (content[i].type === "heading_no") {
              headingNo = String(content[i].value);
              break;
            }
          }

          // Only create section if it matches a valid subsection number (1.1, 1.2, 1.3, 1.4)
          if (
            headingNo &&
            (headingNo === "1.1" ||
              headingNo === "1.2" ||
              headingNo === "1.3" ||
              headingNo === "1.4")
          ) {
            currentSection = headingNo;
            // Initialize section if it doesn't exist
            if (!sections[headingNo]) {
              sections[headingNo] = {
                title: field.value || getDefaultTitle(headingNo),
                fields: [],
              };
            } else {
              sections[headingNo].title =
                field.value || sections[headingNo].title;
            }
          }
          // Don't add the subheading field itself to fields array
          return;
        }

        // If we're in a section, add content fields (editor, text, etc.)
        if (currentSection && inSection1) {
          // Skip heading_no fields that are section markers (1, 1.1, 1.2, 1.3, 1.4)
          if (field.type === "heading_no") {
            const headingStr = String(field.value);
            if (
              headingStr === "1" ||
              headingStr === "1.1" ||
              headingStr === "1.2" ||
              headingStr === "1.3" ||
              headingStr === "1.4"
            ) {
              return; // Skip section marker heading_no fields
            }
          }

          // Add ALL content fields to the section - especially editor fields
          // This includes editor, text, and any other content fields
          if (
            field.type === "editor" ||
            field.type === "text" ||
            (field.type === "heading_no" &&
              field.value &&
              String(field.value).startsWith(`${currentSection}.`))
          ) {
            // Ensure section exists before pushing
            if (!sections[currentSection]) {
              sections[currentSection] = {
                title: getDefaultTitle(currentSection),
                fields: [],
              };
            }
            sections[currentSection].fields.push(field);
          }
        }
      });

      return sections;
    }

    // If content is an object with section keys
    if (content && typeof content === "object" && !Array.isArray(content)) {
      // Only return sections that actually exist in the content
      const sections = {};
      const sectionKeys = ["1.1", "1.2", "1.3", "1.4"];
      sectionKeys.forEach((key) => {
        if (content[key]) {
          sections[key] = {
            title: content[key]?.title || getDefaultTitle(key),
            fields: content[key]?.fields || content[key] || [],
          };
        }
      });
      return Object.keys(sections).length > 0 ? sections : null;
    }

    return content;
  };

  // Parse section1Content into structured sections
  const parsedSections = section1Content
    ? parseTemplateContent(section1Content)
    : null;

  // Main Section 1 title from template (e.g. "MANAGEMENT AND ADMINISTRATIVE FUNCTIONS") for accordion header
  const section1MainTitle = useMemo(() => {
    if (!section1Content || !Array.isArray(section1Content)) return null;
    for (let i = 0; i < section1Content.length - 1; i++) {
      const field = section1Content[i];
      if (
        field.type === "heading_no" &&
        (field.value === "1" || field.value === 1)
      ) {
        const next = section1Content[i + 1];
        if (next && next.type === "heading" && next.value) {
          return String(next.value).trim();
        }
        break;
      }
    }
    return null;
  }, [section1Content]);

  // Parse all sections (1-8) from templateData
  const allParsedSections = useMemo(() => {
    if (!templateData || !Array.isArray(templateData)) {
      return [];
    }

    const sections = [];
    let currentSection = null;
    let currentSubsection = null;
    let processedIndices = new Set();

    templateData.forEach((item, index) => {
      if (
        !item ||
        typeof item !== "object" ||
        !item.type ||
        processedIndices.has(index)
      ) {
        return;
      }

      // Handle heading_no + heading pairs (main sections 1, 2, 3, …)
      if (item.type === "heading_no") {
        const nextItem = templateData[index + 1];
        if (nextItem && nextItem.type === "heading") {
          const sectionNum = String(item.value);
          // Whole numbers only (not 1.1 / 2.1 subsections)
          if (!sectionNum.includes(".") && /^\d+$/.test(sectionNum)) {
            currentSection = {
              sectionNo: sectionNum,
              heading: nextItem.value,
              subsections: [],
              id: item.id || nextItem.id,
            };
            sections.push(currentSection);
            currentSubsection = null;
            processedIndices.add(index);
            processedIndices.add(index + 1);
          }
          return;
        }
      }

      // Handle subheading_no + subheading pairs (subsections like 1.1, 1.2, etc.)
      if (item.type === "subheading_no" && currentSection) {
        const nextItem = templateData[index + 1];
        if (nextItem && nextItem.type === "subheading") {
          currentSubsection = {
            subheadingNo: item.value,
            subheading: nextItem.value,
            editor: null,
            id: item.id || nextItem.id,
          };
          currentSection.subsections.push(currentSubsection);
          processedIndices.add(index);
          processedIndices.add(index + 1);
          return;
        }
      }

      // Also handle heading_no with decimal values (like 2.1) + subheading pairs
      if (item.type === "heading_no" && currentSection) {
        const sectionNum = String(item.value);
        // Check if this is a subsection number (contains a decimal point)
        if (sectionNum.includes(".")) {
          const nextItem = templateData[index + 1];
          if (nextItem && nextItem.type === "subheading") {
            currentSubsection = {
              subheadingNo: item.value,
              subheading: nextItem.value,
              editor: null,
              id: item.id || nextItem.id,
            };
            currentSection.subsections.push(currentSubsection);
            processedIndices.add(index);
            processedIndices.add(index + 1);
            return;
          }
        }
      }

      // Handle editor content - attach to current subsection
      if (item.type === "editor" && currentSection) {
        if (currentSubsection) {
          currentSubsection.editor = {
            value: item.value,
            checkboxConfig: item.checkboxConfig || {},
            commentConfig: item.commentConfig || {},
          };
        } else if (currentSection.subsections.length > 0) {
          // Attach to last subsection if no current subsection
          const lastSubsection =
            currentSection.subsections[currentSection.subsections.length - 1];
          if (lastSubsection) {
            lastSubsection.editor = {
              value: item.value,
              checkboxConfig: item.checkboxConfig || {},
              commentConfig: item.commentConfig || {},
            };
          }
        }
        processedIndices.add(index);
      }
    });

    // Debug: Log parsed sections
    console.log("All parsed sections:", sections);
    console.log(
      `Found ${sections.length} sections:`,
      sections.map(
        (s) =>
          `Section ${s.sectionNo}: ${s.heading} (${s.subsections.length} subsections)`,
      ),
    );

    return sections;
  }, [templateData]);

  // Debug: Log when templateData changes
  useEffect(() => {
    console.log("Template data updated:", templateData);
    console.log("Number of items in templateData:", templateData?.length);
  }, [templateData]);

  // State to track active index for each section
  const [sectionActiveIndices, setSectionActiveIndices] = useState({});

  // Helper function to get/set active index for a specific section
  const getSectionActiveIndex = (sectionNo) =>
    sectionActiveIndices[sectionNo] || 0;
  const setSectionActiveIndex = (sectionNo, index) => {
    setSectionActiveIndices((prev) => ({ ...prev, [sectionNo]: index }));
  };

  // Helper function to render a dynamic section from parsed data
  const renderDynamicSection = (section) => {
    if (!section || !section.subsections || section.subsections.length === 0) {
      return null;
    }

    const sectionActiveIdx = getSectionActiveIndex(section.sectionNo);

    // Create steps model from subsections
    const sectionSteps = section.subsections.map((sub, idx) => ({
      id: sub.id || `step-${section.sectionNo}-${idx}`,
      label:
        sub.subheadingNo && sub.subheadingNo.trim() !== ""
          ? `${sub.subheadingNo} ${sub.subheading}`
          : sub.subheading || `Subsection ${idx + 1}`,
    }));

    // Determine section status (checkmark or X)
    const hasContent = section.subsections.some(
      (sub) =>
        sub.editor &&
        sub.editor.value &&
        sub.editor.value.trim() !== "" &&
        sub.editor.value !== "<p><br></p>",
    );
    const statusIcon = hasContent ? "pi-check" : "pi-times";

    const handleSectionPrev = () => {
      if (sectionActiveIdx > 0) {
        setSectionActiveIndex(section.sectionNo, sectionActiveIdx - 1);
        setTimeout(() => window.scrollTo({ top: 0, behavior: "smooth" }), 10);
      }
    };

    const handleSectionNext = () => {
      if (sectionActiveIdx < sectionSteps.length - 1) {
        setSectionActiveIndex(section.sectionNo, sectionActiveIdx + 1);
        setTimeout(() => window.scrollTo({ top: 0, behavior: "smooth" }), 10);
      }
    };

    return (
      <AccordionTab
        key={`section-${section.sectionNo}`}
        header={
          <div className="d-flex justify-content-between align-items-center">
            <span>
              SECTION {section.sectionNo}. {section.heading}
            </span>
            <span>
              <i className={`pi ${statusIcon}`}></i>
            </span>
          </div>
        }
      >
        <Card className="h-auto border-0 shadow-0">
          <Card.Body>
            <div className="vertical-stepper-container">
              <Steps
                model={sectionSteps}
                activeIndex={sectionActiveIdx}
                onSelect={(e) =>
                  setSectionActiveIndex(section.sectionNo, e.index)
                }
                readOnly={false}
                orientation="vertical"
              />
            </div>
            <div
              className="vertical-stepper-content"
              style={{ flex: 1, marginLeft: "20px" }}
            >
              {section.subsections.map(
                (subsection, subIdx) =>
                  sectionActiveIdx === subIdx && (
                    <div
                      key={subsection.id || `sub-${subIdx}`}
                      className="step-content-box mt-0"
                    >
                      {subsection.subheadingNo &&
                      subsection.subheadingNo.trim() !== "" ? (
                        <h6>
                          <span className="num">{subsection.subheadingNo}</span>{" "}
                          {subsection.subheading}
                        </h6>
                      ) : (
                        <h6>
                          {subsection.subheading || `Subsection ${subIdx + 1}`}
                        </h6>
                      )}
                      {subsection.editor && subsection.editor.value && (
                        <div className="editor-content mt-3">
                          {parseEditorContent(
                            subsection.editor.value,
                            subsection.subheadingNo ||
                              `${section.sectionNo}.${subIdx + 1}`,
                            0,
                            subsection.editor.checkboxConfig || {},
                          )}
                        </div>
                      )}
                    </div>
                  ),
              )}
            </div>
          </Card.Body>
          <Card.Footer className="d-flex justify-content-end bg-white border-0 shadow-0">
            <div>
              <Button
                icon="pi pi-chevron-left"
                tooltip="Prv"
                severity="warning"
                className="py-1 me-2"
                iconPos="left"
                onClick={handleSectionPrev}
                disabled={sectionActiveIdx === 0}
              />
              <Button
                icon="pi pi-chevron-right"
                severity="warning"
                tooltip="Next"
                className="py-1"
                iconPos="right"
                onClick={handleSectionNext}
                disabled={sectionActiveIdx === sectionSteps.length - 1}
              />
            </div>
          </Card.Footer>
        </Card>
      </AccordionTab>
    );
  };

  // Debug: Log parsed sections to see what we're getting
  useEffect(() => {
    console.log("=== Section 1 Content Debug ===");
    console.log("section1Content:", section1Content);
    if (parsedSections) {
      console.log("Parsed sections keys:", Object.keys(parsedSections));
      console.log("Parsed sections:", parsedSections);
      if (parsedSections["1.1"]) {
        console.log("Section 1.1 fields:", parsedSections["1.1"].fields);
        parsedSections["1.1"].fields?.forEach((field, idx) => {
          console.log(
            `Field ${idx}:`,
            field.type,
            field.value ? "has value" : "no value",
          );
        });
      }
    } else {
      console.log("No parsed sections found");
    }
  }, [parsedSections, section1Content]);

  // Helper function to render a clause/item from template data
  const renderClause = (field, sectionKey, clauseIndex, allFields = []) => {
    // Handle editor type fields - these contain the clauses with checkboxValue
    if (
      field.type === "editor" &&
      field.checkboxValue &&
      Array.isArray(field.checkboxValue) &&
      field.checkboxValue.length > 0
    ) {
      // Render all clauses from checkboxValue array
      return field.checkboxValue.map((item, itemIndex) => {
        const clauseId =
          item.number ||
          item.code ||
          `${sectionKey}.${clauseIndex}.${itemIndex + 1}`;
        const clauseText =
          typeof item === "string"
            ? item
            : item.label || item.value || item.text || "";
        const hasSubItems =
          item.subItems &&
          Array.isArray(item.subItems) &&
          item.subItems.length > 0;

        // Initialize checkbox state
        const currentState = checkboxStates[sectionKey]?.[clauseId] || {
          checked: false,
          subItems: hasSubItems
            ? item.subItems.reduce((acc, subItem, idx) => {
                const subItemId = `${clauseId}.${String.fromCharCode(97 + idx)}`;
                acc[subItemId] = { checked: false };
                return acc;
              }, {})
            : {},
        };

        if (hasSubItems) {
          return (
            <li
              key={clauseId}
              className="clause d-flex align-items-start gap-2"
            >
              <Checkbox
                inputId={`clause-${clauseId}`}
                checked={currentState.checked}
                onChange={(e) =>
                  handleCheckboxChange(
                    sectionKey,
                    clauseId,
                    e.checked,
                    item.subItems,
                  )
                }
              />
              <div>
                <span className="num">{clauseId}</span>
                <ol className="sub alpha">
                  {item.subItems.map((subItem, subIdx) => {
                    const subItemId = `${clauseId}.${String.fromCharCode(97 + subIdx)}`;
                    const subItemText =
                      typeof subItem === "string"
                        ? subItem
                        : subItem.label || subItem.value || subItem.text || "";
                    return (
                      <li
                        key={subItemId}
                        className="d-flex align-items-start gap-2"
                      >
                        <Checkbox
                          inputId={`clause-${subItemId}`}
                          checked={
                            currentState.subItems[subItemId]?.checked || false
                          }
                          onChange={(e) =>
                            handleSubItemChange(
                              sectionKey,
                              clauseId,
                              subItemId,
                              e.checked,
                            )
                          }
                        />
                        <span>
                          <span className="num">
                            {String.fromCharCode(97 + subIdx)})
                          </span>{" "}
                          <AnnexRichLine value={subItemText} />
                        </span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            </li>
          );
        } else {
          return (
            <li
              key={clauseId}
              className="clause d-flex align-items-center gap-2"
            >
              <Checkbox
                inputId={`clause-${clauseId}`}
                checked={currentState.checked}
                onChange={(e) =>
                  handleCheckboxChange(sectionKey, clauseId, e.checked, null)
                }
              />
              <span>
                <span className="num">{clauseId}</span>{" "}
                <AnnexRichLine value={clauseText} />
              </span>
            </li>
          );
        }
      });
    }

    // Extract clause ID from various possible field names
    const clauseId =
      (field.type === "heading_no" ? field.value : "") ||
      field.heading_no ||
      field.headingNo ||
      field.number ||
      field.code ||
      `${sectionKey}.${clauseIndex}`;

    // For heading_no fields, the text is usually in the next field
    let clauseText = "";
    if (field.type === "heading_no") {
      // Look for the next text field after this heading_no
      const currentIndex = allFields.indexOf(field);
      if (currentIndex >= 0 && currentIndex + 1 < allFields.length) {
        const nextField = allFields[currentIndex + 1];
        if (nextField.type === "text" || nextField.type === "subheading") {
          clauseText = nextField.value || nextField.label || "";
        }
      }
    } else {
      // Extract clause text from various possible field names
      clauseText =
        field.value ||
        field.label ||
        field.body ||
        field.text ||
        field.content ||
        "";
    }

    // Check for sub-items in various possible structures
    const hasSubItems =
      (field.checkboxValue &&
        Array.isArray(field.checkboxValue) &&
        field.checkboxValue.length > 0) ||
      (field.subItems &&
        Array.isArray(field.subItems) &&
        field.subItems.length > 0) ||
      (field.children &&
        Array.isArray(field.children) &&
        field.children.length > 0);

    const subItemsArray =
      field.checkboxValue || field.subItems || field.children || [];

    // Get current state or use default
    const currentState = checkboxStates[sectionKey]?.[clauseId] || {
      checked: false,
      subItems: hasSubItems
        ? subItemsArray.reduce((acc, item, idx) => {
            const subItemId = `${clauseId}.${String.fromCharCode(97 + idx)}`; // a, b, c, etc.
            acc[subItemId] = { checked: false };
            return acc;
          }, {})
        : {},
    };

    if (hasSubItems) {
      return (
        <li key={clauseId} className="clause d-flex align-items-start gap-2">
          <Checkbox
            inputId={`clause-${clauseId}`}
            checked={currentState.checked}
            onChange={(e) =>
              handleCheckboxChange(
                sectionKey,
                clauseId,
                e.checked,
                subItemsArray,
              )
            }
          />
          <div>
            <span className="num">{clauseId}</span>
            <ol className="sub alpha">
              {subItemsArray.map((subItem, subIdx) => {
                const subItemId = `${clauseId}.${String.fromCharCode(97 + subIdx)}`;
                const subItemText =
                  typeof subItem === "string"
                    ? subItem
                    : subItem.label ||
                      subItem.value ||
                      subItem.text ||
                      subItem.body ||
                      "";
                return (
                  <li
                    key={subItemId}
                    className="d-flex align-items-start gap-2"
                  >
                    <Checkbox
                      inputId={`clause-${subItemId}`}
                      checked={
                        currentState.subItems[subItemId]?.checked || false
                      }
                      onChange={(e) =>
                        handleSubItemChange(
                          sectionKey,
                          clauseId,
                          subItemId,
                          e.checked,
                        )
                      }
                    />
                    <span>
                      <span className="num">
                        {String.fromCharCode(97 + subIdx)})
                      </span>{" "}
                      <AnnexRichLine value={subItemText} />
                    </span>
                  </li>
                );
              })}
            </ol>
          </div>
        </li>
      );
    } else {
      return (
        <li key={clauseId} className="clause d-flex align-items-center gap-2">
          <Checkbox
            inputId={`clause-${clauseId}`}
            checked={currentState.checked}
            onChange={(e) =>
              handleCheckboxChange(sectionKey, clauseId, e.checked, null)
            }
          />
          <span>
            <span className="num">{clauseId}</span>{" "}
            <AnnexRichLine value={clauseText} />
          </span>
        </li>
      );
    }
  };

  // Helper function to parse HTML and convert list items to checkboxes
  const parseEditorContent = (
    htmlContent,
    sectionKey,
    fieldIndex,
    checkboxConfig = {},
  ) => {
    if (!htmlContent) return null;

    // Create a temporary DOM element to parse HTML
    const tempDiv = document.createElement("div");
    tempDiv.innerHTML = DOMPurify.sanitize(htmlContent);

    const mapTreeNode = (node) => {
      const shortItemId = node.shortId;
      const itemId = `${sectionKey}:f${fieldIndex}:${shortItemId}`;
      const currentState = resolveAnnexAItemFlags(
        checkboxStates,
        sectionKey,
        node,
        fieldIndex,
        checkboxConfig,
      );

      const htmlBody = node.htmlBodyRaw
        ? sanitizeAgreementDocHtml(node.htmlBodyRaw)
        : "";

      return {
        id: itemId,
        clauseKey: annexAClauseKey(sectionKey, node.index),
        index: node.displayIndex,
        groupHeading: node.groupHeading,
        text: node.text,
        htmlBody: htmlBody || null,
        ramp: currentState.ramp === true,
        comp: currentState.comp === true,
        cargo: currentState.cargo === true,
        subItems: node.subItems?.length
          ? node.subItems.map(mapTreeNode)
          : null,
        level: node.level,
      };
    };

    // Shared walker: top-level only, sibling nests under parent (no duplicate flat rows)
    const { tree, trailingHtml } = walkAgreementListTree(tempDiv, { cleanText: false });
    const allParsedItems = tree.map(mapTreeNode);

    if (allParsedItems.length === 0) {
      return <AgreementBodyHtml content={htmlContent} />;
    }

    // Get selected service types from top header
    const selectedServiceTypes = checkboxStates.serviceTypes || {
      comp: false,
      ramp: false,
      cargo: false,
    };

    // Render items with checkboxes
    const renderItems = (items, level = 0, parentId = null) => {
      if (!items || items.length === 0) {
        return null;
      }

      const listClass =
        level === 0 ? "clauses" : level === 1 ? "sub alpha" : "sub decimal";

      return (
        <ol key={`list-${level}-${parentId || "root"}`} className={listClass}>
          {items.map((item) => {
            // Get current checkbox state (try new key then legacy for migration)
            const legacyId = item.id.replace(/:f\d+:/, ":");
            const currentState = checkboxStates[sectionKey]?.[item.id] ||
              checkboxStates[sectionKey]?.[legacyId] || {
                ramp: item.ramp === true,
                comp: item.comp === true,
                cargo: item.cargo === true,
                subItems: {},
              };

            // Determine which checkboxes to show based on top header selection
            const showRamp = selectedServiceTypes.ramp;
            const showComp = selectedServiceTypes.comp;
            const showCargo = selectedServiceTypes.cargo;
            const onlyRamp = showRamp && !showComp && !showCargo;
            const onlyComp = showComp && !showRamp && !showCargo;
            const onlyCargo = showCargo && !showRamp && !showComp;
            // Legacy: when only one type selected, fall back to .checked if per-type state missing
            const rampChecked =
              currentState.ramp === true ||
              (onlyRamp && currentState.checked === true);
            const compChecked =
              currentState.comp === true ||
              (onlyComp && currentState.checked === true);
            const cargoChecked =
              currentState.cargo === true ||
              (onlyCargo && currentState.checked === true);

            // Count how many checkboxes will be shown
            // Cargo never stands alone with Ramp/COMP: "Ramp + Cargo" (or "COMP + Cargo")
            // is one item, so a single box covers both.
            const mergeCargo = showCargo && (showRamp || showComp);
            const mergedPrimary = showRamp ? "ramp" : "comp";
            const mergedChecked =
              (mergedPrimary === "ramp" ? rampChecked : compChecked) ||
              cargoChecked;
            const checkboxCount = mergeCargo
              ? 1
              : [showRamp, showComp, showCargo].filter(Boolean).length;

            const toggleMerged = (checked) => {
              setCheckboxStates((prev) => {
                const legacyId = item.id.replace(/:f\d+:/, ":");
                const currentItemState =
                  prev[sectionKey]?.[item.id] ||
                  prev[sectionKey]?.[legacyId] || {
                    ramp: item.ramp === true,
                    comp: item.comp === true,
                    cargo: item.cargo === true,
                  };
                let subItems = updateSubItemsRecursivelyServiceType(
                  currentItemState.subItems || {},
                  mergedPrimary,
                  checked,
                );
                subItems = updateSubItemsRecursivelyServiceType(
                  subItems,
                  "cargo",
                  checked,
                );
                let updated = {
                  ...prev,
                  [sectionKey]: {
                    ...(prev[sectionKey] || {}),
                    [item.id]: {
                      ...currentItemState,
                      ramp: currentItemState.ramp === true,
                      comp: currentItemState.comp === true,
                      [mergedPrimary]: checked,
                      cargo: checked,
                      subItems,
                    },
                  },
                };
                if (
                  item.subItems &&
                  Array.isArray(item.subItems) &&
                  item.subItems.length > 0
                ) {
                  updated = updateChildItemsInState(
                    updated,
                    sectionKey,
                    item.subItems,
                    mergedPrimary,
                    checked,
                  );
                  updated = updateChildItemsInState(
                    updated,
                    sectionKey,
                    item.subItems,
                    "cargo",
                    checked,
                  );
                }
                setTimeout(() => {
                  saveCheckboxStates(updated);
                }, 0);
                return updated;
              });
            };

            const toggleType = (type, checked) => {
              setCheckboxStates((prev) => {
                const legacyId = item.id.replace(/:f\d+:/, ":");
                const currentItemState =
                  prev[sectionKey]?.[item.id] ||
                  prev[sectionKey]?.[legacyId] || {
                    ramp: item.ramp === true,
                    comp: item.comp === true,
                    cargo: item.cargo === true,
                  };
                let updated = {
                  ...prev,
                  [sectionKey]: {
                    ...(prev[sectionKey] || {}),
                    [item.id]: {
                      ...currentItemState,
                      ramp: currentItemState.ramp === true,
                      comp: currentItemState.comp === true,
                      cargo: currentItemState.cargo === true,
                      [type]: checked,
                      // Sub-items follow the parent's tick
                      subItems: updateSubItemsRecursivelyServiceType(
                        currentItemState.subItems || {},
                        type,
                        checked,
                      ),
                    },
                  },
                };
                // Child items parsed from HTML are stored separately
                if (
                  item.subItems &&
                  Array.isArray(item.subItems) &&
                  item.subItems.length > 0
                ) {
                  updated = updateChildItemsInState(
                    updated,
                    sectionKey,
                    item.subItems,
                    type,
                    checked,
                  );
                }
                setTimeout(() => {
                  saveCheckboxStates(updated);
                }, 0);
                return updated;
              });
            };

            const selectedNow =
              (showRamp && rampChecked) ||
              (showComp && compChecked) ||
              (showCargo && cargoChecked);
            const inBaseline =
              !!baselineKeys && !!item.clauseKey && baselineKeys.has(item.clauseKey);
            const changeState = !baselineKeys
              ? null
              : selectedNow && !inBaseline
                ? "add"
                : !selectedNow && inBaseline
                  ? "rem"
                  : null;
            const undoChange = () => {
              if (mergeCargo) {
                toggleMerged(inBaseline);
              } else {
                toggleType(showRamp ? "ramp" : showComp ? "comp" : "cargo", inBaseline);
              }
            };

            return (
              <React.Fragment key={item.id}>
              {level === 0 && item.groupHeading?.html && (
                <li
                  className="clause-group-heading list-unstyled sgha-doc-html mt-3 mb-1"
                  dangerouslySetInnerHTML={{
                    __html: sanitizeAgreementDocHtml(item.groupHeading.html),
                  }}
                />
              )}
              <li
                className={
                  level === 0
                    ? "clause d-flex align-items-start gap-2"
                    : "d-flex align-items-start gap-2"
                }
                style={sghaChangeStyle(changeState)}
              >
                <div
                  style={{
                    display: "flex",
                    gap: "8px",
                    marginRight: "8px",
                    flexDirection: "column",
                    alignItems: "center",
                    minWidth: checkboxCount > 0 ? "40px" : "0px",
                  }}
                >
                  {mergeCargo && (
                    <Checkbox
                      inputId={`${item.id}-${mergedPrimary}-cargo`}
                      checked={mergedChecked}
                      onChange={(e) => toggleMerged(e.checked)}
                    />
                  )}
                  {showRamp && !mergeCargo && (
                    <Checkbox
                      inputId={`${item.id}-ramp`}
                      checked={rampChecked}
                      onChange={(e) => toggleType("ramp", e.checked)}
                    />
                  )}
                  {showComp && !mergeCargo && (
                    <Checkbox
                      inputId={`${item.id}-comp`}
                      checked={compChecked}
                      onChange={(e) => toggleType("comp", e.checked)}
                    />
                  )}
                  {showCargo && !mergeCargo && (
                    <Checkbox
                      inputId={`${item.id}-cargo`}
                      checked={cargoChecked}
                      onChange={(e) => toggleType("cargo", e.checked)}
                    />
                  )}
                </div>
                <div style={{ flex: 1 }} className="min-w-0">
                  <div className="d-flex align-items-start gap-2">
                    <span className="num flex-shrink-0">{item.index}</span>
                    <div className="flex-grow-1 min-w-0 sgha-doc-html">
                      {item.htmlBody ? (
                        <div
                          dangerouslySetInnerHTML={{ __html: item.htmlBody }}
                        />
                      ) : (
                        <AgreementBodyHtml
                          content={item.text}
                          className="sgha-doc-html d-inline"
                        />
                      )}
                    </div>
                    {changeState && (
                      <span className="d-flex align-items-center gap-2 flex-shrink-0 ms-auto">
                        {changeState === "add" && (
                          <span className="badge rounded-pill text-bg-success">
                            Added by you
                          </span>
                        )}
                        <button
                          type="button"
                          className="btn btn-link btn-sm p-0"
                          onClick={undoChange}
                        >
                          Undo
                        </button>
                      </span>
                    )}
                  </div>
                  {(() => {
                    if (item.subItems && item.subItems.length > 0) {
                      return (
                        <div style={{ marginTop: "8px" }}>
                          {renderItems(item.subItems, level + 1, item.id)}
                        </div>
                      );
                    }
                    return null;
                  })()}
                </div>
              </li>
              </React.Fragment>
            );
          })}
        </ol>
      );
    };

    return (
      <>
        {renderItems(allParsedItems, 0, null)}
        {trailingHtml && (
          <div
            className="clause-group-heading sgha-doc-html mt-3"
            dangerouslySetInnerHTML={{
              __html: sanitizeAgreementDocHtml(trailingHtml),
            }}
          />
        )}
      </>
    );
  };

  // Helper function to render a section dynamically
  const renderSection = (sectionKey, defaultTitle) => {
    if (!parsedSections || !parsedSections[sectionKey]) {
      console.log(
        `[renderSection] Section ${sectionKey} not found in parsedSections`,
      );
      return null; // Return null to fall back to static content
    }

    const section = parsedSections[sectionKey];
    const sectionTitle = section.title || defaultTitle;
    const sectionFields =
      section.fields || (Array.isArray(section) ? section : []);

    console.log(
      `[renderSection] Rendering section ${sectionKey} with ${sectionFields.length} fields`,
    );
    sectionFields.forEach((field, idx) => {
      console.log(
        `[renderSection] Field ${idx}: type=${field.type}, hasValue=${!!field.value}`,
      );
    });

    // Always render the section header and content, even if fields are empty
    const renderedFields = sectionFields
      .map((field, index) => {
        // Render editor fields with parsed HTML and checkboxes
        if (field.type === "editor" && field.value) {
          console.log(
            `[renderSection] Rendering editor field ${index} with value length: ${field.value.length}`,
          );
          return (
            <div key={`editor-${index}`}>
              {parseEditorContent(
                field.value,
                sectionKey,
                index,
                field.checkboxConfig || {},
              )}
            </div>
          );
        }
        // Render other field types using existing logic
        if (field.type === "heading_no") {
          return renderClause(field, sectionKey, index, sectionFields);
        }
        if (
          field.type === "text" &&
          (!index || sectionFields[index - 1]?.type !== "heading_no")
        ) {
          return renderClause(field, sectionKey, index, sectionFields);
        }
        return null;
      })
      .filter(Boolean);

    console.log(
      `[renderSection] Rendered ${renderedFields.length} fields for section ${sectionKey}`,
    );

    return (
      <div className="step-content-box mt-0">
        <h6>
          <span className="num">{sectionKey}</span> {sectionTitle}
        </h6>
        {renderedFields.length > 0 ? (
          renderedFields
        ) : (
          <p>No content available for this section.</p>
        )}
      </div>
    );
  };

  // Dynamic Steps - Only show sections that exist in the template data
  const getSteps = () => {
    // Only use parsed sections if they exist AND have at least one section
    if (
      parsedSections &&
      typeof parsedSections === "object" &&
      Object.keys(parsedSections).length > 0
    ) {
      const sectionKeys = Object.keys(parsedSections).sort();
      console.log("Creating steps from parsed sections:", sectionKeys);
      // Use parsed sections if they exist
      return sectionKeys.map((sectionKey) => ({
        label: parsedSections[sectionKey]?.title
          ? `${sectionKey} ${parsedSections[sectionKey].title}`
          : `${sectionKey} ${getDefaultTitle(sectionKey)}`,
      }));
    }
    // No template-driven sections – do not show any fallback step labels
    if (loadingTemplate) {
      return [];
    }
    return [];
  };

  const steps = getSteps();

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

  /*---------------For Last Step---------------*/
  const stepsRef = useRef(null);
  const items = [
    { label: "Handling Services & Charges", command: () => setActiveIndex(0) },
    {
      label: "Additional Services & Charges",
      command: () => setActiveIndex(1),
    },
    { label: "Disbursements", command: () => setActiveIndex(2) },
    { label: "Training", command: () => setActiveIndex(3) },
    { label: "Limit of Liability", command: () => setActiveIndex(4) },
    { label: "Transfer of Services", command: () => setActiveIndex(5) },
    { label: "Payment", command: () => setActiveIndex(6) },
    { label: "Supervision & Administration", command: () => setActiveIndex(7) },
    { label: "Use of Yllow Pages", command: () => setActiveIndex(8) },
    {
      label: "Duration, Modification & Termination",
      command: () => setActiveIndex(9),
    },
    { label: "Notification", command: () => setActiveIndex(10) },
    { label: "Governing Law", command: () => setActiveIndex(11) },
  ];

  // Auto scroll active step into view
  useEffect(() => {
    const activeStep = stepsRef.current?.querySelector(
      ".p-steps-item.p-highlight",
    );
    if (activeStep) {
      activeStep.scrollIntoView({
        behavior: "auto",
        block: "nearest",
        inline: "nearest",
      });
    }
  }, [activeIndex]);

  const handleNext = () => {
    if (activeIndex < items.length - 1) {
      setActiveIndex((prev) => prev + 1);
    } else {
      showDialog("Finished all steps!", "Complete");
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

  const annexAPages = useMemo(() => {
    const sectionsWithContent = (allParsedSections || []).filter((s) => {
      if (!s || !s.sectionNo) return false;
      return !!s.subsections?.some(
        (sub) =>
          sub?.editor?.value &&
          String(sub.editor.value).trim() !== "" &&
          String(sub.editor.value).trim() !== "<p><br></p>",
      );
    });
    const pages = [];
    sectionsWithContent.forEach((section) => {
      (section.subsections || []).forEach((sub, idx) => {
        if (
          !sub?.editor?.value ||
          String(sub.editor.value).trim() === "" ||
          String(sub.editor.value).trim() === "<p><br></p>"
        ) {
          return;
        }
        const key = String(
          sub.subheadingNo || `${section.sectionNo}.${idx + 1}`,
        );
        pages.push({
          key,
          label:
            sub.subheadingNo && String(sub.subheadingNo).trim() !== ""
              ? `${sub.subheadingNo} ${sub.subheading || ""}`.trim()
              : sub.subheading || `Subsection ${idx + 1}`,
          groupKey: String(section.sectionNo),
          groupLabel: `Section ${section.sectionNo}. ${section.heading || ""}`.trim(),
          sectionNo: section.sectionNo,
          sectionHeading: section.heading,
          subsection: sub,
        });
      });
    });
    return pages;
  }, [allParsedSections]);

  const annexAPager = useAgreementSectionPager({
    airportId,
    docKey: SECTION_DOC_KEYS.annexA,
    pages: annexAPages,
    onCursorChange: onSectionCursorChange,
  });
  const currentAnnexAPage =
    annexAPages[annexAPager.pageIndex] || annexAPager.currentPage || null;
  const hasNextDoc = Boolean(nextDocLabel && typeof onNextDoc === "function");
  const onLastAnnexAPage =
    annexAPages.length > 0 &&
    annexAPager.pageIndex >= annexAPages.length - 1;
  const annexANextLabel =
    hasNextDoc && onLastAnnexAPage ? `Continue to ${nextDocLabel}` : undefined;
  const annexANextShortcutLabel =
    hasNextDoc &&
    !onLastAnnexAPage &&
    annexAPages.length > 0 &&
    annexAPager.hasVisitedAll
      ? `Go to ${nextDocLabel}`
      : null;
  const serviceTypesIntro = {
    label: "Service types",
    content: (
      <Card className="h-auto border-0 shadow-0">
        <Card.Body className="d-flex flex-column align-items-center gap-3">
          <h6 className="mb-0">IATA Standard Ground Handling Agreement ANNEX A</h6>
          <div className="d-flex gap-4">
            <div className="d-flex align-items-center">
              <Checkbox
                inputId="ingredient1"
                name="servic"
                value="Comp"
                checked={checkboxStates.serviceTypes.comp}
                disabled={lockServiceTypes}
                onChange={(e) => handleServiceTypeChange("comp", e.checked)}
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
                checked={checkboxStates.serviceTypes.ramp}
                disabled={lockServiceTypes}
                onChange={(e) => handleServiceTypeChange("ramp", e.checked)}
              />
              <label htmlFor="ingredient2" className="ms-2">
                <b>Ramp</b>
              </label>
            </div>
          </div>
        </Card.Body>
      </Card>
    ),
  };
  const customClauseCounts = useSectionCustomClauses(airportId, CLAUSE_PARTS.annexA);
  const pagerPages = annexAPages.map((page) => {
    const c = customClauseCounts.get(String(page.key));
    const inPage = (key) => String(key).startsWith(`${page.key}.`);
    const added = reviewDiff ? reviewDiff.added.filter(inPage).length : 0;
    const removed = reviewDiff ? reviewDiff.removed.filter(inPage).length : 0;
    if (!added && !removed && !c) return page;
    return {
      ...page,
      badge: (
        <span className="d-inline-flex align-items-center gap-1 flex-shrink-0">
          {(added > 0 || removed > 0) && (
            <SghaChangeBadge added={added} removed={removed} />
          )}
          {c && <CustomClauseNavBadge active={c.active} removed={c.removed} />}
        </span>
      ),
    };
  });

  const otherAirports = (airports || []).filter(
    (a) => a?.airport_id != null && String(a.airport_id) !== String(airportId),
  );
  const showCopyTools = otherAirports.length > 0 && airportId != null;

  const applyAnnexACopy = () => {
    if (copyMode === "to") {
      const targets = (copyTargets || []).map((v) =>
        typeof v === "object" ? v.airport_id : v,
      );
      if (!targets.length) return;
      saveCheckboxStates(checkboxStatesRef.current);
      copyAnnexAStateBetweenAirports({
        sourceAirportId: airportId,
        targetAirportIds: targets,
      });
      setCopiedBanner(
        `Copied this Annex A to ${targets.length} airport(s) — please still review each one.`,
      );
    } else {
      if (copySourceId == null) return;
      const sourceState = sliceAnnexAAirportState(
        JSON.parse(localStorage.getItem("sgha_annex_a_states") || "{}"),
        copySourceId,
      );
      persistAnnexAAirportState(airportId, sourceState);
      setCheckboxStates({
        ...getDefaultState(),
        ...sourceState,
        serviceTypes: sourceState.serviceTypes || getDefaultState().serviceTypes,
      });
      setCopiedBanner(
        `Copied from ${airportChipLabel(
          otherAirports.find((a) => String(a.airport_id) === String(copySourceId)),
        )} — please still review.`,
      );
    }
    setCopyDialogVisible(false);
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
        header={copyMode === "to" ? "Copy Annex A to airports" : "Copy Annex A from airport"}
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
            <Button label="Copy" severity="warning" onClick={applyAnnexACopy} />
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

      {reviewBaseline && (
        <>
          {reviewAudience === "admin" ? (
            <div className="alert alert-info py-2 mb-2">
              This SGHA was already sent to the client. Anything you tick or
              untick now is highlighted against the version they last received.
            </div>
          ) : (
            <div className="alert alert-info py-2 mb-2">
              IndoThai prepared this SGHA for you. The ticks are their proposal.
              Tick or untick anything that should change. Every change is
              highlighted and sent back to IndoThai.
            </div>
          )}
          <SghaChangeLegend
            added={reviewDiff?.added.length || 0}
            removed={reviewDiff?.removed.length || 0}
            {...(reviewAudience === "admin" && {
              baseLabel: "Ticked when last sent",
              addedLabel: "Added since sent",
              removedLabel: "Unchecked since sent",
            })}
          />
        </>
      )}
      <div className="annex-a comSty">
        {annexAPages.length === 0 ? (
          <div className="p-3">
            <div className="step-content-box mt-0 text-muted">
              <p className="mb-0">
                No content available in Annex A for this template.
              </p>
            </div>
          </div>
        ) : (
          <AgreementSectionPager
            pages={pagerPages}
            pageIndex={annexAPager.pageIndex}
            maxUnlockedIndex={annexAPager.maxUnlocked}
            docLabel="Annex A"
            layout="sidebar"
            intro={null}
            nextLabel={annexANextLabel}
            nextShortcutLabel={annexANextShortcutLabel}
            onNextShortcut={hasNextDoc ? onNextDoc : null}
            footerNote={footerNote}
            onSelect={(index) => {
              annexAPager.goTo(index);
              setTimeout(
                () => window.scrollTo({ top: 0, behavior: "smooth" }),
                10,
              );
            }}
            onPrev={() => {
              annexAPager.prev();
              setTimeout(
                () => window.scrollTo({ top: 0, behavior: "smooth" }),
                10,
              );
            }}
            onNext={() => {
              if (hasNextDoc && onLastAnnexAPage) {
                if (typeof onNextDoc === "function") onNextDoc();
                return;
              }
              annexAPager.next();
              setTimeout(
                () => window.scrollTo({ top: 0, behavior: "smooth" }),
                10,
              );
            }}
          >
            {currentAnnexAPage ? (
              <Card className="h-auto border-0 shadow-0">
                <Card.Body>
                  {!hideIntro && (
                    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2 mb-3 border rounded bg-light">
                      <span className="small fw-semibold text-muted text-uppercase">
                        Service types
                      </span>
                      <div className="d-flex align-items-center gap-4">
                        <div className="d-flex align-items-center">
                          <Checkbox
                            inputId="ingredient1"
                            name="servic"
                            value="Comp"
                            checked={checkboxStates.serviceTypes.comp}
                            disabled={lockServiceTypes}
                            onChange={(e) => handleServiceTypeChange("comp", e.checked)}
                          />
                          <label htmlFor="ingredient1" className="ms-2 mb-0">
                            <b>COMP</b>
                          </label>
                        </div>
                        <div className="d-flex align-items-center">
                          <Checkbox
                            inputId="ingredient2"
                            name="servic"
                            value="Ramp"
                            checked={checkboxStates.serviceTypes.ramp}
                            disabled={lockServiceTypes}
                            onChange={(e) => handleServiceTypeChange("ramp", e.checked)}
                          />
                          <label htmlFor="ingredient2" className="ms-2 mb-0">
                            <b>Ramp</b>
                          </label>
                        </div>
                      </div>
                    </div>
                  )}
                  <div className="text-muted small mb-2">
                    SECTION {currentAnnexAPage.sectionNo}.{" "}
                    {currentAnnexAPage.sectionHeading}
                  </div>
                  <div className="step-content-box mt-0">
                    <h6>
                      <span className="num">
                        {currentAnnexAPage.subsection?.subheadingNo ||
                          currentAnnexAPage.key}
                      </span>{" "}
                      {currentAnnexAPage.subsection?.subheading || "General"}
                    </h6>
                    {currentAnnexAPage.subsection?.editor?.value && (
                      <div className="editor-content mt-3">
                        {parseEditorContent(
                          currentAnnexAPage.subsection.editor.value,
                          currentAnnexAPage.subsection.subheadingNo ||
                            currentAnnexAPage.key,
                          0,
                          currentAnnexAPage.subsection.editor.checkboxConfig ||
                            {},
                        )}
                      </div>
                    )}
                    <ProposeCustomClause
                      airportId={airportId}
                      part={CLAUSE_PARTS.annexA}
                      anchorSectionKey={currentAnnexAPage.key}
                      onChange={onSectionCursorChange}
                    />
                  </div>
                </Card.Body>
              </Card>
            ) : null}
          </AgreementSectionPager>
        )}
      </div>
      {messageDialog}
    </>
  );
};

export default Sgha_annexA;
