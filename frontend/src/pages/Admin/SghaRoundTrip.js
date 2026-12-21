import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Table } from "react-bootstrap";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { Dropdown } from "primereact/dropdown";
import { InputText } from "primereact/inputtext";
import { Sidebar } from "primereact/sidebar";
import { TabPanel, TabView } from "primereact/tabview";
import { Tag } from "primereact/tag";
import { useLocation, useNavigate } from "react-router-dom";
import api from "../../api/axios";
import { useAuth } from "../../context/AuthContext";
import { clearClientDraft, formatFormDetailsAircraft } from "../../utils/clientWorkspace";
import {
  clearWorkflowSession,
  loadWorkflowIntoWizard,
  setWorkflowSession,
  workflowApi,
  WORKFLOW_LABELS,
  WORKFLOW_ROUTES,
  WORKFLOW_SEVERITY,
} from "../../utils/sghaWorkflow";
import SghaChangeBadge, { sghaChangeStyle } from "../../components/SghaChangeBadge";
import { EmployeePageHeader } from "../../components/EmployeePageChrome";
import { generateSubmissionPDF } from "../../utils/generateSubmissionPDF";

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

const ChangeList = ({ title, added = [], removed = [], label }) => {
  if (!added.length && !removed.length) return null;
  return (
    <div className="mb-3">
      <h6 className="mb-2">{title}</h6>
      <div className="d-flex flex-column gap-2">
        {added.map((item) => (
          <div key={`a-${label(item)}`} className="d-flex gap-2 align-items-start" style={sghaChangeStyle("add")}>
            <span className="flex-grow-1">{label(item)}</span>
            <span className="badge rounded-pill text-bg-success">Added by client</span>
          </div>
        ))}
        {removed.map((item) => (
          <div key={`r-${label(item)}`} className="d-flex gap-2 align-items-start" style={sghaChangeStyle("rem")}>
            <span className="flex-grow-1">{label(item)}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

const CLAUSE_TAG = { pending: "warning", approved: "success", declined: "danger", withdrawn: "secondary" };

const CustomClauses = ({ submissionId, onChanged, canDecide = true }) => {
  const { userId } = useAuth();
  const [clauses, setClauses] = useState([]);
  const [drafts, setDrafts] = useState({});
  const [error, setError] = useState("");
  const [savingId, setSavingId] = useState(null);

  const load = useCallback(async () => {
    const res = await api.get(`/api/client/annex-a-submissions/${submissionId}/custom-clauses`);
    setClauses(res.data?.data || []);
  }, [submissionId]);

  useEffect(() => {
    load().catch(() => setClauses([]));
  }, [load]);

  // clause_id -> { title, body, final_number } while the admin is editing that clause
  const [editing, setEditing] = useState({});

  const patchClause = async (clause, body) => {
    setError("");
    setSavingId(clause.clause_id);
    try {
      await api.patch(
        `/api/client/annex-a-submissions/${submissionId}/custom-clauses/${clause.clause_id}`,
        { ...body, decided_by: userId },
      );
      await load();
      onChanged();
      return true;
    } catch (e) {
      setError(
        e?.response?.data?.message ||
          (e?.response
            ? `Could not update ${clause.client_temp_code} (error ${e.response.status}). Try again.`
            : `Could not reach the server to update ${clause.client_temp_code}. Check your connection and try again.`),
      );
      return false;
    } finally {
      setSavingId(null);
    }
  };

  const decide = async (clause, status) => {
    const draft = drafts[clause.clause_id] || {};
    const finalNumber = String(draft.final_number || "").trim();
    const reason = String(draft.decline_reason || "").trim();
    if (status === "approved" && !finalNumber) {
      setError(`Enter the final number for ${clause.client_temp_code} before approving it.`);
      return;
    }
    if (status === "declined" && !reason) {
      setError(`Enter a reason before declining ${clause.client_temp_code}.`);
      return;
    }
    await patchClause(clause, {
      status,
      final_number: status === "approved" ? finalNumber : undefined,
      decline_reason: status === "declined" ? reason : undefined,
    });
  };

  const startEdit = (clause) => {
    setError("");
    setEditing((prev) => ({
      ...prev,
      [clause.clause_id]: {
        title: clause.title || "",
        body: clause.admin_body || clause.body || "",
        final_number: clause.final_number || drafts[clause.clause_id]?.final_number || "",
      },
    }));
  };

  const stopEdit = (clause) =>
    setEditing((prev) => {
      const next = { ...prev };
      delete next[clause.clause_id];
      return next;
    });

  /** approve=true: save the edits and approve in one step (pending clauses). */
  const saveEdit = async (clause, { approve = false } = {}) => {
    const ed = editing[clause.clause_id];
    if (!ed) return;
    const title = ed.title.trim();
    const text = ed.body.trim();
    const finalNumber = ed.final_number.trim();
    if (!title || !text) {
      setError(`${clause.client_temp_code} needs a title and clause text.`);
      return;
    }
    if ((approve || clause.status === "approved") && !finalNumber) {
      setError(`Enter the final number for ${clause.client_temp_code}.`);
      return;
    }
    // Keep the client's wording untouched; IndoThai's wording goes in admin_body.
    const adminBody = text === String(clause.body || "").trim() ? null : text;
    const ok = await patchClause(clause, {
      title,
      admin_body: adminBody,
      final_number: finalNumber || null,
      ...(approve ? { status: "approved" } : {}),
    });
    if (ok) stopEdit(clause);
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
        const ed = editing[clause.clause_id];
        const setEd = (patch) =>
          setEditing((prev) => ({ ...prev, [clause.clause_id]: { ...ed, ...patch } }));
        const saving = savingId === clause.clause_id;
        const editable = canDecide && (clause.status === "pending" || clause.status === "approved");
        return (
          <div key={clause.clause_id} className="border rounded p-2 mb-2 bg-white">
            <div className="d-flex justify-content-between gap-2 align-items-start">
              <strong>
                {clause.final_number ? `${clause.final_number} ` : `${clause.client_temp_code} · `}
                {clause.title}
              </strong>
              <div className="d-flex gap-2 align-items-center">
                {clause.admin_body && <Tag value="Edited by IndoThai" severity="info" />}
                <Tag value={clause.status} severity={CLAUSE_TAG[clause.status] || "secondary"} />
                {editable && !ed && (
                  <Button
                    icon="pi pi-pencil"
                    label="Edit"
                    size="small"
                    text
                    disabled={savingId != null}
                    onClick={() => startEdit(clause)}
                  />
                )}
              </div>
            </div>

            {ed ? (
              <div className="mt-2">
                <label className="form-label small fw-semibold mb-1" htmlFor={`clause-title-${clause.clause_id}`}>
                  Title
                </label>
                <InputText
                  id={`clause-title-${clause.clause_id}`}
                  className="w-100 mb-2"
                  value={ed.title}
                  onChange={(e) => setEd({ title: e.target.value })}
                />
                <label className="form-label small fw-semibold mb-1" htmlFor={`clause-body-${clause.clause_id}`}>
                  Clause text
                </label>
                <textarea
                  id={`clause-body-${clause.clause_id}`}
                  className="form-control mb-2"
                  rows={5}
                  value={ed.body}
                  onChange={(e) => setEd({ body: e.target.value })}
                />
                <label className="form-label small fw-semibold mb-1" htmlFor={`clause-num-${clause.clause_id}`}>
                  Final number
                </label>
                <InputText
                  id={`clause-num-${clause.clause_id}`}
                  className="d-block mb-2"
                  placeholder="e.g. 1.12"
                  value={ed.final_number}
                  onChange={(e) => setEd({ final_number: e.target.value })}
                  style={{ width: 180 }}
                />
                <details className="small mb-2">
                  <summary className="text-muted">Client's original wording</summary>
                  <div className="mt-1" style={{ whiteSpace: "pre-wrap" }}>{clause.body}</div>
                </details>
                <div className="d-flex flex-wrap gap-2">
                  {clause.status === "pending" && (
                    <Button
                      label="Approve with edits"
                      icon="pi pi-check"
                      size="small"
                      severity="success"
                      loading={saving}
                      disabled={savingId != null}
                      onClick={() => saveEdit(clause, { approve: true })}
                    />
                  )}
                  <Button
                    label="Save edits"
                    size="small"
                    outlined
                    loading={saving && clause.status !== "pending"}
                    disabled={savingId != null}
                    onClick={() => saveEdit(clause)}
                  />
                  <Button
                    label="Cancel"
                    size="small"
                    text
                    severity="secondary"
                    disabled={saving}
                    onClick={() => stopEdit(clause)}
                  />
                </div>
              </div>
            ) : (
              <>
                <p className="mb-2 small" style={{ whiteSpace: "pre-wrap" }}>
                  {clause.admin_body || clause.body}
                </p>
                {clause.admin_body && (
                  <details className="small mb-2">
                    <summary className="text-muted">Client's original wording</summary>
                    <div className="mt-1" style={{ whiteSpace: "pre-wrap" }}>{clause.body}</div>
                  </details>
                )}
              </>
            )}

            {clause.status === "approved" && clause.final_number && !ed && (
              <p className="mb-0 small text-success">Approved as clause {clause.final_number}</p>
            )}
            {clause.status === "declined" && (
              <div className="d-flex flex-wrap gap-2 align-items-center">
                {clause.decline_reason && (
                  <span className="small text-danger">Declined: {clause.decline_reason}</span>
                )}
                {canDecide && (
                  <Button
                    label="Reopen"
                    icon="pi pi-replay"
                    size="small"
                    text
                    loading={saving}
                    disabled={savingId != null}
                    onClick={() => patchClause(clause, { status: "pending" })}
                  />
                )}
              </div>
            )}
            {canDecide && clause.status === "pending" && !ed && (
              <div className="d-flex flex-wrap gap-2 align-items-center">
                <InputText
                  aria-label={`Final number for ${clause.client_temp_code}`}
                  placeholder="Final number, e.g. 1.12"
                  value={draft.final_number || ""}
                  onChange={(e) => setDraft({ final_number: e.target.value })}
                  style={{ width: 180 }}
                />
                <Button
                  label="Approve"
                  size="small"
                  severity="success"
                  loading={savingId === clause.clause_id}
                  disabled={savingId != null}
                  onClick={() => decide(clause, "approved")}
                />
                <InputText
                  aria-label={`Reason to decline ${clause.client_temp_code}`}
                  placeholder="Reason to decline"
                  value={draft.decline_reason || ""}
                  onChange={(e) => setDraft({ decline_reason: e.target.value })}
                  style={{ width: 220 }}
                />
                <Button
                  label="Decline"
                  size="small"
                  severity="danger"
                  outlined
                  disabled={savingId != null}
                  onClick={() => decide(clause, "declined")}
                />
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
  const [notice, setNotice] = useState(location.state?.justSent ? "Sent to the client." : "");
  const [tab, setTab] = useState(location.state?.justSent ? "Sent" : "ChangesSubmitted");
  const [expanded, setExpanded] = useState(null);
  const [returnNotes, setReturnNotes] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickedClientId, setPickedClientId] = useState(null);

  const [pdfBusyId, setPdfBusyId] = useState(null);
  const [search, setSearch] = useState("");

  // silent: refresh counts/rows without swapping the table for "Loading…" (keeps open panels in place).
  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    setError("");
    try {
      const [list, clientList] = await Promise.all([workflowApi.list(), workflowApi.clients()]);
      setRows(list);
      setClients(clientList);
    } catch (e) {
      setError(e?.response?.data?.message || "Could not load SGHA round trips");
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

  /** Open the SGHA as its PDF (Main Agreement, Annex A, Annex B, approved clauses) in a new tab. */
  const viewPdf = async (row) => {
    setPdfBusyId(row.submission_id);
    setError("");
    try {
      const res = await api.get(`/api/client/annex-a-submissions/${row.submission_id}/details`);
      const record = res.data?.data;
      if (!record) throw new Error("This SGHA could not be found.");
      await generateSubmissionPDF(
        {
          ...record,
          client_name: record.clientRegistration?.name || row.client_name || record.client_name,
        },
        {},
        {},
        { openInNewTab: true },
      );
    } catch (e) {
      setError(e?.response?.data?.message || e?.message || "Could not open the SGHA. Try again.");
    } finally {
      setPdfBusyId(null);
    }
  };

  const selectedRow = rows.find((r) => r.submission_id === expanded) || null;
  const closeDetail = () => setExpanded(null);

  const recall = (row) =>
    run(row, () => workflowApi.recall(row.submission_id), "Recalled. It is back in IndoThai drafts.");

  /** The one main thing to do with an SGHA in its current state (shown in the list). */
  const quickAction = (row) => {
    const busy = busyId === row.submission_id;
    switch (row.workflow_status) {
      case "Draft":
        return <Button label="Edit and resend" size="small" severity="warning" loading={busy} onClick={() => editDraft(row)} />;
      case "ChangesSubmitted":
        return <Button label="Review" icon="pi pi-arrow-right" iconPos="right" size="small" severity="warning" onClick={() => setExpanded(row.submission_id)} />;
      default:
        return null;
    }
  };

  const q = search.trim().toLowerCase();
  const filtered = q
    ? visible.filter((row) =>
        [row.client_name, airportName(row), row.form_details?.template_name, String(row.submission_id)]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q)),
      )
    : visible;

  return (
    <>
      <EmployeePageHeader
        title="SGHA round trips"
        subtitle="Prepare an SGHA for a client, send it, and review what they change."
        items={[{ label: "SGHA round trips" }]}
        primaryLabel="Create SGHA"
        onPrimary={() => setPickerOpen(true)}
      />

      {notice && (
        <div className="alert alert-success d-flex justify-content-between align-items-center py-2">
          <span>{notice}</span>
          <button type="button" className="btn-close" aria-label="Close" onClick={() => setNotice("")} />
        </div>
      )}
      {error && !selectedRow && <div className="alert alert-danger py-2">{error}</div>}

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
                {WORKFLOW_LABELS[status]}{" "}
                <span className={`badge ${status === "ChangesSubmitted" && counts[status] ? "text-bg-warning" : "text-bg-light"}`}>
                  {counts[status]}
                </span>
              </button>
            </li>
          ))}
        </ul>

        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <InputText
            type="search"
            aria-label="Search SGHAs"
            placeholder="Search client, airport or template"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ maxWidth: 360, width: "100%" }}
          />
          <span className="small text-muted">{TAB_HINTS[tab]}</span>
        </div>

        {loading ? (
          <p className="text-muted">Loading…</p>
        ) : !filtered.length ? (
          <div className="empty-state">
            <h6>{q ? `No SGHAs match “${search.trim()}”` : `No SGHAs in ${WORKFLOW_LABELS[tab]}`}</h6>
            <p>
              {q
                ? "Try a client name, airport code or template name."
                : "SGHAs move through these tabs as you send them and the client responds."}
            </p>
          </div>
        ) : (
          <Table responsive hover className="align-middle">
            <thead>
              <tr>
                <th>Client</th>
                <th>Airport</th>
                <th>Needs attention</th>
                <th>Review by</th>
                <th>Updated</th>
                <th className="text-end">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => {
                const totals = changeTotals(row.workflow?.client_changes);
                const overdue = isOverdue(row);
                return (
                  <tr
                    key={row.submission_id}
                    style={{ cursor: "pointer" }}
                    onClick={() => setExpanded(row.submission_id)}
                  >
                    <td>
                      <div className="fw-semibold">{row.client_name || `Client #${row.client_registration_id}`}</div>
                      <div className="small text-muted">
                        SGHA #{row.submission_id} · {row.agreement_year}
                        {row.form_details?.template_name ? ` · ${row.form_details.template_name}` : ""}
                      </div>
                    </td>
                    <td>{airportName(row)}</td>
                    <td>
                      <div className="d-flex flex-wrap gap-1 align-items-center">
                        {row.workflow?.client_changes && (totals.added || totals.removed) ? (
                          <SghaChangeBadge added={totals.added} removed={totals.removed} />
                        ) : null}
                        {row.pending_custom_clauses ? (
                          <Tag severity="warning" value={`${row.pending_custom_clauses} clause${row.pending_custom_clauses > 1 ? "s" : ""} to decide`} />
                        ) : null}
                        {row.workflow?.accepted_as_sent && <Tag severity="success" value="Accepted as sent" />}
                        {!row.pending_custom_clauses &&
                          !(totals.added || totals.removed) &&
                          !row.workflow?.accepted_as_sent && <span className="text-muted">—</span>}
                      </div>
                    </td>
                    <td className={overdue ? "text-danger fw-semibold" : undefined}>
                      {formatDate(row.workflow?.review_by)}
                      {overdue && <div className="small">Overdue</div>}
                    </td>
                    <td>{formatDate(row.updated_at)}</td>
                    <td className="text-end" onClick={(e) => e.stopPropagation()}>
                      <div className="d-inline-flex gap-2 align-items-center">
                        {quickAction(row)}
                        <Button
                          label="View"
                          icon="pi pi-eye"
                          size="small"
                          outlined
                          severity="secondary"
                          onClick={() => setExpanded(row.submission_id)}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        )}
      </div>

      <Sidebar
        visible={!!selectedRow}
        position="right"
        onHide={closeDetail}
        style={{ width: "min(760px, 100vw)" }}
        className="Sghasisbar"
        blockScroll
        header={
          selectedRow ? (
            <div>
              <div className="d-flex flex-wrap align-items-center gap-2">
                <h5 className="mb-0">
                  {selectedRow.client_name || `Client #${selectedRow.client_registration_id}`}
                </h5>
                <Tag
                  value={WORKFLOW_LABELS[selectedRow.workflow_status]}
                  severity={WORKFLOW_SEVERITY[selectedRow.workflow_status]}
                />
              </div>
              <div className="small text-muted">
                {airportName(selectedRow)} · SGHA #{selectedRow.submission_id} · {selectedRow.agreement_year}
              </div>
            </div>
          ) : null
        }
      >
        {selectedRow && (
          <SghaDetail
            row={selectedRow}
            error={error}
            busy={busyId === selectedRow.submission_id}
            pdfBusy={pdfBusyId === selectedRow.submission_id}
            returnNote={returnNotes[selectedRow.submission_id] || ""}
            onReturnNote={(value) =>
              setReturnNotes((prev) => ({ ...prev, [selectedRow.submission_id]: value }))
            }
            onPdf={() => viewPdf(selectedRow)}
            onRecall={() => recall(selectedRow)}
            onEdit={() => editDraft(selectedRow)}
            onAccept={() => run(selectedRow, () => workflowApi.accept(selectedRow.submission_id), "Completed.")}
            onReturn={() =>
              run(
                selectedRow,
                () => workflowApi.returnToClient(selectedRow.submission_id, returnNotes[selectedRow.submission_id]),
                "Returned to the client.",
              )
            }
            onClausesChanged={() => load({ silent: true })}
          />
        )}
      </Sidebar>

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
          className="w-100"
        />
      </Dialog>
    </>
  );
};

/* ------------------------------------------------------------------ */
/* Detail panel                                                         */
/* ------------------------------------------------------------------ */

const TAB_HINTS = {
  Draft: "Not sent yet. Edit and resend when ready.",
  Sent: "Waiting for the client to open them.",
  Reviewing: "The client is reviewing these.",
  ChangesSubmitted: "The client sent these back. Review and decide.",
  Completed: "Agreed and closed.",
  Returned: "Sent back to the client with your note.",
};

const EVENT_LABELS = {
  sent: "Sent to the client",
  recalled: "Recalled to IndoThai drafts",
  opened: "Client opened it",
  submitted: "Client submitted changes",
  accepted_as_sent: "Client accepted it as sent",
  completed: "Completed",
  returned: "Returned to the client",
};

const formatDateTime = (value) =>
  value
    ? new Date(value).toLocaleString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

function isOverdue(row) {
  const by = row.workflow?.review_by;
  if (!by || !["Sent", "Reviewing", "Returned"].includes(row.workflow_status)) return false;
  const end = new Date(by);
  end.setHours(23, 59, 59, 999);
  return end < new Date();
}

function lastEvent(row, event) {
  const history = Array.isArray(row.workflow?.history) ? row.workflow.history : [];
  return [...history].reverse().find((h) => h.event === event) || null;
}

const Fact = ({ label, children }) =>
  children == null || children === "" || children === false ? null : (
    <div className="col-sm-6 mb-3">
      <div className="small text-muted mb-1">{label}</div>
      <div>{children}</div>
    </div>
  );

const Section = ({ title, children, aside = null }) => (
  <div className="border rounded p-3 mb-3 bg-white">
    <div className="d-flex justify-content-between align-items-center mb-3">
      <h6 className="mb-0">{title}</h6>
      {aside}
    </div>
    {children}
  </div>
);

/** One sentence on where the SGHA stands, with the action that moves it on. */
const NextStep = ({ row, busy, pdfBusy, onPdf, onRecall, onEdit }) => {
  const status = row.workflow_status;
  const wf = row.workflow || {};
  const totals = changeTotals(wf.client_changes);
  const overdue = isOverdue(row);
  const reviewBy = wf.review_by ? ` Review by ${formatDate(wf.review_by)}.` : "";

  let tone = "info";
  let text = "";
  let action = null;
  if (status === "Draft") {
    tone = "secondary";
    text = "Not sent yet. Open it to finish and send it to the client.";
    action = <Button label="Edit and resend" icon="pi pi-pencil" size="small" severity="warning" loading={busy} onClick={onEdit} />;
  } else if (status === "Sent") {
    tone = overdue ? "danger" : "info";
    text = `Waiting for the client to open it.${reviewBy}${overdue ? " The review date has passed." : ""}`;
    action = <Button label="Recall" icon="pi pi-replay" size="small" outlined severity="secondary" loading={busy} onClick={onRecall} />;
  } else if (status === "Reviewing") {
    tone = overdue ? "danger" : "warning";
    text = `The client is reviewing it.${reviewBy}${overdue ? " The review date has passed." : ""}`;
    action = <Button label="Recall" icon="pi pi-replay" size="small" outlined severity="secondary" loading={busy} onClick={onRecall} />;
  } else if (status === "ChangesSubmitted") {
    tone = "warning";
    const parts = [];
    if (totals.added || totals.removed) parts.push(`${totals.added + totals.removed} change(s)`);
    if (row.pending_custom_clauses) parts.push(`${row.pending_custom_clauses} custom clause(s) to decide`);
    text = wf.accepted_as_sent
      ? "The client accepted it as sent. Complete it, or return it with a note."
      : `The client sent back ${parts.join(" and ") || "their review"}. Check them, then accept or return it below.`;
  } else if (status === "Returned") {
    tone = "danger";
    text = `Returned to the client${wf.return_note ? `: “${wf.return_note}”` : "."} Waiting for them to resubmit.`;
  } else if (status === "Completed") {
    tone = "success";
    const done = lastEvent(row, "completed");
    text = `Completed${done ? ` on ${formatDate(done.at)}` : ""}. This SGHA is agreed.`;
  }

  return (
    <div className={`alert alert-${tone} d-flex flex-wrap justify-content-between align-items-center gap-2 py-2`}>
      <span>{text}</span>
      <div className="d-flex gap-2">
        {action}
        <Button label="Open PDF" icon="pi pi-file-pdf" size="small" outlined severity="secondary" loading={pdfBusy} onClick={onPdf} />
      </div>
    </div>
  );
};

const Overview = ({ row }) => {
  const fd = row.form_details || {};
  const wf = row.workflow || {};
  const parties = fd.parties_override || {};
  const carrierOffice = parties.carrier_office || [fd.city, fd.country || fd.state].filter(Boolean).join(", ");
  const handlingOffice =
    parties.handling_office || [fd.airport_city, fd.airport_country].filter(Boolean).join(", ");
  const address = [fd.address_line_1, fd.address_line_2, fd.city, fd.state, fd.post_code, fd.country]
    .filter(Boolean)
    .join(", ");
  const services = [
    fd.schedule && "Schedule",
    fd.nonschedule && "Non-schedule",
    fd.ramp && "Ramp",
    fd.comp && "Comprehensive",
    fd.cargo && "Cargo",
  ].filter(Boolean);
  const aircraft = formatFormDetailsAircraft(fd);
  const edited = (key) =>
    parties[key] ? <span className="badge text-bg-warning ms-2">Edited for this SGHA</span> : null;
  const submitted = lastEvent(row, "submitted") || lastEvent(row, "accepted_as_sent");
  const completed = lastEvent(row, "completed");

  return (
    <>
      <Section title="Parties">
        <div className="row">
          <Fact label="Carrier">
            <strong>{parties.carrier_name || row.client_name || fd.company_name || "—"}</strong>
            {edited("carrier_name")}
          </Fact>
          <Fact label="Carrier principal office">
            {carrierOffice || "—"}
            {edited("carrier_office")}
          </Fact>
          <Fact label="Handling company">
            {parties.handling_name ? (
              <>
                <strong>{parties.handling_name}</strong>
                {edited("handling_name")}
              </>
            ) : (
              <span className="text-muted">IndoThai entity for {fd.airport_city || "this airport"}</span>
            )}
          </Fact>
          <Fact label="Handling principal office">
            {handlingOffice || "—"}
            {edited("handling_office")}
          </Fact>
        </div>
      </Section>

      <Section title="Agreement">
        <div className="row">
          <Fact label="Airport">{airportName(row)}</Fact>
          <Fact label="Template">
            {[fd.template_name, row.agreement_year].filter(Boolean).join(" · ") || "—"}
          </Fact>
          <Fact label="Services">
            {services.length ? (
              <div className="d-flex flex-wrap gap-1">
                {services.map((s) => (
                  <span key={s} className="badge text-bg-light border">{s}</span>
                ))}
              </div>
            ) : (
              "—"
            )}
          </Fact>
          <Fact label="Applicable for">{fd.applicable_for}</Fact>
          <Fact label="Rate / currency">{fd.rate}</Fact>
          <Fact label="Aircraft">
            {aircraft.length ? (
              <ul className="mb-0 ps-3">
                {aircraft.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            ) : (
              "—"
            )}
          </Fact>
        </div>
      </Section>

      <Section title="Client contact">
        <div className="row">
          <Fact label="Contact person">{fd.contact_person || "—"}</Fact>
          <Fact label="Email">{fd.email ? <a href={`mailto:${fd.email}`}>{fd.email}</a> : "—"}</Fact>
          <Fact label="Phone">{fd.phone_number ? <a href={`tel:${fd.phone_number}`}>{fd.phone_number}</a> : "—"}</Fact>
          <Fact label="Address">{address || "—"}</Fact>
          <Fact label="GSTN">{fd.gstn}</Fact>
          <Fact label="PAN">{fd.pan_card_no}</Fact>
        </div>
      </Section>

      <Section title="Dates">
        <div className="row">
          <Fact label="Sent">
            {wf.sent_at ? `${formatDateTime(wf.sent_at)}${wf.sent_by?.name ? ` by ${wf.sent_by.name}` : ""}` : "Not sent yet"}
          </Fact>
          <Fact label="Review by">
            <span className={isOverdue(row) ? "text-danger fw-semibold" : undefined}>
              {wf.review_by ? formatDate(wf.review_by) : "No date set"}
              {isOverdue(row) ? " · overdue" : ""}
            </span>
          </Fact>
          <Fact label="Client responded">{submitted ? formatDateTime(submitted.at) : null}</Fact>
          <Fact label="Completed">{completed ? formatDateTime(completed.at) : null}</Fact>
        </div>
        {wf.note && (
          <div className="small">
            <span className="text-muted">Note sent to the client: </span>“{wf.note}”
          </div>
        )}
      </Section>
    </>
  );
};

const ChangesTab = ({ row }) => {
  const changes = row.workflow?.client_changes;
  const totals = changeTotals(changes);
  if (!changes) {
    return (
      <div className="empty-state">
        <h6>No response yet</h6>
        <p>The client's changes to Annex A and Annex B appear here once they submit.</p>
      </div>
    );
  }
  if (row.workflow?.accepted_as_sent || (!totals.added && !totals.removed)) {
    return (
      <div className="alert alert-success py-2 mb-0">
        <i className="pi pi-check me-2" />
        The client made no changes to Annex A or Annex B.
      </div>
    );
  }
  return (
    <>
      <p className="small text-muted">
        Green rows were added by the client. Red rows were removed by the client.
      </p>
      <ChangeList
        title={`Annex A (${(changes.annexA?.added?.length || 0) + (changes.annexA?.removed?.length || 0)})`}
        added={changes.annexA?.added}
        removed={changes.annexA?.removed}
        label={(c) => `${c.key} ${c.text || ""}`.trim()}
      />
      <ChangeList
        title={`Annex B aircraft (${(changes.annexB?.added?.length || 0) + (changes.annexB?.removed?.length || 0)})`}
        added={changes.annexB?.added}
        removed={changes.annexB?.removed}
        label={(a) => a.label || a.id}
      />
    </>
  );
};

const ActivityTab = ({ row }) => {
  const history = Array.isArray(row.workflow?.history) ? [...row.workflow.history].reverse() : [];
  if (!history.length) {
    return <p className="text-muted mb-0">No activity recorded yet.</p>;
  }
  return (
    <ul className="list-unstyled mb-0">
      {history.map((h, i) => (
        <li key={`${h.event}-${h.at}-${i}`} className="d-flex gap-3 pb-3">
          <i
            className={`pi ${h.by === "client" ? "pi-user" : "pi-building"} mt-1`}
            style={{ color: h.by === "client" ? "#0d6efd" : "#fd7e14" }}
            aria-hidden="true"
          />
          <div>
            <div className="fw-semibold">{EVENT_LABELS[h.event] || h.event}</div>
            <div className="small text-muted">
              {formatDateTime(h.at)}
              {h.by_name ? ` · ${h.by_name}` : h.by === "client" ? " · Client" : " · IndoThai"}
            </div>
            {h.note && <div className="small mt-1">“{h.note}”</div>}
          </div>
        </li>
      ))}
    </ul>
  );
};

const SghaDetail = ({
  row,
  error,
  busy,
  pdfBusy,
  returnNote,
  onReturnNote,
  onPdf,
  onRecall,
  onEdit,
  onAccept,
  onReturn,
  onClausesChanged,
}) => {
  const isReview = row.workflow_status === "ChangesSubmitted";
  const totals = changeTotals(row.workflow?.client_changes);
  const changeCount = totals.added + totals.removed;
  // Open on what needs work: changes/clauses when the client has sent it back.
  const [activeTab, setActiveTab] = useState(
    isReview ? (row.pending_custom_clauses ? 2 : changeCount ? 1 : 0) : 0,
  );
  useEffect(() => {
    setActiveTab(isReview ? (row.pending_custom_clauses ? 2 : changeCount ? 1 : 0) : 0);
    // Reset only when a different SGHA is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row.submission_id]);

  const pending = row.pending_custom_clauses || 0;

  return (
    <div className="pb-3">
      {error && <div className="alert alert-danger py-2">{error}</div>}
      <NextStep row={row} busy={busy} pdfBusy={pdfBusy} onPdf={onPdf} onRecall={onRecall} onEdit={onEdit} />

      <TabView activeIndex={activeTab} onTabChange={(e) => setActiveTab(e.index)}>
        <TabPanel header="Overview">
          <Overview row={row} />
        </TabPanel>
        <TabPanel header={`Changes${changeCount ? ` (${changeCount})` : ""}`}>
          <ChangesTab row={row} />
        </TabPanel>
        <TabPanel header={`Custom clauses${pending ? ` (${pending} to decide)` : ""}`}>
          <CustomClausesOrEmpty
            submissionId={row.submission_id}
            canDecide={isReview}
            onChanged={onClausesChanged}
          />
        </TabPanel>
        <TabPanel header="Activity">
          <ActivityTab row={row} />
        </TabPanel>
      </TabView>

      {isReview && (
        <div className="border-top pt-3 mt-2">
          <h6 className="mb-2">Your decision</h6>
          {pending > 0 && (
            <div className="alert alert-warning py-2 small">
              Decide the {pending} custom clause(s) before completing.{" "}
              <button type="button" className="btn btn-link btn-sm p-0 align-baseline" onClick={() => setActiveTab(2)}>
                Go to clauses
              </button>
            </div>
          )}
          <label className="form-label small fw-semibold" htmlFor={`return-note-${row.submission_id}`}>
            Note for the client <span className="text-muted fw-normal">(needed only to return it)</span>
          </label>
          <textarea
            id={`return-note-${row.submission_id}`}
            className="form-control mb-2"
            rows={2}
            value={returnNote}
            onChange={(e) => onReturnNote(e.target.value)}
          />
          <div className="d-flex flex-wrap gap-2 justify-content-end">
            <Button
              label="Return to client"
              icon="pi pi-undo"
              severity="danger"
              outlined
              disabled={busy || !returnNote.trim()}
              tooltip={!returnNote.trim() ? "Add a note so the client knows what to change" : undefined}
              tooltipOptions={{ showOnDisabled: true, position: "top" }}
              onClick={onReturn}
            />
            <Button
              label="Accept and complete"
              icon="pi pi-check"
              severity="success"
              loading={busy}
              disabled={busy || pending > 0}
              onClick={onAccept}
            />
          </div>
        </div>
      )}
    </div>
  );
};

/** Custom clauses, with a friendly empty state when the client proposed none. */
const CustomClausesOrEmpty = (props) => {
  const [hasAny, setHasAny] = useState(null);
  useEffect(() => {
    let cancelled = false;
    api
      .get(`/api/client/annex-a-submissions/${props.submissionId}/custom-clauses`)
      .then((res) => !cancelled && setHasAny((res.data?.data || []).length > 0))
      .catch(() => !cancelled && setHasAny(true));
    return () => {
      cancelled = true;
    };
  }, [props.submissionId]);
  if (hasAny === null) return <p className="text-muted">Loading clauses…</p>;
  if (!hasAny) {
    return (
      <div className="empty-state">
        <h6>No custom clauses</h6>
        <p>The client has not proposed any clauses of their own for this SGHA.</p>
      </div>
    );
  }
  return <CustomClauses {...props} />;
};

export default SghaRoundTrip;
