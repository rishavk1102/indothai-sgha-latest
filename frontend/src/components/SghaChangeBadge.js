import React from "react";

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
  const pill = (text, c) => (
    <span
      className="badge rounded-pill"
      style={{ background: c.soft, color: c.color, border: `1px solid ${c.color}` }}
    >
      {text}
    </span>
  );
  return (
    <span className="d-inline-flex gap-1 ms-1 align-items-center">
      {added > 0 && pill(`+${added}`, ADD)}
      {removed > 0 && pill(`−${removed}`, REM)}
    </span>
  );
}

export function SghaChangeLegend({ added = 0, removed = 0 }) {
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
        <i className="pi pi-check-square text-primary" /> Ticked by IndoThai
      </span>
      <span className="d-inline-flex align-items-center gap-1">
        {swatch(ADD, true)} Added by you
      </span>
      <span className="d-inline-flex align-items-center gap-1">
        {swatch(REM, true)} Unchecked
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
