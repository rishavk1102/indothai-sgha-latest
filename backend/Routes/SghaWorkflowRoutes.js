const express = require("express");
const router = express.Router();
const crypto = require("crypto");
const { Op } = require("sequelize");
const sequelize = require("../config/database");
const { authenticateToken } = require("../middleware/authMiddleware");
const { checkPermission } = require("../middleware/checkPermission");
const Role = require("../Models/Role");
const Client_Registration = require("../Models/Client_Registration");
const ClientAnnexASubmission = require("../NewModels/ClientAnnexASubmission");
const SubmissionVariables = require("../NewModels/SubmissionVariables");
const SubmissionCustomClause = require("../NewModels/SubmissionCustomClause");
const {
  effectiveClauseTitle,
  nextIndoThaiTempCode,
  normalizeClausePart,
  syncIndoThaiClauses,
} = require("../services/customClauseWorkflow");
const {
  loadScope,
  allowsAirport,
  allowsSubmission,
  submissionScopeWhere,
  submissionAirportId,
} = require("../services/airportScope");
const ClientAirport = require("../Models/Client_Airports");

/**
 * Admin-sent SGHA round trip.
 * Draft -> Sent -> Reviewing -> ChangesSubmitted -> Completed, with Returned
 * (admin sends it back) and Recall (Sent/Reviewing -> Draft).
 */
const STATUSES = ["Draft", "Sent", "Reviewing", "ChangesSubmitted", "Returned", "Completed"];

router.use(authenticateToken);

async function resolveActor(req, res, next) {
  try {
    const roleId = req.user?.Role_id || req.user?.role_id;
    const role = roleId ? await Role.findByPk(roleId) : null;
    if (!role) return res.status(403).json({ message: "Missing role" });
    const isClient = String(role.role_name).toLowerCase() === "client";
    req.actor = {
      isClient,
      id: Number(req.user.id),
      name: req.body?.actor_name || (isClient ? "Client" : "IndoThai"),
    };
    req.scope = await loadScope(req.user.id, roleId);
    return next();
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
}

router.use(resolveActor);

function employeeOnly(req, res, next) {
  if (req.actor.isClient) return res.status(403).json({ message: "IndoThai staff only" });
  return next();
}

function clientOnly(req, res, next) {
  if (!req.actor.isClient) return res.status(403).json({ message: "Client access only" });
  return next();
}

function historyEntry(req, event, extra = {}) {
  return {
    event,
    at: new Date().toISOString(),
    by: req.actor.isClient ? "client" : "indothai",
    by_id: req.actor.id,
    by_name: req.actor.name,
    ...extra,
  };
}

function withEvent(workflow, entry, patch = {}) {
  const current = workflow && typeof workflow === "object" ? workflow : {};
  return {
    ...current,
    ...patch,
    history: [...(Array.isArray(current.history) ? current.history : []), entry],
  };
}

/**
 * allowClientSubmitted: staff may also open SGHAs the client submitted directly
 * (no workflow_status) so they can be reviewed from the same page.
 */
async function loadSubmission(req, res, { allowClientSubmitted = false } = {}) {
  const id = parseInt(req.params.id, 10);
  if (!Number.isFinite(id) || id <= 0) {
    res.status(400).json({ message: "Invalid submission id" });
    return null;
  }
  const row = await ClientAnnexASubmission.findByPk(id);
  const reachable = row && (row.workflow_status || (allowClientSubmitted && !req.actor.isClient));
  if (!reachable) {
    res.status(404).json({ message: "SGHA not found" });
    return null;
  }
  if (req.actor.isClient && Number(row.client_registration_id) !== req.actor.id) {
    res.status(404).json({ message: "SGHA not found" });
    return null;
  }
  if (!req.actor.isClient && !allowsSubmission(req.scope, row)) {
    res.status(404).json({ message: "SGHA not found" });
    return null;
  }
  return row;
}

function requireStatus(row, res, allowed) {
  if (allowed.includes(row.workflow_status)) return true;
  res.status(409).json({
    message: `Not allowed while the SGHA is ${row.workflow_status}`,
    workflow_status: row.workflow_status,
  });
  return false;
}

async function saveAircraftOptions(submissionId, aircraftOptions, transaction) {
  if (!Array.isArray(aircraftOptions)) return;
  await SubmissionVariables.upsert(
    {
      submission_id: submissionId,
      variable_name: "aircraft_options",
      variable_value: JSON.stringify(aircraftOptions),
    },
    { transaction },
  );
}

function parseVariable(value) {
  if (value == null) return null;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/** Client accounts IndoThai can prepare an SGHA for. */
router.get("/clients", employeeOnly, async (req, res) => {
  try {
    const where = {};
    if (req.scope && !req.scope.unrestricted) {
      const links = req.scope.airportIds.length
        ? await ClientAirport.findAll({
            where: { airport_id: req.scope.airportIds },
            attributes: ["client_registration_id"],
            raw: true,
          })
        : [];
      const ids = [...new Set(links.map((row) => row.client_registration_id))];
      where.client_registration_id = ids.length ? ids : [0];
    }
    const rows = await Client_Registration.findAll({
      where,
      attributes: [
        "client_registration_id",
        "name",
        "email",
        "operator",
        "contact_person",
        "phone",
        "pan",
        "gstin",
        "address1",
        "address2",
        "city",
        "pincode",
        "state",
        "country",
      ],
      order: [["name", "ASC"]],
    });
    return res.json({ data: rows });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
});

/**
 * Inbox rows. Staff see every client; a client sees only their own.
 * Staff can pass ?scope=all to also get SGHAs the client submitted directly.
 */
router.get("/list", async (req, res) => {
  try {
    const where = { workflow_status: { [Op.in]: STATUSES } };
    if (req.actor.isClient) {
      where.client_registration_id = req.actor.id;
      where.workflow_status = { [Op.in]: STATUSES.filter((s) => s !== "Draft") };
    } else if (req.query.scope === "all") {
      where.workflow_status = { [Op.or]: [{ [Op.in]: STATUSES }, { [Op.is]: null }] };
    }
    const scopeWhere = !req.actor.isClient ? submissionScopeWhere(req.scope) : null;
    const rows = await ClientAnnexASubmission.findAll({
      where: scopeWhere ? { [Op.and]: [where, scopeWhere] } : where,
      attributes: [
        "submission_id",
        "client_registration_id",
        "agreement_year",
        "status",
        "workflow_status",
        "workflow",
        "form_details",
        "effective_from",
        "effective_to",
        "submission_timestamp",
        "created_at",
        "updated_at",
      ],
      order: [["updated_at", "DESC"]],
    });

    const ids = rows.map((r) => r.submission_id);
    const clientIds = [...new Set(rows.map((r) => r.client_registration_id))];
    const [clients, clauseRows] = await Promise.all([
      clientIds.length
        ? Client_Registration.findAll({
            where: { client_registration_id: clientIds },
            attributes: ["client_registration_id", "name"],
            raw: true,
          })
        : [],
      ids.length
        ? SubmissionCustomClause.findAll({
            where: { submission_id: ids, status: { [Op.ne]: "withdrawn" } },
            attributes: ["submission_id", "status"],
            raw: true,
          })
        : [],
    ]);
    const clientName = new Map(clients.map((c) => [c.client_registration_id, c.name]));
    const totalBy = new Map();
    const pendingBy = new Map();
    (clauseRows || []).forEach((c) => {
      totalBy.set(c.submission_id, (totalBy.get(c.submission_id) || 0) + 1);
      if (c.status === "pending") {
        pendingBy.set(c.submission_id, (pendingBy.get(c.submission_id) || 0) + 1);
      }
    });

    const data = rows.map((row) => {
      const json = row.toJSON();
      const { baseline, ...workflow } = json.workflow || {};
      return {
        ...json,
        workflow,
        client_name: clientName.get(json.client_registration_id) || null,
        pending_custom_clauses: pendingBy.get(json.submission_id) || 0,
        custom_clauses_total: totalBy.get(json.submission_id) || 0,
      };
    });
    return res.json({ data });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
});

/** One SGHA with the admin's baseline and saved aircraft. */
router.get("/:id", async (req, res) => {
  try {
    const row = await loadSubmission(req, res, { allowClientSubmitted: true });
    if (!row) return undefined;
    const vars = await SubmissionVariables.findAll({
      where: { submission_id: row.submission_id },
      raw: true,
    });
    const variables = {};
    vars.forEach((v) => {
      variables[v.variable_name] = parseVariable(v.variable_value);
    });
    return res.json({ data: { ...row.toJSON(), variables } });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
});

/**
 * Create (or re-send recalled drafts of) one SGHA per airport and send them to the client.
 * Body: { client_registration_id, agreement_year, note, review_by, airports: [{ submission_id?, checkbox_selections, form_details, aircraft_options }] }
 */
router.post("/send", employeeOnly, checkPermission("add", "SUBMISSIONS_INBOX"), async (req, res) => {
  const { client_registration_id, agreement_year, note, review_by, airports } = req.body || {};
  const clientId = parseInt(client_registration_id, 10);
  if (!Number.isFinite(clientId) || clientId <= 0) {
    return res.status(400).json({ message: "Choose a client" });
  }
  if (!Array.isArray(airports) || !airports.length) {
    return res.status(400).json({ message: "Add at least one airport" });
  }
  if (airports.some((a) => !a?.checkbox_selections || typeof a.checkbox_selections !== "object")) {
    return res.status(400).json({ message: "Every airport needs its Annex A selections" });
  }
  if (airports.some((a) => !allowsAirport(req.scope, submissionAirportId(a.form_details)))) {
    return res.status(403).json({ message: "This airport is outside your access." });
  }
  const client = await Client_Registration.findByPk(clientId);
  if (!client) return res.status(404).json({ message: "Client not found" });

  const transaction = await sequelize.transaction();
  try {
    const batchId = crypto.randomUUID();
    const sentAt = new Date().toISOString();
    const results = [];
    for (const airport of airports) {
      const baseline = {
        checkbox_selections: airport.checkbox_selections,
        aircraft_options: Array.isArray(airport.aircraft_options) ? airport.aircraft_options : [],
      };
      const patch = {
        batch_id: batchId,
        baseline,
        note: note || null,
        review_by: review_by || null,
        sent_at: sentAt,
        sent_by: { id: req.actor.id, name: req.actor.name },
        return_note: null,
        client_changes: null,
        client_progress: null,
        accepted_as_sent: null,
      };
      let row = null;
      const existingId = parseInt(airport.submission_id, 10);
      if (Number.isFinite(existingId) && existingId > 0) {
        row = await ClientAnnexASubmission.findByPk(existingId, { transaction });
        if (!row || Number(row.client_registration_id) !== clientId || row.workflow_status !== "Draft") {
          throw Object.assign(new Error("Only recalled drafts of this client can be re-sent"), { status: 409 });
        }
        await row.update(
          {
            checkbox_selections: airport.checkbox_selections,
            form_details: airport.form_details || row.form_details,
            agreement_year: agreement_year || row.agreement_year,
            workflow_status: "Sent",
            workflow: withEvent(row.workflow, historyEntry(req, "sent"), patch),
          },
          { transaction },
        );
      } else {
        row = await ClientAnnexASubmission.create(
          {
            client_registration_id: clientId,
            agreement_year: agreement_year || 2025,
            checkbox_selections: airport.checkbox_selections,
            form_details: airport.form_details || null,
            status: "Pending",
            workflow_status: "Sent",
            workflow: withEvent(null, historyEntry(req, "sent"), patch),
          },
          { transaction },
        );
      }
      await saveAircraftOptions(row.submission_id, baseline.aircraft_options, transaction);
      if (Array.isArray(airport.clauses)) {
        await syncIndoThaiClauses({
          submissionId: row.submission_id,
          clauses: airport.clauses,
          transaction,
          actorId: req.actor.id,
        });
      }
      results.push({
        submission_id: row.submission_id,
        airport_id: airport.form_details?.airport_id ?? null,
      });
    }
    await transaction.commit();
    return res.status(201).json({ message: "Sent to client", batch_id: batchId, data: results });
  } catch (error) {
    await transaction.rollback();
    return res.status(error.status || 500).json({ message: error.message });
  }
});

/**
 * Save the admin's work as Draft rows (one per airport) without sending.
 * Body: same as /send plus batch_id from an earlier save. Airports dropped from
 * the batch since the last save are removed if they were never sent.
 */
router.post("/draft", employeeOnly, checkPermission("add", "SUBMISSIONS_INBOX"), async (req, res) => {
  const { client_registration_id, agreement_year, note, review_by, airports, batch_id, position } =
    req.body || {};
  const clientId = parseInt(client_registration_id, 10);
  if (!Number.isFinite(clientId) || clientId <= 0) {
    return res.status(400).json({ message: "Choose a client" });
  }
  if (!Array.isArray(airports) || !airports.length) {
    return res.status(400).json({ message: "Add at least one airport" });
  }
  if (airports.some((a) => !allowsAirport(req.scope, submissionAirportId(a.form_details)))) {
    return res.status(403).json({ message: "This airport is outside your access." });
  }
  const client = await Client_Registration.findByPk(clientId);
  if (!client) return res.status(404).json({ message: "Client not found" });

  const transaction = await sequelize.transaction();
  try {
    const batchId = typeof batch_id === "string" && batch_id ? batch_id : crypto.randomUUID();
    const patch = {
      batch_id: batchId,
      note: note || null,
      review_by: review_by || null,
      draft_saved_at: new Date().toISOString(),
      draft_saved_by: { id: req.actor.id, name: req.actor.name },
      position: position && typeof position === "object" ? position : null,
    };
    const results = [];
    for (const airport of airports) {
      const selections =
        airport?.checkbox_selections && typeof airport.checkbox_selections === "object"
          ? airport.checkbox_selections
          : {};
      let row = null;
      const existingId = parseInt(airport?.submission_id, 10);
      if (Number.isFinite(existingId) && existingId > 0) {
        row = await ClientAnnexASubmission.findByPk(existingId, { transaction });
        if (!row || Number(row.client_registration_id) !== clientId || row.workflow_status !== "Draft") {
          throw Object.assign(new Error("This SGHA is no longer a draft"), { status: 409 });
        }
        await row.update(
          {
            checkbox_selections: selections,
            form_details: airport.form_details || row.form_details,
            agreement_year: agreement_year || row.agreement_year,
            workflow: { ...(row.workflow || {}), ...patch },
          },
          { transaction },
        );
      } else {
        row = await ClientAnnexASubmission.create(
          {
            client_registration_id: clientId,
            agreement_year: agreement_year || 2025,
            checkbox_selections: selections,
            form_details: airport.form_details || null,
            status: "Pending",
            workflow_status: "Draft",
            workflow: withEvent(null, historyEntry(req, "drafted"), patch),
          },
          { transaction },
        );
      }
      if (Array.isArray(airport.aircraft_options)) {
        await saveAircraftOptions(row.submission_id, airport.aircraft_options, transaction);
      }
      if (Array.isArray(airport.clauses)) {
        await syncIndoThaiClauses({
          submissionId: row.submission_id,
          clauses: airport.clauses,
          transaction,
          actorId: req.actor.id,
        });
      }
      results.push({
        submission_id: row.submission_id,
        airport_id: airport.form_details?.airport_id ?? null,
      });
    }

    if (batch_id) {
      const keep = new Set(results.map((r) => r.submission_id));
      const stale = (
        await ClientAnnexASubmission.findAll({
          where: { client_registration_id: clientId, workflow_status: "Draft" },
          transaction,
        })
      ).filter((r) => r.workflow?.batch_id === batchId && !r.workflow?.sent_at && !keep.has(r.submission_id));
      for (const r of stale) {
        await SubmissionVariables.destroy({ where: { submission_id: r.submission_id }, transaction });
        await r.destroy({ transaction });
      }
    }

    await transaction.commit();
    return res.json({ message: "Draft saved", batch_id: batchId, data: results });
  } catch (error) {
    await transaction.rollback();
    return res.status(error.status || 500).json({ message: error.message });
  }
});

/** Discard a draft that was never sent to the client. */
router.delete("/:id", employeeOnly, checkPermission("delete", "SUBMISSIONS_INBOX"), async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const row = await loadSubmission(req, res);
    if (!row || !requireStatus(row, res, ["Draft"])) {
      await transaction.rollback();
      return undefined;
    }
    if (row.workflow?.sent_at) {
      await transaction.rollback();
      return res.status(409).json({ message: "This SGHA was already sent; recalled drafts cannot be discarded" });
    }
    await SubmissionVariables.destroy({ where: { submission_id: row.submission_id }, transaction });
    await SubmissionCustomClause.destroy({ where: { submission_id: row.submission_id }, transaction });
    await row.destroy({ transaction });
    await transaction.commit();
    return res.json({ message: "Draft discarded" });
  } catch (error) {
    await transaction.rollback();
    return res.status(500).json({ message: error.message });
  }
});

/**
 * Client autosave while reviewing. Kept apart from checkbox_selections so the
 * admin's proposal stays intact until the client actually submits.
 * Body: { checkbox_selections, aircraft_options }
 */
router.post("/:id/progress", clientOnly, async (req, res) => {
  try {
    const row = await loadSubmission(req, res);
    if (!row || !requireStatus(row, res, ["Sent", "Reviewing", "Returned"])) return undefined;
    const { checkbox_selections, aircraft_options, position } = req.body || {};
    if (!checkbox_selections || typeof checkbox_selections !== "object") {
      return res.status(400).json({ message: "Annex A selections are required" });
    }
    const savedAt = new Date().toISOString();
    await row.update({
      workflow: {
        ...(row.workflow || {}),
        client_progress: {
          checkbox_selections,
          aircraft_options: Array.isArray(aircraft_options) ? aircraft_options : null,
          saved_at: savedAt,
          position: position && typeof position === "object" ? position : null,
        },
      },
    });
    return res.json({ message: "Progress saved", saved_at: savedAt });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
});

router.post("/:id/recall", employeeOnly, checkPermission("edit", "SUBMISSIONS_INBOX"), async (req, res) => {
  try {
    const row = await loadSubmission(req, res);
    if (!row || !requireStatus(row, res, ["Sent", "Reviewing", "ChangesSubmitted", "Returned"])) {
      return undefined;
    }
    await row.update({
      workflow_status: "Draft",
      workflow: withEvent(row.workflow, historyEntry(req, "recalled")),
    });
    return res.json({ message: "Recalled", data: row });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
});

/** Client opened the SGHA for review. */
router.post("/:id/open", clientOnly, async (req, res) => {
  try {
    const row = await loadSubmission(req, res);
    if (!row) return undefined;
    if (row.workflow_status === "Reviewing") return res.json({ data: row });
    if (!requireStatus(row, res, ["Sent", "Returned"])) return undefined;
    await row.update({
      workflow_status: "Reviewing",
      workflow: withEvent(row.workflow, historyEntry(req, "opened")),
    });
    return res.json({ data: row });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
});

/**
 * Client submits changes, or accepts as sent when nothing changed.
 * Body: { checkbox_selections, aircraft_options, form_details?, client_changes }
 */
router.post("/:id/submit", clientOnly, async (req, res) => {
  const transaction = await sequelize.transaction();
  try {
    const row = await loadSubmission(req, res);
    if (!row || !requireStatus(row, res, ["Sent", "Reviewing", "Returned"])) {
      await transaction.rollback();
      return undefined;
    }
    const { checkbox_selections, aircraft_options, form_details, client_changes } = req.body || {};
    if (!checkbox_selections || typeof checkbox_selections !== "object") {
      await transaction.rollback();
      return res.status(400).json({ message: "Annex A selections are required" });
    }
    const changes = client_changes && typeof client_changes === "object" ? client_changes : {};
    const count = ["annexA", "annexB"].reduce(
      (n, part) =>
        n + (changes[part]?.added?.length || 0) + (changes[part]?.removed?.length || 0),
      0,
    );
    const pendingClauses = await SubmissionCustomClause.count({
      where: { submission_id: row.submission_id, status: "pending" },
      transaction,
    });
    const acceptedAsSent = count === 0 && pendingClauses === 0;
    await row.update(
      {
        checkbox_selections,
        form_details: form_details || row.form_details,
        workflow_status: "ChangesSubmitted",
        workflow: withEvent(
          row.workflow,
          historyEntry(req, acceptedAsSent ? "accepted_as_sent" : "submitted"),
          {
            client_changes: changes,
            client_progress: null,
            accepted_as_sent: acceptedAsSent,
            client_submitted_at: new Date().toISOString(),
          },
        ),
      },
      { transaction },
    );
    await saveAircraftOptions(row.submission_id, aircraft_options, transaction);
    await transaction.commit();
    return res.json({ message: acceptedAsSent ? "Accepted as sent" : "Changes submitted", data: row });
  } catch (error) {
    await transaction.rollback();
    return res.status(500).json({ message: error.message });
  }
});

router.post("/:id/accept", employeeOnly, checkPermission("edit", "SUBMISSIONS_INBOX"), async (req, res) => {
  try {
    const row = await loadSubmission(req, res);
    if (!row || !requireStatus(row, res, ["ChangesSubmitted"])) return undefined;
    const pendingClauses = await SubmissionCustomClause.count({
      where: { submission_id: row.submission_id, status: "pending" },
    });
    if (pendingClauses > 0) {
      return res.status(400).json({
        message: `Decide the ${pendingClauses} proposed custom clause(s) before completing`,
        pending_custom_clauses: pendingClauses,
      });
    }
    const dates = {};
    for (const key of ["effective_from", "effective_to"]) {
      if (!req.body?.[key]) continue;
      const value = new Date(req.body[key]);
      if (Number.isNaN(value.getTime())) {
        return res.status(400).json({ message: `Invalid ${key} date` });
      }
      dates[key] = value;
    }
    await row.update({
      ...dates,
      status: "Completed",
      client_status: "Approved",
      workflow_status: "Completed",
      workflow: withEvent(row.workflow, historyEntry(req, "completed")),
    });
    return res.json({ message: "Completed", data: row });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
});

router.post("/:id/return", employeeOnly, checkPermission("edit", "SUBMISSIONS_INBOX"), async (req, res) => {
  try {
    const row = await loadSubmission(req, res);
    if (!row || !requireStatus(row, res, ["ChangesSubmitted"])) return undefined;
    const note = String(req.body?.note || "").trim();
    await row.update({
      workflow_status: "Returned",
      workflow: withEvent(row.workflow, historyEntry(req, "returned", { note }), {
        return_note: note || null,
      }),
    });
    return res.json({ message: "Returned to client", data: row });
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
});

/* ------------------------- Custom clauses ------------------------- */

/** Add an IndoThai-authored custom clause after the SGHA exists. */
router.post("/:id/custom-clauses", employeeOnly, checkPermission("edit", "SUBMISSIONS_INBOX"), async (req, res) => {
  try {
    const row = await loadSubmission(req, res, { allowClientSubmitted: true });
    if (!row) return undefined;

    const part = normalizeClausePart(req.body?.part);
    const title = String(req.body?.title || "").trim().slice(0, 500);
    const body = String(req.body?.body || "").trim();
    const finalNumber = String(
      req.body?.final_number ?? req.body?.finalNumber ?? "",
    )
      .trim()
      .slice(0, 64);
    const anchor = req.body?.anchor_section_key ?? req.body?.anchorSectionKey ?? null;

    if (!part) return res.status(400).json({ message: "Choose a valid clause part" });
    if (!title) return res.status(400).json({ message: "The clause title is required" });
    if (!body) return res.status(400).json({ message: "The clause text is required" });
    if (!finalNumber) {
      return res.status(400).json({ message: "The clause number is required" });
    }

    const tempCode = await nextIndoThaiTempCode(row.submission_id);
    const clause = await SubmissionCustomClause.create({
      submission_id: row.submission_id,
      part,
      anchor_section_key: anchor ? String(anchor).slice(0, 64) : null,
      title,
      body,
      client_temp_code: tempCode,
      source: "indothai",
      status: "approved",
      final_number: finalNumber,
      admin_title: null,
      admin_body: null,
      decline_reason: null,
      decided_by: req.actor.id,
      decided_at: new Date(),
    });

    await row.update({
      workflow: withEvent(
        row.workflow,
        historyEntry(req, "custom_clause_added", {
          clause_id: clause.clause_id,
          note: `Added clause ${finalNumber} · ${title}`,
        }),
      ),
    });

    return res.status(201).json({ message: "Clause added", data: clause });
  } catch (error) {
    return res.status(error.status || 500).json({ message: error.message });
  }
});

/**
 * Edit/decide a custom clause. Client wording stays in title/body; IndoThai
 * edits are stored in admin_title/admin_body so the original is always kept.
 */
router.patch("/:id/custom-clauses/:clauseId", employeeOnly, async (req, res) => {
  try {
    const row = await loadSubmission(req, res, { allowClientSubmitted: true });
    if (!row) return undefined;
    const clauseId = parseInt(req.params.clauseId, 10);
    if (!Number.isFinite(clauseId) || clauseId <= 0) {
      return res.status(400).json({ message: "Invalid clause id" });
    }
    const clause = await SubmissionCustomClause.findOne({
      where: { clause_id: clauseId, submission_id: row.submission_id },
    });
    if (!clause) return res.status(404).json({ message: "Clause not found" });

    const body = req.body || {};
    const nextStatus = body.status ? String(body.status).toLowerCase() : null;
    if (
      nextStatus &&
      !["pending", "approved", "declined", "withdrawn"].includes(nextStatus)
    ) {
      return res.status(400).json({ message: "Invalid status" });
    }

    const isIndoThai = clause.source === "indothai";
    const patch = { updated_at: new Date() };
    let edited = false;
    let numberChanged = false;

    if (body.title !== undefined) {
      const nextTitle = String(body.title || "").trim().slice(0, 500);
      if (!nextTitle) {
        return res.status(400).json({ message: "The clause title cannot be empty" });
      }
      if (isIndoThai) {
        if (nextTitle !== String(clause.title || "").trim()) edited = true;
        patch.title = nextTitle;
      } else {
        const original = String(clause.title || "").trim();
        const stored = nextTitle === original ? null : nextTitle;
        if (stored !== (clause.admin_title || null)) edited = true;
        patch.admin_title = stored;
      }
    }

    const rawBody =
      body.body !== undefined
        ? body.body
        : body.admin_body !== undefined
          ? body.admin_body
          : undefined;
    if (rawBody !== undefined) {
      const nextText = String(rawBody || "").trim();
      if (!nextText) {
        return res.status(400).json({ message: "The clause text cannot be empty" });
      }
      if (isIndoThai) {
        if (nextText !== String(clause.body || "").trim()) edited = true;
        patch.body = nextText;
      } else {
        const original = String(clause.body || "").trim();
        const stored = nextText === original ? null : nextText;
        if (stored !== (clause.admin_body || null)) edited = true;
        patch.admin_body = stored;
      }
    }

    if (body.final_number !== undefined) {
      const nextNumber = String(body.final_number || "").trim().slice(0, 64);
      numberChanged = nextNumber !== String(clause.final_number || "").trim();
      patch.final_number = nextNumber || null;
    }

    const resultingStatus = nextStatus || clause.status;
    const resultingNumber =
      patch.final_number !== undefined ? patch.final_number : clause.final_number;

    if (resultingStatus === "approved" && !String(resultingNumber || "").trim()) {
      return res.status(400).json({
        message: "final_number is required when approving",
      });
    }

    if (nextStatus) {
      patch.status = nextStatus;
      if (nextStatus === "approved") {
        patch.decided_at = new Date();
        patch.decided_by = req.actor.id;
        patch.decline_reason = null;
      } else if (nextStatus === "declined") {
        const reason =
          body.decline_reason !== undefined
            ? String(body.decline_reason || "").trim()
            : String(clause.decline_reason || "").trim();
        if (!reason) {
          return res.status(400).json({
            message: "decline_reason is required when declining",
          });
        }
        patch.decline_reason = reason;
        patch.decided_at = new Date();
        patch.decided_by = req.actor.id;
      } else if (nextStatus === "pending") {
        // Reopening a declined (or otherwise decided) clause clears the decision.
        patch.decided_at = null;
        patch.decided_by = null;
        patch.decline_reason = null;
      }
    }

    if (nextStatus === "declined" && patch.decline_reason === undefined) {
      patch.decline_reason = String(clause.decline_reason || "").trim() || null;
    }

    await clause.update(patch);

    let event = "custom_clause_updated";
    let note = `Updated clause ${effectiveClauseTitle(clause)}`;
    if (nextStatus === "approved") {
      event = "custom_clause_approved";
      note = `${edited ? "Approved with edits" : "Approved"} clause ${
        patch.final_number || clause.final_number || ""
      } · ${effectiveClauseTitle(clause)}`.trim();
    } else if (nextStatus === "declined") {
      event = "custom_clause_declined";
      note = `Declined clause ${effectiveClauseTitle(clause)}`;
    } else if (nextStatus === "pending") {
      event = "custom_clause_reopened";
      note = `Reopened clause ${effectiveClauseTitle(clause)}`;
    } else if (edited || numberChanged) {
      note = `Edited clause ${effectiveClauseTitle(clause)}`;
    }

    await row.update({
      workflow: withEvent(
        row.workflow,
        historyEntry(req, event, {
          clause_id: clause.clause_id,
          note,
        }),
      ),
    });

    return res.status(200).json({ message: "Clause updated", data: clause });
  } catch (error) {
    return res.status(error.status || 500).json({ message: error.message });
  }
});

/** Soft-delete a custom clause added by mistake. */
router.delete("/:id/custom-clauses/:clauseId", employeeOnly, checkPermission("edit", "SUBMISSIONS_INBOX"), async (req, res) => {
  try {
    const row = await loadSubmission(req, res, { allowClientSubmitted: true });
    if (!row) return undefined;
    const clauseId = parseInt(req.params.clauseId, 10);
    if (!Number.isFinite(clauseId) || clauseId <= 0) {
      return res.status(400).json({ message: "Invalid clause id" });
    }
    const clause = await SubmissionCustomClause.findOne({
      where: { clause_id: clauseId, submission_id: row.submission_id },
    });
    if (!clause) return res.status(404).json({ message: "Clause not found" });

    if (clause.status !== "withdrawn") {
      await clause.update({ status: "withdrawn", updated_at: new Date() });
      await row.update({
        workflow: withEvent(
          row.workflow,
          historyEntry(req, "custom_clause_deleted", {
            clause_id: clause.clause_id,
            note: `Deleted clause ${
              clause.final_number ? `${clause.final_number} · ` : ""
            }${effectiveClauseTitle(clause)}`,
          }),
        ),
      });
    }

    return res.status(200).json({ message: "Clause deleted", data: clause });
  } catch (error) {
    return res.status(error.status || 500).json({ message: error.message });
  }
});

module.exports = router;
