const express = require("express");
const router = express.Router();
const { Op } = require("sequelize");
const TemplateField = require("../NewModels/TemplateField");
const Template = require("../NewModels/Template");
const { authenticateToken } = require("../middleware/authMiddleware");

const RESERVED_SLUGS = new Set([
  "aircraft_options",
  "additional_charges",
  "annex_a_selection",
]);

function toSlug(labelOrSlug) {
  return String(labelOrSlug || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 120);
}

function slugToLabel(slug) {
  return String(slug || "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function extractSlugsFromHtml(html) {
  const found = [];
  const re = /\{\{\s*([^}]+?)\s*\}\}/g;
  let m;
  const s = String(html || "");
  while ((m = re.exec(s))) {
    const slug = m[1].trim();
    if (slug) found.push(slug);
  }
  return found;
}

async function countUsageBySlug() {
  const templates = await Template.findAll();
  const counts = {};
  for (const t of templates) {
    let fields = t.content;
    if (typeof fields === "string") {
      try {
        fields = JSON.parse(fields);
      } catch {
        continue;
      }
    }
    if (!Array.isArray(fields)) continue;
    for (const f of fields) {
      if (f?.type !== "editor" || !f.value) continue;
      for (const slug of extractSlugsFromHtml(f.value)) {
        counts[slug] = (counts[slug] || 0) + 1;
      }
    }
  }
  return counts;
}

async function replaceSlugInAllTemplates(oldSlug, newSlug) {
  const templates = await Template.findAll();
  const oldToken = `{{${oldSlug}}}`;
  const newToken = `{{${newSlug}}}`;
  let updated = 0;
  for (const t of templates) {
    let fields = t.content;
    if (typeof fields === "string") {
      try {
        fields = JSON.parse(fields);
      } catch {
        continue;
      }
    }
    if (!Array.isArray(fields)) continue;
    let changed = false;
    const next = fields.map((f) => {
      if (f?.type !== "editor" || typeof f.value !== "string") return f;
      if (!f.value.includes(oldToken) && !(f.variableDefaults && f.variableDefaults[oldSlug])) {
        return f;
      }
      changed = true;
      const variableDefaults = { ...(f.variableDefaults || {}) };
      if (Object.prototype.hasOwnProperty.call(variableDefaults, oldSlug)) {
        variableDefaults[newSlug] = variableDefaults[oldSlug];
        delete variableDefaults[oldSlug];
      }
      return {
        ...f,
        value: f.value.split(oldToken).join(newToken),
        variableDefaults,
      };
    });
    if (changed) {
      await t.update({ content: next });
      updated += 1;
    }
  }
  return updated;
}

/**
 * GET /api/template-fields
 */
router.get("/", authenticateToken, async (req, res) => {
  try {
    const year = req.query.year != null ? parseInt(req.query.year, 10) : null;
    const where =
      year && !Number.isNaN(year)
        ? {
            [Op.or]: [{ template_year: null }, { template_year: year }],
          }
        : undefined;
    const rows = await TemplateField.findAll({
      where,
      order: [
        ["is_reserved", "DESC"],
        ["label", "ASC"],
      ],
    });
    const usage = await countUsageBySlug();
    return res.status(200).json({
      data: rows.map((r) => ({
        ...r.toJSON(),
        usage_count: usage[r.slug] || 0,
      })),
    });
  } catch (err) {
    console.error("list template fields:", err);
    return res.status(500).json({ message: err.message });
  }
});

/**
 * POST /api/template-fields
 * body: { label, value_type?, value_source?, default_value?, slug?, template_year? }
 */
router.post("/", authenticateToken, async (req, res) => {
  try {
    const label = String(req.body?.label || "").trim();
    if (!label) {
      return res.status(400).json({ message: "label is required" });
    }
    let slug = toSlug(req.body?.slug || label);
    if (!slug) {
      return res.status(400).json({ message: "Could not derive slug" });
    }
    if (RESERVED_SLUGS.has(slug)) {
      return res.status(400).json({
        message: "That slug is reserved for system tables",
      });
    }
    const existing = await TemplateField.findOne({ where: { slug } });
    if (existing) {
      return res.status(409).json({ message: "Slug already exists", data: existing });
    }
    const row = await TemplateField.create({
      slug,
      label,
      value_type: req.body?.value_type || "text",
      value_source: req.body?.value_source || "default",
      default_value: req.body?.default_value || null,
      is_reserved: false,
      template_year:
        req.body?.template_year != null
          ? parseInt(req.body.template_year, 10)
          : null,
    });
    return res.status(201).json({ message: "Field created", data: row });
  } catch (err) {
    console.error("create template field:", err);
    return res.status(500).json({ message: err.message });
  }
});

/**
 * PATCH /api/template-fields/:field_id
 * Rename label and/or slug (updates all template {{slug}} usages when slug changes).
 */
router.patch("/:field_id", authenticateToken, async (req, res) => {
  try {
    const fieldId = parseInt(req.params.field_id, 10);
    const row = await TemplateField.findByPk(fieldId);
    if (!row) return res.status(404).json({ message: "Field not found" });

    if (row.is_reserved || RESERVED_SLUGS.has(row.slug)) {
      // Allow label polish only on reserved
      if (req.body?.label) {
        await row.update({ label: String(req.body.label).trim() });
        return res.status(200).json({ message: "Updated", data: row });
      }
      return res.status(400).json({ message: "Reserved fields cannot change slug" });
    }

    const patch = {};
    if (req.body?.label != null) patch.label = String(req.body.label).trim();
    if (req.body?.value_type != null) patch.value_type = req.body.value_type;
    if (req.body?.value_source != null) patch.value_source = req.body.value_source;
    if (req.body?.default_value !== undefined) {
      patch.default_value = req.body.default_value;
    }

    let templatesUpdated = 0;
    if (req.body?.slug != null || req.body?.new_slug != null) {
      const newSlug = toSlug(req.body.slug || req.body.new_slug);
      if (!newSlug) {
        return res.status(400).json({ message: "Invalid slug" });
      }
      if (RESERVED_SLUGS.has(newSlug)) {
        return res.status(400).json({ message: "Slug is reserved" });
      }
      if (newSlug !== row.slug) {
        const clash = await TemplateField.findOne({ where: { slug: newSlug } });
        if (clash) {
          return res.status(409).json({ message: "Slug already exists" });
        }
        templatesUpdated = await replaceSlugInAllTemplates(row.slug, newSlug);
        patch.slug = newSlug;
        if (!patch.label) patch.label = slugToLabel(newSlug);
      }
    }

    await row.update(patch);
    return res.status(200).json({
      message: "Updated",
      data: row,
      templates_updated: templatesUpdated,
    });
  } catch (err) {
    console.error("patch template field:", err);
    return res.status(500).json({ message: err.message });
  }
});

/**
 * DELETE /api/template-fields/:field_id
 * Blocked when in use or reserved.
 */
router.delete("/:field_id", authenticateToken, async (req, res) => {
  try {
    const fieldId = parseInt(req.params.field_id, 10);
    const row = await TemplateField.findByPk(fieldId);
    if (!row) return res.status(404).json({ message: "Field not found" });
    if (row.is_reserved || RESERVED_SLUGS.has(row.slug)) {
      return res.status(400).json({ message: "Reserved fields cannot be deleted" });
    }
    const usage = await countUsageBySlug();
    const count = usage[row.slug] || 0;
    if (count > 0) {
      return res.status(400).json({
        message: `Field is used ${count} time(s) in templates — remove usages first`,
        usage_count: count,
      });
    }
    await row.destroy();
    return res.status(200).json({ message: "Deleted" });
  } catch (err) {
    console.error("delete template field:", err);
    return res.status(500).json({ message: err.message });
  }
});

module.exports = router;
