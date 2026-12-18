import React, { useEffect, useState } from "react";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { InputTextarea } from "primereact/inputtextarea";
import {
  addAirportCustomClause,
  listActiveAirportClauses,
  updateAirportCustomClause,
  withdrawAirportCustomClause,
} from "../utils/customClauses";
import { useAuth } from "../context/AuthContext";

/**
 * Minimal propose/edit/withdraw UI — uses existing PrimeReact patterns, no tour restyle.
 */
export default function ProposeCustomClause({
  airportId = null,
  part = "Main",
  anchorSectionKey = null,
  onChange = null,
}) {
  const { role } = useAuth();
  const [open, setOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [tick, setTick] = useState(0);

  const clauses = listActiveAirportClauses(airportId).filter(
    (c) => String(c.part) === String(part),
  );

  useEffect(() => {
    // re-read when parent page changes
    setTick((n) => n + 1);
  }, [airportId, part, anchorSectionKey]);

  const notify = () => {
    setTick((n) => n + 1);
    if (typeof onChange === "function") onChange();
  };

  const openNew = () => {
    setEditingId(null);
    setTitle("");
    setBody("");
    setOpen(true);
  };

  const openEdit = (clause) => {
    setEditingId(clause.localId);
    setTitle(clause.title || "");
    setBody(clause.body || "");
    setOpen(true);
  };

  const save = () => {
    const t = title.trim();
    const b = body.trim();
    if (!t || !b || airportId == null) return;
    if (editingId) {
      updateAirportCustomClause(airportId, editingId, {
        title: t,
        body: b,
        anchorSectionKey: anchorSectionKey || null,
      });
    } else {
      addAirportCustomClause(airportId, {
        part,
        anchorSectionKey,
        title: t,
        body: b,
      });
    }
    setOpen(false);
    notify();
  };

  // Custom clauses are the client's proposals; IndoThai decides them in the inbox.
  if (role !== "Client") return null;

  return (
    <div className="propose-custom-clause mt-3 mb-2" data-tick={tick}>
      <div className="d-flex flex-wrap align-items-center gap-2 mb-2">
        <Button
          type="button"
          label="Propose a custom clause"
          icon="pi pi-plus"
          size="small"
          outlined
          severity="secondary"
          onClick={openNew}
          disabled={airportId == null}
        />
        {clauses.length > 0 && (
          <span className="small text-muted">
            {clauses.length} pending on this document part (admin assigns final
            number)
          </span>
        )}
      </div>

      {clauses.length > 0 && (
        <ul className="list-unstyled mb-0">
          {clauses.map((c) => (
            <li
              key={c.localId}
              className="border rounded px-2 py-2 mb-2 bg-white small"
            >
              <div className="d-flex justify-content-between gap-2">
                <div>
                  <strong>
                    {c.clientTempCode}: {c.title}
                  </strong>
                  <span className="badge bg-warning text-dark ms-2">Pending</span>
                  {c.anchorSectionKey ? (
                    <div className="text-muted">Section {c.anchorSectionKey}</div>
                  ) : null}
                  <div className="mt-1" style={{ whiteSpace: "pre-wrap" }}>
                    {c.body}
                  </div>
                </div>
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
              </div>
            </li>
          ))}
        </ul>
      )}

      <Dialog
        visible={open}
        onHide={() => setOpen(false)}
        header={editingId ? "Edit custom clause" : "Propose a custom clause"}
        style={{ width: "32rem" }}
        modal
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
              disabled={!title.trim() || !body.trim()}
            />
          </div>
        }
      >
        <p className="small text-muted mb-3">
          Temporary code is assigned now (C1, C2…). An admin will set the final
          clause number after you submit.
        </p>
        <label className="form-label">Title</label>
        <InputText
          className="w-100 mb-3"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Short title"
        />
        <label className="form-label">Clause text</label>
        <InputTextarea
          className="w-100"
          rows={5}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Proposed wording"
        />
      </Dialog>
    </div>
  );
}
