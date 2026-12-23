import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Card, Col, Row, Table } from "react-bootstrap";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { InputText } from "primereact/inputtext";
import { Dropdown } from "primereact/dropdown";
import { useLocation, useNavigate } from "react-router-dom";
import {
  ClientBreadcrumbs,
  ClientEmptyState,
  CLIENT_HOME,
  CLIENT_ROUTES,
} from "../../components/ClientPageChrome";
import { hasClientDraft } from "../../utils/clientWorkspace";
import { generateSubmissionPDF } from "../../utils/generateSubmissionPDF";
import {
  clientInboxTab,
  CLIENT_REVIEWABLE,
  CLIENT_WORKFLOW_LABELS,
  getWorkflowSession,
  loadWorkflowIntoWizard,
  refreshWorkflowClausesIntoDraft,
  reopenWorkflowReviewInDraft,
  workflowApi,
  WORKFLOW_SEVERITY,
} from "../../utils/sghaWorkflow";
import SghaChangeBadge, { SectionChangeSummary } from "../../components/SghaChangeBadge";

const TABS = [
  { id: "all", label: "All" },
  { id: "review", label: "To review" },
  { id: "submitted", label: "Submitted changes" },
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
  custom_clause_added: "Custom clause added by IndoThai",
  custom_clause_updated: "Custom clause updated by IndoThai",
  custom_clause_approved: "Custom clause approved by IndoThai",
  custom_clause_declined: "Custom clause declined by IndoThai",
  custom_clause_reopened: "Custom clause reopened by IndoThai",
  custom_clause_deleted: "Custom clause deleted by IndoThai",
};

const ALL = "all";
const HISTORY_PREVIEW = 5;

const airportName = (row) => {
  const fd = row.form_details || {};
  const name = fd.airport_name || fd.airport_city || "Airport";
  return fd.airport_iata ? `${name} (${fd.airport_iata})` : name;
};

const airportCode = (row) => {
  const fd = row.form_details || {};
  return fd.airport_iata || fd.airport_city || "";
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
    const updatedAt = batch.rows
      .map((r) => r.updated_at || r.created_at)
      .filter(Boolean)
      .sort()
      .pop();
    return {
      ...batch,
      note: first.workflow?.note,
      reviewBy: first.workflow?.review_by,
      returnNote: batch.rows.find((r) => r.workflow_status === "Returned")?.workflow?.return_note,
      tabs: new Set(batch.rows.map((r) => clientInboxTab(r.workflow_status))),
      reviewable: batch.rows.filter((r) => CLIENT_REVIEWABLE.includes(r.workflow_status)),
      started: batch.rows.some((r) => r.workflow_status === "Reviewing"),
      year: first.agreement_year,
      updatedAt: updatedAt || null,
      searchText: [
        `sgha ${first.agreement_year}`,
        first.workflow?.note || "",
        ...batch.rows.map(airportName),
      ]
        .join(" ")
        .toLowerCase(),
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
  const [search, setSearch] = useState("");
  const [yearFilter, setYearFilter] = useState(ALL);
  const [openBatchId, setOpenBatchId] = useState(null);
  const [detailTab, setDetailTab] = useState("airports");
  const [historyAirport, setHistoryAirport] = useState(ALL);
  const [showAllHistory, setShowAllHistory] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [pdfBusyKey, setPdfBusyKey] = useState(null);
  const [notice, setNotice] = useState(
    location.state?.justSubmitted ? "Submitted. IndoThai will review your changes." : "",
  );

  const renderPdf = async (targetRows, key, { openInNewTab }) => {
    if (!targetRows?.length) return;
    setPdfBusyKey(key);
    setError("");
    try {
      for (const row of targetRows) {
        const full = await workflowApi.get(row.submission_id);
        await generateSubmissionPDF(full, {}, {}, { openInNewTab, hidePrices: false });
      }
    } catch (e) {
      setError(e?.response?.data?.message || "Could not prepare the PDF. Please try again.");
    } finally {
      setPdfBusyKey(null);
    }
  };

  const downloadPdfRows = (targetRows, key) =>
    renderPdf(
      (targetRows || []).filter((r) => clientInboxTab(r.workflow_status) === "completed"),
      key,
      { openInNewTab: false },
    );

  const viewRow = (row) => renderPdf([row], `view-${row.submission_id}`, { openInNewTab: true });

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
  // One list row per send: airports IndoThai sent together are reviewed together.
  const listRows = batches;
  const counts = useMemo(() => {
    const out = { all: listRows.length };
    TABS.slice(1).forEach((t) => {
      out[t.id] = listRows.filter((b) => b.tabs.has(t.id)).length;
    });
    return out;
  }, [listRows]);
  const yearOptions = useMemo(
    () =>
      [...new Set(listRows.map((r) => r.year).filter(Boolean))]
        .sort((a, b) => b - a)
        .map((y) => ({ label: String(y), value: y })),
    [listRows],
  );
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return listRows.filter(
      (r) =>
        (tab === "all" || r.tabs.has(tab)) &&
        (yearFilter === ALL || r.year === yearFilter) &&
        (!term || r.searchText.includes(term)),
    );
  }, [listRows, tab, yearFilter, search]);
  const openBatch = batches.find((b) => b.id === openBatchId) || null;

  const openDetail = (batchId, initialTab = "airports") => {
    setOpenBatchId(batchId);
    setDetailTab(initialTab);
    setHistoryAirport(ALL);
    setShowAllHistory(false);
  };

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
        try {
          await refreshWorkflowClausesIntoDraft(session);
          reopenWorkflowReviewInDraft(session, ids);
        } catch (refreshError) {
          // Keep the existing draft if the latest clauses cannot be fetched.
          console.warn("Could not refresh custom clauses:", refreshError);
        }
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

  const reviewButton = (batch, size) =>
    batch.reviewable.length > 0 && (
      <Button
        label={batch.started ? "Continue review" : "Start review"}
        icon="pi pi-pencil"
        severity="warning"
        size={size}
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
    const multiAirport = openBatch.rows.length > 1;
    const allHistory = openBatch.rows
      .flatMap((row) =>
        (row.workflow?.history || []).map((h) => ({
          ...h,
          airport: airportName(row),
          airportId: row.submission_id,
        })),
      )
      .filter((h) => h.event !== "opened")
      .sort((a, b) => String(b.at).localeCompare(String(a.at)));
    const filteredHistory =
      historyAirport === ALL ? allHistory : allHistory.filter((h) => h.airportId === historyAirport);
    const history = showAllHistory ? filteredHistory : filteredHistory.slice(0, HISTORY_PREVIEW);
    const historyAirportOptions = [
      { label: "All airports", value: ALL },
      ...openBatch.rows.map((r) => ({ label: airportName(r), value: r.submission_id })),
    ];

    const changedRows = openBatch.rows.filter((r) => {
      const t = changeTotals(r.workflow?.client_changes);
      return t.added + t.removed > 0;
    });
    const totalBatchChanges = changedRows.reduce((sum, r) => {
      const t = changeTotals(r.workflow?.client_changes);
      return sum + t.added + t.removed;
    }, 0);

    return (
      <>
        <div className="mb-2">
          <Button
            label="Back to all submissions"
            icon="pi pi-arrow-left"
            link
            className="px-0"
            onClick={() => setOpenBatchId(null)}
          />
        </div>
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <div>
            <h4 className="mb-1">SGHA {openBatch.year} from IndoThai</h4>
            <div className="text-muted small">
              {openBatch.rows.length} airport{multiAirport ? "s" : ""}
              {openBatch.reviewBy ? ` · Review by ${formatDate(openBatch.reviewBy)}` : ""}
            </div>
          </div>
          <div className="d-flex flex-wrap gap-2">
            {openBatch.tabs.has("completed") && multiAirport && (
              <Button
                label="Download all PDFs"
                icon={pdfBusyKey === `batch-${openBatch.id}` ? "pi pi-spin pi-spinner" : "pi pi-download"}
                outlined
                disabled={pdfBusyKey != null}
                onClick={() => downloadPdfRows(openBatch.rows, `batch-${openBatch.id}`)}
              />
            )}
            {reviewButton(openBatch)}
          </div>
        </div>
        {error && <div className="alert alert-danger py-2">{error}</div>}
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

        <ul className="nav nav-tabs mb-3">
          <li className="nav-item">
            <button
              type="button"
              className={`nav-link ${detailTab === "airports" ? "active" : ""}`}
              onClick={() => setDetailTab("airports")}
            >
              Airports <span className="badge text-bg-light">{openBatch.rows.length}</span>
            </button>
          </li>
          <li className="nav-item">
            <button
              type="button"
              className={`nav-link ${detailTab === "changes" ? "active" : ""}`}
              onClick={() => setDetailTab("changes")}
            >
              Submitted changes <span className="badge text-bg-light">{totalBatchChanges}</span>
            </button>
          </li>
          <li className="nav-item">
            <button
              type="button"
              className={`nav-link ${detailTab === "history" ? "active" : ""}`}
              onClick={() => setDetailTab("history")}
            >
              History <span className="badge text-bg-light">{allHistory.length}</span>
            </button>
          </li>
        </ul>

        {detailTab === "airports" && (
          <div className="page-panel mb-4">
            <Table responsive className="mb-0 align-middle client-inbox-airports">
              <thead>
                <tr>
                  <th>Airport</th>
                  <th>Status</th>
                  <th>Your changes</th>
                  <th className="text-end">Actions</th>
                </tr>
              </thead>
              <tbody>
                {openBatch.rows.map((row) => {
                  const changes = row.workflow?.client_changes;
                  const totals = changeTotals(changes);
                  const hasRowChanges = totals.added + totals.removed > 0;
                  const code = airportCode(row);
                  return (
                    <tr key={row.submission_id}>
                      <td className="fw-semibold">{airportName(row)}</td>
                      <td>{statusTag(row)}</td>
                      <td>
                        {hasRowChanges ? (
                          <Button
                            className="p-0 d-inline-flex align-items-center gap-2"
                            text
                            onClick={() => setDetailTab("changes")}
                          >
                            <SghaChangeBadge added={totals.added} removed={totals.removed} />
                            <span className="small">View changes</span>
                          </Button>
                        ) : (
                          <span className="text-muted small">{changes ? "No changes" : "—"}</span>
                        )}
                      </td>
                      <td className="text-end text-nowrap">
                        <div className="d-inline-flex align-items-center gap-2">
                          {CLIENT_REVIEWABLE.includes(row.workflow_status) ? (
                            <Button
                              label={row.workflow_status === "Reviewing" ? "Continue review" : "Review"}
                              icon="pi pi-pencil"
                              severity="warning"
                              size="small"
                              loading={busyId === `review-${row.submission_id}`}
                              disabled={busyId != null}
                              onClick={() =>
                                startReview({ id: `review-${row.submission_id}`, reviewable: [row] })
                              }
                            />
                          ) : (
                            <Button
                              label="Review"
                              icon="pi pi-lock"
                              severity="secondary"
                              size="small"
                              outlined
                              disabled
                              tooltip={
                                row.workflow_status === "Completed"
                                  ? "This SGHA is completed. It can no longer be changed."
                                  : "Submitted. Waiting for IndoThai to accept or return it."
                              }
                              tooltipOptions={{ position: "top", showOnDisabled: true }}
                            />
                          )}
                          <Button
                            label={code ? `View ${code} SGHA` : "View SGHA"}
                            icon={pdfBusyKey === `view-${row.submission_id}` ? "pi pi-spin pi-spinner" : "pi pi-eye"}
                            severity={CLIENT_REVIEWABLE.includes(row.workflow_status) ? "secondary" : "warning"}
                            outlined={CLIENT_REVIEWABLE.includes(row.workflow_status)}
                            size="small"
                            disabled={pdfBusyKey != null}
                            onClick={() => viewRow(row)}
                            tooltip="Opens the full agreement in a new tab"
                            tooltipOptions={{ position: "top" }}
                          />
                          {clientInboxTab(row.workflow_status) === "completed" && (
                            <Button
                              icon={pdfBusyKey === `row-${row.submission_id}` ? "pi pi-spin pi-spinner" : "pi pi-download"}
                              size="small"
                              outlined
                              disabled={pdfBusyKey != null}
                              onClick={() => downloadPdfRows([row], `row-${row.submission_id}`)}
                              tooltip={`Download ${code || "this"} PDF`}
                              tooltipOptions={{ position: "top" }}
                              aria-label={`Download ${code || "this"} PDF`}
                            />
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </div>
        )}

        {detailTab === "changes" && (
          <div className="d-flex flex-column gap-3 mb-4">
            {changedRows.length === 0 ? (
              <Card>
                <Card.Body className="text-muted">
                  No changes have been submitted for any airport in this SGHA.
                </Card.Body>
              </Card>
            ) : (
              changedRows.map((row) => (
                <Card key={row.submission_id}>
                  <Card.Body>
                    <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
                      <div className="d-flex align-items-center gap-2">
                        <span className="fw-semibold">{airportName(row)}</span>
                        {statusTag(row)}
                      </div>
                      <Button
                        label={airportCode(row) ? `View ${airportCode(row)} SGHA` : "View SGHA"}
                        icon={pdfBusyKey === `view-${row.submission_id}` ? "pi pi-spin pi-spinner" : "pi pi-eye"}
                        size="small"
                        outlined
                        disabled={pdfBusyKey != null}
                        onClick={() => viewRow(row)}
                      />
                    </div>
                    <SectionChangeSummary changes={row.workflow?.client_changes} />
                  </Card.Body>
                </Card>
              ))
            )}
          </div>
        )}

        {detailTab === "history" && (
          <>
            {multiAirport && (
              <div className="d-flex justify-content-end mb-2">
                <Dropdown
                  value={historyAirport}
                  options={historyAirportOptions}
                  onChange={(e) => {
                    setHistoryAirport(e.value);
                    setShowAllHistory(false);
                  }}
                  valueTemplate={(opt) => (
                    <span>
                      <span className="text-muted">Airport:</span> {!opt || opt.value === ALL ? "All" : opt.label}
                    </span>
                  )}
                  className={`filter-control ${historyAirport !== ALL ? "is-active" : ""}`}
                  panelClassName="filter-dropdown-panel"
                  appendTo="self"
                  style={{ minWidth: 260 }}
                  aria-label="Filter history by airport"
                />
              </div>
            )}
            <Card>
              <Card.Body className="py-2">
                {history.length ? (
                  <ul className="list-unstyled mb-0">
                    {history.map((h, i) => (
                      <li
                        key={`${h.at}-${i}`}
                        className={`d-flex flex-wrap gap-3 py-2 small ${i < history.length - 1 ? "border-bottom" : ""}`}
                      >
                        <span className="text-muted text-nowrap" style={{ minWidth: 170 }}>
                          {new Date(h.at).toLocaleString()}
                        </span>
                        <span className="fw-semibold" style={{ minWidth: 180 }}>
                          {EVENT_LABELS[h.event] || h.event}
                        </span>
                        <span className="text-muted">
                          {h.airport}
                          {h.note ? ` — “${h.note}”` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted mb-0 py-2">No history yet.</p>
                )}
                {filteredHistory.length > HISTORY_PREVIEW && (
                  <Button
                    link
                    className="px-0 pb-1 small"
                    label={showAllHistory ? "Show fewer" : `Show all ${filteredHistory.length} events`}
                    onClick={() => setShowAllHistory((v) => !v)}
                  />
                )}
              </Card.Body>
            </Card>
          </>
        )}
      </>
    );
  }

  const batchDefaultTab = (batch) =>
    batch.rows.every((r) => r.workflow_status === "ChangesSubmitted") ? "changes" : "airports";

  const actionsBody = (batch) => {
    const completedRows = batch.rows.filter((r) => clientInboxTab(r.workflow_status) === "completed");
    const single = batch.rows.length === 1;
    return (
      <div className="d-flex justify-content-end align-items-center gap-2">
        {reviewButton(batch, "small")}
        <Button
          icon="pi pi-eye"
          size="small"
          outlined
          onClick={() => openDetail(batch.id, batchDefaultTab(batch))}
          tooltip="Open details"
          tooltipOptions={{ position: "top" }}
          aria-label="Open details"
        />
        {completedRows.length > 0 && (
          <Button
            icon={pdfBusyKey === `batch-${batch.id}` ? "pi pi-spin pi-spinner" : "pi pi-download"}
            size="small"
            outlined
            disabled={pdfBusyKey != null}
            onClick={() => downloadPdfRows(completedRows, `batch-${batch.id}`)}
            tooltip={
              single
                ? `Download ${airportCode(batch.rows[0]) || "SGHA"} PDF`
                : `Download ${completedRows.length} completed PDF${completedRows.length > 1 ? "s" : ""}`
            }
            tooltipOptions={{ position: "top" }}
            aria-label="Download PDF"
          />
        )}
      </div>
    );
  };

  /** One tag per distinct status; mixed sends show how many airports are in each. */
  const batchStatus = (batch) => {
    const byStatus = new Map();
    batch.rows.forEach((r) => byStatus.set(r.workflow_status, (byStatus.get(r.workflow_status) || 0) + 1));
    const mixed = byStatus.size > 1;
    return (
      <div className="d-flex flex-wrap gap-1">
        {[...byStatus.entries()].map(([status, n]) => (
          <Tag
            key={status}
            value={`${CLIENT_WORKFLOW_LABELS[status] || status}${mixed ? ` · ${n}` : ""}`}
            severity={WORKFLOW_SEVERITY[status]}
          />
        ))}
      </div>
    );
  };

  const batchAirports = (batch) => {
    if (batch.rows.length === 1) return airportName(batch.rows[0]);
    const codes = batch.rows.map((r) => airportCode(r) || airportName(r));
    return (
      <span title={batch.rows.map(airportName).join("\n")}>
        <span className="fw-semibold">{batch.rows.length} airports</span>
        <div className="small text-muted">{codes.join(", ")}</div>
      </span>
    );
  };

  const batchChanges = (batch) => {
    const withChanges = batch.rows.filter((r) => r.workflow?.client_changes);
    if (!withChanges.length) return <span className="text-muted">—</span>;
    const t = withChanges.reduce(
      (sum, r) => {
        const c = changeTotals(r.workflow.client_changes);
        return { added: sum.added + c.added, removed: sum.removed + c.removed };
      },
      { added: 0, removed: 0 },
    );
    return <SghaChangeBadge added={t.added} removed={t.removed} emptyLabel="No changes" />;
  };

  const hasFilters = !!search.trim() || yearFilter !== ALL;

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

      <div className="page-toolbar page-toolbar--between mb-3">
        <span className="filter-search">
          <i className="pi pi-search" />
          <InputText
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search airport, year or note"
            className="filter-control"
            aria-label="Search submissions"
          />
        </span>
        <div className="page-toolbar__group">
          <Dropdown
            value={yearFilter}
            options={[{ label: "All years", value: ALL }, ...yearOptions]}
            onChange={(e) => setYearFilter(e.value)}
            valueTemplate={(opt) => (
              <span>
                <span className="text-muted">Year:</span> {!opt || opt.value === ALL ? "All" : opt.label}
              </span>
            )}
            className={`filter-control ${yearFilter !== ALL ? "is-active" : ""}`}
            panelClassName="filter-dropdown-panel"
                  appendTo="self"
            aria-label="Filter by year"
          />
          {hasFilters && (
            <Button
              label="Clear filters"
              icon="pi pi-times"
              text
              size="small"
              onClick={() => {
                setSearch("");
                setYearFilter(ALL);
              }}
            />
          )}
        </div>
      </div>

      {!loading && !listRows.length ? (
        <ClientEmptyState
          icon="pi pi-inbox"
          title="Nothing here"
          message="When IndoThai sends you an SGHA to review, it appears here."
          primaryLabel="Go to Home"
          primaryTo={CLIENT_HOME}
        />
      ) : (
        <div className="page-panel">
          <DataTable
            value={visible}
            dataKey="id"
            loading={loading}
            paginator={visible.length > 10}
            rows={10}
            rowsPerPageOptions={[10, 25, 50]}
            sortField="updatedAt"
            sortOrder={-1}
            removableSort
            responsiveLayout="scroll"
            className="p-datatable-sm client-inbox-table"
            emptyMessage={hasFilters ? "No SGHAs match your search." : "No SGHAs in this tab."}
            onRowClick={(e) => {
              if (e.originalEvent.target.closest("button")) return;
              openDetail(e.data.id, batchDefaultTab(e.data));
            }}
          >
            <Column
              header="SGHA"
              field="year"
              sortable
              body={(r) => (
                <div>
                  <div className="fw-semibold">SGHA {r.year}</div>
                  {r.returnNote ? (
                    <div className="small text-danger text-truncate" style={{ maxWidth: 240 }}>
                      Returned: {r.returnNote}
                    </div>
                  ) : r.note ? (
                    <div className="small text-muted text-truncate" style={{ maxWidth: 240 }}>
                      {r.note}
                    </div>
                  ) : null}
                </div>
              )}
            />
            <Column header="Airport" body={batchAirports} />
            <Column header="Status" body={batchStatus} />
            <Column header="Changes" body={batchChanges} />
            <Column
              header="Review by"
              field="reviewBy"
              sortable
              body={(r) => formatDate(r.reviewBy) || <span className="text-muted">—</span>}
            />
            <Column
              header="Last updated"
              field="updatedAt"
              sortable
              body={(r) => formatDate(r.updatedAt) || <span className="text-muted">—</span>}
            />
            <Column header="" body={actionsBody} style={{ minWidth: 120, whiteSpace: "nowrap" }} />
          </DataTable>
        </div>
      )}
    </>
  );
};

export default SghaInbox;
