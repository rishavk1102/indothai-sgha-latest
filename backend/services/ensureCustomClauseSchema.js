const sequelize = require('../config/database');

async function columnExists(table, column) {
  const [rows] = await sequelize.query(
    `SELECT COLUMN_NAME AS name
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = :table
       AND COLUMN_NAME = :column`,
    { replacements: { table, column } },
  );
  return rows.length > 0;
}

async function tableExists(table) {
  const [rows] = await sequelize.query(
    `SELECT TABLE_NAME AS name
     FROM INFORMATION_SCHEMA.TABLES
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = :table`,
    { replacements: { table } },
  );
  return rows.length > 0;
}

/**
 * sequelize.sync() creates missing tables but does not add new columns to
 * submission_custom_clauses. This keeps source/admin_title available on
 * databases created before IndoThai-authored clauses existed.
 */
async function ensureCustomClauseSchema() {
  const table = 'submission_custom_clauses';
  if (!(await tableExists(table))) return;

  if (!(await columnExists(table, 'source'))) {
    await sequelize.query(
      "ALTER TABLE `submission_custom_clauses` ADD COLUMN `source` VARCHAR(16) NOT NULL DEFAULT 'client'",
    );
    console.log('Added submission_custom_clauses.source');
  }

  if (!(await columnExists(table, 'admin_title'))) {
    await sequelize.query(
      'ALTER TABLE `submission_custom_clauses` ADD COLUMN `admin_title` VARCHAR(500) NULL',
    );
    console.log('Added submission_custom_clauses.admin_title');
  }

  await sequelize.query(
    "UPDATE `submission_custom_clauses` SET `source` = 'client' WHERE `source` IS NULL OR `source` = ''",
  );
}

module.exports = ensureCustomClauseSchema;
