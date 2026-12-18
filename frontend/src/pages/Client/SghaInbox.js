import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Card, Col, Row } from "react-bootstrap";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ClientBreadcrumbs,
  ClientEmptyState,
  CLIENT_HOME,
  CLIENT_ROUTES,
} from "../../components/ClientPageChrome";
import { hasClientDraft } from "../../utils/clientWorkspace";
import {
  clientInboxTab,
  CLIENT_REVIEWABLE,
  CLIENT_WORKFLOW_LABELS,
  getWorkflowSession,
  loadWorkflowIntoWizard,
  workflowApi,
  WORKFLOW_SEVERITY,
} from "../../utils/sghaWorkflow";
import SghaChangeBadge from "../../components/SghaChangeBadge";

const TABS = [
  { id: "all", label: "All" },
  { id: "review", label: "To review" },
  { id: "submitted", label: "Submitted" },
  { id: "completed", label: "Completed" },
];

const EVENT_LABELS = {
  sent: "Sent by IndoThai",
  recalled: "Recalled by IndoThai",
  opened: "You opened it",
  submitted: "You submitted changes",
  accepted_as_sent: "You accepted it as sent",
  returned: "Returned by IndoThai",
  completed: "Completed by IndoThai",
};

const airportName = (row) => {
  const fd = row.form_details || {};
  const name = fd.airport_name || fd.airport_city || "Airport";
  return fd.airport_iata ? `${name} (${fd.airport_iata})` : name;
};

const formatDate = (value) => (value ? new Date(value).toLocaleDateString() : null);

const changeTotals = (changes) => ({
  added: (changes?.annexA?.added?.length || 0) + (changes?.annexB?.added?.length || 0),
  removed: (changes?.annexA?.removed?.length || 0) + (changes?.annexB?.removed?.length || 0),
});

/** Rows sent together (one per airport) share a batch id. */
const groupBatches = (rows) => {
  const map = new Map();
  rows.forEach((row) => {
    const key = row.workflow?.batch_id || `row-${row.submission_id}`;
    if (!map.has(key)) map.set(key, { id: key, rows: [] });
    map.get(key).rows.push(row);
  });
  return [...map.values()].map((batch) => {
    const first = batch.rows[0];
    return {
      ...batch,
      note: first.workflow?.note,
      reviewBy: first.workflow?.review_by,
      returnNote: batch.rows.find((r) => r.workflow_status === "Returned")?.workflow?.return_note,
      tabs: new Set(batch.rows.map((r) => clientInboxTab(r.workflow_status))),
      reviewable: batch.rows.filter((r) => CLIENT_REVIEWABLE.includes(r.workflow_status)),
      started: batch.rows.some((r) => r.workflow_status === "Reviewing"),
      year: first.agreement_year,
    };
  });
};

const SghaInbox = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState("all");
  const [openBatchId, setOpenBatchId] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [notice, setNotice] = useState(
    location.state?.justSubmitted ? "Submitted. IndoThai will review your changes." : "",
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setRows(await workflowApi.list());
    } catch (e) {
      setError(e?.response?.data?.message || "Could not load your submissions");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const batches = useMemo(() => groupBatches(rows), [rows]);
  const counts = useMemo(() => {
    const out = { all: batches.length };
    TABS.slice(1).forEach((t) => {
      out[t.id] = batches.filter((b) => b.tabs.has(t.id)).length;
    });
    return out;
  }, [batches]);
  const visible = tab === "all" ? batches : batches.filter((b) => b.tabs.has(tab));
  const openBatch = batches.find((b) => b.id === openBatchId) || null;

  const startReview = async (batch) => {
    const ids = batch.reviewable.map((r) => r.submission_id);
    if (!ids.length) return;
    setBusyId(batch.id);
    setError("");
    try {
      const session = getWorkflowSession();
      const sessionIds = Object.values(session?.submissionsByAirport || {}).map(Number).sort();
      const sameBatch =
        session?.mode === "review" &&
        hasClientDraft() &&
        sessionIds.length === ids.length &&
        [...ids].sort().every((id, i) => id === sessionIds[i]);
      if (sameBatch) {
        navigate(CLIENT_ROUTES.agreement);
        return;
      }
      await Promise.all(
        batch.reviewable
          .filter((r) => r.workflow_status !== "Reviewing")
          .map((r) => workflowApi.open(r.submission_id)),
      );
      const state = await loadWorkflowIntoWizard(ids, { mode: "review" });
      navigate(CLIENT_ROUTES.agreement, { state });
    } catch (e) {
      setError(e?.response?.data?.message || "Could not open this SGHA");
      setBusyId(null);
    }
  };

  const reviewButton = (batch) =>
    batch.reviewable.length > 0 && (
      <Button
        label={batch.started ? "Continue review" : "Start review"}
        icon="pi pi-pencil"
        severity="warning"
        loading={busyId === batch.id}
        onClick={() => startReview(batch)}
      />
    );

  const statusTag = (row) => (
    <Tag
      value={CLIENT_WORKFLOW_LABELS[row.workflow_status] || row.workflow_status}
      severity={WORKFLOW_SEVERITY[row.workflow_status]}
    />
  );

  if (openBatch) {
    const history = openBatch.rows
      .flatMap((row) =>
        (row.workflow?.history || []).map((h) => ({ ...h, airport: airportName(row) })),
      )
      .filter((h) => h.event !== "opened")
      .sort((a, b) => String(b.at).localeCompare(String(a.at)));
    return (
      <>
        <Button
          label="Back to all submissions"
          icon="pi pi-arrow-left"
          link
          className="px-0 mb-2"
          onClick={() => setOpenBatchId(null)}
        />
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <h4 className="mb-0">SGHA {openBatch.year} from IndoThai</h4>
          {reviewButton(openBatch)}
        </div>
        {openBatch.returnNote && (
          <div className="alert alert-danger py-2">
            <strong>Returned by IndoThai:</strong> {openBatch.returnNote}
          </div>
        )}
        {openBatch.note && (
          <div className="alert alert-info py-2">
            <strong>Note from IndoThai:</strong> {openBatch.note}
          </div>
        )}
        <Card className="mb-3">
          <Card.Body>
            <h6>Airports</h6>
            {openBatch.rows.map((row) => {
              const totals = changeTotals(row.workflow?.client_changes);
              return (
                <div key={row.submission_id} className="d-flex flex-wrap align-items-center gap-2 border-bottom py-2">
                  <span className="flex-grow-1">{airportName(row)}</span>
                  {row.workflow?.client_changes && (
                    <SghaChangeBadge added={totals.added} removed={totals.removed} emptyLabel="No changes" />
                  )}
                  {statusTag(row)}
                </div>
              );
            })}
          </Card.Body>
        </Card>
        <Card>
          <Card.Body>
            <h6>History</h6>
            {history.length ? (
              <ul className="list-unstyled mb-0">
                {history.map((h, i) => (
                  <li key={`${h.at}-${i}`} className="py-1 small">
                    <span className="text-muted">{new Date(h.at).toLocaleString()}</span> ·{" "}
                    {EVENT_LABELS[h.event] || h.event} · {h.airport}
                    {h.note ? ` — “${h.note}”` : ""}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted mb-0">No history yet.</p>
            )}
          </Card.Body>
        </Card>
      </>
    );
  }

  return (
    <>
      <Row className="mx-0 mb-3">
        <Col md={12} lg={8}>
          <ClientBreadcrumbs backTo={CLIENT_HOME} backLabel="Home" items={[{ label: "Submission inbox" }]} />
        </Col>
      </Row>

      <div className="mb-3">
        <h4 className="mb-1">Submission inbox</h4>
        <p className="text-muted mb-0">
          SGHAs prepared by IndoThai. Review the ticked points, change what you need, and submit.
        </p>
      </div>

      {notice && (
        <div className="alert alert-success d-flex justify-content-between align-items-center py-2">
          <span>{notice}</span>
          <button type="button" className="btn-close" aria-label="Close" onClick={() => setNotice("")} />
        </div>
      )}
      {error && <div className="alert alert-danger py-2">{error}</div>}

      <ul className="nav nav-tabs mb-3">
        {TABS.map((t) => (
          <li className="nav-item" key={t.id}>
            <button
              type="button"
              className={`nav-link ${tab === t.id ? "active" : ""}`}
              onClick={() => setTab(t.id)}
            >
              {t.label} <span className="badge text-bg-light">{counts[t.id]}</span>
            </button>
          </li>
        ))}
      </ul>

      {loading ? (
        <p className="text-muted">Loading…</p>
      ) : !visible.length ? (
        <ClientEmptyState
          icon="pi pi-inbox"
          title="Nothing here"
          message="When IndoThai sends you an SGHA to review, it appears here."
          primaryLabel="Go to Home"
          primaryTo={CLIENT_HOME}
        />
      ) : (
        <Row className="mx-0 g-3">
          {visible.map((batch) => (
            <Col md={12} lg={6} key={batch.id}>
              <Card className="h-100">
                <Card.Body>
                  <div className="d-flex justify-content-between gap-2 mb-2">
                    <h5 className="mb-0">SGHA {batch.year}</h5>
                    {batch.reviewBy && (
                      <small className="text-muted">Review by {formatDate(batch.reviewBy)}</small>
                    )}
                  </div>
                  <div className="d-flex flex-column gap-1 mb-2">
                    {batch.rows.map((row) => (
                      <div key={row.submission_id} className="d-flex justify-content-between align-items-center gap-2">
                        <span>{airportName(row)}</span>
                        {statusTag(row)}
                      </div>
                    ))}
                  </div>
                  {batch.returnNote && (
                    <p className="small text-danger mb-2">Returned by IndoThai: {batch.returnNote}</p>
                  )}
                  {batch.note && <p className="small text-muted mb-3">Note: {batch.note}</p>}
                  <div className="d-flex flex-wrap gap-2">
                    {reviewButton(batch)}
                    <Button label="Open" icon="pi pi-eye" outlined onClick={() => setOpenBatchId(batch.id)} />
                    {batch.tabs.has("completed") && (
                      <Button
                        label="My submissions"
                        icon="pi pi-file-pdf"
                        outlined
                        severity="secondary"
                        onClick={() => navigate(CLIENT_ROUTES.submissions)}
                      />
                    )}
                  </div>
                </Card.Body>
              </Card>
            </Col>
          ))}
        </Row>
      )}
    </>
  );
};

export default SghaInbox;
