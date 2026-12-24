import DOMPurify from "dompurify";
import api from "../api/axios";
import logoImage from "../assets/images/logo.png";
import footerImage from "../assets/images/indothai_pdf_footer.png";
import { SDA_PDF } from "./sdaPdfConfig";
import {
  annexAClauseKey,
  forEachAnnexAEditor,
  letterClauseKey,
} from "./annexASelection";
import { walkAgreementListTree } from "./nestedListHtml";
import {
  applyLetterhead,
  collapseRepeatedArticleBlocks,
  defaultClosingSignatureLines,
  drawAgreementBlocks,
  drawClauseRow,
  drawCover,
  drawDataTable,
  drawParagraphBanner,
  drawSectionHeading,
  drawSignatureSection,
  drawSubsectionRow,
  drawWrappedText,
  newSdaDocument,
  PDF_BOLD_CLOSE,
  PDF_BOLD_OPEN,
  resolveCoverModel,
  subsectionLabel,
} from "./sdaPdfLayout";
import {
  createNumberingContext,
  parseAgreementDocument,
  parseClauseLines,
  prefixKeyMarker,
  renumberRepeatedParagraphs,
  selectHandlingCompany,
  splitClauseNumber,
} from "./sghaClauseParser";

/** Set to true to log the raw stored HTML of Annex B articles 9+ (to inspect list shapes). */
const DEBUG_RAW_ANNEX_B = false;

/** Sgha_<client>_<YYYY-MM-DD>_<HH-mm-ss>.pdf */
function buildSubmissionPdfFileName(submission) {
  const raw =
    submission?.client_name ||
    submission?.form_details?.company_name ||
    submission?.company_name ||
    "client";
  const client =
    String(raw)
      .replace(/[^\w\-]+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 60) || "client";
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  return `Sgha_${client}_${date}_${time}.pdf`;
}

/** Natural sort so 2.1.2 comes before 2.1.10. */
const naturalSort = (a, b) =>
  String(a).localeCompare(String(b), undefined, { numeric: true });

/** Annex A section titles that were stored as extra Annex B articles. */
function isAnnexASectionTitle(title) {
  const text = String(title || "").trim().toLowerCase();
  return (
    /management functions/.test(text) ||
    /passenger services/.test(text) ||
    /ramp services/.test(text) ||
    /load control/.test(text) ||
    /cargo and mail/.test(text) ||
    /support services/.test(text) ||
    /^security\b/.test(text) ||
    /aircraft maintenance/.test(text)
  );
}

function sectionContentKey(section) {
  return [
    section?.sectionNumber || "",
    section?.sectionTitle || "",
    String(section?.content || "").replace(/\s+/g, " ").trim(),
  ].join("|");
}

const hasContent = (section) =>
  !!(section && section.content && String(section.content).trim().length > 0);

function formatPdfCell(value, prefix = "") {
  if (value == null || value === "") return "—";
  return `${prefix}${value}`;
}

/** Submission rate from New SGHA: "INR" or "USD". Null keeps both columns when prices show. */
function resolveSubmissionCurrency(submission) {
  let fd = submission?.form_details;
  if (typeof fd === "string") {
    try {
      fd = JSON.parse(fd);
    } catch (e) {
      fd = null;
    }
  }
  let raw = fd?.rate || submission?.rate || fd?.currency || "";
  // Drafts sometimes store one object per airport id.
  if (!raw && fd && typeof fd === "object" && !Array.isArray(fd)) {
    const nested = Object.values(fd).find(
      (value) => value && typeof value === "object" && value.rate,
    );
    raw = nested?.rate || "";
  }
  const rate = String(raw).trim().toUpperCase();
  if (!rate) return null;
  if (rate === "INR" || rate === "RS" || rate === "₹" || rate.includes("INR")) {
    return "INR";
  }
  if (
    rate === "USD" ||
    rate === "DOLLAR" ||
    rate === "DOLLARS" ||
    rate === "$" ||
    rate.includes("USD") ||
    rate.includes("DOLLAR")
  ) {
    return "USD";
  }
  return null;
}

function formatChargeRateCell(charge, currency = null) {
  if (!charge || typeof charge !== "object") {
    if (currency === "INR") return "Rs —";
    if (currency === "USD") return "$ —";
    return "Rs —\n$ —";
  }
  const inr =
    charge.rate_inr != null && charge.rate_inr !== ""
      ? formatPdfCell(charge.rate_inr, "Rs ")
      : "Rs —";
  const usd =
    charge.rate_usd != null && charge.rate_usd !== ""
      ? formatPdfCell(charge.rate_usd, "$ ")
      : "$ —";
  if (currency === "INR") return inr;
  if (currency === "USD") return usd;
  return `${inr}\n${usd}`;
}

function parseAdditionalChargesList(raw) {
  if (raw == null) return [];
  const data = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.selected)) return data.selected;
  return [];
}

function additionalChargesTableRow(
  charge,
  index,
  includePrices = true,
  currency = null,
) {
  const base = [
    String(index + 1),
    charge?.Service_name || charge?.charge_name || charge?.name || "—",
    charge?.Charge_type || "—",
    charge?.unit_or_measure || "—",
  ];
  if (!includePrices) return base;
  return [
    ...base,
    formatChargeRateCell(charge, currency),
    charge?.Remarks || charge?.remarks || "—",
  ];
}

function additionalChargesTableSpec(includePrices) {
  return includePrices
    ? {
        headers: [
          "Serial No.",
          "Service",
          "Applicable for",
          "Unit of Measure",
          "Rate",
          "Remarks",
        ],
        widths: [16, 42, 26, 26, 26, 48],
      }
    : {
        headers: [
          "Serial No.",
          "Service",
          "Applicable for",
          "Unit of Measure",
        ],
        widths: [22, 58, 48, 42],
      };
}

function chargeHasStoredRate(charge) {
  return (
    (charge?.rate_inr != null && charge.rate_inr !== "") ||
    (charge?.rate_usd != null && charge.rate_usd !== "")
  );
}

function chargesNeedCatalogFallback(charges) {
  if (!Array.isArray(charges) || charges.length === 0) return false;
  return charges.some((charge) => !chargeHasStoredRate(charge));
}

function chargeLookupKey(...parts) {
  return parts
    .map((part) => String(part || "").replace(/\s+/g, " ").trim().toLowerCase())
    .join("|");
}

function indexChargeCatalog(catalog) {
  const byId = new Map();
  const byNameType = new Map();
  const byNameTypeUnit = new Map();
  (catalog || []).forEach((row) => {
    if (!row) return;
    if (row.Additional_charges_id != null) {
      byId.set(String(row.Additional_charges_id), row);
    }
    const nameType = chargeLookupKey(row.Service_name, row.Charge_type);
    if (nameType !== "|") byNameType.set(nameType, row);
    const nameTypeUnit = chargeLookupKey(
      row.Service_name,
      row.Charge_type,
      row.unit_or_measure,
    );
    if (nameTypeUnit !== "||") byNameTypeUnit.set(nameTypeUnit, row);
  });
  return { byId, byNameType, byNameTypeUnit };
}

function findCatalogCharge(indexes, charge) {
  if (!charge || !indexes) return null;
  if (charge.Additional_charges_id != null) {
    const byId = indexes.byId.get(String(charge.Additional_charges_id));
    if (byId) return byId;
  }
  const service =
    charge.Service_name || charge.charge_name || charge.name || "";
  const type = charge.Charge_type || "";
  const unit = charge.unit_or_measure || "";
  return (
    indexes.byNameTypeUnit.get(chargeLookupKey(service, type, unit)) ||
    indexes.byNameType.get(chargeLookupKey(service, type)) ||
    null
  );
}

function mergeChargeFromCatalog(charge, hit) {
  if (!hit) return charge;
  return {
    ...hit,
    ...charge,
    rate_inr: charge.rate_inr ?? hit.rate_inr,
    rate_usd: charge.rate_usd ?? hit.rate_usd,
    Remarks: charge.Remarks || charge.remarks || hit.Remarks,
  };
}

async function loadAdditionalChargesCatalog() {
  try {
    const response = await api.get("/api/client/catalog/additional-charges");
    return Array.isArray(response.data?.data) ? response.data.data : [];
  } catch (error) {
    console.error("[PDF] Failed to load additional charges catalog:", error);
    return [];
  }
}

function enrichAdditionalChargesWithCatalog(charges, catalog) {
  if (!Array.isArray(charges) || charges.length === 0) return charges;
  if (!Array.isArray(catalog) || catalog.length === 0) return charges;
  const indexes = indexChargeCatalog(catalog);
  return charges.map((charge) =>
    mergeChargeFromCatalog(charge, findCatalogCharge(indexes, charge)),
  );
}

function aircraftOptionsCategoryLabel(data) {
  if (!data || typeof data !== "object") return "—";
  if (data.is_other) {
    return (
      data.custom_aircraft_text ||
      data.Aircraft_name ||
      data.Category_name ||
      "Other"
    );
  }
  const label = [
    data.Company_name,
    data.Aircraft_name,
    data.Aircraft_model,
    data.Flight_type,
    data.MTOW != null && data.MTOW !== "" ? `MOTW ${data.MTOW}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return label || data.Category_name || "—";
}

function aircraftOptionsTableSpec(includePrices, currency = null) {
  if (!includePrices) {
    return {
      headers: ["Aircraft", "Region", "MOTW", "Limit"],
      widths: [70, 30, 28, 27],
    };
  }
  if (currency === "INR") {
    return {
      headers: ["Aircraft", "Region", "MOTW", "Limit", "INR"],
      widths: [58, 28, 24, 26, 28],
    };
  }
  if (currency === "USD") {
    return {
      headers: ["Aircraft", "Region", "MOTW", "Limit", "USD"],
      widths: [58, 28, 24, 26, 28],
    };
  }
  return {
    headers: ["Aircraft", "Region", "MOTW", "Limit", "INR", "USD"],
    widths: [50, 24, 20, 22, 20, 19],
  };
}

function aircraftOptionsTableRow(data, includePrices = true, currency = null) {
  const emptyPrices =
    currency === "INR" || currency === "USD" ? ["—"] : ["—", "—"];
  if (!data || typeof data !== "object") {
    return includePrices
      ? ["—", "—", "—", "—", ...emptyPrices]
      : ["—", "—", "—", "—"];
  }
  if (data.is_other) {
    const name =
      data.custom_aircraft_text ||
      data.Aircraft_name ||
      data.Category_name ||
      "Other";
    return includePrices
      ? [name, "—", "—", "—", ...emptyPrices]
      : [name, "—", "—", "—"];
  }
  const aircraft = [data.Aircraft_name, data.Aircraft_model]
    .filter(Boolean)
    .join(" / ");
  const company = [data.Company_name, aircraft].filter(Boolean).join(" · ");
  const base = [
    company || "—",
    data.Flight_type || "—",
    formatPdfCell(data.MTOW),
    formatPdfCell(data.Limit_per_incident),
  ];
  if (!includePrices) return base;
  if (currency === "INR") {
    return [...base, formatPdfCell(data.Price_per_Limit_inr, "Rs ")];
  }
  if (currency === "USD") {
    return [...base, formatPdfCell(data.Price_per_Limit_usd, "$ ")];
  }
  return [
    ...base,
    formatPdfCell(data.Price_per_Limit_inr, "Rs "),
    formatPdfCell(data.Price_per_Limit_usd, "$ "),
  ];
}

function drawTemplateSectionHeading(doc, yPos, section) {
  if (!section?.sectionTitle && !section?.sectionNumber) return yPos;
  if (section.sectionNumber && section.sectionTitle) {
    return drawSubsectionRow(
      doc,
      yPos,
      section.sectionNumber,
      section.sectionTitle,
    );
  }
  if (section.sectionTitle) {
    return drawSubsectionRow(doc, yPos, "", section.sectionTitle);
  }
  return yPos;
}

function numericPath(value) {
  const raw = String(value || "").trim();
  if (!/^\d/.test(raw)) return null;
  return raw.split(".").map((part) => {
    const n = parseInt(part, 10);
    return Number.isFinite(n) ? n : 0;
  });
}

function compareNumericPaths(a, b) {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const av = a[i] ?? -1;
    const bv = b[i] ?? -1;
    if (av !== bv) return av - bv;
  }
  return 0;
}

/** Numbered sections stay in 1, 2, 3… order. Unnumbered paragraphs keep their place. */
function orderNumberedSections(list) {
  const sections = Array.isArray(list) ? list : [];
  const numbered = sections.filter((section) => numericPath(section?.sectionNumber));
  if (numbered.length < 2) return sections;
  numbered.sort((a, b) =>
    compareNumericPaths(numericPath(a.sectionNumber), numericPath(b.sectionNumber)),
  );
  let index = 0;
  return sections.map((section) =>
    numericPath(section?.sectionNumber) ? numbered[index++] : section,
  );
}

function isClauseSelected(item, serviceTypes = {}) {
  if (item === true) return true;
  if (!item || typeof item !== "object") return false;
  const hasServiceType =
    item.ramp !== undefined ||
    item.comp !== undefined ||
    item.cargo !== undefined;
  // Legacy only: checked with no per-service flags.
  if (
    item.checked === true &&
    item.ramp == null &&
    item.comp == null &&
    item.cargo == null
  ) {
    return true;
  }
  if (!hasServiceType) return false;
  return (
    (!!serviceTypes.ramp && item.ramp === true) ||
    (!!serviceTypes.comp && item.comp === true) ||
    (!!serviceTypes.cargo && item.cargo === true)
  );
}

/**
 * Checkbox state is stored as { "1.1": { "1.1.2": { ramp: true } } },
 * not as { "1": { "1.1": { "1.1.2": true } } }. Fold both shapes into
 * article -> section -> selected clause keys.
 */
function collectAnnexASelections(selections) {
  const grouped = {};
  if (!selections || typeof selections !== "object") return grouped;
  const serviceTypes = selections.serviceTypes || {
    comp: false,
    ramp: false,
    cargo: false,
  };
  const add = (sectionKey, clauseKey) => {
    const main = String(sectionKey || "").split(".")[0];
    if (!/^\d+$/.test(main) || !clauseKey) return;
    if (!grouped[main]) grouped[main] = {};
    if (!grouped[main][sectionKey]) grouped[main][sectionKey] = {};
    grouped[main][sectionKey][clauseKey] = true;
  };
  const takeClause = (sectionKey, clauseKey, clause) => {
    if (!isClauseSelected(clause, serviceTypes)) return;
    add(sectionKey, clauseKey);
    const subs = clause && typeof clause === "object" ? clause.subItems : null;
    if (!subs || typeof subs !== "object") return;
    Object.keys(subs).forEach((subKey) => {
      if (isClauseSelected(subs[subKey], serviceTypes)) add(sectionKey, subKey);
    });
  };

  Object.keys(selections).forEach((key) => {
    if (key === "serviceTypes" || key.startsWith("_")) return;
    const node = selections[key];
    if (!node || typeof node !== "object") return;

    if (/^\d+\.\d+$/.test(key)) {
      Object.keys(node).forEach((clauseKey) => {
        takeClause(key, clauseKey, node[clauseKey]);
      });
      return;
    }

    if (/^\d+$/.test(key)) {
      Object.keys(node).forEach((sectionKey) => {
        const section = node[sectionKey];
        if (/^\d+\.\d+$/.test(sectionKey) && section && typeof section === "object") {
          Object.keys(section).forEach((clauseKey) => {
            const clause = section[clauseKey];
            if (clause === true) add(sectionKey, clauseKey);
            else takeClause(sectionKey, clauseKey, clause);
          });
          return;
        }
        if (section === true) add(key, sectionKey);
        else takeClause(key, sectionKey, section);
      });
    }
  });
  return grouped;
}

/**
 * Annex A PDF rows from the same list tree as the editor.
 * - Static text (group headings / trailing lines, no checkbox) always prints
 * - Checkbox list items print only when selected
 * Returns { "1.1": [{ number, lines }], ... } including static-only subsections.
 */
function buildAnnexATemplateRows(templateFields, grouped) {
  const rowsBySection = {};
  forEachAnnexAEditor(templateFields, ({ html, mainKey, sectionKey }) => {
    const picked = grouped?.[mainKey]?.[sectionKey] || {};
    const root = document.createElement("div");
    root.innerHTML = DOMPurify.sanitize(html);
    const { tree, trailingLines } = walkAgreementListTree(root, {
      cleanText: true,
    });
    if (!rowsBySection[sectionKey]) rowsBySection[sectionKey] = [];
    const rows = rowsBySection[sectionKey];

    const isPicked = (node) => {
      const key = annexAClauseKey(sectionKey, node.index);
      if (!key) return false;
      const letterKey = letterClauseKey(key);
      return (
        picked[key] === true || (!!letterKey && picked[letterKey] === true)
      );
    };
    const nodeText = (node) =>
      node.text === `Item ${node.displayIndex}` ? "" : node.text;
    const fullNumber = (node) => {
      const display = String(node.displayIndex || node.index);
      return display.startsWith(`${sectionKey}.`)
        ? display
        : `${sectionKey}.${display}`;
    };
    const pushStaticLines = (lines) => {
      (lines || []).forEach((line) => {
        const text = String(line || "").replace(/\s+/g, " ").trim();
        if (!text) return;
        const numbered = text.match(/^(\d+(?:\.\d+){1,})\.?\s*([\s\S]*)$/);
        if (numbered) {
          rows.push({
            number: numbered[1],
            level: 0,
            lines: [
              {
                text: String(numbered[2] || "").trim(),
                indent: 0,
                list: true,
              },
            ],
          });
          return;
        }
        rows.push({
          number: "",
          level: 0,
          lines: [{ text, indent: 0, list: true }],
        });
      });
    };

    const visit = (node, row) => {
      let current = row;
      // Only checkbox items are gated by selection; static lines are separate.
      if (isPicked(node)) {
        if (!row) {
          current = {
            number: fullNumber(node),
            level: node.level,
            lines: [{ text: nodeText(node), indent: 0, list: true }],
          };
          rows.push(current);
        } else {
          const marker = `${String(node.displayIndex).split(".").pop()}.`;
          row.lines.push({
            text: `${marker} ${nodeText(node)}`.trim(),
            indent: Math.min(4, Math.max(1, node.level - row.level)),
            list: true,
          });
        }
      }
      (node.subItems || []).forEach((child) => visit(child, current));
    };

    tree.forEach((node) => {
      // Static headings above each list (e.g. "1.1.1", "1.2.1 …") — no checkbox.
      if (node.level === 0 && node.groupHeading?.lines?.length) {
        pushStaticLines(node.groupHeading.lines);
      }
      visit(node, null);
    });
    // Trailing static clauses after the last list (e.g. 1.1.2 / 1.1.3 / 1.1.4).
    pushStaticLines(trailingLines);

    // Drop empty subsections (no static text and nothing selected).
    if (!rows.length) delete rowsBySection[sectionKey];
  });
  return rowsBySection;
}

/** A run of Annex A sections (2, then 4, then 3) is drawn as 2, 3, 4. */
function orderAnnexASectionRun(list) {
  const result = [];
  let index = 0;
  while (index < list.length) {
    if (!list[index].annexASection) {
      result.push(list[index]);
      index += 1;
      continue;
    }
    const run = [];
    while (index < list.length && list[index].annexASection) {
      run.push(list[index]);
      index += 1;
    }
    run.sort((a, b) =>
      compareNumericPaths(
        numericPath(a.articleNumber) || [0],
        numericPath(b.articleNumber) || [0],
      ),
    );
    result.push(...run);
  }
  return result;
}

/**
 * Parse HTML content to extract items with their text and numbers
 */
const parseHTMLContent = (htmlString) => {
  if (!htmlString) {
    return { items: {} };
  }

  try {
    const tempDiv = document.createElement("div");
    tempDiv.innerHTML = DOMPurify.sanitize(htmlString, {
      ALLOWED_TAGS: ["ol", "ul", "li", "p", "br"],
    });

    const allLists = Array.from(tempDiv.querySelectorAll("ol, ul"));

    const topLevelLists = allLists.filter((list) => {
      let parent = list.parentElement;
      while (parent && parent !== tempDiv) {
        if (parent.tagName === "OL" || parent.tagName === "UL") {
          return false;
        }
        parent = parent.parentElement;
      }
      return true;
    });

    // Direct child lists only. querySelectorAll would also return deeper
    // descendants, which are processed again by the recursive call.
    const childLists = (el) =>
      Array.from(el.children).filter((c) => c.tagName === "OL" || c.tagName === "UL");

    let globalItemCounter = 1;
    let topLevelIndex = 0;
    const itemsMap = {};

    const convertListItems = (
      listElement,
      parentIndexPath = [],
      isTopLevelList = false,
    ) => {
      if (
        !listElement ||
        (listElement.tagName !== "OL" && listElement.tagName !== "UL")
      ) {
        return [];
      }

      const items = [];
      const allChildren = Array.from(listElement.children);
      let currentItemIndex = 0;

      for (let i = 0; i < allChildren.length; i++) {
        const child = allChildren[i];

        if (child.tagName === "LI") {
          const item = child;
          const itemIndex = currentItemIndex;
          currentItemIndex++;

          const itemClone = item.cloneNode(true);
          itemClone.querySelectorAll("ol, ul").forEach((nested) => nested.remove());
          itemClone.querySelectorAll("br").forEach((br) => br.replaceWith(" "));
          itemClone.querySelectorAll("p").forEach((p) => p.append(" "));
          const cleanText = (itemClone.textContent || "").replace(/\s+/g, " ").trim();

          let currentIndexPath;
          if (isTopLevelList && parentIndexPath.length === 0) {
            topLevelIndex++;
            currentIndexPath = [topLevelIndex];
          } else {
            currentIndexPath = [...parentIndexPath, itemIndex + 1];
          }
          const hierarchicalIndex = currentIndexPath.join(".");

          const itemId = `item-${globalItemCounter}`;
          globalItemCounter++;

          let subItems = null;
          const nestedLists = childLists(item);
          if (nestedLists.length > 0) {
            subItems = [];
            nestedLists.forEach((nestedList) => {
              const nestedItems = convertListItems(
                nestedList,
                currentIndexPath,
                false,
              );
              nestedItems.forEach((nestedItem) => {
                subItems.push(nestedItem);
              });
            });
          }

          const itemData = {
            id: itemId,
            index: hierarchicalIndex,
            text: cleanText,
            subItems: subItems || [],
          };

          itemsMap[itemId] = itemData;
          items.push(itemData);
        }
      }

      return items;
    };

    topLevelLists.forEach((list) => {
      convertListItems(list, [], true);
    });

    return { items: itemsMap };
  } catch (error) {
    console.error("Error parsing HTML content:", error);
    return { items: {} };
  }
};

/**
 * Parse template data to create a map of item numbers to text
 */
const parseTemplateData = async (templateData, agreementYear = 2025) => {
  void agreementYear;
  if (!templateData || !Array.isArray(templateData)) {
    return { itemTextMap: {}, sectionTitles: {} };
  }

  const sectionMap = {};
  const titlesMap = {};
  let currentSection = null;
  let currentMainSection = null;
  let mainSectionHeading = null;

  templateData.forEach((field, index) => {
    if (field.type === "heading_no") {
      const sectionNum = String(field.value);

      if (/^\d{1,2}$/.test(sectionNum)) {
        if (
          index + 1 < templateData.length &&
          templateData[index + 1].type === "heading"
        ) {
          currentMainSection = sectionNum;
          mainSectionHeading = templateData[index + 1].value;
          titlesMap[sectionNum] = mainSectionHeading || "";
          return;
        }
      }

      if (sectionNum.includes(".") && currentMainSection) {
        const nextField =
          index + 1 < templateData.length ? templateData[index + 1] : null;
        if (nextField && nextField.type === "subheading") {
          currentSection = sectionNum;
          if (!sectionMap[currentSection]) {
            sectionMap[currentSection] = {
              editorContent: null,
            };
          }
          const subheadingText = nextField.value || "";
          const sectionLabel = mainSectionHeading
            ? `${mainSectionHeading} - ${sectionNum} ${subheadingText}`
            : `${sectionNum} ${subheadingText}`;
          titlesMap[currentSection] = sectionLabel;
          return;
        }
      }
    }

    if (field.type === "subheading_no" && currentMainSection) {
      const headingNo = String(field.value);
      if (headingNo.includes(".")) {
        currentSection = headingNo;
        if (!sectionMap[currentSection]) {
          sectionMap[currentSection] = {
            editorContent: null,
          };
        }
        const nextField =
          index + 1 < templateData.length ? templateData[index + 1] : null;
        const subheadingText =
          nextField && nextField.type === "subheading" ? nextField.value : "";
        const sectionLabel = mainSectionHeading
          ? `${mainSectionHeading} - ${headingNo} ${subheadingText}`
          : `${headingNo} ${subheadingText}`;
        titlesMap[currentSection] = sectionLabel;
        return;
      }
    }

    if (field.type === "editor" && currentSection && currentMainSection) {
      if (sectionMap[currentSection]) {
        sectionMap[currentSection].editorContent = field.value;
      }
    }
  });

  const textMap = {};
  Object.keys(sectionMap).forEach((sectionKey) => {
    const sectionInfo = sectionMap[sectionKey];

    if (sectionInfo.editorContent) {
      const parsedContent = parseHTMLContent(sectionInfo.editorContent);
      const itemsMap = parsedContent?.items || {};

      Object.values(itemsMap).forEach((item) => {
        if (item.index && item.text) {
          const fullItemNumber = `${sectionKey}.${item.index}`;
          textMap[fullItemNumber] = item.text;
          textMap[`${fullItemNumber}-main`] = item.text;

          if (item.subItems && Array.isArray(item.subItems)) {
            item.subItems.forEach((subItem) => {
              if (subItem.index && subItem.text) {
                const indexParts = subItem.index.split(".");
                const lastPart = indexParts[indexParts.length - 1];
                const numericIndex = parseInt(lastPart, 10);

                if (!isNaN(numericIndex) && numericIndex > 0) {
                  const letter = String.fromCharCode(96 + numericIndex);
                  const fullSubItemNumberLetter = `${fullItemNumber}.${letter}`;
                  textMap[fullSubItemNumberLetter] = subItem.text;

                  const fullSubItemNumberNumeric = `${fullItemNumber}.${numericIndex}`;
                  textMap[fullSubItemNumberNumeric] = subItem.text;
                }
              }
            });
          }
        }
      });
    }
  });

  return { itemTextMap: textMap, sectionTitles: titlesMap };
};

/* ------------------------------------------------------------------ */
/* One article builder for Main Agreement, Annex A and Annex B         */
/* ------------------------------------------------------------------ */

// Any 1-2 digit number followed by a heading starts an article (no 1-9 limit).
const ARTICLE_NO = /^\d{1,2}$/;
const norm = (s) => String(s || "").trim().toLowerCase();

/**
 * @param {Array} fields  stored template fields (heading_no, heading, subheading_no, subheading, editor)
 * @param {{ annexAAware?: boolean, sort?: boolean }} options
 *   annexAAware: keep Annex A section titles stored inside Annex B as separate
 *                "annexASection" articles even when the article number repeats.
 *   sort:        order articles by number (not for Annex B, where Article 1 and
 *                Annex A Section 1 share a number).
 */
function buildArticlesFromTemplate(fields, { annexAAware = false, sort = false } = {}) {
  const articles = [];
  if (!Array.isArray(fields)) return articles;
  let article = null;
  let section = null;

  fields.forEach((field, index) => {
    if (!field || !field.type) return;
    const next = fields[index + 1];

    if (field.type === "heading_no") {
      const no = String(field.value ?? "").trim();

      if (
        ARTICLE_NO.test(no) &&
        next &&
        (next.type === "heading" || next.type === "subheading")
      ) {
        const title = next.value ?? "";
        const annexASection = annexAAware && isAnnexASectionTitle(title);
        section = null; // editors that follow attach to the article, not the old section
        const existing = articles.find(
          (a) =>
            a.articleNumber === no &&
            (annexASection
              ? a.annexASection
              : !a.annexASection && norm(a.articleTitle) === norm(title)),
        );
        if (existing) {
          article = existing;
          return;
        }
        article = { articleNumber: no, articleTitle: title, sections: [], annexASection };
        articles.push(article);
        return;
      }

      if (no.includes(".") && article && next && next.type === "subheading") {
        section = { sectionNumber: no, sectionTitle: next.value || "", content: null };
        article.sections.push(section);
        return;
      }
    }

    if (field.type === "subheading_no" && article) {
      const no = String(field.value ?? "").trim();
      if (no.includes(".")) {
        section = {
          sectionNumber: no,
          sectionTitle: next && next.type === "subheading" ? next.value || "" : "",
          content: null,
        };
        article.sections.push(section);
        return;
      }
    }

    // Standalone subheading before editor (e.g. "Basic Handling Charges" in Annex B)
    if (field.type === "subheading" && article) {
      const prev = fields[index - 1];
      if (prev?.type === "subheading_no") return;
      if (next?.type === "editor") {
        section = {
          sectionNumber: null,
          sectionTitle: String(field.value ?? "").trim(),
          content: null,
        };
        article.sections.push(section);
        return;
      }
    }

    if (field.type === "editor" && article) {
      const html = field.value ?? field.content ?? "";
      if (!html) return;
      if (section) {
        section.content = section.content ? `${section.content}<br/>${html}` : html;
      } else {
        article.sections.push({ sectionNumber: null, sectionTitle: null, content: html });
      }
    }
  });

  return sort
    ? articles.sort((a, b) =>
        compareNumericPaths(
          numericPath(a.articleNumber) || [0],
          numericPath(b.articleNumber) || [0],
        ),
      )
    : articles;
}

/**
 * Fetch Annex A template data if not provided
 */
const fetchAnnexATemplateData = async (agreementYear = 2025, templateName = null) => {
  try {
    const params =
      templateName != null && String(templateName).trim() !== ""
        ? { template_name: String(templateName).trim() }
        : {};
    const response = await api.get(
      `/sgha_template_content/get/${agreementYear}/Annex A/Section Template`,
      { params },
    );

    if (response.data?.data?.content) {
      const content = response.data.data.content;
      let parsedContent;
      try {
        parsedContent =
          typeof content === "string" ? JSON.parse(content) : content;
      } catch (parseError) {
        console.error("Error parsing Annex A content:", parseError);
        return { itemTextMap: {}, sectionTitles: {}, fields: [] };
      }

      const parsed = await parseTemplateData(parsedContent, agreementYear);
      return { ...parsed, fields: parsedContent };
    }
  } catch (error) {
    console.error("Error fetching Annex A template data:", error);
  }

  return { itemTextMap: {}, sectionTitles: {}, fields: [] };
};

/**
 * Generate PDF for a submission with Main Agreement, Annex A, and Annex B data
 * @param {Object} submission - The submission object
 * @param {Object} itemTextMap - Map of item numbers to their text descriptions (optional, will be fetched if not provided)
 * @param {Object} sectionTitles - Map of section keys to their titles (optional, will be fetched if not provided)
 * @param {{ openInNewTab?: boolean }} options - openInNewTab: true = open in new tab (default), false = trigger download
 */
export const generateSubmissionPDF = async (
  submission,
  itemTextMap = {},
  sectionTitles = {},
  options = {},
) => {
  const { openInNewTab = true, hidePrices = false } = options;
  const priceCurrency = resolveSubmissionCurrency(submission);
  // Selected INR/USD always gets its column. hidePrices only hides amounts when
  // the client has not chosen a rate yet (Pending with no rate on the form).
  const includeAircraftPrices = !hidePrices || !!priceCurrency;
  try {
    // Fetch Annex A template data if not provided
    let finalItemTextMap = itemTextMap;
    let finalSectionTitles = sectionTitles;

    const templateData = await fetchAnnexATemplateData(
      submission.agreement_year || 2025,
      submission.form_details?.template_name,
    );
    if (Object.keys(itemTextMap).length === 0) {
      finalItemTextMap = templateData.itemTextMap || {};
    }
    if (Object.keys(sectionTitles).length === 0) {
      finalSectionTitles = templateData.sectionTitles || {};
    }
    const annexATemplateFields = templateData.fields || [];

    const doc = newSdaDocument();

    const pageWidth = SDA_PDF.page.width;
    const pageHeight = SDA_PDF.page.height;
    const margin = SDA_PDF.margin.left;
    const topMargin = SDA_PDF.contentTop;
    const bottomMargin = SDA_PDF.margin.bottom;
    const maxWidth = pageWidth - SDA_PDF.margin.left - SDA_PDF.margin.right;
    let yPos = topMargin;

    // Helper function to add a new page if needed
    const checkPageBreak = (requiredHeight = 20) => {
      if (yPos + requiredHeight > pageHeight - bottomMargin) {
        doc.addPage();
        yPos = topMargin; // Reset to below logo area on new page
        return true;
      }
      return false;
    };

    // Word-wrapped body text. Emails are painted as mailto links.
    const addText = (text, x, y, opts = {}) => {
      return drawWrappedText(doc, text, x, y, {
        fontSize: opts.fontSize || SDA_PDF.font.body,
        fontStyle: opts.fontStyle || "normal",
        color: opts.color || SDA_PDF.color.black,
        maxWidth: opts.maxWidth || maxWidth,
        align: opts.align || "left",
        bottom: pageHeight - bottomMargin,
        top: topMargin,
      });
    };

    // Helper function to strip HTML and get plain text with basic list/line structure preserved
    const stripHTML = (html) => {
      if (!html || typeof html !== "string") return "";
      let text = html;
      // Normalize common block/line elements into line breaks
      text = text
        .replace(/<\/p>/gi, "\n")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/li>/gi, "\n")
        .replace(/<\/div>/gi, "\n");
      // Turn list items into bullet points
      text = text.replace(/<li[^>]*>/gi, "\n• ");
      // Remove all other tags
      const tempDiv = document.createElement("div");
      tempDiv.innerHTML = DOMPurify.sanitize(text, { ALLOWED_TAGS: [] });
      const plain = tempDiv.textContent || tempDiv.innerText || "";
      // Collapse excessive blank lines
      return plain.replace(/\n{3,}/g, "\n\n").trim();
    };

    // Signature lines found in template text are held here and drawn once,
    // after every article, table, and total.
    const signatureRuns = [];

    /** Parse stored editor HTML and draw it. `numbering` carries list numbers across one article. */
    const renderHtmlBody = (html, numbering) => {
      const blocks = parseAgreementDocument(html, numbering ? { numbering } : {});
      yPos = blocks.length
        ? drawAgreementBlocks(doc, yPos, blocks, { signatureRuns })
        : drawAgreementBlocks(
            doc,
            yPos,
            [{ type: "paragraph", lines: parseClauseLines(stripHTML(html)) }],
            { signatureRuns },
          );
    };

    // Plain Annex B variables are written into the sentence as bold text, e.g. "surcharge of 11 %".
    const TABLE_VARIABLES = ["annex_a_selection", "aircraft_options", "additional_charges"];
    const escapeInline = (value) =>
      String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const inlineAnnexBValues = (html, values) => {
      if (!html || typeof html !== "string") return html;
      const pattern =
        /(<span\b[^>]*>)?\{\{\s*([^}]+?)\s*\}\}(<\/span>)?((?:\s|&nbsp;)*%)?/gi;
      return html.replace(pattern, (match, _open, rawName, _close, percent, offset, whole) => {
        const name = String(rawName || "").trim();
        if (TABLE_VARIABLES.includes(name)) return match;
        const value = values ? values[name] : undefined;
        if (value === undefined || value === null || value === "") return percent || "";
        let text = typeof value === "object" ? JSON.stringify(value) : String(value).trim();
        if (percent && !text.endsWith("%")) text = `${text} %`;
        const before = whole.slice(0, offset).replace(/<[^>]*>$/g, "").slice(-1);
        const after = whole.slice(offset + match.length, offset + match.length + 1);
        const lead = before && !/\s/.test(before) ? " " : "";
        const tail = after && /[A-Za-z0-9]/.test(after) ? " " : "";
        return `${lead}${PDF_BOLD_OPEN}${escapeInline(text)}${PDF_BOLD_CLOSE}${tail}`;
      });
    };

    // Split Annex B editor HTML by {{ variable }} placeholders (same logic as Sgha_annexB)
    const splitAnnexBContentByVariables = (html) => {
      if (!html || typeof html !== "string")
        return [{ content: html || "", isTable: false }];
      const result = [];
      // Match {{ var }} or {{var}} (allow optional spaces and any variable name)
      const variableRegex = /\{\{\s*([^}]+?)\s*\}\}/g;
      let match;
      let lastIndex = 0;
      while ((match = variableRegex.exec(html)) !== null) {
        const variableName = (match[1] || "").trim();
        if (match.index > lastIndex) {
          const beforeContent = html.substring(lastIndex, match.index);
          if (beforeContent.trim()) {
            result.push({ content: beforeContent.trim(), isTable: false });
          }
        }
        if (variableName === "annex_a_selection") {
          result.push({ isTable: true, tableType: "annex_a_selection" });
        } else if (variableName === "aircraft_options") {
          result.push({ isTable: true, tableType: "aircraft_options" });
        } else if (variableName === "additional_charges") {
          result.push({ isTable: true, tableType: "additional_charges" });
        } else {
          result.push({ isTable: true, tableType: "variable", variableName });
        }
        lastIndex = variableRegex.lastIndex;
      }
      if (lastIndex < html.length) {
        const remaining = html.substring(lastIndex).trim();
        if (remaining) result.push({ content: remaining, isTable: false });
      }
      if (result.length === 0)
        result.push({ content: html.trim(), isTable: false });
      return result;
    };

    // Grey-header table. Long cells wrap and the header repeats on the next page.
    const drawSimpleTable = (
      startX,
      startY,
      headers,
      rows,
      colWidths,
      opts = {},
    ) => {
      void startX;
      return drawDataTable(doc, startY, headers, rows, colWidths, opts);
    };

    // Normalize stored keys to template keys: 1.1.0.1 -> 1.1.1, 1.1.0.1.a -> 1.1.1.a, 0.0.1 + section 1.3 -> 1.3.1
    const normalizeKeyForTemplate = (key, sectionKey) => {
      if (!key) return key;
      let k = key;
      if (/^0\.0\.\d+$/.test(k) && sectionKey) {
        k = sectionKey + "." + k.split(".").pop();
      }
      if (k.includes(".0.")) {
        k = k.replace(/\.0\./g, ".");
      }
      return k;
    };

    // Helper function to get item text
    const getItemText = (itemNumber) => {
      if (!itemNumber) return null;

      // Try direct match first
      if (finalItemTextMap[itemNumber]) {
        return finalItemTextMap[itemNumber];
      }
      // Stored keys sometimes use .0. (e.g. 1.1.0.1.a); template uses 1.1.1.a
      const collapsedZero = itemNumber.replace(/\.0\./g, ".");
      if (collapsedZero !== itemNumber && finalItemTextMap[collapsedZero]) {
        return finalItemTextMap[collapsedZero];
      }

      // Handle special cases like "1.1.1-main"
      const cleanNumber = itemNumber.replace("-main", "");
      if (finalItemTextMap[cleanNumber]) {
        return finalItemTextMap[cleanNumber];
      }

      // For items with letter suffixes like "1.1.1.a" - use only sub-item text, never parent
      const letterSuffixMatch = itemNumber.match(/^(\d+\.\d+\.\d+)\.([a-z]+)$/);
      if (letterSuffixMatch) {
        if (finalItemTextMap[itemNumber]) {
          return finalItemTextMap[itemNumber];
        }
        // Try numeric variant (e.g. 1.1.1.1 for 1.1.1.a) from template parsing
        const letter = letterSuffixMatch[2];
        const letterIndex = letter.charCodeAt(0) - 96;
        if (letterIndex >= 1) {
          const numericKey = `${letterSuffixMatch[1]}.${letterIndex}`;
          if (finalItemTextMap[numericKey]) {
            return finalItemTextMap[numericKey];
          }
        }
        return null;
      }

      // For items with numeric suffixes like "1.1.1.1" - use only sub-item text, never parent
      const numericSuffixMatch = itemNumber.match(/^(\d+\.\d+\.\d+)\.(\d+)$/);
      if (numericSuffixMatch) {
        const parentNumber = numericSuffixMatch[1];
        if (finalItemTextMap[itemNumber]) {
          return finalItemTextMap[itemNumber];
        }
        const letterIndex = parseInt(numericSuffixMatch[2], 10);
        if (!isNaN(letterIndex) && letterIndex > 0) {
          const letter = String.fromCharCode(96 + letterIndex);
          const letterKey = `${parentNumber}.${letter}`;
          if (finalItemTextMap[letterKey]) {
            return finalItemTextMap[letterKey];
          }
        }
        return null;
      }

      // For items with special format like "1.1.1-", try base number
      const specialMatch = itemNumber.match(/^(\d+\.\d+\.\d+)-/);
      if (specialMatch) {
        const baseNumber = specialMatch[1];
        if (finalItemTextMap[baseNumber]) {
          return finalItemTextMap[baseNumber];
        }
      }

      // Try to match base number (first 3 parts)
      const parts = itemNumber.split(".");
      if (parts.length >= 3) {
        const baseNumber = parts.slice(0, 3).join(".");
        if (finalItemTextMap[baseNumber]) {
          return finalItemTextMap[baseNumber];
        }
      }

      return null;
    };

    // Cover uses the Annex B1.0 letterhead. Client fields fill the party tables.
    let clientDetails = null;
    try {
      const clientResponse = await api.get(
        `/api/client/annex-a-submissions/${submission.submission_id}/client-details`,
      );
      if (clientResponse.data?.data) {
        clientDetails = clientResponse.data.data;
      }
    } catch (error) {
      console.error("Error fetching client details:", error);
      if (submission.client_name) {
        clientDetails = {
          name: submission.client_name,
          city: submission.city || "",
          state: submission.state || "",
          country: submission.country || "",
        };
      }
    }

    let handlingCompany = null;
    try {
      const businessResponse = await api.get("/business/fetch_businesses_test", {
        params: { limit: 100 },
      });
      handlingCompany = selectHandlingCompany(
        businessResponse.data?.data || [],
        submission,
      );
    } catch (error) {
      console.error("Error fetching handling company:", error);
    }

    const coverModel = resolveCoverModel(
      submission,
      clientDetails,
      handlingCompany,
    );
    yPos = drawCover(doc, yPos, coverModel);

    // Use the same template year + name that the submission used (if available)
    const templateYear = submission.agreement_year || 2025;
    const templateName =
      submission.form_details &&
      typeof submission.form_details === "object" &&
      submission.form_details.template_name &&
      String(submission.form_details.template_name).trim() !== ""
        ? String(submission.form_details.template_name).trim()
        : null;

    // Load custom clauses up front so each clause renders inside the section it
    // was added under (Main article, Annex A subsection, or Annex B paragraph).
    const isCompletedForClauses =
      String(submission?.workflow_status || submission?.status || "").toLowerCase() ===
      "completed";
    const previewClauses =
      !isCompletedForClauses && Boolean(submission?.workflow_status);
    let visibleClauses = [];
    const renderedClauses = new Set();
    try {
      const clauseOpts = options?.customClauses;
      let clauses = Array.isArray(clauseOpts) ? clauseOpts : null;
      if (!clauses && submission?.submission_id) {
        const clauseRes = await api.get(
          `/api/client/annex-a-submissions/${submission.submission_id}/custom-clauses`,
        );
        clauses = clauseRes.data?.data || [];
      }
      visibleClauses = (clauses || []).filter((c) => {
        const st = String(c.status || "").toLowerCase();
        if (previewClauses) return st !== "withdrawn";
        return st === "approved";
      });
    } catch (clausePdfErr) {
      console.warn("custom clauses fetch skipped:", clausePdfErr);
    }

    const drawCustomClauseList = (list, { tabular = false } = {}) => {
      list.forEach((c) => {
        if (renderedClauses.has(c)) return;
        renderedClauses.add(c);
        const st = String(c.status || "").toLowerCase();
        const num = c.final_number || c.client_temp_code || "";
        const title = c.admin_title || c.title || "";
        const body = String(c.admin_body || c.body || "").trim();
        const style = !previewClauses
          ? null
          : st === "declined"
            ? { fill: [253, 236, 236], textColor: [165, 29, 45], strike: true }
            : st === "approved"
              ? { fill: [232, 248, 238], textColor: [18, 102, 52] }
              : { fill: [255, 246, 224], textColor: [148, 92, 0] };
        const tag = !previewClauses
          ? ""
          : st === "declined"
            ? "Declined:"
            : st === "approved"
              ? "Added:"
              : "Pending approval:";
        const heading = [tag, title].filter(Boolean).join(" ").trim();

        if (tabular) {
          const lines = [heading, body].filter(Boolean);
          yPos = drawClauseRow(doc, yPos, num || "—", lines, style || undefined);
          yPos += 2;
          return;
        }

        // Main Agreement & Annex B: flush-left paragraph matching surrounding clauses.
        const titleLine = [num, heading].filter(Boolean).join(" ").trim();
        const fontSize = 10;
        const lineHeight = 5;
        const padX = style ? 2 : 0;
        const padY = style ? 2 : 0;
        const textWidth = maxWidth - padX * 2;
        doc.setFontSize(fontSize);
        doc.setFont("helvetica", "normal");
        const titleLines = titleLine ? doc.splitTextToSize(titleLine, textWidth) : [];
        const bodyLines = body ? doc.splitTextToSize(body, textWidth) : [];
        const totalLines = titleLines.length + bodyLines.length;
        const blockHeight = totalLines * lineHeight + padY * 2;
        checkPageBreak(blockHeight + 6);

        const boxTop = yPos + 1;
        if (style?.fill) {
          doc.setFillColor(...style.fill);
          doc.rect(margin, boxTop, maxWidth, blockHeight, "F");
        }
        if (style?.textColor) {
          doc.setTextColor(...style.textColor);
        } else {
          doc.setTextColor(0, 0, 0);
        }

        let cursorY = boxTop + padY + 3.5;
        const drawLines = (lines) => {
          doc.setFont("helvetica", "normal");
          lines.forEach((line) => {
            doc.text(line, margin + padX, cursorY);
            if (style?.strike) {
              const w = doc.getTextWidth(line);
              doc.setDrawColor(...(style.textColor || [165, 29, 45]));
              doc.line(margin + padX, cursorY - 1.2, margin + padX + w, cursorY - 1.2);
            }
            cursorY += lineHeight;
          });
        };
        drawLines(titleLines);
        drawLines(bodyLines);

        doc.setTextColor(0, 0, 0);
        doc.setFont("helvetica", "normal");
        yPos = boxTop + blockHeight + 3;
      });
    };

    const normPart = (p) => String(p || "").toLowerCase().replace(/[\s_-]+/g, "");
    const renderAnchoredClauses = (part, anchorKey) => {
      if (!visibleClauses.length || anchorKey == null) return;
      const target = String(anchorKey).trim();
      const targetPart = normPart(part);
      if (!target) return;
      const matches = visibleClauses.filter(
        (c) =>
          !renderedClauses.has(c) &&
          normPart(c.part) === targetPart &&
          String(c.anchor_section_key || "").trim() === target,
      );
      if (matches.length) {
        drawCustomClauseList(matches, { tabular: targetPart === "annexa" });
      }
    };

    /* -------------------------- MAIN AGREEMENT -------------------------- */
    try {
      // Fetch Main Agreement template (matching client's chosen template when templateName is set)
      const mainUrl = `/sgha_template_content/get/${templateYear}/Main Agreement/Section Template`;
      const mainParams = templateName ? { template_name: templateName } : {};
      const mainAgreementResponse = await api.get(mainUrl, {
        params: mainParams,
      });

      if (mainAgreementResponse.data?.data?.content) {
        const content = mainAgreementResponse.data.data.content;
        const parsedContent =
          typeof content === "string" ? JSON.parse(content) : content;

        const renderable = buildArticlesFromTemplate(parsedContent)
          .map((article) => ({
            article,
            sections: orderNumberedSections(article.sections).filter(hasContent),
          }))
          .filter((entry) => entry.sections.length > 0);

        // Draw the banner only when there is something to put under it.
        if (renderable.length) {
          yPos = drawParagraphBanner(doc, yPos, "MAIN AGREEMENT");
        }

        renderable.forEach(({ article, sections }) => {
          yPos = drawParagraphBanner(
            doc,
            yPos,
            `ARTICLE ${article.articleNumber}: ${(article.articleTitle || "").toUpperCase()}`,
          );

          sections.forEach((section) => {
            yPos = drawTemplateSectionHeading(doc, yPos, section);
            renderHtmlBody(section.content);
          });
          renderAnchoredClauses("main", article.articleNumber);
          yPos += 2;
        });
      }
    } catch (error) {
      console.error("Error fetching Main Agreement:", error);
      yPos = drawParagraphBanner(doc, yPos, "MAIN AGREEMENT");
      doc.setFontSize(10);
      doc.setFont("helvetica", "normal");
      yPos = addText(
        "Main Agreement content could not be loaded.",
        margin,
        yPos,
        { fontSize: 10 },
      );
      yPos += 5;
    }

    /* ------------------------------ ANNEX A ------------------------------ */
    yPos = drawParagraphBanner(doc, yPos, "ANNEX A — SELECTED SERVICES");

    if (submission.checkbox_selections) {
      const serviceTypes = submission.checkbox_selections.serviceTypes || {};
      const serviceTypeNames = [];
      if (serviceTypes.comp) serviceTypeNames.push("COMP");
      if (serviceTypes.ramp) serviceTypeNames.push("Ramp");
      if (serviceTypes.cargo) serviceTypeNames.push("Cargo");

      if (serviceTypeNames.length > 0) {
        yPos = addText(
          `Service types: ${serviceTypeNames.join(", ")}`,
          margin,
          yPos,
          { fontSize: 10, fontStyle: "bold" },
        );
        yPos += 3;
      }

      // Process Annex A sections. Selections live on "1.1" / "2.1" keys.
      // Template rows include static (no-checkbox) clauses even when nothing
      // in that subsection is checked — those must still print.
      const isCompletedPdf =
        String(submission?.workflow_status || submission?.status || "").toLowerCase() ===
        "completed";
      const showChangeHighlights =
        !isCompletedPdf && Boolean(submission?.workflow_status);
      const addedAnnexAKeys = new Set(
        showChangeHighlights
          ? (submission?.workflow?.client_changes?.annexA?.added || []).map((c) =>
              String(c?.key || c || "").trim(),
            )
          : [],
      );
      const removedAnnexAKeys = new Set(
        showChangeHighlights
          ? (submission?.workflow?.client_changes?.annexA?.removed || []).map((c) =>
              String(c?.key || c || "").trim(),
            )
          : [],
      );
      const annexAByArticle = collectAnnexASelections(
        submission.checkbox_selections,
      );
      // In preview mode (before Completed), include removed/unchecked clauses
      // from the baseline so they render in red with strikethrough.
      if (showChangeHighlights && removedAnnexAKeys.size > 0) {
        const baselineByArticle = collectAnnexASelections(
          submission?.workflow?.baseline?.checkbox_selections || {},
        );
        Object.entries(baselineByArticle).forEach(([mainNum, secs]) => {
          Object.entries(secs || {}).forEach(([secKey, items]) => {
            Object.entries(items || {}).forEach(([itemKey, val]) => {
              if (val !== true) return;
              const fullKey =
                itemKey.includes(".") && itemKey.split(".").length >= 3
                  ? itemKey
                  : `${secKey}.${itemKey}`;
              if (removedAnnexAKeys.has(itemKey) || removedAnnexAKeys.has(fullKey)) {
                if (!annexAByArticle[mainNum]) annexAByArticle[mainNum] = {};
                if (!annexAByArticle[mainNum][secKey]) annexAByArticle[mainNum][secKey] = {};
                annexAByArticle[mainNum][secKey][itemKey] = true;
              }
            });
          });
        });
      }
      const PDF_ADDED_STYLE = {
        fill: [232, 248, 238],
        textColor: [18, 102, 52],
      };
      const PDF_REMOVED_STYLE = {
        fill: [253, 236, 236],
        textColor: [165, 29, 45],
        strike: true,
      };
      const clauseHighlightStyle = (clauseNum) => {
        if (!showChangeHighlights) return undefined;
        const clean = String(clauseNum || "").replace(/[^0-9a-zA-Z.-]/g, "").trim();
        if (!clean) return undefined;
        if (addedAnnexAKeys.has(clean)) return PDF_ADDED_STYLE;
        if (removedAnnexAKeys.has(clean)) return PDF_REMOVED_STYLE;
        return undefined;
      };
      const templateRows = buildAnnexATemplateRows(
        annexATemplateFields,
        annexAByArticle,
      );
      const sectionKeysForPdf = new Set([
        ...Object.keys(templateRows),
        ...Object.keys(annexAByArticle).flatMap((main) =>
          Object.keys(annexAByArticle[main] || {}).filter((k) =>
            /^\d+\.\d+/.test(k),
          ),
        ),
      ]);
      const sectionsByMain = {};
      sectionKeysForPdf.forEach((sectionKey) => {
        const main = String(sectionKey).split(".")[0];
        if (!/^\d+$/.test(main)) return;
        if (!sectionsByMain[main]) sectionsByMain[main] = [];
        sectionsByMain[main].push(sectionKey);
      });

      Object.keys(sectionsByMain)
        .sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
        .forEach((mainSectionNum) => {
          const mainTitle = finalSectionTitles[mainSectionNum] || "";
          yPos = drawSectionHeading(
            doc,
            yPos,
            `SECTION ${mainSectionNum}. ${mainTitle}`.trim(),
          );

          sectionsByMain[mainSectionNum].sort(naturalSort).forEach((sectionKey) => {
              const sectionData = annexAByArticle[mainSectionNum]?.[sectionKey] || {};
              const hasTemplateRows = !!templateRows[sectionKey]?.length;
              const hasSelections = Object.keys(sectionData).length > 0;
              if (!hasTemplateRows && !hasSelections) return;

              const sectionTitle = finalSectionTitles[sectionKey] || "";
              yPos = drawSubsectionRow(
                doc,
                yPos,
                sectionKey,
                subsectionLabel(sectionKey, sectionTitle) ||
                  sectionTitle ||
                  sectionKey,
              );

              if (hasTemplateRows) {
                templateRows[sectionKey].forEach((row) => {
                  yPos = drawClauseRow(
                    doc,
                    yPos,
                    row.number,
                    row.lines,
                    clauseHighlightStyle(row.number),
                  );
                });
                renderAnchoredClauses("annex_a", sectionKey);
                return;
              }

              const items = Object.keys(sectionData)
                .filter((key) => sectionData[key] === true)
                .sort(naturalSort);

              const mainItems = [];
              const groupedSubItems = {};

              items.forEach((item) => {
                const subItemMatchLetter = item.match(
                  /^(\d+\.\d+\.\d+)\.([a-z]+)$/,
                );
                if (subItemMatchLetter) {
                  const parent = subItemMatchLetter[1];
                  if (!groupedSubItems[parent]) groupedSubItems[parent] = [];
                  groupedSubItems[parent].push(item);
                  return;
                }

                const subItemMatchNumeric = item.match(
                  /^(\d+\.\d+\.\d+)\.(\d+)$/,
                );
                if (subItemMatchNumeric) {
                  const parent = subItemMatchNumeric[1];
                  if (!groupedSubItems[parent]) groupedSubItems[parent] = [];
                  groupedSubItems[parent].push(item);
                  return;
                }

                const specialMatch = item.match(/^(\d+\.\d+\.\d+)-/);
                if (specialMatch) {
                  const parent = specialMatch[1];
                  if (!groupedSubItems[parent]) groupedSubItems[parent] = [];
                  groupedSubItems[parent].push(item);
                  return;
                }

                const mainItemMatch3 = item.match(/^(\d+\.\d+\.\d+)$/);
                if (mainItemMatch3) {
                  mainItems.push(item);
                  groupedSubItems[item] = [];
                  return;
                }

                const mainItemMatch2 = item.match(/^(\d+\.\d+)$/);
                if (mainItemMatch2) {
                  mainItems.push(item);
                  groupedSubItems[item] = [];
                  return;
                }

                mainItems.push(item);
                groupedSubItems[item] = [];
              });

              Object.keys(groupedSubItems).forEach((parent) => {
                if (!mainItems.includes(parent)) mainItems.push(parent);
              });
              mainItems.sort(naturalSort);

              const markerForKey = (key) => {
                const letter = String(key).match(/\.([a-z])$/i);
                if (letter) return `(${letter[1].toLowerCase()})`;
                const num = String(key).match(/\.(\d+)$/);
                if (num) return `${num[1]}.`;
                return "";
              };

              // Rows with the same base clause number are merged into one row.
              const clauseRows = new Map();

              mainItems.forEach((itemKey) => {
                const subItems = groupedSubItems[itemKey] || [];

                // itemKey in checkbox_selections is relative to the section
                // (sectionKey="1.1", itemKey="1" -> "1.1.1"), unless it already
                // contains dots (like "1.1.1"), then it is used directly.
                let fullItemKey =
                  itemKey.includes(".") && itemKey.split(".").length >= 3
                    ? itemKey
                    : `${sectionKey}.${itemKey}`;
                fullItemKey = normalizeKeyForTemplate(fullItemKey, sectionKey);

                let itemText = getItemText(fullItemKey);
                if (!itemText) {
                  itemText = getItemText(
                    normalizeKeyForTemplate(itemKey, sectionKey),
                  );
                }

                if (!itemText) {
                  console.warn(
                    `[PDF] No text found for item: ${itemKey} (fullKey: ${fullItemKey})`,
                  );
                }

                const lines = parseClauseLines(itemText || "");
                subItems.sort(naturalSort).forEach((subItem) => {
                  let fullSubItemKey =
                    subItem.includes(".") && subItem.split(".").length >= 4
                      ? subItem
                      : `${fullItemKey}.${subItem.split(".").pop()}`;
                  fullSubItemKey = normalizeKeyForTemplate(
                    fullSubItemKey,
                    sectionKey,
                  );

                  let subItemText = getItemText(fullSubItemKey);
                  if (!subItemText) {
                    subItemText = getItemText(
                      normalizeKeyForTemplate(
                        `${fullItemKey}.${subItem.split(".").pop()}`,
                        sectionKey,
                      ),
                    );
                  }
                  if (!subItemText) {
                    subItemText = getItemText(
                      normalizeKeyForTemplate(subItem, sectionKey),
                    );
                  }

                  const marker = markerForKey(fullSubItemKey);
                  const parsed = parseClauseLines(subItemText || "");
                  if (!parsed.length) {
                    if (marker) {
                      lines.push({
                        indent: /^\d+\.$/.test(marker) ? 2 : 1,
                        text: marker,
                      });
                    }
                    return;
                  }
                  parsed.forEach((line, index) => {
                    let value = line.text;
                    const hasMarker =
                      /^\([a-z]\)(?:\s|$)/i.test(value) ||
                      /^(?:[1-9]|1\d|20)\.\s/.test(value);
                    if (index === 0 && marker && !hasMarker) {
                      value = `${marker} ${value}`.trim();
                    }
                    const indent = /^(?:[1-9]|1\d|20)\.\s/.test(value)
                      ? 2
                      : Math.max(line.indent || 0, 1);
                    lines.push({ indent, text: value });
                  });
                });

                // Keep only the clean number in the left column; move any
                // glued marker such as "(a)" into the text.
                const { number: baseNumber, markers } =
                  splitClauseNumber(fullItemKey);
                prefixKeyMarker(lines, markers);
                if (clauseRows.has(baseNumber)) {
                  clauseRows.get(baseNumber).push(...lines);
                } else {
                  clauseRows.set(baseNumber, lines);
                }
              });

              clauseRows.forEach((rowLines, num) => {
                yPos = drawClauseRow(doc, yPos, num, rowLines);
              });
              renderAnchoredClauses("annex_a", sectionKey);
            });
          renderAnchoredClauses("annex_a", mainSectionNum);
        });
    }

    /* ------------------------------ ANNEX B ------------------------------ */
    yPos = drawParagraphBanner(doc, yPos, "ANNEX B — AGREED TERMS");

    try {
      // Fetch Annex B variables first (needed for substitution in template)
      const variablesResponse = await api.get(
        `/api/client/annex-a-submissions/${submission.submission_id}/variables/template`,
      );
      const variables = variablesResponse.data?.data?.variables || {};
      const templateVariables =
        variablesResponse.data?.data?.templateVariables || [];
      if (includeAircraftPrices && variables.additional_charges) {
        try {
          const charges = parseAdditionalChargesList(
            variables.additional_charges,
          );
          if (chargesNeedCatalogFallback(charges)) {
            const chargeCatalog = await loadAdditionalChargesCatalog();
            variables.additional_charges = enrichAdditionalChargesWithCatalog(
              charges,
              chargeCatalog,
            );
          }
        } catch (enrichErr) {
          console.error(
            "[PDF] Failed to parse additional charges for enrichment:",
            enrichErr,
          );
        }
      }

      // Fetch Annex B Section Template and render content with tables (like Add New SGHA Annex B step)
      let annexBBodyRendered = false;
      try {
        const annexBUrl = `/sgha_template_content/get/${templateYear}/Annex B/Section Template`;
        const annexBParams = templateName
          ? { template_name: templateName }
          : {};
        const annexBTemplateRes = await api.get(annexBUrl, {
          params: annexBParams,
        });
        if (annexBTemplateRes.data?.data?.content) {
          const content = annexBTemplateRes.data.data.content;
          const parsedContent =
            typeof content === "string" ? JSON.parse(content) : content;

          const sections = buildArticlesFromTemplate(parsedContent, {
            annexAAware: true,
          });

          if (DEBUG_RAW_ANNEX_B) {
            sections
              .filter((a) => Number(a.articleNumber) >= 9)
              .forEach((a) =>
                a.sections.forEach((s) =>
                  console.log("[RAW]", a.articleNumber, s.sectionNumber, s.content),
                ),
              );
          }

          // List numbering carries across all sections of one article, so a plain
          // <ol> in Article 14 is drawn 14.1, 14.2 ... and Annex A sections that
          // follow Article 1 continue Article 1's counter (1.2, 1.3 ...).
          let bodyNumbering = createNumberingContext("");

          // Annex A sections inside an article are drawn 1, 2, 3… rather than in stored order.
          orderAnnexASectionRun(sections).forEach((article) => {
            if (!article.annexASection) {
              bodyNumbering = createNumberingContext(article.articleNumber);
            }

            // Skip Annex B articles that have no actual text/table content to avoid heading-only pages
            const nonEmptySections = orderNumberedSections(article.sections).filter(hasContent);
            if (nonEmptySections.length === 0) return;

            annexBBodyRendered = true;
            if (article.annexASection) {
              yPos = drawSectionHeading(
                doc,
                yPos,
                `SECTION ${article.articleNumber}. ${article.articleTitle || ""}`.trim(),
              );
            } else {
              yPos = drawParagraphBanner(
                doc,
                yPos,
                `PARAGRAPH ${article.articleNumber}: ${(article.articleTitle || "").toUpperCase()}`,
              );
            }

            const seenSectionContent = new Set();
            nonEmptySections.forEach((section) => {
              const contentKey = sectionContentKey(section);
              if (seenSectionContent.has(contentKey)) return;
              seenSectionContent.add(contentKey);
              yPos = drawTemplateSectionHeading(doc, yPos, section);
              if (section.content) {
                const parts = splitAnnexBContentByVariables(
                  inlineAnnexBValues(section.content, variables),
                );
                doc.setFontSize(10);
                doc.setFont("helvetica", "normal");
                parts.forEach((part) => {
                  if (!part.isTable) {
                    const blocks = collapseRepeatedArticleBlocks(
                      renumberRepeatedParagraphs(
                        parseAgreementDocument(part.content || "", {
                          numbering: bodyNumbering,
                        }),
                      ),
                    );
                    if (blocks.length) {
                      yPos = drawAgreementBlocks(doc, yPos, blocks, {
                        signatureRuns,
                      });
                      yPos += 2;
                    }
                    return;
                  }
                  if (part.tableType === "annex_a_selection") {
                    yPos = addText(
                      "(See Annex A - Selected Services above)",
                      margin,
                      yPos,
                      { fontSize: 10 },
                    );
                    yPos += 4;
                    return;
                  }
                  if (part.tableType === "aircraft_options") {
                    try {
                      let data = variables.aircraft_options;
                      if (data == null) return;
                      data = typeof data === "string" ? JSON.parse(data) : data;
                      const rows = Array.isArray(data)
                        ? data.map((a) =>
                            aircraftOptionsTableRow(
                              a,
                              includeAircraftPrices,
                              priceCurrency,
                            ),
                          )
                        : [
                            aircraftOptionsTableRow(
                              data,
                              includeAircraftPrices,
                              priceCurrency,
                            ),
                          ];
                      if (rows.length === 0) return;
                      const aircraftSpec = aircraftOptionsTableSpec(
                        includeAircraftPrices,
                        priceCurrency,
                      );
                      checkPageBreak(20);
                      yPos = drawSimpleTable(
                        margin,
                        yPos,
                        aircraftSpec.headers,
                        rows,
                        aircraftSpec.widths,
                        { fontSize: 8, rowHeight: 7 },
                      );
                    } catch (e) {
                      console.error(
                        "[PDF Annex B] Failed to render aircraft_options table, falling back to text:",
                        e,
                      );
                      yPos = addText(
                        String(variables.aircraft_options || "N/A"),
                        margin,
                        yPos,
                        { fontSize: 10 },
                      );
                      yPos += 5;
                    }
                    return;
                  }
                  if (part.tableType === "additional_charges") {
                    try {
                      const arr = parseAdditionalChargesList(
                        variables.additional_charges,
                      );
                      const rows = arr.map((c, i) =>
                        additionalChargesTableRow(
                          c,
                          i,
                          includeAircraftPrices,
                          priceCurrency,
                        ),
                      );
                      if (rows.length === 0) return;
                      const spec = additionalChargesTableSpec(
                        includeAircraftPrices,
                      );
                      checkPageBreak(15 + rows.length * 7);
                      yPos = drawSimpleTable(
                        margin,
                        yPos,
                        spec.headers,
                        rows,
                        spec.widths,
                        { fontSize: 8, rowHeight: 7 },
                      );
                    } catch (e) {
                      console.error(
                        "[PDF Annex B] Failed to render additional_charges table, falling back to text:",
                        e,
                      );
                      yPos = addText(
                        String(variables.additional_charges || "N/A"),
                        margin,
                        yPos,
                        { fontSize: 10 },
                      );
                      yPos += 5;
                    }
                    return;
                  }
                  if (part.tableType === "variable" && part.variableName) {
                    const val = variables[part.variableName];
                    if (val === undefined || val === null || val === "") return;
                    const displayName = part.variableName
                      .replace(/_/g, " ")
                      .replace(/\b\w/g, (l) => l.toUpperCase());
                    const valueStr =
                      typeof val === "object" ? JSON.stringify(val) : String(val);
                    const label = `${displayName}:`;
                    doc.setFontSize(10);
                    doc.setFont("helvetica", "bold");
                    doc.text(label, margin, yPos);
                    const labelW = Math.min(95, doc.getTextWidth(label) + 2);
                    doc.setFont("helvetica", "normal");
                    const valueLines = doc.splitTextToSize(
                      valueStr,
                      Math.max(24, maxWidth - labelW),
                    );
                    (valueLines.length ? valueLines : [""]).forEach((line, i) => {
                      if (i > 0) {
                        checkPageBreak(6);
                        yPos += 5;
                      }
                      doc.text(line, margin + labelW, yPos);
                    });
                    yPos += 5;
                  }
                });
                yPos += 3;
              }
            });
            renderAnchoredClauses("annex_b", article.articleNumber);
            yPos += 2;
          });
        }
      } catch (annexBErr) {
        console.warn(
          "Annex B template not loaded, falling back to variables list:",
          annexBErr,
        );
      }

      if (variablesResponse.data?.data) {
        // Display custom variables as fallback/supplement (excluding reserved ones)
        const reservedVariables = [
          "annex_a_selection",
          "aircraft_options",
          "additional_charges",
        ];
        const customVars = templateVariables.filter(
          (v) => !reservedVariables.includes(v),
        );
        const filledCustomVars = customVars.filter((varName) => {
          const varValue = variables[varName];
          return varValue !== undefined && varValue !== null && varValue !== "";
        });
        if (filledCustomVars.length > 0) {
          yPos = drawParagraphBanner(doc, yPos, "ADDITIONAL DETAILS");
          const detailRows = filledCustomVars.map((varName) => {
            const varValue = variables[varName];
            const displayName = varName
              .replace(/_/g, " ")
              .replace(/\b\w/g, (l) => l.toUpperCase());
            const valueStr =
              typeof varValue === "object"
                ? JSON.stringify(varValue)
                : String(varValue);
            return { label: `${displayName}:`, value: valueStr };
          });
          doc.setFontSize(10);
          doc.setFont("helvetica", "bold");
          const labelCol = Math.min(
            95,
            Math.max(
              36,
              ...detailRows.map((row) => doc.getTextWidth(row.label) + 2),
            ),
          );
          detailRows.forEach((row) => {
            checkPageBreak(8);
            doc.setFont("helvetica", "bold");
            doc.setFontSize(10);
            doc.text(row.label, margin, yPos);
            doc.setFont("helvetica", "normal");
            const valueLines = doc.splitTextToSize(
              row.value,
              Math.max(24, maxWidth - labelCol),
            );
            (valueLines.length ? valueLines : [""]).forEach((line, i) => {
              if (i > 0) {
                checkPageBreak(6);
                yPos += 5;
              }
              doc.text(line, margin + labelCol, yPos);
            });
            yPos += 5;
          });
          yPos += 2;
        }

        // Bullet lists only when the Annex B template did not already draw these tables.
        if (!annexBBodyRendered && variables.aircraft_options) {
          checkPageBreak(20);
          doc.setFontSize(11);
          doc.setFont("helvetica", "bold");
          doc.text("Aircraft options", margin, yPos);
          yPos += 6;

          try {
            const aircraftData =
              typeof variables.aircraft_options === "string"
                ? JSON.parse(variables.aircraft_options)
                : variables.aircraft_options;

            if (Array.isArray(aircraftData) && aircraftData.length > 0) {
              doc.setFontSize(9);
              doc.setFont("helvetica", "normal");
              aircraftData.forEach((aircraft) => {
                checkPageBreak(10);
                const aircraftLine = `• ${aircraftOptionsCategoryLabel(aircraft)}`;
                yPos = addText(aircraftLine, margin + 5, yPos, { fontSize: 9 });
              });
            } else if (typeof aircraftData === "object") {
              doc.setFontSize(9);
              doc.setFont("helvetica", "normal");
              checkPageBreak(10);
              yPos = addText(
                `• ${aircraftOptionsCategoryLabel(aircraftData)}`,
                margin + 5,
                yPos,
                { fontSize: 9 },
              );
            }
          } catch (e) {
            doc.setFontSize(9);
            doc.setFont("helvetica", "normal");
            yPos = addText(
              String(variables.aircraft_options),
              margin + 5,
              yPos,
              { fontSize: 9 },
            );
          }
          yPos += 5;
        }

        // Display additional charges if available
        if (!annexBBodyRendered && variables.additional_charges) {
          checkPageBreak(20);
          doc.setFontSize(11);
          doc.setFont("helvetica", "bold");
          doc.text("Additional Charges", margin, yPos);
          yPos += 6;

          try {
            const chargesData = parseAdditionalChargesList(
              variables.additional_charges,
            );

            if (chargesData.length > 0) {
              const spec = additionalChargesTableSpec(includeAircraftPrices);
              const rows = chargesData.map((c, i) =>
                additionalChargesTableRow(
                  c,
                  i,
                  includeAircraftPrices,
                  priceCurrency,
                ),
              );
              yPos = drawSimpleTable(
                margin,
                yPos,
                spec.headers,
                rows,
                spec.widths,
                { fontSize: 8, rowHeight: 7 },
              );
            } else if (
              variables.additional_charges &&
              typeof variables.additional_charges === "object" &&
              !Array.isArray(variables.additional_charges)
            ) {
              doc.setFontSize(9);
              doc.setFont("helvetica", "normal");
              Object.entries(variables.additional_charges).forEach(
                ([key, value]) => {
                  checkPageBreak(10);
                  const line = `• ${key}: ${value}`;
                  yPos = addText(line, margin + 5, yPos, { fontSize: 9 });
                },
              );
            }
          } catch (e) {
            doc.setFontSize(9);
            doc.setFont("helvetica", "normal");
            yPos = addText(
              String(variables.additional_charges),
              margin + 5,
              yPos,
              { fontSize: 9 },
            );
          }
          yPos += 5;
        }
      }
    } catch (error) {
      console.error("Error fetching Annex B data:", error);
      doc.setFontSize(10);
      doc.setFont("helvetica", "normal");
      yPos = addText("Annex B data could not be loaded.", margin, yPos, {
        fontSize: 10,
      });
    }

    // Fallback only for any custom clauses without a matching section anchor.
    const remainingClauses = visibleClauses.filter((c) => !renderedClauses.has(c));
    if (remainingClauses.length) {
      yPos = drawSectionHeading(
        doc,
        yPos,
        previewClauses ? "Custom clauses (preview)" : "Custom clauses (approved)",
      );
      drawCustomClauseList(remainingClauses);
    }

    // One signature section at the end. Template text is reused when a
    // document already contains it; otherwise the standard closing block is added.
    const signatureLines = signatureRuns.length
      ? signatureRuns[signatureRuns.length - 1]
      : defaultClosingSignatureLines(coverModel);
    yPos = drawSignatureSection(doc, yPos, signatureLines);

    // Letterhead (logo, top right), footer strip, and page number on every page.
    const loadImageDataUrl = async (src) => {
      const response = await fetch(src);
      if (!response.ok) return null;
      const blob = await response.blob();
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    };
    let logoDataURL = null;
    let footerDataURL = null;
    try {
      logoDataURL = await loadImageDataUrl(logoImage);
    } catch (error) {
      console.error("Error loading letterhead logo:", error);
    }
    try {
      footerDataURL = await loadImageDataUrl(footerImage);
    } catch (error) {
      console.error("Error loading PDF footer image:", error);
    }
    applyLetterhead(doc, logoDataURL, footerDataURL);

    const fileName = buildSubmissionPdfFileName(submission);
    try {
      doc.setProperties({
        title: fileName.replace(/\.pdf$/i, ""),
        subject: "SGHA Annex B submission",
      });
    } catch (e) {
      // Title is optional; download name still applies.
    }
    const pdfBlob = doc.output("blob");
    if (openInNewTab) {
      const pdfUrl = URL.createObjectURL(pdfBlob);
      window.open(pdfUrl, "_blank");
      setTimeout(() => URL.revokeObjectURL(pdfUrl), 100);
    } else {
      doc.save(fileName);
    }
  } catch (error) {
    console.error("Error generating PDF:", error);
    throw error instanceof Error
      ? error
      : new Error("Failed to generate PDF. Please try again.");
  }
};