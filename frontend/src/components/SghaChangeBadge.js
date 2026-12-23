import React, { useEffect, useState } from "react";
import {
  countCustomClausesBySection,
  CUSTOM_CLAUSES_CHANGED_EVENT,
} from "../utils/customClauses";

const ADD = { color: "#1e7b34", soft: "#e6f4ea" };
const REM = { color: "#c0392b", soft: "#fce7e4" };

/** Box around a point the client added ("add") or unticked ("rem"). */
export function sghaChangeStyle(state) {
  if (state !== "add" && state !== "rem") return undefined;
  const c = state === "add" ? ADD : REM;
  return {
    background: c.soft,
    boxShadow: `inset 0 0 0 1.5px ${c.color}`,
    borderRadius: 8,
    padding: "6px 8px",
  };
}

/** Same box for a table row (Bootstrap cells paint their own background). */
export function sghaChangeRowStyle(state) {
  if (state !== "add" && state !== "rem") return undefined;
  const c = state === "add" ? ADD : REM;
  return {
    "--bs-table-bg": c.soft,
    "--bs-table-accent-bg": c.soft,
    outline: `1.5px solid ${c.color}`,
    outlineOffset: "-1.5px",
  };
}

/** "+2 −1" next to a section, airport or row. Renders nothing when there are no changes. */
export default function SghaChangeBadge({ added = 0, removed = 0, emptyLabel = null }) {
  if (!added && !removed) {
    return emptyLabel ? <span className="text-muted small">{emptyLabel}</span> : null;
  }
  const tip = [added > 0 && `${added} added`, removed > 0 && `${removed} removed`]
    .filter(Boolean)
    .join(", ");
  const pill = (text, c) => (
    <span
      className="badge rounded-pill"
      style={{ background: c.soft, color: c.color, border: `1px solid ${c.color}` }}
    >
      {text}
    </span>
  );
  return (
    <span className="d-inline-flex gap-1 ms-1 align-items-center" title={tip}>
      {added > 0 && pill(`+${added}`, ADD)}
      {removed > 0 && pill(`−${removed}`, REM)}
    </span>
  );
}

/** Group Annex A clause key (e.g. "2.1.3.1") into its section label ("Section 2.1"). */
function annexASectionKey(clauseKey) {
  const parts = String(clauseKey || "").split(".").filter(Boolean);
  if (parts.length >= 2) return `Section ${parts[0]}.${parts[1]}`;
  if (parts.length === 1) return `Section ${parts[0]}`;
  return "Annex A";
}

/**
 * Grouped, high-clarity summary of client changes by section (Annex A + Annex B).
 * Used in both Admin SGHA Applications and Client Submission Inbox.
 */
export function SectionChangeSummary({ changes, compact = false }) {
  const aAdded = changes?.annexA?.added || [];
  const aRemoved = changes?.annexA?.removed || [];
  const bAdded = changes?.annexB?.added || [];
  const bRemoved = changes?.annexB?.removed || [];

  const totalAdded = aAdded.length + bAdded.length;
  const totalRemoved = aRemoved.length + bRemoved.length;
  if (!totalAdded && !totalRemoved) return null;

  const groupMap = new Map();
  const push = (group, type, key, text) => {
    if (!groupMap.has(group)) groupMap.set(group, { title: group, added: [], removed: [] });
    groupMap.get(group)[type].push({ key, text });
  };
  aAdded.forEach((c) => push(annexASectionKey(c.key), "added", c.key, c.text || ""));
  aRemoved.forEach((c) => push(annexASectionKey(c.key), "removed", c.key, c.text || ""));
  bAdded.forEach((a) => push("Annex B — Aircraft", "added", "", a.label || a.id || ""));
  bRemoved.forEach((a) => push("Annex B — Aircraft", "removed", "", a.label || a.id || ""));

  const groups = [...groupMap.values()];

  return (
    <div className="d-flex flex-column gap-2">
      {!compact && (
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 pb-2 border-bottom">
          <div className="fw-semibold small">
            {groups.length} section{groups.length === 1 ? "" : "s"} changed
          </div>
          <div className="d-flex align-items-center gap-2 small">
            {totalAdded > 0 && (
              <span className="badge rounded-pill" style={{ background: ADD.soft, color: ADD.color, border: `1px solid ${ADD.color}` }}>
                +{totalAdded} added
              </span>
            )}
            {totalRemoved > 0 && (
              <span className="badge rounded-pill" style={{ background: REM.soft, color: REM.color, border: `1px solid ${REM.color}` }}>
                −{totalRemoved} removed
              </span>
            )}
          </div>
        </div>
      )}
      {groups.map((g) => (
        <div key={g.title} className="border rounded bg-white p-2">
          <div className="d-flex align-items-center justify-content-between gap-2 mb-2">
            <span className="fw-semibold small">{g.title}</span>
            <SghaChangeBadge added={g.added.length} removed={g.removed.length} />
          </div>
          <div className="d-flex flex-column gap-1">
            {g.added.map((item, i) => (
              <div
                key={`a-${item.key}-${i}`}
                className="d-flex align-items-start gap-2 small"
                style={sghaChangeStyle("add")}
              >
                <span className="badge rounded-pill text-bg-success flex-shrink-0">Added</span>
                {item.key && <span className="fw-semibold font-monospace text-nowrap">{item.key}</span>}
                <span className="flex-grow-1">{item.text}</span>
              </div>
            ))}
            {g.removed.map((item, i) => (
              <div
                key={`r-${item.key}-${i}`}
                className="d-flex align-items-start gap-2 small"
                style={sghaChangeStyle("rem")}
              >
                <span className="badge rounded-pill text-bg-danger flex-shrink-0">Removed</span>
                {item.key && <span className="fw-semibold font-monospace text-nowrap">{item.key}</span>}
                <span className="flex-grow-1">{item.text}</span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export function SghaChangeLegend({
  added = 0,
  removed = 0,
  baseLabel = "Ticked by IndoThai",
  addedLabel = "Added by you",
  removedLabel = "Unchecked",
}) {
  const swatch = (c, filled) => (
    <span
      style={{
        display: "inline-block",
        width: 14,
        height: 14,
        borderRadius: 4,
        background: filled ? c.soft : "#fff",
        boxShadow: `inset 0 0 0 1.5px ${c.color}`,
      }}
    />
  );
  const total = added + removed;
  return (
    <div className="d-flex flex-wrap align-items-center gap-3 small mb-2 px-1">
      <span className="d-inline-flex align-items-center gap-1">
        <span
          className="d-inline-flex align-items-center justify-content-center"
          style={{ width: 14, height: 14, borderRadius: 4, background: "#924a97", color: "#fff" }}
        >
          <i className="pi pi-check" style={{ fontSize: 9 }} />
        </span>
        {baseLabel}
      </span>
      <span className="d-inline-flex align-items-center gap-1">
        {swatch(ADD, true)} {addedLabel}
      </span>
      <span className="d-inline-flex align-items-center gap-1">
        {swatch(REM, true)} {removedLabel}
      </span>
      <span className="ms-auto text-muted">
        {total ? (
          <>
            {total} change{total === 1 ? "" : "s"}
            <SghaChangeBadge added={added} removed={removed} />
          </>
        ) : (
          "No changes yet"
        )}
      </span>
    </div>
  );
}

const CLAUSE_PILL = { color: "#7b3f98", soft: "#f3e8f8" };

/** Live map of sectionKey -> { active, removed } custom clause counts for one part. */
export function useSectionCustomClauses(airportId, part) {
  const [counts, setCounts] = useState(() => countCustomClausesBySection(airportId, part));

  useEffect(() => {
    const refresh = () => setCounts(countCustomClausesBySection(airportId, part));
    refresh();
    window.addEventListener(CUSTOM_CLAUSES_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(CUSTOM_CLAUSES_CHANGED_EVENT, refresh);
  }, [airportId, part]);

  return counts;
}

/** Compact left-nav indicator when custom clauses are added/edited or removed in a section. */
export function CustomClauseNavBadge({ active = 0, removed = 0 }) {
  if (!active && !removed) return null;
  const pill = (text, tone, title) => (
    <span
      title={title}
      style={{
        display: "inline-flex",
        alignItems: "center",
        padding: "1px 6px",
        borderRadius: 999,
        fontSize: "0.7rem",
        fontWeight: 600,
        lineHeight: 1.35,
        background: tone.soft,
        color: tone.color,
        border: `1px solid ${tone.color}`,
        whiteSpace: "nowrap",
      }}
    >
      {text}
    </span>
  );
  return (
    <span className="d-inline-flex align-items-center gap-1 flex-shrink-0">
      {active > 0 &&
        pill(
          `+${active}C`,
          CLAUSE_PILL,
          `${active} custom clause${active === 1 ? "" : "s"} in this section`,
        )}
      {removed > 0 &&
        pill(
          `−${removed}C`,
          REM,
          `${removed} custom clause${removed === 1 ? "" : "s"} removed from this section`,
        )}
    </span>
  );
}
