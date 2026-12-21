const express = require("express");
const router = express.Router();
const SubmissionCustomClause = require("../NewModels/SubmissionCustomClause");
const ClientAnnexASubmission = require("../NewModels/ClientAnnexASubmission");

function normalizePart(part) {
  const p = String(part || "").toLowerCase();
  if (p === "main" || p === "main agreement") return "Main";
  if (p === "annexa" || p === "annex_a" || p === "annex a") return "AnnexA";
  if (p === "annexb" || p === "annex_b" || p === "annex b") return "AnnexB";
  if (part === "Main" || part === "AnnexA" || part === "AnnexB") return part;
  return null;
}

/**
 * POST /api/client/annex-a-submissions/:submission_id/custom-clauses
 * Bulk attach client proposals after SGHA submit (skips withdrawn).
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
      const toCreate = [];
      for (const raw of incoming) {
        if (!raw || raw.status === "withdrawn") continue;
        const part = normalizePart(raw.part);
        const title = String(raw.title || "").trim();
        const body = String(raw.body || "").trim();
        if (!part || !title || !body) continue;
        toCreate.push({
          submission_id: submissionId,
          part,
          anchor_section_key: raw.anchorSectionKey || raw.anchor_section_key || null,
          title,
          body,
          client_temp_code: String(raw.clientTempCode || raw.client_temp_code || "C1"),
          status: "pending",
          created_at: new Date(),
          updated_at: new Date(),
        });
      }

      if (!toCreate.length) {
        return res.status(200).json({ message: "No clauses to attach", data: [] });
      }

      const created = await SubmissionCustomClause.bulkCreate(toCreate);
      return res.status(201).json({
        message: "Custom clauses attached",
        data: created,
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
        title,
        decline_reason,
        decided_by,
      } = req.body || {};

      if (title !== undefined && !String(title || "").trim()) {
        return res.status(400).json({ message: "The clause title cannot be empty" });
      }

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
      }
      if (final_number !== undefined) patch.final_number = final_number || null;
      if (admin_body !== undefined) patch.admin_body = admin_body || null;
      if (title !== undefined) patch.title = String(title).trim().slice(0, 500);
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
