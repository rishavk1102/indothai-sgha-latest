import React, { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { Table } from "react-bootstrap";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { Dropdown } from "primereact/dropdown";
import { InputText } from "primereact/inputtext";
import { Tag } from "primereact/tag";
import { useLocation, useNavigate } from "react-router-dom";
import api from "../../api/axios";
import { useAuth } from "../../context/AuthContext";
import { clearClientDraft } from "../../utils/clientWorkspace";
import {
  clearWorkflowSession,
  loadWorkflowIntoWizard,
  setWorkflowSession,
  workflowApi,
  WORKFLOW_LABELS,
  WORKFLOW_ROUTES,
  WORKFLOW_SEVERITY,
} from "../../utils/sghaWorkflow";
import SghaChangeBadge, { SectionChangeSummary } from "../../components/SghaChangeBadge";
import { EmployeePageHeader } from "../../components/EmployeePageChrome";

const TABS = ["Draft", "Sent", "Reviewing", "ChangesSubmitted", "Completed", "Returned"];

const airportName = (row) => {
  const fd = row.form_details || {};
  const name = fd.airport_name || fd.airport_city || "Airport";
  return fd.airport_iata ? `${name} (${fd.airport_iata})` : name;
};

const formatDate = (value) => (value ? new Date(value).toLocaleDateString() : "—");

const changeTotals = (changes) => ({
  added: (changes?.annexA?.added?.length || 0) + (changes?.annexB?.added?.length || 0),
  removed: (changes?.annexA?.removed?.length || 0) + (changes?.annexB?.removed?.length || 0),
});

const CustomClauses = ({ submissionId, onChanged }) => {
  const { userId } = useAuth();
  const [clauses, setClauses] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const res = await api.get(`/api/client/annex-a-submissions/${submissionId}/custom-clauses`);
    setClauses(res.data?.data || []);
  }, [submissionId]);

  useEffect(() => {
    load().catch(() => setClauses([]));
  }, [load]);

  const decide = async (clause, status) => {
    const draft = drafts[clause.clause_id] || {};
    setError("");
    try {
      await api.patch(`/api/client/annex-a-submissions/${submissionId}/custom-clauses/${clause.clause_id}`, {
        status,
        final_number: draft.final_number,
        decline_reason: draft.decline_reason,
        decided_by: userId,
      });
      await load();
      onChanged();
    } catch (e) {
      setError(e?.response?.data?.message || "Could not update the clause");
    }
  };

  if (!clauses.length) return null;
  return (
    <div className="mb-3">
      <h6 className="mb-2">Custom clauses</h6>
      {error && <div className="alert alert-danger py-2">{error}</div>}
      {clauses.map((clause) => {
        const draft = drafts[clause.clause_id] || {};
        const setDraft = (patch) =>
          setDrafts((prev) => ({ ...prev, [clause.clause_id]: { ...draft, ...patch } }));
        return (
          <div key={clause.clause_id} className="border rounded p-2 mb-2">
            <div className="d-flex justify-content-between gap-2">
              <strong>
                {clause.client_temp_code} · {clause.title}
              </strong>
              <Tag value={clause.status} severity={clause.status === "pending" ? "warning" : "secondary"} />
            </div>
            <p className="mb-2 small" style={{ whiteSpace: "pre-wrap" }}>
              {clause.body}
            </p>
            {clause.status === "pending" && (
              <div className="d-flex flex-wrap gap-2 align-items-center">
                <InputText
                  placeholder="Final number, e.g. 1.12"
                  value={draft.final_number || ""}
                  onChange={(e) => setDraft({ final_number: e.target.value })}
                  style={{ width: 180 }}
                />
                <Button label="Approve" size="small" severity="success" onClick={() => decide(clause, "approved")} />
                <InputText
                  placeholder="Reason to decline"
                  value={draft.decline_reason || ""}
                  onChange={(e) => setDraft({ decline_reason: e.target.value })}
                  style={{ width: 220 }}
                />
                <Button label="Decline" size="small" severity="danger" outlined onClick={() => decide(clause, "declined")} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

const SghaRoundTrip = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [rows, setRows] = useState([]);
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(
    location.state?.justSent
      ? "Sent to the client."
      : location.state?.draftSaved
        ? "Draft saved. Continue it any time from the Draft tab."
        : "",
  );
  const [tab, setTab] = useState(
    location.state?.justSent ? "Sent" : location.state?.draftSaved ? "Draft" : "ChangesSubmitted",
  );
  const [expanded, setExpanded] = useState(null);
  const [returnNotes, setReturnNotes] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickedClientId, setPickedClientId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [list, clientList] = await Promise.all([workflowApi.list(), workflowApi.clients()]);
      setRows(list);
      setClients(clientList);
    } catch (e) {
      setError(e?.response?.data?.message || "Could not load SGHA applications");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const counts = useMemo(() => {
    const out = {};
    TABS.forEach((s) => {
      out[s] = rows.filter((r) => r.workflow_status === s).length;
    });
    return out;
  }, [rows]);

  const visible = rows.filter((r) => r.workflow_status === tab);
  const clientById = useMemo(
    () => new Map(clients.map((c) => [c.client_registration_id, c])),
    [clients],
  );

  const run = async (row, action, message) => {
    setBusyId(row.submission_id);
    setError("");
    try {
      await action();
      setNotice(message);
      setExpanded(null);
      await load();
    } catch (e) {
      setError(e?.response?.data?.message || "Action failed");
    } finally {
      setBusyId(null);
    }
  };

  const startCreate = () => {
    const client = clientById.get(pickedClientId);
    if (!client) return;
    clearClientDraft({ clearAnnexA: true });
    setWorkflowSession({ mode: "admin", client });
    setPickerOpen(false);
    navigate(WORKFLOW_ROUTES.adminNew, { state: { startFresh: true } });
  };

  const editDraft = async (row) => {
    const batch = rows.filter(
      (r) => r.workflow_status === "Draft" && r.workflow?.batch_id && r.workflow.batch_id === row.workflow?.batch_id,
    );
    const ids = (batch.length ? batch : [row]).map((r) => r.submission_id);
    setBusyId(row.submission_id);
    try {
      clearWorkflowSession();
      const client = clientById.get(row.client_registration_id) || {
        client_registration_id: row.client_registration_id,
        name: row.client_name,
      };
      const state = await loadWorkflowIntoWizard(ids, { mode: "admin", client });
      navigate(WORKFLOW_ROUTES.adminAgreement, { state });
    } catch (e) {
      setError(e?.response?.data?.message || "Could not open the draft");
      setBusyId(null);
    }
  };

  const rowActions = (row) => {
    const busy = busyId === row.submission_id;
    const status = row.workflow_status;
    if (status === "Sent" || status === "Reviewing") {
      return (
        <Button
          label="Recall"
          size="small"
          outlined
          severity="secondary"
          loading={busy}
          onClick={() =>
            run(row, () => workflowApi.recall(row.submission_id), "Recalled. It is back in IndoThai drafts.")
          }
        />
      );
    }
    if (status === "Draft") {
      if (row.workflow?.sent_at) {
        return <Button label="Edit and resend" size="small" severity="warning" loading={busy} onClick={() => editDraft(row)} />;
      }
      return (
        <div className="d-inline-flex flex-nowrap align-items-center gap-2">
          <Button
            icon="pi pi-pencil"
            size="small"
            severity="warning"
            tooltip="Continue draft"
            tooltipOptions={{ position: "top" }}
            aria-label="Continue draft"
            loading={busy}
            onClick={() => editDraft(row)}
          />
          <Button
            icon="pi pi-trash"
            size="small"
            outlined
            severity="danger"
            tooltip="Discard draft"
            tooltipOptions={{ position: "top" }}
            aria-label="Discard draft"
            disabled={busy}
            onClick={() => {
              if (!window.confirm("Discard this draft? This cannot be undone.")) return;
              run(row, () => workflowApi.discardDraft(row.submission_id), "Draft discarded.");
            }}
          />
        </div>
      );
    }
    if (status === "ChangesSubmitted" || status === "Completed" || status === "Returned") {
      const open = expanded === row.submission_id;
      return (
        <Button
          label={open ? "Close" : status === "ChangesSubmitted" ? "Review" : "View"}
          size="small"
          severity={status === "ChangesSubmitted" ? "warning" : "secondary"}
          outlined={status !== "ChangesSubmitted"}
          onClick={() => setExpanded(open ? null : row.submission_id)}
        />
      );
    }
    return null;
  };

  const renderReview = (row) => {
    const changes = row.workflow?.client_changes;
    const totals = changeTotals(changes);
    const busy = busyId === row.submission_id;
    const canDecide = row.workflow_status === "ChangesSubmitted";
    return (
      <div className="p-3 bg-light rounded">
        {row.workflow?.accepted_as_sent || (!totals.added && !totals.removed) ? (
          <p className="mb-3">The client accepted this airport as IndoThai sent it.</p>
        ) : (
          <div className="mb-3">
            <SectionChangeSummary changes={changes} />
          </div>
        )}
        <CustomClauses submissionId={row.submission_id} onChanged={load} />
        {row.workflow?.return_note && (
          <p className="small text-muted mb-3">Last returned with: “{row.workflow.return_note}”</p>
        )}
        {canDecide && (
          <>
            <textarea
              className="form-control mb-2"
              rows={2}
              placeholder="Note for the client (needed to return it)"
              value={returnNotes[row.submission_id] || ""}
              onChange={(e) => setReturnNotes((prev) => ({ ...prev, [row.submission_id]: e.target.value }))}
            />
            <div className="d-flex flex-wrap gap-2">
              <Button
                label="Accept changes and complete"
                icon="pi pi-check"
                severity="success"
                loading={busy}
                disabled={row.pending_custom_clauses > 0}
                tooltip={row.pending_custom_clauses > 0 ? "Decide the custom clauses first" : undefined}
                tooltipOptions={{ showOnDisabled: true }}
                onClick={() => run(row, () => workflowApi.accept(row.submission_id), "Completed.")}
              />
              <Button
                label="Return to client"
                icon="pi pi-undo"
                severity="danger"
                outlined
                disabled={busy || !String(returnNotes[row.submission_id] || "").trim()}
                onClick={() =>
                  run(
                    row,
                    () => workflowApi.returnToClient(row.submission_id, returnNotes[row.submission_id]),
                    "Returned to the client.",
                  )
                }
              />
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <>
      <EmployeePageHeader
        title="SGHA Applications"
        subtitle="Prepare an SGHA for a client, send it, and review what they change."
        items={[{ label: "SGHA Applications" }]}
        primaryLabel="Create SGHA"
        onPrimary={() => setPickerOpen(true)}
      />

      {notice && (
        <div className="alert alert-success d-flex justify-content-between align-items-center py-2">
          <span>{notice}</span>
          <button type="button" className="btn-close" aria-label="Close" onClick={() => setNotice("")} />
        </div>
      )}
      {error && <div className="alert alert-danger py-2">{error}</div>}

      <div className="page-panel">
      <ul className="nav nav-tabs mb-3">
        {TABS.map((status) => (
          <li className="nav-item" key={status}>
            <button
              type="button"
              className={`nav-link ${tab === status ? "active" : ""}`}
              onClick={() => {
                setTab(status);
                setExpanded(null);
              }}
            >
              {WORKFLOW_LABELS[status]} <span className="badge text-bg-light">{counts[status]}</span>
            </button>
          </li>
        ))}
      </ul>

      {loading ? (
        <p className="text-muted">Loading…</p>
      ) : !visible.length ? (
        <div className="empty-state">
          <h6>No SGHAs in {WORKFLOW_LABELS[tab]}</h6>
          <p>SGHAs move through these tabs as you send them and the client responds.</p>
        </div>
      ) : (
        <Table responsive hover className="align-middle">
          <thead>
            <tr>
              <th>Client</th>
              <th>Airport</th>
              <th>Year</th>
              <th>Status</th>
              <th>Client changes</th>
              <th>Custom clauses</th>
              <th>Review by</th>
              <th>Updated</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {visible.map((row) => {
              const totals = changeTotals(row.workflow?.client_changes);
              return (
                <Fragment key={row.submission_id}>
                  <tr>
                    <td>{row.client_name || `Client #${row.client_registration_id}`}</td>
                    <td>{airportName(row)}</td>
                    <td>{row.agreement_year}</td>
                    <td>
                      <Tag value={WORKFLOW_LABELS[row.workflow_status]} severity={WORKFLOW_SEVERITY[row.workflow_status]} />
                    </td>
                    <td>
                      {row.workflow?.client_changes ? (
                        <SghaChangeBadge added={totals.added} removed={totals.removed} emptyLabel="None" />
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td>{row.pending_custom_clauses ? `${row.pending_custom_clauses} pending` : "—"}</td>
                    <td>{formatDate(row.workflow?.review_by)}</td>
                    <td>{formatDate(row.updated_at)}</td>
                    <td className="text-end text-nowrap">{rowActions(row)}</td>
                  </tr>
                  {expanded === row.submission_id && (
                    <tr>
                      <td colSpan={9}>{renderReview(row)}</td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </Table>
      )}
      </div>

      <Dialog
        header="Create SGHA for a client"
        visible={pickerOpen}
        style={{ width: "min(460px, 95vw)" }}
        onHide={() => setPickerOpen(false)}
        footer={
          <div className="d-flex justify-content-end gap-2">
            <Button label="Cancel" outlined severity="secondary" onClick={() => setPickerOpen(false)} />
            <Button label="Continue" severity="warning" disabled={!pickedClientId} onClick={startCreate} />
          </div>
        }
      >
        <p className="text-muted">
          Pick the client. You will then choose airports and fill the details as they would.
        </p>
        <Dropdown
          value={pickedClientId}
          options={clients.map((c) => ({
            label: c.operator ? `${c.name} · ${c.operator}` : c.name,
            value: c.client_registration_id,
          }))}
          onChange={(e) => setPickedClientId(e.value)}
          placeholder="Select a client"
          filter
          filterPlaceholder="Search clients"
          className="filter-control w-100"
          panelClassName="filter-dropdown-panel"
        />
      </Dialog>
    </>
  );
};

export default SghaRoundTrip;
