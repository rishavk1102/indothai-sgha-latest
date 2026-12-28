import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Table } from "react-bootstrap";
import { Button } from "primereact/button";
import { Calendar } from "primereact/calendar";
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
  agreementTermsApi,
  clearWorkflowSession,
  ENDED_STATUSES,
  isClientSubmitted,
  loadWorkflowIntoWizard,
  sghaStage,
  setWorkflowSession,
  workflowApi,
  WORKFLOW_LABELS,
  WORKFLOW_ROUTES,
  WORKFLOW_SEVERITY,
} from "../../utils/sghaWorkflow";
import SghaChangeBadge, { sghaChangeStyle } from "../../components/SghaChangeBadge";
import { EmployeePageHeader, PAGE_PERMISSION_NAMES } from "../../components/EmployeePageChrome";
import { generateSubmissionPDF } from "../../utils/generateSubmissionPDF";
import SubmissionCommentThread from "../../components/SubmissionCommentThread";

const STAGES = [
  { key: "draft", label: "IndoThai drafts", hint: "Not sent yet. Edit and resend when ready." },
  { key: "client", label: "With client", hint: "Sent, being reviewed, or returned with your note." },
  { key: "decide", label: "To decide", hint: "Sent back or submitted by the client. Review and decide." },
  { key: "active", label: "Active", hint: "Agreed SGHAs in force." },
  { key: "ended", label: "Ended", hint: "Suspended, cancelled or expired." },
];
const STAGE_LABELS = Object.fromEntries(STAGES.map((s) => [s.key, s.label]));
const stageOf = sghaStage;

function statusTag(row) {
  const ws = row.workflow_status;
  if (ws && ws !== "Completed") return { value: WORKFLOW_LABELS[ws], severity: WORKFLOW_SEVERITY[ws] };
  if (row.status === "Suspended") return { value: "Suspended", severity: "warning" };
  if (row.status === "Cancelled") return { value: "Cancelled", severity: "danger" };
  if (row.status === "Expired") return { value: "Expired", severity: "secondary" };
  if (ws === "Completed" || row.status === "Completed") return { value: "Completed", severity: "success" };
  if (row.status === "In Progress") return { value: "In progress", severity: "info" };
  return { value: "Submitted by client", severity: "warning" };
}

const pad2 = (n) => String(n).padStart(2, "0");
const toApiDate = (d) => (d ? `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}` : null);
const parseDay = (value) => {
  const [y, m, d] = String(value || "").slice(0, 10).split("-").map(Number);
  return y && m && d ? new Date(y, m - 1, d) : null;
};

const pricingLabel = (name) => name.replace(/_/g, " ").replace(/\b\w/g, (l) => l.toUpperCase());
const pricingText = (value) =>
  value != null && typeof value === "object" ? JSON.stringify(value) : String(value ?? "");
const isBlankPricing = (value) => ["", "na", "n/a"].includes(pricingText(value).trim().toLowerCase());

/** Effective dates default to the agreement year (1 Aug to 31 Jul), as the old inbox showed them. */
function initialTerms(row) {
  const from = parseDay(row.effective_from);
  const to = parseDay(row.effective_to);
  const year = Number(row.agreement_year);
  return {
    loading: true,
    loadError: "",
    from: from || (year ? new Date(year, 7, 1) : null),
    to: to || (year ? new Date(year + 1, 6, 31) : null),
    suggested: !from || !to,
    fields: [],
    values: {},
  };
}

function termsProblems(terms) {
  if (terms.loading) return ["Agreement terms are still loading."];
  const out = [];
  if (!terms.from || !terms.to) out.push("Set the effective from and to dates.");
  else if (terms.to < terms.from) out.push("The effective end date is before the start date.");
  const blank = terms.fields.filter((f) => isBlankPricing(terms.values[f]));
  if (blank.length) out.push(`Fill Company's Pricing: ${blank.map(pricingLabel).join(", ")}.`);
  return out;
}

const airportName = (row) => {
  const fd = row.form_details || {};
  const name = fd.airport_name || fd.airport_city || "Airport not recorded";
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
    <div className={title ? "mb-3" : "mb-0"}>
      {title && <h6 className="mb-2">{title}</h6>}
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
            <span className="badge rounded-pill text-bg-danger">Removed by client</span>
          </div>
        ))}
      </div>
    </div>
  );
};

const CLAUSE_TAG = { pending: "warning", approved: "success", declined: "danger", withdrawn: "secondary" };

const CLAUSE_PARTS = [
  { label: "Main Agreement", value: "Main" },
  { label: "Annex A", value: "AnnexA" },
  { label: "Annex B", value: "AnnexB" },
];

const PART_LABELS = {
  Main: "Main Agreement",
  AnnexA: "Annex A",
  AnnexB: "Annex B",
};

const SECTION_OPTIONS_BY_PART = {
  Main: [
    { value: "1", label: "Article 1 — Provision of Services" },
    { value: "2", label: "Article 2 — Fair Practices" },
    { value: "3", label: "Article 3 — Subcontracting of Services" },
    { value: "4", label: "Article 4 — Carrier's Representation" },
    { value: "5", label: "Article 5 — Standard of Work" },
    { value: "6", label: "Article 6 — Remuneration" },
    { value: "7", label: "Article 7 — Accounting and Payment" },
    { value: "8", label: "Article 8 — Liability and Indemnity" },
    { value: "9", label: "Article 9 — Arbitration" },
    { value: "10", label: "Article 10 — Stamp Duties, Registration Fees" },
    { value: "11", label: "Article 11 — Duration, Modification and Termination" },
    { value: "12", label: "Article 12 — Authorization to Contract" },
  ],
  AnnexA: [
    { value: "1", label: "Section 1 — Representation, Administration and Supervision" },
    { value: "2", label: "Section 2 — Passenger Services" },
    { value: "3", label: "Section 3 — Ramp Services" },
    { value: "4", label: "Section 4 — Load Control, Communications and Flight Operations" },
    { value: "5", label: "Section 5 — Cargo and Mail Warehouse Services" },
    { value: "6", label: "Section 6 — Support Services" },
    { value: "7", label: "Section 7 — Security" },
    { value: "8", label: "Section 8 — Aircraft Maintenance" },
  ],
  AnnexB: [
    { value: "1", label: "Section 1 — Handling Services and Charges" },
    { value: "2", label: "Section 2 — Additional Services and Charges" },
    { value: "3", label: "Section 3 — Disbursements" },
    { value: "4", label: "Section 4 — Limit of Liability" },
    { value: "5", label: "Section 5 — Transfer of Services" },
    { value: "6", label: "Section 6 — Payment" },
    { value: "7", label: "Section 7 — Duration, Modification and Termination" },
  ],
};

const sectionLabel = (part, key) => {
  if (key == null || String(key).trim() === "") return null;
  const k = String(key).trim();
  const options = SECTION_OPTIONS_BY_PART[part] || [];
  const match = options.find((o) => o.value === k);
  if (match) return match.label;
  const parent = options.find((o) => o.value === k.split(".")[0]);
  if (parent) return `${part === "Main" ? "Article" : "Section"} ${k} (${parent.label.split(" — ")[1]})`;
  return `${part === "Main" ? "Article" : "Section"} ${k}`;
};

const annexASectionNumber = (clauseKey) => {
  const m = String(clauseKey || "").trim().match(/^(\d+)/);
  return m ? m[1] : "other";
};

const CustomClauses = ({ submissionId, onChanged }) => {
  const { userId, username, can } = useAuth();
  const PAGE_NAME = PAGE_PERMISSION_NAMES.submissionsInbox;
  const [clauses, setClauses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [drafts, setDrafts] = useState({});
  const [error, setError] = useState("");
  const [modalError, setModalError] = useState("");
  const [savingId, setSavingId] = useState(null);
  const [clauseModalOpen, setClauseModalOpen] = useState(false);
  const [editingClause, setEditingClause] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [clauseForm, setClauseForm] = useState({
    title: "",
    body: "",
    part: "Main",
    anchor_section_key: "1",
    final_number: "",
  });

  const load = useCallback(async () => {
    const res = await api.get(`/api/client/annex-a-submissions/${submissionId}/custom-clauses`);
    setClauses(res.data?.data || []);
  }, [submissionId]);

  useEffect(() => {
    setLoading(true);
    load()
      .catch((e) => {
        setError(e?.response?.data?.message || "Could not load custom clauses.");
        setClauses([]);
      })
      .finally(() => setLoading(false));
  }, [load]);

  const refresh = async () => {
    await load();
    if (typeof onChanged === "function") await Promise.resolve(onChanged());
  };

  const patchClause = async (clause, body, { errorPrefix = "update" } = {}) => {
    setError("");
    setSavingId(clause.clause_id);
    try {
      await workflowApi.updateClause(submissionId, clause.clause_id, {
        ...body,
        actor_name: username,
        decided_by: userId,
      });
      await refresh();
      return true;
    } catch (e) {
      setError(
        e?.response?.data?.message ||
          (e?.response
            ? `Could not ${errorPrefix} ${clause.client_temp_code} (error ${e.response.status}). Try again.`
            : `Could not reach the server to ${errorPrefix} ${clause.client_temp_code}. Check your connection and try again.`),
      );
      return false;
    } finally {
      setSavingId(null);
    }
  };

  /** Suggest the next clause number under an anchor (e.g. "12" -> "12.1", "1.1" -> "1.1.1"). */
  const suggestFinalNumber = (anchorKey, excludeClauseId = null) => {
    const base = String(anchorKey || "").trim();
    if (!base) return "";
    const prefix = `${base}.`;
    let max = 0;
    clauses.forEach((c) => {
      if (excludeClauseId != null && c.clause_id === excludeClauseId) return;
      const num = String(c.final_number || "").trim();
      if (!num.startsWith(prefix)) return;
      const tail = num.slice(prefix.length);
      if (/^\d+$/.test(tail)) max = Math.max(max, parseInt(tail, 10));
    });
    return `${base}.${max + 1}`;
  };

  const decide = async (clause, status) => {
    const draft = drafts[clause.clause_id] || {};
    const suggested = suggestFinalNumber(clause.anchor_section_key, clause.clause_id);
    const finalNumber = String(draft.final_number ?? clause.final_number ?? suggested).trim();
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
    setModalError("");
    setEditingClause(clause);
    setClauseForm({
      title: clause.admin_title || clause.title || "",
      body: clause.admin_body || clause.body || "",
      part: clause.part || "Main",
      anchor_section_key: clause.anchor_section_key || "",
      final_number:
        clause.final_number ||
        drafts[clause.clause_id]?.final_number ||
        suggestFinalNumber(clause.anchor_section_key, clause.clause_id),
    });
    setClauseModalOpen(true);
  };

  const closeClauseModal = () => {
    if (savingId === "new" || (editingClause && savingId === editingClause.clause_id)) return;
    setClauseModalOpen(false);
    setEditingClause(null);
    setModalError("");
  };

  /** approve=true: save the edits and approve in one step (pending clauses). */
  const saveEdit = async ({ approve = false } = {}) => {
    if (!editingClause) return;
    const title = clauseForm.title.trim();
    const text = clauseForm.body.trim();
    const finalNumber = clauseForm.final_number.trim();
    if (!title || !text) {
      setModalError(`${editingClause.client_temp_code} needs a title and clause text.`);
      return;
    }
    if ((approve || editingClause.status === "approved") && !finalNumber) {
      setModalError(`Enter the final number for ${editingClause.client_temp_code}.`);
      return;
    }
    setModalError("");
    const ok = await patchClause(editingClause, {
      title,
      body: text,
      final_number: finalNumber || null,
      ...(approve ? { status: "approved" } : {}),
    });
    if (ok) {
      setClauseModalOpen(false);
      setEditingClause(null);
    }
  };

  const reopen = async (clause) => {
    setError("");
    setSavingId(clause.clause_id);
    try {
      await workflowApi.updateClause(submissionId, clause.clause_id, {
        status: "pending",
        actor_name: username,
        decided_by: userId,
      });
      await refresh();
    } catch (e) {
      setError(e?.response?.data?.message || `Could not reopen ${clause.client_temp_code}.`);
    } finally {
      setSavingId(null);
    }
  };

  const deleteClause = async (clause) => {
    setDeleteTarget(null);
    setError("");
    setSavingId(clause.clause_id);
    try {
      await workflowApi.deleteClause(submissionId, clause.clause_id, {
        actor_name: username,
      });
      await refresh();
    } catch (e) {
      setError(e?.response?.data?.message || `Could not delete ${clause.client_temp_code}.`);
    } finally {
      setSavingId(null);
    }
  };

  const openAdd = () => {
    setError("");
    setModalError("");
    setEditingClause(null);
    setClauseForm({ title: "", body: "", part: "Main", anchor_section_key: "1", final_number: "" });
    setClauseModalOpen(true);
  };

  const submitAdd = async () => {
    const title = clauseForm.title.trim();
    const body = clauseForm.body.trim();
    const finalNumber = clauseForm.final_number.trim();
    if (!title || !body || !finalNumber) {
      setModalError("A new clause needs a title, clause text and number.");
      return;
    }
    setModalError("");
    setSavingId("new");
    try {
      await workflowApi.addClause(submissionId, {
        title,
        body,
        part: clauseForm.part,
        anchor_section_key: clauseForm.anchor_section_key || null,
        final_number: finalNumber,
        actor_name: username,
      });
      setClauseModalOpen(false);
      setClauseForm({ title: "", body: "", part: "Main", anchor_section_key: "1", final_number: "" });
      await refresh();
    } catch (e) {
      setModalError(e?.response?.data?.message || "Could not add the clause.");
    } finally {
      setSavingId(null);
    }
  };

  const activeClauses = clauses.filter((c) => c.status !== "withdrawn");
  const anySaving = savingId != null;

  return (
    <div className="mb-3">
      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
        <h6 className="mb-0">Custom clauses</h6>
        {can(PAGE_NAME, "edit") ? (
        <Button
          label="Add clause"
          icon="pi pi-plus"
          size="small"
          severity="warning"
          outlined
          disabled={anySaving}
          onClick={openAdd}
        />
        ) : null}
      </div>
      {error && <div className="alert alert-danger py-2">{error}</div>}
      {loading ? (
        <p className="text-muted small mb-0">Loading clauses…</p>
      ) : activeClauses.length === 0 ? (
        <div className="empty-state py-3">
          <h6>No custom clauses</h6>
          <p className="mb-0">Use “Add clause” to add an IndoThai clause for this SGHA.</p>
        </div>
      ) : (
        activeClauses.map((clause) => {
          const draft = drafts[clause.clause_id] || {};
          const setDraft = (patch) =>
            setDrafts((prev) => ({
              ...prev,
              [clause.clause_id]: { ...(prev[clause.clause_id] || {}), ...patch },
            }));
          const saving = savingId === clause.clause_id;
          const editable = clause.status === "pending" || clause.status === "approved";
          const isIndoThai = clause.source === "indothai";
          const title = clause.admin_title || clause.title || "";
          const text = clause.admin_body || clause.body || "";
          const hasEdits = Boolean(clause.admin_title || clause.admin_body);
          return (
            <div key={clause.clause_id} className="border rounded p-3 mb-2 bg-white">
              <div className="d-flex justify-content-between gap-2 align-items-start">
                <div>
                  <strong>
                    {clause.final_number
                      ? `${clause.final_number} `
                      : `${clause.client_temp_code} · `}
                    {title}
                  </strong>
                  <div className="d-flex flex-wrap gap-1 mt-1">
                    <Tag
                      value={isIndoThai ? "IndoThai clause" : "Client proposal"}
                      severity={isIndoThai ? "info" : "secondary"}
                    />
                    <Tag value={PART_LABELS[clause.part] || clause.part} severity="secondary" />
                    {hasEdits && <Tag value="Edited by IndoThai" severity="info" />}
                    <Tag value={clause.status} severity={CLAUSE_TAG[clause.status] || "secondary"} />
                  </div>
                  {clause.anchor_section_key && (
                    <div className="small text-muted mt-1">
                      {sectionLabel(clause.part, clause.anchor_section_key)}
                    </div>
                  )}
                </div>
                <div className="d-flex flex-wrap gap-1 align-items-center justify-content-end">
                  {editable && can(PAGE_NAME, "edit") && (
                    <Button
                      icon="pi pi-pencil"
                      label="Edit"
                      size="small"
                      text
                      disabled={anySaving}
                      onClick={() => startEdit(clause)}
                    />
                  )}
                  {can(PAGE_NAME, "edit") ? (
                  <Button
                    icon="pi pi-trash"
                    label="Delete"
                    size="small"
                    text
                    severity="danger"
                    disabled={anySaving}
                    onClick={() => setDeleteTarget(clause)}
                  />
                  ) : null}
                </div>
              </div>

              <p className="mb-2 small mt-2" style={{ whiteSpace: "pre-wrap" }}>
                {text}
              </p>
              {!isIndoThai && hasEdits && (
                <details className="small mb-2">
                  <summary className="text-muted">Client&apos;s original wording</summary>
                  <div className="mt-1">
                    <div>
                      <span className="text-muted">Original title: </span>
                      {clause.title}
                    </div>
                    <div className="mt-1" style={{ whiteSpace: "pre-wrap" }}>
                      {clause.body}
                    </div>
                  </div>
                </details>
              )}

              {clause.status === "approved" && clause.final_number && (
                <p className="mb-0 small text-success">Approved as clause {clause.final_number}</p>
              )}
              {clause.status === "declined" && (
                <div className="d-flex flex-wrap gap-2 align-items-center">
                  {clause.decline_reason && (
                    <span className="small text-danger">Declined: {clause.decline_reason}</span>
                  )}
                  <Button
                    label="Reopen"
                    icon="pi pi-replay"
                    size="small"
                    text
                    loading={saving}
                    disabled={anySaving}
                    onClick={() => reopen(clause)}
                  />
                </div>
              )}
              {clause.status === "pending" && (() => {
                const suggested = suggestFinalNumber(clause.anchor_section_key, clause.clause_id);
                return (
                <div className="d-flex flex-wrap gap-2 align-items-center mt-2">
                  <InputText
                    aria-label={`Final number for ${clause.client_temp_code}`}
                    placeholder={suggested ? `Final number, e.g. ${suggested}` : "Final number, e.g. 1.12"}
                    value={draft.final_number ?? clause.final_number ?? suggested}
                    onChange={(e) => setDraft({ final_number: e.target.value })}
                    style={{ width: 180 }}
                  />
                  <Button
                    label="Approve"
                    size="small"
                    severity="success"
                    loading={savingId === clause.clause_id}
                    disabled={anySaving}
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
                    disabled={anySaving}
                    onClick={() => decide(clause, "declined")}
                  />
                </div>
                );
              })()}
            </div>
          );
        })
      )}

      <Dialog
        header="Delete clause"
        visible={!!deleteTarget}
        style={{ width: "min(420px, 94vw)" }}
        onHide={() => setDeleteTarget(null)}
        footer={
          <div className="d-flex justify-content-end gap-2">
            <Button label="Cancel" outlined severity="secondary" onClick={() => setDeleteTarget(null)} />
            <Button label="Delete clause" severity="danger" onClick={() => deleteClause(deleteTarget)} />
          </div>
        }
      >
        <p className="mb-0">
          Delete clause{" "}
          <strong>
            {deleteTarget?.final_number || deleteTarget?.client_temp_code}{" "}
            {deleteTarget?.admin_title || deleteTarget?.title}
          </strong>
          ? It is removed from this SGHA and its PDF.
        </p>
      </Dialog>

      <Dialog
        header={editingClause ? "Edit custom clause" : "Add custom clause"}
        visible={clauseModalOpen}
        onHide={closeClauseModal}
        style={{ width: "min(560px, 96vw)" }}
        modal
        footer={
          <div className="d-flex justify-content-end gap-2">
            <Button
              label="Cancel"
              outlined
              severity="secondary"
              disabled={savingId === "new" || (editingClause && savingId === editingClause.clause_id)}
              onClick={closeClauseModal}
            />
            {editingClause ? (
              <>
                {editingClause.status === "pending" && (
                  <Button
                    label="Approve with edits"
                    icon="pi pi-check"
                    severity="success"
                    loading={savingId === editingClause.clause_id}
                    disabled={savingId != null}
                    onClick={() => saveEdit({ approve: true })}
                  />
                )}
                <Button
                  label="Save edits"
                  severity="warning"
                  outlined={editingClause.status === "pending"}
                  loading={
                    savingId === editingClause.clause_id && editingClause.status !== "pending"
                  }
                  disabled={savingId != null}
                  onClick={() => saveEdit()}
                />
              </>
            ) : (
              <Button
                label="Add clause"
                severity="warning"
                loading={savingId === "new"}
                disabled={savingId != null}
                onClick={submitAdd}
              />
            )}
          </div>
        }
      >
        {!editingClause && (
          <p className="small text-muted mb-3">
            This adds IndoThai&apos;s approved clause to the SGHA. You can add clauses even after it
            has been sent; no recall is needed.
          </p>
        )}
        {modalError && <div className="alert alert-danger py-2 mb-3">{modalError}</div>}
        <label className="form-label" htmlFor="new-clause-title">
          Title
        </label>
        <InputText
          id="new-clause-title"
          className="w-100 mb-3"
          value={clauseForm.title}
          onChange={(e) => setClauseForm((prev) => ({ ...prev, title: e.target.value }))}
          placeholder="Short title"
        />
        <label className="form-label" htmlFor="new-clause-body">
          Clause text
        </label>
        <textarea
          id="new-clause-body"
          className="form-control mb-3"
          rows={5}
          value={clauseForm.body}
          onChange={(e) => setClauseForm((prev) => ({ ...prev, body: e.target.value }))}
          placeholder="Clause wording"
        />
        {editingClause &&
          editingClause.source !== "indothai" &&
          (editingClause.title || editingClause.body) && (
            <details className="small mb-3">
              <summary className="text-muted">Client&apos;s original wording</summary>
              <div className="mt-1">
                <div>
                  <span className="text-muted">Original title: </span>
                  {editingClause.title}
                </div>
                <div className="mt-1" style={{ whiteSpace: "pre-wrap" }}>
                  {editingClause.body}
                </div>
              </div>
            </details>
          )}
        <div className="row g-3 sgha-clause-form">
          <div className="col-sm-6">
            <label className="form-label" htmlFor="new-clause-part">
              Part
            </label>
            <Dropdown
              inputId="new-clause-part"
              value={clauseForm.part}
              options={CLAUSE_PARTS}
              disabled={Boolean(editingClause)}
              onChange={(e) => {
                const nextPart = e.value;
                const firstSec = SECTION_OPTIONS_BY_PART[nextPart]?.[0]?.value || "";
                setClauseForm((prev) => ({
                  ...prev,
                  part: nextPart,
                  anchor_section_key: firstSec,
                }));
              }}
              className="w-100"
            />
          </div>
          <div className="col-sm-6">
            <label className="form-label" htmlFor="new-clause-number">
              Number
            </label>
            <InputText
              id="new-clause-number"
              className="w-100"
              value={clauseForm.final_number}
              onChange={(e) => setClauseForm((prev) => ({ ...prev, final_number: e.target.value }))}
              placeholder={
                suggestFinalNumber(clauseForm.anchor_section_key, editingClause?.clause_id)
                  ? `e.g. ${suggestFinalNumber(clauseForm.anchor_section_key, editingClause?.clause_id)}`
                  : "e.g. 1.12"
              }
            />
          </div>
          <div className="col-12">
            <label className="form-label" htmlFor="new-clause-section">
              {clauseForm.part === "Main" ? "Article" : "Section"}
            </label>
            <Dropdown
              inputId="new-clause-section"
              value={clauseForm.anchor_section_key}
              options={(() => {
                const base = SECTION_OPTIONS_BY_PART[clauseForm.part] || [];
                if (
                  clauseForm.anchor_section_key &&
                  !base.some((o) => o.value === clauseForm.anchor_section_key)
                ) {
                  return [
                    {
                      label: sectionLabel(clauseForm.part, clauseForm.anchor_section_key),
                      value: clauseForm.anchor_section_key,
                    },
                    ...base,
                  ];
                }
                return base;
              })()}
              disabled={Boolean(editingClause)}
              onChange={(e) =>
                setClauseForm((prev) => ({ ...prev, anchor_section_key: e.value }))
              }
              placeholder="Choose where this clause belongs"
              className="w-100"
            />
          </div>
        </div>
      </Dialog>
    </div>
  );
};

const CommentsTab = ({ active, submissionId, highlightCommentId }) => {
  const { userId, username } = useAuth();
  return (
    <SubmissionCommentThread
      active={active}
      submissionId={submissionId}
      highlightCommentId={highlightCommentId}
      senderType="Employee"
      senderId={userId}
      senderName={username || "IndoThai"}
    />
  );
};

const SghaRoundTrip = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { can } = useAuth();
  const PAGE_NAME = PAGE_PERMISSION_NAMES.submissionsInbox;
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
    location.state?.justSent ? "client" : location.state?.draftSaved ? "draft" : "decide",
  );
  const [expanded, setExpanded] = useState(null);
  const [returnNotes, setReturnNotes] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [pdfBusyKey, setPdfBusyKey] = useState(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickedClientId, setPickedClientId] = useState(null);
  const [discardTarget, setDiscardTarget] = useState(null);
  const [fullEditorTarget, setFullEditorTarget] = useState(null);
  const [search, setSearch] = useState("");
  const [airportFilter, setAirportFilter] = useState(null);
  const [statusTarget, setStatusTarget] = useState(null);
  const [nextStatus, setNextStatus] = useState(null);

  // silent: refresh counts/rows without swapping the table for "Loading…" (keeps open panels in place).
  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const [list, clientList] = await Promise.all([workflowApi.listAll(), workflowApi.clients()]);
      setRows(list);
      setClients(clientList);
      setError("");
    } catch (e) {
      setError(e?.response?.data?.message || "Could not load SGHA applications");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setError("");
  }, [expanded]);

  // Links from comment notifications (?submission=&comment=) and old inbox bookmarks (?status=).
  const [deepLink, setDeepLink] = useState(null);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const oldStatusStage = {
      Pending: "decide",
      "In Progress": "decide",
      Completed: "active",
      Suspended: "ended",
      Cancelled: "ended",
      Expired: "ended",
    }[params.get("status")];
    const submissionId = Number(params.get("submission"));
    if (!oldStatusStage && !submissionId) return;
    if (oldStatusStage) setTab(oldStatusStage);
    if (submissionId) {
      if (loading) return;
      const row = rows.find((r) => r.submission_id === submissionId);
      if (row) {
        setTab(stageOf(row));
        setExpanded(submissionId);
        setDeepLink({ submissionId, commentId: params.get("comment") });
      } else {
        setError(`SGHA #${submissionId} could not be found.`);
      }
    }
    navigate(location.pathname, { replace: true });
  }, [location.search, location.pathname, loading, rows, navigate]);

  const airportOptions = useMemo(
    () =>
      [...new Set(rows.map(airportName))]
        .sort((a, b) => a.localeCompare(b))
        .map((name) => ({ label: name, value: name })),
    [rows],
  );

  const scopedRows = airportFilter ? rows.filter((r) => airportName(r) === airportFilter) : rows;

  const counts = useMemo(() => {
    const out = Object.fromEntries(STAGES.map((s) => [s.key, 0]));
    scopedRows.forEach((r) => {
      out[stageOf(r)] += 1;
    });
    return out;
  }, [scopedRows]);

  const visible = scopedRows.filter((r) => stageOf(r) === tab);
  const clientById = useMemo(
    () => new Map(clients.map((c) => [c.client_registration_id, c])),
    [clients],
  );

  const run = async (row, action, message, { keepOpen = false } = {}) => {
    setBusyId(row.submission_id);
    setError("");
    try {
      await action();
      setNotice(message);
      if (!keepOpen) setExpanded(null);
      await load({ silent: keepOpen });
    } catch (e) {
      setError(e?.response?.data?.message || "Action failed");
    } finally {
      setBusyId(null);
    }
  };

  const termDates = (terms) => ({
    effective_from: toApiDate(terms.from),
    effective_to: toApiDate(terms.to),
  });

  const savePricing = async (row, terms) => {
    if (!terms.fields.length) return;
    const variables = {};
    terms.fields.forEach((f) => {
      variables[f] = terms.values[f] ?? "";
    });
    await agreementTermsApi.savePricing(row.submission_id, variables);
  };

  const acceptWithTerms = (row, terms) =>
    run(
      row,
      async () => {
        await savePricing(row, terms);
        if (isClientSubmitted(row)) {
          await agreementTermsApi.setStatus(row.submission_id, { status: "Completed", ...termDates(terms) });
        } else {
          await workflowApi.accept(row.submission_id, termDates(terms));
        }
      },
      "Completed. It is now under Active.",
    );

  const saveTerms = (row, terms) =>
    run(
      row,
      async () => {
        await savePricing(row, terms);
        await agreementTermsApi.setStatus(row.submission_id, { status: row.status || "Pending", ...termDates(terms) });
      },
      "Agreement terms saved.",
      { keepOpen: true },
    );

  const statusChoices = (row) => {
    if (!row) return [];
    if (stageOf(row) === "active") {
      return [
        { label: "Suspend", value: "Suspended" },
        { label: "Cancel", value: "Cancelled" },
        { label: "Mark expired", value: "Expired" },
      ];
    }
    return [
      { label: "Reactivate (back to Active)", value: "Completed" },
      ...ENDED_STATUSES.filter((s) => s !== row.status).map((s) => ({ label: `Mark ${s.toLowerCase()}`, value: s })),
    ];
  };

  const openStatusDialog = (row) => {
    setNextStatus(null);
    setStatusTarget(row);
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

  const confirmOpenFullEditor = async () => {
    const row = fullEditorTarget;
    setFullEditorTarget(null);
    if (!row) return;
    setBusyId(row.submission_id);
    setError("");
    try {
      if (row.workflow_status !== "Draft") {
        await workflowApi.recall(row.submission_id);
      }
      clearWorkflowSession();
      const client = clientById.get(row.client_registration_id) || {
        client_registration_id: row.client_registration_id,
        name: row.client_name,
      };
      const state = await loadWorkflowIntoWizard([row.submission_id], { mode: "admin", client });
      navigate(WORKFLOW_ROUTES.adminAgreement, { state });
    } catch (e) {
      setError(e?.response?.data?.message || "Could not open the full editor");
      setBusyId(null);
    }
  };

  /** Open the SGHA PDF: preview in a new tab, or download. */
  const renderPdf = async (row, { openInNewTab }) => {
    const key = `${openInNewTab ? "view" : "download"}-${row.submission_id}`;
    setPdfBusyKey(key);
    setError("");
    try {
      const full = await workflowApi.get(row.submission_id);
      if (!full) throw new Error("This SGHA could not be found.");
      await generateSubmissionPDF(full, {}, {}, { openInNewTab });
    } catch (e) {
      setError(e?.response?.data?.message || e?.message || "Could not prepare the PDF. Try again.");
    } finally {
      setPdfBusyKey(null);
    }
  };

  const selectedRow = rows.find((r) => r.submission_id === expanded) || null;
  const closeDetail = () => setExpanded(null);

  const quickAction = (row) => {
    const busy = busyId === row.submission_id;
    const status = row.workflow_status;
    if (status === "Draft") {
      if (row.workflow?.sent_at) {
        return can(PAGE_NAME, "edit") ? (
          <Button
            label="Edit and resend"
            size="small"
            severity="warning"
            loading={busy}
            onClick={() => editDraft(row)}
          />
        ) : null;
      }
      return (
        <div className="d-inline-flex flex-nowrap align-items-center gap-2">
          {can(PAGE_NAME, "edit") ? (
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
          ) : null}
          {can(PAGE_NAME, "delete") ? (
          <Button
            icon="pi pi-trash"
            size="small"
            outlined
            severity="danger"
            tooltip="Discard draft"
            tooltipOptions={{ position: "top" }}
            aria-label="Discard draft"
            disabled={busy}
            onClick={() => setDiscardTarget(row)}
          />
          ) : null}
        </div>
      );
    }
    if (status === "Sent" || status === "Reviewing") {
      return can(PAGE_NAME, "edit") ? (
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
      ) : null;
    }
    if (stageOf(row) === "decide") {
      return (
        <Button
          label="Review"
          size="small"
          severity="warning"
          onClick={() => setExpanded(row.submission_id)}
        />
      );
    }
    return null;
  };

  const rowActions = (row) => {
    const busy = busyId === row.submission_id;
    const viewBusy = pdfBusyKey === `view-${row.submission_id}`;
    const downloadBusy = pdfBusyKey === `download-${row.submission_id}`;
    const pdfLocked = pdfBusyKey != null;
    return (
      <div className="d-inline-flex flex-nowrap justify-content-end align-items-center gap-2 text-nowrap">
        {quickAction(row)}
        {stageOf(row) !== "decide" && (
          <Button
            icon="pi pi-window-maximize"
            size="small"
            outlined
            severity="secondary"
            disabled={busy}
            tooltip="Open details: clauses, comments, changes, activity"
            tooltipOptions={{ position: "top" }}
            aria-label="Open details"
            onClick={() => setExpanded(row.submission_id)}
          />
        )}
        <Button
          icon={viewBusy ? "pi pi-spin pi-spinner" : "pi pi-eye"}
          size="small"
          outlined
          severity="secondary"
          disabled={pdfLocked}
          tooltip="View the agreement PDF in a new tab"
          tooltipOptions={{ position: "top" }}
          aria-label="View PDF"
          onClick={() => renderPdf(row, { openInNewTab: true })}
        />
        <Button
          icon={downloadBusy ? "pi pi-spin pi-spinner" : "pi pi-download"}
          size="small"
          outlined
          severity="secondary"
          disabled={pdfLocked}
          tooltip="Download the agreement PDF"
          tooltipOptions={{ position: "top" }}
          aria-label="Download PDF"
          onClick={() => renderPdf(row, { openInNewTab: false })}
        />
      </div>
    );
  };

  const q = search.trim().toLowerCase();
  const filtered = q
    ? visible.filter((row) =>
        [row.client_name, airportName(row), row.form_details?.template_name, String(row.submission_id)]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(q)),
      )
    : visible;
  const showsTerms = tab === "active" || tab === "ended";
  const selectedTag = selectedRow ? statusTag(selectedRow) : null;

  return (
    <>
      <EmployeePageHeader
        title="SGHA Applications"
        subtitle="Prepare an SGHA for a client, send it, and review what they change."
        items={[{ label: "SGHA Applications" }]}
        primaryLabel="Create SGHA"
        permissionPage={PAGE_NAME}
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
          {STAGES.map((stage) => (
            <li className="nav-item" key={stage.key}>
              <button
                type="button"
                className={`nav-link ${tab === stage.key ? "active" : ""}`}
                onClick={() => {
                  setTab(stage.key);
                  setExpanded(null);
                }}
              >
                {stage.label}{" "}
                <span className={`badge ${stage.key === "decide" && counts[stage.key] ? "text-bg-warning" : "text-bg-light"}`}>
                  {counts[stage.key]}
                </span>
              </button>
            </li>
          ))}
        </ul>

        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <div className="d-flex flex-wrap gap-2 flex-grow-1">
            <InputText
              type="search"
              aria-label="Search SGHAs"
              placeholder="Search client, airport or template"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ maxWidth: 360, width: "100%" }}
            />
            <Dropdown
              value={airportFilter}
              options={airportOptions}
              onChange={(e) => setAirportFilter(e.value ?? null)}
              placeholder="All airports"
              showClear
              filter
              filterPlaceholder="Search airports"
              aria-label="Filter by airport"
              className="filter-control"
              panelClassName="filter-dropdown-panel"
              style={{ minWidth: 220 }}
            />
          </div>
          <span className="small text-muted">{STAGES.find((s) => s.key === tab)?.hint}</span>
        </div>

        {loading ? (
          <p className="text-muted">Loading…</p>
        ) : !filtered.length ? (
          <div className="empty-state">
            <h6>{q ? `No SGHAs match “${search.trim()}”` : `No SGHAs in ${STAGE_LABELS[tab]}`}</h6>
            <p>
              {q
                ? "Try a client name, airport code or template name."
                : "SGHAs move through these tabs as you send them and the client responds."}
            </p>
          </div>
        ) : (
          <Table responsive hover className="align-middle" style={{ tableLayout: "auto" }}>
            <thead>
              <tr>
                <th>Client</th>
                <th>Airport</th>
                <th>Year</th>
                <th>Status</th>
                <th>Client changes</th>
                <th>Custom clauses</th>
                <th>{showsTerms ? "Effective" : "Review by"}</th>
                <th>Updated</th>
                <th className="text-end text-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => {
                const totals = changeTotals(row.workflow?.client_changes);
                const tag = statusTag(row);
                return (
                  <tr key={row.submission_id} style={{ cursor: "pointer" }} onClick={() => setExpanded(row.submission_id)}>
                    <td>
                      <div className="fw-semibold">{row.client_name || `Client #${row.client_registration_id}`}</div>
                      <div className="small text-muted">
                        SGHA #{row.submission_id}
                        {row.form_details?.template_name ? ` · ${row.form_details.template_name}` : ""}
                        {isClientSubmitted(row) ? " · Submitted by client" : ""}
                      </div>
                    </td>
                    <td>{airportName(row)}</td>
                    <td>{row.agreement_year}</td>
                    <td>
                      <Tag value={tag.value} severity={tag.severity} />
                    </td>
                    <td>
                      {row.workflow?.client_changes ? (
                        <SghaChangeBadge added={totals.added} removed={totals.removed} emptyLabel="None" />
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    <td>
                      {row.custom_clauses_total ? (
                        <>
                          <span>
                            {row.custom_clauses_total} clause
                            {row.custom_clauses_total === 1 ? "" : "s"}
                          </span>
                          {row.pending_custom_clauses > 0 && (
                            <div className="small text-warning-emphasis">
                              {row.pending_custom_clauses} pending
                            </div>
                          )}
                        </>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                    {showsTerms ? (
                      <td className="text-nowrap">
                        {row.effective_from || row.effective_to ? (
                          `${formatDate(parseDay(row.effective_from))} – ${formatDate(parseDay(row.effective_to))}`
                        ) : (
                          <span className="text-muted">Not set</span>
                        )}
                      </td>
                    ) : (
                      <td className={isOverdue(row) ? "text-danger fw-semibold" : undefined}>
                        {formatDate(row.workflow?.review_by)}
                        {isOverdue(row) && <div className="small">Overdue</div>}
                      </td>
                    )}
                    <td>{formatDate(row.updated_at)}</td>
                    <td className="text-end text-nowrap" onClick={(e) => e.stopPropagation()}>
                      {rowActions(row)}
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
        style={{
          width: "min(760px, 100vw)",
          alignSelf: "flex-start",
          top: 60,
          height: "calc(100% - 60px)",
        }}
        className="Sghasisbar"
        blockScroll
        header={
          selectedRow ? (
            <div
              className="w-100"
              style={{
                padding: "18px 20px 16px",
                borderBottom: "1px solid var(--it-line)",
              }}
            >
              <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                <h5
                  className="mb-0"
                  style={{ fontSize: "1.05rem", fontWeight: 600, lineHeight: 1.35 }}
                >
                  {selectedRow.client_name || `Client #${selectedRow.client_registration_id}`}
                </h5>
                <Tag value={selectedTag.value} severity={selectedTag.severity} />
              </div>
              <div className="small text-muted">
                {airportName(selectedRow)} · SGHA #{selectedRow.submission_id} · {selectedRow.agreement_year}
              </div>
            </div>
          ) : null
        }
      >
        {selectedRow && (
          <div className="pt-3">
            <SghaDetail
              key={selectedRow.submission_id}
              row={selectedRow}
              highlightCommentId={deepLink?.submissionId === selectedRow.submission_id ? deepLink.commentId : null}
              error={error}
              busy={busyId === selectedRow.submission_id}
              pdfBusyKey={pdfBusyKey}
              returnNote={returnNotes[selectedRow.submission_id] || ""}
              onReturnNote={(value) => setReturnNotes((prev) => ({ ...prev, [selectedRow.submission_id]: value }))}
              onViewPdf={() => renderPdf(selectedRow, { openInNewTab: true })}
              onDownloadPdf={() => renderPdf(selectedRow, { openInNewTab: false })}
              onRecall={() =>
                run(selectedRow, () => workflowApi.recall(selectedRow.submission_id), "Recalled. It is back in IndoThai drafts.")
              }
              onEdit={() => editDraft(selectedRow)}
              onOpenFullEditor={() => setFullEditorTarget(selectedRow)}
              onAccept={(terms) => acceptWithTerms(selectedRow, terms)}
              onSaveTerms={(terms) => saveTerms(selectedRow, terms)}
              onChangeStatus={() => openStatusDialog(selectedRow)}
              onMarkInProgress={() =>
                run(
                  selectedRow,
                  () => agreementTermsApi.setStatus(selectedRow.submission_id, { status: "In Progress" }),
                  "Marked in progress.",
                  { keepOpen: true },
                )
              }
              onReturn={() =>
                run(
                  selectedRow,
                  () => workflowApi.returnToClient(selectedRow.submission_id, returnNotes[selectedRow.submission_id]),
                  "Returned to the client.",
                )
              }
              onClausesChanged={() => load({ silent: true })}
            />
          </div>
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
          filterPlaceholder="Search clients"
          className="filter-control w-100"
          panelClassName="filter-dropdown-panel"
        />
      </Dialog>

      <Dialog
        header="Discard draft"
        visible={!!discardTarget}
        style={{ width: "min(420px, 94vw)" }}
        onHide={() => setDiscardTarget(null)}
        footer={
          <div className="d-flex justify-content-end gap-2">
            <Button
              label="Cancel"
              outlined
              severity="secondary"
              onClick={() => setDiscardTarget(null)}
            />
            <Button
              label="Discard"
              icon="pi pi-trash"
              severity="danger"
              loading={discardTarget ? busyId === discardTarget.submission_id : false}
              onClick={async () => {
                const target = discardTarget;
                setDiscardTarget(null);
                if (target) {
                  await run(
                    target,
                    () => workflowApi.discardDraft(target.submission_id),
                    "Draft discarded.",
                  );
                }
              }}
            />
          </div>
        }
      >
        <p className="mb-0">
          Discard this draft{discardTarget ? ` for ${discardTarget.client_name || "this client"}` : ""}? This cannot be undone.
        </p>
      </Dialog>

      <Dialog
        header="Change status"
        visible={!!statusTarget}
        style={{ width: "min(440px, 94vw)" }}
        onHide={() => setStatusTarget(null)}
        footer={
          <div className="d-flex justify-content-end gap-2">
            <Button label="Cancel" outlined severity="secondary" onClick={() => setStatusTarget(null)} />
            <Button
              label="Change status"
              severity={nextStatus === "Completed" ? "success" : "danger"}
              disabled={!nextStatus}
              loading={statusTarget ? busyId === statusTarget.submission_id : false}
              onClick={async () => {
                const target = statusTarget;
                const status = nextStatus;
                setStatusTarget(null);
                await run(
                  target,
                  () => agreementTermsApi.setStatus(target.submission_id, { status }),
                  status === "Completed" ? "Reactivated. It is back under Active." : `Marked ${status.toLowerCase()}.`,
                );
              }}
            />
          </div>
        }
      >
        <p>
          <strong>{statusTarget?.client_name}</strong>
          {statusTarget ? ` · ${airportName(statusTarget)} · SGHA #${statusTarget.submission_id}` : ""}
        </p>
        <Dropdown
          value={nextStatus}
          options={statusChoices(statusTarget)}
          onChange={(e) => setNextStatus(e.value)}
          placeholder="Choose the new status"
          className="filter-control w-100"
          panelClassName="filter-dropdown-panel"
        />
        <p className="small text-muted mt-2 mb-0">
          Suspended, cancelled and expired SGHAs move to Ended. You can reactivate them later.
        </p>
      </Dialog>

      <Dialog
        header="Open in full editor"
        visible={!!fullEditorTarget}
        style={{ width: "min(460px, 94vw)" }}
        onHide={() => setFullEditorTarget(null)}
        footer={
          <div className="d-flex justify-content-end gap-2">
            <Button label="Cancel" outlined severity="secondary" onClick={() => setFullEditorTarget(null)} />
            <Button
              label="Open full editor"
              icon="pi pi-pencil"
              severity="warning"
              onClick={confirmOpenFullEditor}
            />
          </div>
        }
      >
        <p className="mb-0">
          Open <strong>{fullEditorTarget?.client_name}</strong>
          {fullEditorTarget ? ` (${airportName(fullEditorTarget)})` : ""} in the full SGHA editor?
          This moves the SGHA into IndoThai drafts so you can edit Main Agreement, Annex A, Annex B
          and custom clauses in context, then send it back to the client.
        </p>
      </Dialog>
    </>
  );
};

/* ------------------------------------------------------------------ */
/* Detail panel                                                         */
/* ------------------------------------------------------------------ */

const EVENT_LABELS = {
  client_submitted: "Client submitted the SGHA",
  edited: "Agreement edited",
  drafted: "Draft saved",
  sent: "Sent to the client",
  recalled: "Recalled to IndoThai drafts",
  opened: "Client opened it",
  submitted: "Client submitted changes",
  accepted_as_sent: "Client accepted it as sent",
  completed: "Completed",
  returned: "Returned to the client",
  custom_clause_added: "Custom clause added",
  custom_clause_updated: "Custom clause updated",
  custom_clause_approved: "Custom clause approved",
  custom_clause_declined: "Custom clause declined",
  custom_clause_reopened: "Custom clause reopened",
  custom_clause_deleted: "Custom clause deleted",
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

/** One sentence on where the SGHA stands, with the actions that move it on. */
const NextStep = ({
  row,
  busy,
  pdfBusyKey,
  onViewPdf,
  onDownloadPdf,
  onRecall,
  onEdit,
  onOpenFullEditor,
  onChangeStatus,
}) => {
  const status = row.workflow_status;
  const stage = stageOf(row);
  const wf = row.workflow || {};
  const totals = changeTotals(wf.client_changes);
  const overdue = isOverdue(row);
  const reviewBy = wf.review_by ? ` Review by ${formatDate(wf.review_by)}.` : "";
  const { can } = useAuth();
  const viewBusy = pdfBusyKey === `view-${row.submission_id}`;
  const downloadBusy = pdfBusyKey === `download-${row.submission_id}`;
  const pdfLocked = pdfBusyKey != null;

  let tone = "info";
  let text = "";
  let action = null;
  const effective =
    row.effective_from && row.effective_to
      ? ` Effective ${formatDate(parseDay(row.effective_from))} – ${formatDate(parseDay(row.effective_to))}.`
      : "";
  const changeStatusButton = (
    <Button label="Change status" icon="pi pi-sync" size="small" outlined severity="secondary" loading={busy} onClick={onChangeStatus} />
  );
  if (stage === "ended") {
    tone = "secondary";
    text = `${row.status}.${effective} Reactivate it if it should be in force again.`;
    action = changeStatusButton;
  } else if (stage === "active" && isClientSubmitted(row)) {
    tone = "success";
    text = `Completed. This SGHA is agreed.${effective}`;
    action = changeStatusButton;
  } else if (stage === "decide" && isClientSubmitted(row)) {
    tone = "warning";
    const on = row.submission_timestamp ? ` on ${formatDate(row.submission_timestamp)}` : "";
    text = `The client submitted this SGHA directly${on}. Check it, fill the agreement terms, decide any custom clauses, then complete it below.`;
  } else if (status === "Draft") {
    tone = "secondary";
    text = "Not sent yet. Open it to finish and send it to the client.";
    action = can(PAGE_PERMISSION_NAMES.submissionsInbox, "edit") ? (
      <Button label="Edit and resend" icon="pi pi-pencil" size="small" severity="warning" loading={busy} onClick={onEdit} />
    ) : null;
  } else if (status === "Sent") {
    tone = overdue ? "danger" : "info";
    text = `Waiting for the client to open it.${reviewBy}${overdue ? " The review date has passed." : ""} You can still add or delete custom clauses below; recall it to change the Annex A/B selections.`;
    action = can(PAGE_PERMISSION_NAMES.submissionsInbox, "edit") ? (
      <Button label="Recall" icon="pi pi-replay" size="small" outlined severity="secondary" loading={busy} onClick={onRecall} />
    ) : null;
  } else if (status === "Reviewing") {
    tone = overdue ? "danger" : "warning";
    text = `The client is reviewing it.${reviewBy}${overdue ? " The review date has passed." : ""} You can still add or delete custom clauses below; recall it to change the Annex A/B selections.`;
    action = can(PAGE_PERMISSION_NAMES.submissionsInbox, "edit") ? (
      <Button label="Recall" icon="pi pi-replay" size="small" outlined severity="secondary" loading={busy} onClick={onRecall} />
    ) : null;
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
    text = `Completed${done ? ` on ${formatDate(done.at)}` : ""}. This SGHA is agreed.${effective}`;
    action = changeStatusButton;
  }

  return (
    <div className={`alert alert-${tone} d-flex flex-wrap justify-content-between align-items-center gap-2 py-2`}>
      <span>{text}</span>
      <div className="d-flex flex-wrap gap-2">
        {action}
        {can(PAGE_PERMISSION_NAMES.submissionsInbox, "edit") && status && status !== "Draft" && status !== "Completed" && (
          <Button
            label="Open in full editor"
            icon="pi pi-pencil"
            size="small"
            severity="warning"
            outlined
            loading={busy}
            onClick={onOpenFullEditor}
          />
        )}
        <Button
          label="View"
          icon={viewBusy ? "pi pi-spin pi-spinner" : "pi pi-eye"}
          size="small"
          outlined
          severity="secondary"
          disabled={pdfLocked}
          tooltip="Open the agreement preview in a new tab"
          tooltipOptions={{ position: "top" }}
          onClick={onViewPdf}
        />
        <Button
          label="PDF"
          icon={downloadBusy ? "pi pi-spin pi-spinner" : "pi pi-download"}
          size="small"
          outlined
          severity="secondary"
          disabled={pdfLocked}
          onClick={onDownloadPdf}
        />
      </div>
    </div>
  );
};

const AgreementTerms = ({ terms, onChange, onSave, busy, problems }) => (
  <Section
    title="Agreement terms"
    aside={
      <Button
        label="Save terms"
        icon="pi pi-save"
        size="small"
        outlined
        severity="secondary"
        loading={busy}
        disabled={terms.loading || problems.length > 0}
        tooltip={problems.length ? problems.join(" ") : undefined}
        tooltipOptions={{ showOnDisabled: true, position: "left" }}
        onClick={onSave}
      />
    }
  >
    <div className="row">
      <div className="col-sm-6 mb-3">
        <label className="small text-muted mb-1 d-block" htmlFor="terms-from">Effective from</label>
        <Calendar
          inputId="terms-from"
          value={terms.from}
          onChange={(e) => onChange({ from: e.value || null, suggested: false })}
          dateFormat="dd/mm/yy"
          showIcon
          className="w-100"
        />
      </div>
      <div className="col-sm-6 mb-3">
        <label className="small text-muted mb-1 d-block" htmlFor="terms-to">Effective to</label>
        <Calendar
          inputId="terms-to"
          value={terms.to}
          onChange={(e) => onChange({ to: e.value || null, suggested: false })}
          dateFormat="dd/mm/yy"
          showIcon
          className="w-100"
        />
      </div>
    </div>
    {terms.suggested && (
      <p className="small text-muted mt-n2">Dates suggested from the agreement year. Change them if needed.</p>
    )}
    <div className="small fw-semibold mb-2">Company&apos;s Pricing</div>
    {terms.loading ? (
      <p className="small text-muted mb-0">
        <i className="pi pi-spin pi-spinner me-2" />
        Loading pricing fields…
      </p>
    ) : terms.loadError ? (
      <div className="alert alert-danger py-2 small mb-0">{terms.loadError}</div>
    ) : !terms.fields.length ? (
      <p className="small text-muted mb-0">This template has no Company&apos;s Pricing fields.</p>
    ) : (
      <div className="row">
        {terms.fields.map((field) => (
          <div key={field} className="col-sm-6 mb-3">
            <label className="small text-muted mb-1 d-block" htmlFor={`pricing-${field}`}>
              {pricingLabel(field)}
            </label>
            <InputText
              id={`pricing-${field}`}
              value={pricingText(terms.values[field])}
              onChange={(e) => onChange({ values: { ...terms.values, [field]: e.target.value } })}
              invalid={isBlankPricing(terms.values[field])}
              className="w-100"
            />
          </div>
        ))}
      </div>
    )}
  </Section>
);

const Overview = ({ row, termsSlot = null }) => {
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
      {termsSlot}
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
                {services.map((service) => (
                  <span key={service} className="badge text-bg-light border">
                    {service}
                  </span>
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
                {aircraft.map((item) => (
                  <li key={item}>{item}</li>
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
          {isClientSubmitted(row) ? (
            <Fact label="Submitted by client">{formatDateTime(row.submission_timestamp || row.created_at)}</Fact>
          ) : (
            <>
              <Fact label="Sent">
                {wf.sent_at
                  ? `${formatDateTime(wf.sent_at)}${wf.sent_by?.name ? ` by ${wf.sent_by.name}` : ""}`
                  : "Not sent yet"}
              </Fact>
              <Fact label="Review by">
                <span className={isOverdue(row) ? "text-danger fw-semibold" : undefined}>
                  {wf.review_by ? formatDate(wf.review_by) : "No date set"}
                  {isOverdue(row) ? " · overdue" : ""}
                </span>
              </Fact>
            </>
          )}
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
  if (isClientSubmitted(row)) {
    return (
      <div className="empty-state">
        <h6>Submitted directly by the client</h6>
        <p>IndoThai did not send a version first, so there is nothing to compare against.</p>
      </div>
    );
  }
  if (!changes) {
    return (
      <div className="empty-state">
        <h6>No response yet</h6>
        <p>The client&apos;s changes to Annex A and Annex B appear here once they submit.</p>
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
  const annexAAdded = changes.annexA?.added || [];
  const annexARemoved = changes.annexA?.removed || [];
  const bySection = new Map();
  const pushToSection = (item, kind) => {
    const sec = annexASectionNumber(item.key);
    if (!bySection.has(sec)) bySection.set(sec, { added: [], removed: [] });
    bySection.get(sec)[kind].push(item);
  };
  annexAAdded.forEach((item) => pushToSection(item, "added"));
  annexARemoved.forEach((item) => pushToSection(item, "removed"));
  const sectionGroups = Array.from(bySection.entries()).sort(([a], [b]) => {
    if (a === "other") return 1;
    if (b === "other") return -1;
    return Number(a) - Number(b);
  });

  return (
    <>
      <p className="small text-muted">
        Green rows were added by the client. Red rows were removed (unchecked) by the client.
      </p>
      {sectionGroups.length > 0 && (
        <div className="mb-3">
          <h6 className="mb-2">
            Annex A ({annexAAdded.length + annexARemoved.length})
          </h6>
          {sectionGroups.map(([secKey, group]) => {
            const heading =
              secKey === "other"
                ? "Other Annex A clauses"
                : sectionLabel("AnnexA", secKey);
            return (
              <div key={secKey} className="mb-3 ps-2 border-start border-2">
                <div className="small fw-semibold text-secondary mb-2">{heading}</div>
                <ChangeList
                  title=""
                  added={group.added}
                  removed={group.removed}
                  label={(c) => `${c.key} ${c.text || ""}`.trim()}
                />
              </div>
            );
          })}
        </div>
      )}
      <ChangeList
        title={`Annex B aircraft (${(changes.annexB?.added?.length || 0) + (changes.annexB?.removed?.length || 0)})`}
        added={changes.annexB?.added}
        removed={changes.annexB?.removed}
        label={(a) => a.label || a.id}
      />
    </>
  );
};

const editSummary = (summary, note) => {
  const parts = [];
  if (summary && typeof summary === "object") {
    const n = (key) => (Array.isArray(summary[key]) ? summary[key].length : 0);
    if (n("added")) parts.push(`${n("added")} added`);
    if (n("removed")) parts.push(`${n("removed")} removed`);
    if (n("modified")) parts.push(`${n("modified")} modified`);
  }
  return [parts.join(", "), note].filter(Boolean).join(" · ") || null;
};

const ActivityTab = ({ row }) => {
  const [edits, setEdits] = useState([]);
  const [editsError, setEditsError] = useState("");

  useEffect(() => {
    let cancelled = false;
    agreementTermsApi
      .editHistory(row.submission_id)
      .then((list) => {
        if (!cancelled) setEdits(list);
      })
      .catch(() => {
        if (!cancelled) setEditsError("Could not load the edit history.");
      });
    return () => {
      cancelled = true;
    };
  }, [row.submission_id]);

  const history = [
    ...(Array.isArray(row.workflow?.history) ? row.workflow.history : []),
    ...edits.map((e) => ({
      event: "edited",
      at: e.created_at,
      by: e.editor_type === "Client" ? "client" : "indothai",
      by_name: e.editor_name ? `${e.editor_name} (version ${e.version})` : `Version ${e.version}`,
      note: editSummary(e.changes_summary, e.edit_note),
    })),
    ...(isClientSubmitted(row)
      ? [{ event: "client_submitted", at: row.submission_timestamp || row.created_at, by: "client" }]
      : []),
  ].sort((a, b) => new Date(b.at) - new Date(a.at));

  if (!history.length) {
    return editsError ? (
      <div className="alert alert-danger py-2 mb-0">{editsError}</div>
    ) : (
      <p className="text-muted mb-0">No activity recorded yet.</p>
    );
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
            {h.note && <div className="small mt-1">{h.event === "edited" ? h.note : `“${h.note}”`}</div>}
          </div>
        </li>
      ))}
      {editsError && <li className="small text-danger">{editsError}</li>}
    </ul>
  );
};

const SghaDetail = ({
  row,
  error,
  busy,
  pdfBusyKey,
  returnNote,
  onReturnNote,
  onViewPdf,
  onDownloadPdf,
  onRecall,
  onEdit,
  onOpenFullEditor,
  onAccept,
  onReturn,
  onSaveTerms,
  onChangeStatus,
  onMarkInProgress,
  onClausesChanged,
  highlightCommentId = null,
}) => {
  const { can } = useAuth();
  const canEdit = can(PAGE_PERMISSION_NAMES.submissionsInbox, "edit");
  const stage = stageOf(row);
  const isReview = stage === "decide";
  const clientSubmitted = isClientSubmitted(row);
  const totals = changeTotals(row.workflow?.client_changes);
  const changeCount = totals.added + totals.removed;
  const [activeTab, setActiveTab] = useState(highlightCommentId ? 3 : 0);

  const pending = row.pending_custom_clauses || 0;

  const hasTerms = ["decide", "active", "ended"].includes(stage);
  const [terms, setTerms] = useState(() => initialTerms(row));
  const patchTerms = (patch) => setTerms((prev) => ({ ...prev, ...patch }));
  const problems = hasTerms ? termsProblems(terms) : [];

  useEffect(() => {
    if (!hasTerms) return undefined;
    let cancelled = false;
    agreementTermsApi
      .pricing(row.submission_id)
      .then(({ values, fields }) => {
        if (!cancelled) setTerms((prev) => ({ ...prev, loading: false, values, fields }));
      })
      .catch(() => {
        if (!cancelled) {
          setTerms((prev) => ({ ...prev, loading: false, loadError: "Could not load Company's Pricing. Reopen the SGHA to try again." }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [row.submission_id, hasTerms]);

  const termsSlot = hasTerms ? (
    <AgreementTerms
      terms={terms}
      onChange={patchTerms}
      onSave={() => onSaveTerms(terms)}
      busy={busy}
      problems={problems}
    />
  ) : null;
  const blockers = [...problems, ...(pending > 0 ? [`Decide the ${pending} custom clause(s).`] : [])];

  return (
    <div className="pb-3">
      {error && <div className="alert alert-danger py-2">{error}</div>}
      <NextStep
        row={row}
        busy={busy}
        pdfBusyKey={pdfBusyKey}
        onViewPdf={onViewPdf}
        onDownloadPdf={onDownloadPdf}
        onRecall={onRecall}
        onEdit={onEdit}
        onOpenFullEditor={onOpenFullEditor}
        onChangeStatus={onChangeStatus}
      />

      <TabView activeIndex={activeTab} onTabChange={(e) => setActiveTab(e.index)}>
        <TabPanel header="Overview">
          <Overview row={row} termsSlot={termsSlot} />
        </TabPanel>
        <TabPanel header={`Changes${changeCount ? ` (${changeCount})` : ""}`}>
          <ChangesTab row={row} />
        </TabPanel>
        <TabPanel header={`Custom clauses${pending ? ` (${pending} to decide)` : ""}`}>
          <CustomClauses submissionId={row.submission_id} onChanged={onClausesChanged} />
        </TabPanel>
        <TabPanel header="Comments">
          <CommentsTab active={activeTab === 3} submissionId={row.submission_id} highlightCommentId={highlightCommentId} />
        </TabPanel>
        <TabPanel header="Activity">
          <ActivityTab row={row} />
        </TabPanel>
      </TabView>

      {isReview && (
        <div className="border-top pt-3 mt-2">
          <h6 className="mb-2">Your decision</h6>
          {blockers.length > 0 && (
            <div className="alert alert-warning py-2 small">
              <div className="fw-semibold mb-1">Before completing:</div>
              <ul className="mb-1 ps-3">
                {blockers.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
              <div className="d-flex gap-3">
                {problems.length > 0 && (
                  <button type="button" className="btn btn-link btn-sm p-0" onClick={() => setActiveTab(0)}>
                    Go to agreement terms
                  </button>
                )}
                {pending > 0 && (
                  <button type="button" className="btn btn-link btn-sm p-0" onClick={() => setActiveTab(2)}>
                    Go to clauses
                  </button>
                )}
              </div>
            </div>
          )}
          {!clientSubmitted && (
            <>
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
            </>
          )}
          {canEdit ? (
          <div className="d-flex flex-wrap gap-2 justify-content-end">
            {clientSubmitted ? (
              row.status !== "In Progress" && (
                <Button
                  label="Mark in progress"
                  icon="pi pi-clock"
                  severity="secondary"
                  outlined
                  disabled={busy}
                  onClick={onMarkInProgress}
                />
              )
            ) : (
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
            )}
            <Button
              label={blockers.length ? "Complete the checklist first" : "Accept and complete"}
              icon={blockers.length ? "pi pi-lock" : "pi pi-check"}
              severity={blockers.length ? "secondary" : "success"}
              outlined={blockers.length > 0}
              loading={busy}
              disabled={busy}
              onClick={() => {
                if (!blockers.length) {
                  onAccept(terms);
                  return;
                }
                setActiveTab(problems.length ? 0 : 2);
                document.querySelector(".Sghasisbar .p-sidebar-content")?.scrollTo({ top: 0, behavior: "smooth" });
              }}
            />
          </div>
          ) : null}
        </div>
      )}
    </div>
  );
};

export default SghaRoundTrip;
