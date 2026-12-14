import React, { useCallback, useEffect, useState } from "react";
import { Card, Col, Row } from "react-bootstrap";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { useNavigate } from "react-router-dom";
import {
  deleteSghaDraft,
  getSghaDraft,
  listSghaDrafts,
} from "../../api/sghaDrafts";
import {
  ClientBreadcrumbs,
  ClientEmptyState,
  CLIENT_HOME,
  CLIENT_ROUTES,
} from "../../components/ClientPageChrome";
import {
  applyServerDraftToSession,
  clearClientDraft,
  formatDraftAirportSummary,
  formatDraftRelativeTime,
  getDraftContinuePath,
} from "../../utils/clientWorkspace";

const SghaDrafts = () => {
  const navigate = useNavigate();
  const [drafts, setDrafts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [pendingDelete, setPendingDelete] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const { data } = await listSghaDrafts();
      setDrafts(Array.isArray(data) ? data : []);
    } catch (e) {
      setError(e?.response?.data?.message || "Could not load drafts");
      setDrafts([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const resumeDraft = async (row) => {
    setBusyId(row.draft_id);
    try {
      const full = (await getSghaDraft(row.draft_id)) || row;
      const session = applyServerDraftToSession(full);
      navigate(getDraftContinuePath(session || full.payload || {}), {
        state: {
          resumeServerDraftId: full.draft_id,
          selectedCities: full.payload?.selectedCities,
          formData: full.payload?.formData,
          templateYear: full.payload?.templateYear,
          templateName: full.payload?.templateName,
        },
      });
    } catch (e) {
      setError(e?.response?.data?.message || "Could not resume draft");
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete) return;
    setBusyId(pendingDelete.draft_id);
    try {
      await deleteSghaDraft(pendingDelete.draft_id);
      const local = JSON.parse(sessionStorage.getItem("sgha_client_draft") || "null");
      if (local?.serverDraftId === pendingDelete.draft_id) {
        clearClientDraft({ clearAnnexA: true });
      }
      setPendingDelete(null);
      await load();
    } catch (e) {
      setError(e?.response?.data?.message || "Could not delete draft");
    } finally {
      setBusyId(null);
    }
  };

  const nextStepLabel = (row) => {
    const step = String(row.current_step || row.payload?.stage || "");
    if (step === "agreement" || step.startsWith("agreement")) {
      return "Continue in Agreement";
    }
    if (Number(row.wizard_step) === 2 || step === "wizard-details") {
      return "Continue in Agreement details";
    }
    return "Continue in Choose airports";
  };

  return (
    <>
      <Row className="mx-0 mb-3">
        <Col md={12} lg={8}>
          <ClientBreadcrumbs
            backTo={CLIENT_HOME}
            backLabel="Home"
            items={[{ label: "Drafts" }]}
          />
        </Col>
      </Row>

      <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
        <div>
          <h4 className="mb-1">Drafts</h4>
          <p className="text-muted mb-0">
            Half-filled SGHAs are saved here so you can resume later, including
            after login on another session.
          </p>
        </div>
        <Button
          label="New SGHA"
          icon="pi pi-plus"
          severity="warning"
          onClick={() => {
            clearClientDraft({ clearAnnexA: true });
            navigate(CLIENT_ROUTES.newSgha, { state: { startFresh: true } });
          }}
        />
      </div>

      {error && <div className="alert alert-danger">{error}</div>}

      {loading ? (
        <p className="text-muted">Loading drafts…</p>
      ) : drafts.length === 0 ? (
        <ClientEmptyState
          icon="pi pi-save"
          title="No drafts yet"
          message="When you start a New SGHA, progress is autosaved here."
          primaryLabel="Start New SGHA"
          primaryTo={CLIENT_ROUTES.newSgha}
        />
      ) : (
        <Row className="mx-0 g-3">
          {drafts.map((row) => (
            <Col md={12} lg={6} key={row.draft_id}>
              <Card className="h-100">
                <Card.Body>
                  <div className="d-flex justify-content-between gap-2 mb-2">
                    <h5 className="mb-0">{row.title || "SGHA draft"}</h5>
                    <small className="text-muted">
                      {formatDraftRelativeTime(row.updated_at)}
                    </small>
                  </div>
                  <p className="mb-1">
                    <strong>Airports:</strong>{" "}
                    {formatDraftAirportSummary(row.payload || row)}
                  </p>
                  <p className="text-muted small mb-3">{nextStepLabel(row)}</p>
                  <div className="d-flex flex-wrap gap-2">
                    <Button
                      label="Resume"
                      icon="pi pi-play"
                      severity="warning"
                      loading={busyId === row.draft_id}
                      onClick={() => resumeDraft(row)}
                    />
                    <Button
                      label="Delete"
                      icon="pi pi-trash"
                      outlined
                      severity="danger"
                      disabled={busyId === row.draft_id}
                      onClick={() => setPendingDelete(row)}
                    />
                  </div>
                </Card.Body>
              </Card>
            </Col>
          ))}
        </Row>
      )}

      <Dialog
        header="Delete draft?"
        visible={!!pendingDelete}
        style={{ width: "min(420px, 95vw)" }}
        onHide={() => setPendingDelete(null)}
        footer={
          <div className="d-flex justify-content-end gap-2">
            <Button
              label="Cancel"
              outlined
              severity="secondary"
              onClick={() => setPendingDelete(null)}
            />
            <Button
              label="Delete"
              severity="danger"
              onClick={confirmDelete}
              loading={busyId === pendingDelete?.draft_id}
            />
          </div>
        }
      >
        <p className="mb-0">
          Delete{" "}
          <strong>{pendingDelete?.title || "this draft"}</strong>? This cannot
          be undone.
        </p>
      </Dialog>
    </>
  );
};

export default SghaDrafts;
