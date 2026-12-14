/**
 * Creates template_fields and seeds reserved + existing {{slug}} from Template.content.
 * Run: node migrate_template_fields.js
 */
const sequelize = require("./config/database");
const TemplateField = require("./NewModels/TemplateField");
const Template = require("./NewModels/Template");

const RESERVED = [
  {
    slug: "aircraft_options",
    label: "Aircraft options",
    value_type: "reserved",
    value_source: "system",
    is_reserved: true,
  },
  {
    slug: "additional_charges",
    label: "Additional charges",
    value_type: "reserved",
    value_source: "system",
    is_reserved: true,
  },
  {
    slug: "annex_a_selection",
    label: "Annex A selection",
    value_type: "reserved",
    value_source: "system",
    is_reserved: true,
  },
];

function slugToLabel(slug) {
  return String(slug || "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function extractSlugsFromHtml(html) {
  const found = new Set();
  const re = /\{\{\s*([^}]+?)\s*\}\}/g;
  let m;
  const s = String(html || "");
  while ((m = re.exec(s))) {
    const slug = m[1].trim();
    if (slug) found.add(slug);
  }
  return found;
}

async function main() {
  await sequelize.query(`
    CREATE TABLE IF NOT EXISTS template_fields (
      field_id INT NOT NULL AUTO_INCREMENT,
      slug VARCHAR(128) NOT NULL,
      label VARCHAR(255) NOT NULL,
      value_type ENUM('text','number','amount','percentage','date','reserved') NOT NULL DEFAULT 'text',
      value_source ENUM('default','company_pricing','submission','system') NOT NULL DEFAULT 'default',
      default_value TEXT NULL,
      is_reserved TINYINT(1) NOT NULL DEFAULT 0,
      template_year INT NULL,
      created_at DATETIME NOT NULL,
      updated_at DATETIME NOT NULL,
      PRIMARY KEY (field_id),
      UNIQUE KEY uniq_template_fields_slug (slug),
      KEY idx_template_fields_year (template_year)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);
  console.log("✅ template_fields table ready");

  const now = new Date();
  for (const row of RESERVED) {
    const [existing] = await TemplateField.findOrCreate({
      where: { slug: row.slug },
      defaults: { ...row, created_at: now, updated_at: now },
    });
    if (existing && !existing.is_reserved) {
      await existing.update({
        is_reserved: true,
        value_type: "reserved",
        value_source: "system",
        label: row.label,
        updated_at: now,
      });
    }
  }

  const templates = await Template.findAll();
  const slugs = new Set();
  for (const t of templates) {
    let fields = t.content;
    if (typeof fields === "string") {
      try {
        fields = JSON.parse(fields);
      } catch {
        fields = null;
      }
    }
    if (!Array.isArray(fields)) continue;
    for (const f of fields) {
      if (f?.type === "editor" && f.value) {
        extractSlugsFromHtml(f.value).forEach((s) => slugs.add(s));
      }
    }
  }

  let created = 0;
  for (const slug of slugs) {
    const [row, wasCreated] = await TemplateField.findOrCreate({
      where: { slug },
      defaults: {
        label: slugToLabel(slug),
        value_type: RESERVED.some((r) => r.slug === slug) ? "reserved" : "text",
        value_source: RESERVED.some((r) => r.slug === slug) ? "system" : "default",
        is_reserved: RESERVED.some((r) => r.slug === slug),
        created_at: now,
        updated_at: now,
      },
    });
    if (wasCreated) created += 1;
    void row;
  }

  console.log(`✅ seeded reserved + ${slugs.size} discovered slugs (${created} new)`);
  process.exit(0);
}

main().catch((err) => {
  console.error("❌ migrate_template_fields failed:", err.message);
  process.exit(1);
});
