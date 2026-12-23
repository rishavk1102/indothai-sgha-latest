import React, { useEffect, useState } from "react";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { InputTextarea } from "primereact/inputtextarea";
import {
  CLAUSE_SOURCES,
  addAirportCustomClause,
  clauseNumberLabel,
  effectiveClauseBody,
  effectiveClauseTitle,
  listActiveAirportClauses,
  updateAirportCustomClause,
  withdrawAirportCustomClause,
} from "../utils/customClauses";
import { useAuth } from "../context/AuthContext";

const PART_LABELS = {
  Main: "Main Agreement",
  AnnexA: "Annex A",
  AnnexB: "Annex B",
};

const STATUS_LABELS = {
  pending: "Pending",
  approved: "Approved",
  declined: "Declined",
};

const STATUS_CLASSES = {
  pending: "bg-warning text-dark",
  approved: "bg-success",
  declined: "bg-danger",
};

/**
 * Propose/edit/withdraw custom clauses for clients, and add/edit/remove
 * IndoThai's approved clauses while an admin prepares an SGHA.
 */
export default function ProposeCustomClause({
  airportId = null,
  part = "Main",
  anchorSectionKey = null,
  onChange = null,
}) {
  const { role } = useAuth();
  const isClient = role === "Client";
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [finalNumber, setFinalNumber] = useState("");
  const [tick, setTick] = useState(0);

  const currentAnchor =
    anchorSectionKey != null && String(anchorSectionKey).trim() !== ""
      ? String(anchorSectionKey).trim()
      : null;
  const partClauses = listActiveAirportClauses(airportId).filter((c) => {
    if (String(c.part) !== String(part)) return false;
    if (!currentAnchor) return true;
    const clauseAnchor =
      c.anchorSectionKey != null && String(c.anchorSectionKey).trim() !== ""
        ? String(c.anchorSectionKey).trim()
        : null;
    return clauseAnchor === currentAnchor;
  });
  // During admin preparation only IndoThai's own clauses are editable here.
  // Client proposals are decided in the round-trip Custom clauses tab.
  const indoThaiClauses = partClauses.filter(
    (c) => c.source === CLAUSE_SOURCES.indothai,
  );
  const clientClauses = isClient
    ? partClauses.filter((c) => c.source !== CLAUSE_SOURCES.indothai)
    : [];

  useEffect(() => {
    // re-read when parent page changes
    setTick((n) => n + 1);
  }, [airportId, part, anchorSectionKey, isClient]);

  const notify = () => {
    setTick((n) => n + 1);
    if (typeof onChange === "function") onChange();
  };

  const openNew = () => {
    setEditingId(null);
    setTitle("");
    setBody("");
    setFinalNumber("");
    setOpen(true);
  };

  const openEdit = (clause) => {
    setEditingId(clause.localId);
    setTitle(effectiveClauseTitle(clause));
    setBody(effectiveClauseBody(clause));
    setFinalNumber(clauseNumberLabel(clause));
    setOpen(true);
  };

  const canSave =
    !!title.trim() &&
    !!body.trim() &&
    airportId != null &&
    (isClient || !!finalNumber.trim());

  const save = () => {
    const t = title.trim();
    const b = body.trim();
    const number = finalNumber.trim();
    if (!t || !b || airportId == null) return;
    if (!isClient && !number) return;
    if (editingId) {
      const existing = listActiveAirportClauses(airportId).find(
        (c) => c.localId === editingId,
      );
      if (!existing) return;
      if (isClient && existing.status !== "pending") return;
      updateAirportCustomClause(airportId, editingId, {
        title: t,
        body: b,
        ...(isClient ? {} : { finalNumber: number }),
      });
    } else if (isClient) {
      addAirportCustomClause(airportId, {
        part,
        anchorSectionKey,
        title: t,
        body: b,
        source: CLAUSE_SOURCES.client,
        status: "pending",
      });
    } else {
      addAirportCustomClause(airportId, {
        part,
        anchorSectionKey,
        title: t,
        body: b,
        source: CLAUSE_SOURCES.indothai,
        status: "approved",
        finalNumber: number,
      });
    }
    setOpen(false);
    notify();
  };

  if (!role) return null;

  return (
    <div className="propose-custom-clause mt-3 mb-2" data-tick={tick}>
      <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
        <Button
          type="button"
          label={isClient ? "Propose a custom clause" : "Add a custom clause"}
          icon="pi pi-plus"
          size="small"
          outlined
          severity="secondary"
          onClick={openNew}
          disabled={airportId == null}
        />
        {!isClient && indoThaiClauses.length > 0 && (
          <span className="small text-muted">
            {indoThaiClauses.length} IndoThai clause
            {indoThaiClauses.length > 1 ? "s" : ""} on this document part (sent
            as approved)
          </span>
        )}
        {isClient && clientClauses.some((c) => c.status === "pending") && (
          <span className="small text-muted">
            {clientClauses.filter((c) => c.status === "pending").length} pending
            on this document part (admin assigns final number)
          </span>
        )}
      </div>

      {indoThaiClauses.length > 0 && (
        <ul className="list-unstyled mb-2">
          {indoThaiClauses.map((c) => (
            <li
              key={c.localId}
              className="border border-success-subtle rounded px-2 py-2 mb-2 bg-white small"
            >
              <div className="d-flex justify-content-between gap-2">
                <div>
                  <strong>
                    {clauseNumberLabel(c)
                      ? `${clauseNumberLabel(c)} `
                      : ""}
                    {effectiveClauseTitle(c)}
                  </strong>
                  <span className="badge bg-success ms-2">
                    {isClient ? "IndoThai clause" : "Approved"}
                  </span>
                  {c.anchorSectionKey ? (
                    <div className="text-muted">Section {c.anchorSectionKey}</div>
                  ) : null}
                  <div className="mt-1" style={{ whiteSpace: "pre-wrap" }}>
                    {effectiveClauseBody(c)}
                  </div>
                </div>
                {!isClient && (
                  <div className="d-flex flex-column gap-1">
                    <Button
                      type="button"
                      label="Edit"
                      size="small"
                      text
                      onClick={() => openEdit(c)}
                    />
                    <Button
                      type="button"
                      label="Delete"
                      size="small"
                      text
                      severity="danger"
                      onClick={() => {
                        withdrawAirportCustomClause(airportId, c.localId);
                        notify();
                      }}
                    />
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {isClient && clientClauses.length > 0 && (
        <ul className="list-unstyled mb-0">
          {clientClauses.map((c) => {
            const isPending = c.status === "pending";
            const status = STATUS_LABELS[c.status] || c.status;
            return (
              <li
                key={c.localId}
                className="border rounded px-2 py-2 mb-2 bg-white small"
              >
                <div className="d-flex justify-content-between gap-2">
                  <div>
                    <strong>
                      {c.clientTempCode}: {effectiveClauseTitle(c)}
                    </strong>
                    <span
                      className={`badge ms-2 ${
                        STATUS_CLASSES[c.status] || "bg-secondary"
                      }`}
                    >
                      {status}
                    </span>
                    {c.status === "approved" && c.finalNumber && (
                      <span className="small text-muted ms-2">
                        as clause {c.finalNumber}
                      </span>
                    )}
                    {c.anchorSectionKey ? (
                      <div className="text-muted">
                        Section {c.anchorSectionKey}
                      </div>
                    ) : null}
                    <div className="mt-1" style={{ whiteSpace: "pre-wrap" }}>
                      {effectiveClauseBody(c)}
                    </div>
                    {c.status === "declined" && c.declineReason && (
                      <div className="text-danger mt-1">
                        Reason: {c.declineReason}
                      </div>
                    )}
                  </div>
                  {isPending && (
                    <div className="d-flex flex-column gap-1">
                      <Button
                        type="button"
                        label="Edit"
                        size="small"
                        text
                        onClick={() => openEdit(c)}
                      />
                      <Button
                        type="button"
                        label="Withdraw"
                        size="small"
                        text
                        severity="danger"
                        onClick={() => {
                          withdrawAirportCustomClause(airportId, c.localId);
                          notify();
                        }}
                      />
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <Dialog
        visible={open}
        onHide={() => setOpen(false)}
        header={
          editingId
            ? "Edit custom clause"
            : isClient
              ? "Propose a custom clause"
              : "Add a custom clause"
        }
        style={{ width: "32rem" }}
        modal
        className="sgha-agreement-dialog"
        footer={
          <div className="d-flex justify-content-end gap-2">
            <Button
              label="Cancel"
              className="p-button-text"
              onClick={() => setOpen(false)}
            />
            <Button
              label="Save"
              severity="warning"
              onClick={save}
              disabled={!canSave}
            />
          </div>
        }
      >
        {isClient ? (
          <p className="small text-muted mb-3">
            Temporary code is assigned now (C1, C2…). An admin will set the final
            clause number after you submit.
          </p>
        ) : (
          <p className="small text-muted mb-3">
            This clause is for {PART_LABELS[part] || part}. It will be sent with
            the SGHA as IndoThai&apos;s approved clause.
          </p>
        )}
        <label className="form-label" htmlFor="custom-clause-title">
          Title
        </label>
        <InputText
          id="custom-clause-title"
          className="w-100 mb-3"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Short title"
        />
        <label className="form-label" htmlFor="custom-clause-body">
          Clause text
        </label>
        <InputTextarea
          id="custom-clause-body"
          className="w-100"
          rows={5}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Clause wording"
        />
        {!isClient && (
          <>
            <label
              className="form-label mt-3"
              htmlFor="custom-clause-number"
            >
              Clause number
            </label>
            <InputText
              id="custom-clause-number"
              className="w-100"
              placeholder="e.g. 1.12"
              value={finalNumber}
              onChange={(e) => setFinalNumber(e.target.value)}
            />
          </>
        )}
      </Dialog>
    </div>
  );
}
