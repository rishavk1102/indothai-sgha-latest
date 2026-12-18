const express = require('express');
const router = express.Router();
const { Op } = require('sequelize');
const { authenticateToken } = require('../middleware/authMiddleware');
const Role = require('../Models/Role');
const SghaDraft = require('../NewModels/SghaDraft');

function clientRegistrationIdFrom(req) {
  return (
    req.user?.id ||
    req.user?.client_registration_id ||
    req.user?.user_id ||
    null
  );
}

async function assertClient(req, res) {
  const roleId = req.user?.Role_id || req.user?.role_id || req.user?.roleId;
  if (!roleId) {
    res.status(403).json({ message: 'Missing role' });
    return null;
  }
  const role = await Role.findByPk(roleId);
  if (!role || String(role.role_name).toLowerCase() !== 'client') {
    res.status(403).json({ message: 'Client access only' });
    return null;
  }
  const clientRegistrationId = Number(clientRegistrationIdFrom(req));
  if (!Number.isFinite(clientRegistrationId) || clientRegistrationId <= 0) {
    res.status(403).json({ message: 'Missing client registration id' });
    return null;
  }
  return clientRegistrationId;
}

function draftTitleFromPayload(payload = {}) {
  const cities = Array.isArray(payload.selectedCities)
    ? payload.selectedCities
    : [];
  if (!cities.length) return 'Untitled draft';
  const labels = cities
    .map((c) => c.city || c.iata || c.name)
    .filter(Boolean)
    .slice(0, 4);
  const base = labels.join(', ') || 'SGHA draft';
  return cities.length > 4 ? `${base} +${cities.length - 4}` : base;
}

function serializeDraft(row) {
  const json = row.toJSON ? row.toJSON() : row;
  return {
    draft_id: json.draft_id,
    client_registration_id: json.client_registration_id,
    title: json.title,
    payload: json.payload || {},
    current_step: json.current_step,
    wizard_step: json.wizard_step,
    status: json.status,
    created_at: json.created_at,
    updated_at: json.updated_at,
  };
}

/** GET /api/client/sgha-drafts — list active drafts for the logged-in client */
router.get('/sgha-drafts', authenticateToken, async (req, res) => {
  try {
    const clientRegistrationId = await assertClient(req, res);
    if (!clientRegistrationId) return;

    const drafts = await SghaDraft.findAll({
      where: {
        client_registration_id: clientRegistrationId,
        status: 'Draft',
      },
      order: [['updated_at', 'DESC']],
    });

    return res.status(200).json({
      data: drafts.map(serializeDraft),
      count: drafts.length,
    });
  } catch (error) {
    console.error('List SGHA drafts failed:', error);
    return res.status(500).json({ message: 'Failed to list drafts' });
  }
});

/** GET /api/client/sgha-drafts/:draft_id */
router.get('/sgha-drafts/:draft_id', authenticateToken, async (req, res) => {
  try {
    const clientRegistrationId = await assertClient(req, res);
    if (!clientRegistrationId) return;

    const draftId = Number(req.params.draft_id);
    const draft = await SghaDraft.findOne({
      where: {
        draft_id: draftId,
        client_registration_id: clientRegistrationId,
      },
    });
    if (!draft) {
      return res.status(404).json({ message: 'Draft not found' });
    }
    return res.status(200).json({ data: serializeDraft(draft) });
  } catch (error) {
    console.error('Get SGHA draft failed:', error);
    return res.status(500).json({ message: 'Failed to get draft' });
  }
});

/**
 * PUT /api/client/sgha-drafts
 * Upsert: pass draft_id to update, omit to create.
 * Body: { draft_id?, payload, current_step?, wizard_step?, title? }
 */
router.put('/sgha-drafts', authenticateToken, async (req, res) => {
  try {
    const clientRegistrationId = await assertClient(req, res);
    if (!clientRegistrationId) return;

    const {
      draft_id,
      payload,
      current_step,
      wizard_step,
      title,
    } = req.body || {};

    if (!payload || typeof payload !== 'object') {
      return res.status(400).json({ message: 'payload object is required' });
    }

    const resolvedTitle =
      (title != null && String(title).trim()) ||
      draftTitleFromPayload(payload);

    let draft = null;
    const draftIdNum = Number(draft_id);
    if (Number.isFinite(draftIdNum) && draftIdNum > 0) {
      draft = await SghaDraft.findOne({
        where: {
          draft_id: draftIdNum,
          client_registration_id: clientRegistrationId,
        },
      });
      if (!draft) {
        return res.status(404).json({ message: 'Draft not found' });
      }
      if (draft.status !== 'Draft') {
        return res
          .status(400)
          .json({ message: `Cannot update a ${draft.status} draft` });
      }
      await draft.update({
        payload,
        title: resolvedTitle,
        current_step: current_step || draft.current_step || 'wizard-airport',
        wizard_step:
          wizard_step != null ? Number(wizard_step) : draft.wizard_step,
        status: 'Draft',
      });
    } else {
      draft = await SghaDraft.create({
        client_registration_id: clientRegistrationId,
        payload,
        title: resolvedTitle,
        current_step: current_step || 'wizard-airport',
        wizard_step: wizard_step != null ? Number(wizard_step) : 1,
        status: 'Draft',
      });
    }

    return res.status(200).json({
      message: 'Draft saved',
      data: serializeDraft(draft),
    });
  } catch (error) {
    console.error('Upsert SGHA draft failed:', error);
    return res.status(500).json({ message: 'Failed to save draft' });
  }
});

/** DELETE /api/client/sgha-drafts/:draft_id */
router.delete(
  '/sgha-drafts/:draft_id',
  authenticateToken,
  async (req, res) => {
    try {
      const clientRegistrationId = await assertClient(req, res);
      if (!clientRegistrationId) return;

      const draftId = Number(req.params.draft_id);
      const draft = await SghaDraft.findOne({
        where: {
          draft_id: draftId,
          client_registration_id: clientRegistrationId,
        },
      });
      if (!draft) {
        return res.status(404).json({ message: 'Draft not found' });
      }
      await draft.destroy();
      return res.status(200).json({ message: 'Draft deleted' });
    } catch (error) {
      console.error('Delete SGHA draft failed:', error);
      return res.status(500).json({ message: 'Failed to delete draft' });
    }
  }
);

/** POST /api/client/sgha-drafts/:draft_id/submitted — mark done after SGHA submit */
router.post(
  '/sgha-drafts/:draft_id/submitted',
  authenticateToken,
  async (req, res) => {
    try {
      const clientRegistrationId = await assertClient(req, res);
      if (!clientRegistrationId) return;

      const draftId = Number(req.params.draft_id);
      const draft = await SghaDraft.findOne({
        where: {
          draft_id: draftId,
          client_registration_id: clientRegistrationId,
        },
      });
      if (!draft) {
        return res.status(404).json({ message: 'Draft not found' });
      }
      await draft.update({ status: 'Submitted' });
      return res.status(200).json({
        message: 'Draft marked submitted',
        data: serializeDraft(draft),
      });
    } catch (error) {
      console.error('Mark SGHA draft submitted failed:', error);
      return res.status(500).json({ message: 'Failed to update draft' });
    }
  }
);

/** GET /api/client/sgha-drafts-count — lightweight count for menu badge */
router.get('/sgha-drafts-count', authenticateToken, async (req, res) => {
  try {
    const clientRegistrationId = await assertClient(req, res);
    if (!clientRegistrationId) return;
    const count = await SghaDraft.count({
      where: {
        client_registration_id: clientRegistrationId,
        status: 'Draft',
      },
    });
    return res.status(200).json({ count });
  } catch (error) {
    console.error('SGHA draft count failed:', error);
    return res.status(500).json({ message: 'Failed to count drafts' });
  }
});

module.exports = router;
