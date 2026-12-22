const express = require("express");
const router = express.Router();
const SubmissionCustomClause = require("../NewModels/SubmissionCustomClause");
const ClientAnnexASubmission = require("../NewModels/ClientAnnexASubmission");
const {
  normalizeClausePart: normalizePart,
} = require("../services/customClauseWorkflow");

/**
 * POST /api/client/annex-a-submissions/:submission_id/custom-clauses
 * Sync the client's proposals after SGHA submit: create new ones, update or
 * withdraw existing pending proposals, and leave IndoThai's clauses alone.
 */
router.post(
  "/annex-a-submissions/:submission_id/custom-clauses",
  async (req, res) => {
    try {
      const submissionId = parseInt(req.params.submission_id, 10);
      if (!submissionId) {
        return res.status(400).json({ message: "Invalid submission_id" });
      }
      const submission = await ClientAnnexASubmission.findByPk(submissionId);
      if (!submission) {
        return res.status(404).json({ message: "Submission not found" });
      }

      const incoming = Array.isArray(req.body?.clauses) ? req.body.clauses : [];
      if (!incoming.length) {
        return res.status(200).json({ message: "No clauses to attach", data: [] });
      }

      const existingRows = await SubmissionCustomClause.findAll({
        where: { submission_id: submissionId, source: "client" },
      });
      const existingById = new Map(
        existingRows.map((row) => [Number(row.clause_id), row]),
      );
      const usedIds = new Set();
      const toCreate = [];
      const toUpdate = [];
      const now = new Date();

      for (const raw of incoming) {
        if (!raw || typeof raw !== "object") continue;
        const rawId = parseInt(raw.clause_id ?? raw.clauseId, 10);
        let row = Number.isFinite(rawId) ? existingById.get(rawId) : null;
        if (row && row.source !== "client") row = null;
        if (row && usedIds.has(Number(row.clause_id))) row = null;

        // Only the client's own undecided proposal can be changed or withdrawn.
        if (row && row.status !== "pending") {
          usedIds.add(Number(row.clause_id));
          continue;
        }

        const wantedStatus = String(raw.status || "pending").toLowerCase();
        if (wantedStatus === "withdrawn") {
          if (row) {
            usedIds.add(Number(row.clause_id));
            toUpdate.push({
              row,
              patch: { status: "withdrawn", updated_at: now },
            });
          }
          continue;
        }

        const part = normalizePart(raw.part);
        const title = String(raw.title || "").trim().slice(0, 500);
        const body = String(raw.body || "").trim();
        if (!part || !title || !body) continue;
        const fields = {
          part,
          anchor_section_key:
            raw.anchorSectionKey ?? raw.anchor_section_key ?? null,
          title,
          body,
          client_temp_code: String(
            raw.clientTempCode || raw.client_temp_code || "C1",
          ),
          updated_at: now,
        };
        if (row) {
          usedIds.add(Number(row.clause_id));
          toUpdate.push({ row, patch: fields });
        } else {
          toCreate.push({
            submission_id: submissionId,
            ...fields,
            source: "client",
            status: "pending",
            created_at: now,
          });
        }
      }

      const updated = [];
      for (const { row, patch } of toUpdate) {
        await row.update(patch);
        updated.push(row);
      }
      const created = toCreate.length
        ? await SubmissionCustomClause.bulkCreate(toCreate)
        : [];

      if (!created.length && !updated.length) {
        return res.status(200).json({ message: "No clauses to attach", data: [] });
      }

      return res.status(created.length ? 201 : 200).json({
        message: created.length
          ? "Custom clauses attached"
          : "Custom clauses updated",
        data: [...updated, ...created],
      });
    } catch (err) {
      console.error("attach custom clauses:", err);
      return res.status(500).json({
        message: "Failed to attach custom clauses",
        error: err.message,
      });
    }
  },
);

/**
 * GET /api/client/annex-a-submissions/:submission_id/custom-clauses
 */
router.get(
  "/annex-a-submissions/:submission_id/custom-clauses",
  async (req, res) => {
    try {
      const submissionId = parseInt(req.params.submission_id, 10);
      if (!submissionId) {
        return res.status(400).json({ message: "Invalid submission_id" });
      }
      const rows = await SubmissionCustomClause.findAll({
        where: { submission_id: submissionId },
        order: [["clause_id", "ASC"]],
      });
      return res.status(200).json({ data: rows });
    } catch (err) {
      console.error("list custom clauses:", err);
      return res.status(500).json({
        message: "Failed to list custom clauses",
        error: err.message,
      });
    }
  },
);

/**
 * PATCH /api/client/annex-a-submissions/:submission_id/custom-clauses/:clause_id
 * Admin decide: approve | approve with edits | decline
 */
router.patch(
  "/annex-a-submissions/:submission_id/custom-clauses/:clause_id",
  async (req, res) => {
    try {
      const submissionId = parseInt(req.params.submission_id, 10);
      const clauseId = parseInt(req.params.clause_id, 10);
      if (!submissionId || !clauseId) {
        return res.status(400).json({ message: "Invalid ids" });
      }

      const clause = await SubmissionCustomClause.findOne({
        where: { clause_id: clauseId, submission_id: submissionId },
      });
      if (!clause) {
        return res.status(404).json({ message: "Clause not found" });
      }

      const {
        status,
        final_number,
        admin_body,
        admin_title,
        title,
        decline_reason,
        decided_by,
      } = req.body || {};

      if (title !== undefined && !String(title || "").trim()) {
        return res.status(400).json({ message: "The clause title cannot be empty" });
      }
      const nextTitle =
        title !== undefined ? String(title).trim().slice(0, 500) : undefined;

      const nextStatus = status ? String(status).toLowerCase() : null;
      if (nextStatus && !["pending", "approved", "declined", "withdrawn"].includes(nextStatus)) {
        return res.status(400).json({ message: "Invalid status" });
      }

      if (nextStatus === "approved") {
        const num = String(final_number || "").trim();
        if (!num) {
          return res.status(400).json({
            message: "final_number is required when approving",
          });
        }
      }
      if (nextStatus === "declined") {
        const reason = String(decline_reason || "").trim();
        if (!reason) {
          return res.status(400).json({
            message: "decline_reason is required when declining",
          });
        }
      }

      const patch = { updated_at: new Date() };
      if (nextStatus) {
        patch.status = nextStatus;
        if (nextStatus === "approved" || nextStatus === "declined") {
          patch.decided_at = new Date();
          if (decided_by != null) patch.decided_by = decided_by;
        }
        // Reopening a decided clause clears the old decision.
        if (nextStatus === "pending") {
          patch.decided_at = null;
          patch.decided_by = null;
          if (decline_reason === undefined) patch.decline_reason = null;
        }
      }
      if (final_number !== undefined) patch.final_number = final_number || null;
      // IndoThai's edits to a client proposal live in admin_body/admin_title;
      // the client's original wording in body/title stays untouched.
      if (admin_body !== undefined) patch.admin_body = admin_body || null;
      if (admin_title !== undefined) {
        patch.admin_title = String(admin_title || "").trim() || null;
      }
      if (nextTitle !== undefined) {
        if (clause.source === "indothai") {
          patch.title = nextTitle;
        } else {
          patch.admin_title =
            nextTitle === String(clause.title || "").trim() ? null : nextTitle;
        }
      }
      // Reopening a decided clause clears the old decision.
      if (nextStatus === "pending") {
        patch.decided_at = null;
        patch.decided_by = null;
        if (decline_reason === undefined) patch.decline_reason = null;
      }
      if (decline_reason !== undefined) {
        patch.decline_reason = decline_reason || null;
      }

      await clause.update(patch);
      return res.status(200).json({ message: "Clause updated", data: clause });
    } catch (err) {
      console.error("patch custom clause:", err);
      return res.status(500).json({
        message: "Failed to update clause",
        error: err.message,
      });
    }
  },
);

/**
 * GET /api/client/custom-clauses/pending-submissions
 * Submission ids that still have undecided (pending) custom clauses.
 */
router.get("/custom-clauses/pending-submissions", async (req, res) => {
  try {
    const rows = await SubmissionCustomClause.findAll({
      attributes: ["submission_id"],
      where: { status: "pending" },
      raw: true,
    });
    const ids = [...new Set(rows.map((r) => r.submission_id))];
    return res.status(200).json({ data: ids });
  } catch (err) {
    console.error("pending custom clause submissions:", err);
    return res.status(500).json({
      message: "Failed to list pending clause submissions",
      error: err.message,
    });
  }
});

module.exports = router;
