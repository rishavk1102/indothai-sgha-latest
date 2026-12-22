const SubmissionCustomClause = require("../NewModels/SubmissionCustomClause");

function normalizeClausePart(part) {
  const p = String(part || "").toLowerCase();
  if (p === "main" || p === "main agreement") return "Main";
  if (p === "annexa" || p === "annex_a" || p === "annex a") return "AnnexA";
  if (p === "annexb" || p === "annex_b" || p === "annex b") return "AnnexB";
  if (part === "Main" || part === "AnnexA" || part === "AnnexB") return part;
  return null;
}

/** Effective title/text shown to users and in the PDF. */
function effectiveClauseTitle(clause) {
  return clause?.admin_title || clause?.title || "";
}

function effectiveClauseBody(clause) {
  return clause?.admin_body || clause?.body || "";
}

async function nextIndoThaiTempCode(submissionId, transaction) {
  const rows = await SubmissionCustomClause.findAll({
    where: { submission_id: submissionId },
    attributes: ["client_temp_code"],
    raw: true,
    transaction,
  });
  let max = 0;
  rows.forEach((row) => {
    const match = String(row.client_temp_code || "").match(/^IT(\d+)$/i);
    if (match) max = Math.max(max, parseInt(match[1], 10));
  });
  return `IT${max + 1}`;
}

/**
 * Save the IndoThai-authored custom clauses entered while preparing a draft or
 * sending an SGHA. These arrive already approved and never touch client
 * proposals. Clauses removed from the admin's list are soft-withdrawn.
 */
async function syncIndoThaiClauses({
  submissionId,
  clauses,
  transaction,
  actorId = null,
  withdrawMissing = true,
}) {
  if (!Array.isArray(clauses)) {
    return { created: 0, updated: 0, withdrawn: 0 };
  }

  const existing = await SubmissionCustomClause.findAll({
    where: { submission_id: submissionId, source: "indothai" },
    order: [["clause_id", "ASC"]],
    transaction,
  });
  const byId = new Map(existing.map((row) => [Number(row.clause_id), row]));
  const keptIds = new Set();
  const usedIds = new Set();
  let created = 0;
  let updated = 0;
  let withdrawn = 0;

  const activeUnused = () =>
    existing.filter(
      (item) =>
        item.source === "indothai" &&
        item.status !== "withdrawn" &&
        !usedIds.has(Number(item.clause_id)),
    );

  for (const raw of clauses) {
    if (!raw || typeof raw !== "object") continue;
    const part = normalizeClausePart(raw.part);
    const title = String(raw.title || "").trim().slice(0, 500);
    const body = String(raw.body || "").trim();
    const finalNumber = String(
      raw.final_number ?? raw.finalNumber ?? "",
    )
      .trim()
      .slice(0, 64);

    if (!part || !title || !body || !finalNumber) {
      const error = new Error(
        "Every IndoThai custom clause needs a part, title, clause text and final number",
      );
      error.status = 400;
      throw error;
    }

    const anchor =
      raw.anchor_section_key ?? raw.anchorSectionKey ?? null;
    const existingId = parseInt(raw.clause_id ?? raw.clauseId, 10);
    let row = Number.isFinite(existingId) ? byId.get(existingId) : null;

    // Never edit a client proposal from the admin's prep payload.
    if (row && row.source !== "indothai") row = null;
    if (row && usedIds.has(Number(row.clause_id))) row = null;

    // Draft autosave does not always know the server clause_id yet. Match the
    // clause that was saved for this part/number so repeated autosaves update
    // the same row instead of creating duplicates.
    if (!row) {
      row =
        activeUnused().find(
          (item) =>
            item.part === part &&
            String(item.final_number || "").trim() === finalNumber,
        ) || null;
    }
    if (!row) {
      const localCode = String(
        raw.client_temp_code || raw.clientTempCode || "",
      ).trim();
      if (/^IT\d+$/i.test(localCode)) {
        row =
          activeUnused().find(
            (item) =>
              String(item.client_temp_code || "").trim().toLowerCase() ===
              localCode.toLowerCase(),
          ) || null;
      }
    }

    const patch = {
      part,
      anchor_section_key: anchor ? String(anchor).slice(0, 64) : null,
      title,
      body,
      final_number: finalNumber,
      status: "approved",
      admin_title: null,
      admin_body: null,
      decline_reason: null,
      source: "indothai",
      decided_at: row?.decided_at || new Date(),
      ...(actorId ? { decided_by: actorId } : {}),
    };

    if (row) {
      await row.update(patch, { transaction });
      usedIds.add(Number(row.clause_id));
      keptIds.add(Number(row.clause_id));
      updated += 1;
      continue;
    }

    let tempCode = String(
      raw.client_temp_code || raw.clientTempCode || "",
    ).trim();
    const codeTaken = existing.some(
      (item) =>
        String(item.client_temp_code || "").toLowerCase() ===
        tempCode.toLowerCase(),
    );
    if (!/^IT\d+$/i.test(tempCode) || codeTaken) {
      tempCode = await nextIndoThaiTempCode(submissionId, transaction);
    }

    const newRow = await SubmissionCustomClause.create(
      {
        submission_id: submissionId,
        ...patch,
        client_temp_code: tempCode,
      },
      { transaction },
    );
    existing.push(newRow);
    byId.set(Number(newRow.clause_id), newRow);
    usedIds.add(Number(newRow.clause_id));
    keptIds.add(Number(newRow.clause_id));
    created += 1;
  }

  if (withdrawMissing) {
    for (const row of existing) {
      if (row.status === "withdrawn") continue;
      if (keptIds.has(Number(row.clause_id))) continue;
      await row.update(
        { status: "withdrawn", updated_at: new Date() },
        { transaction },
      );
      withdrawn += 1;
    }
  }

  return { created, updated, withdrawn };
}

module.exports = {
  effectiveClauseBody,
  effectiveClauseTitle,
  nextIndoThaiTempCode,
  normalizeClausePart,
  syncIndoThaiClauses,
};
