/**
 * Creates submission_custom_clauses table.
 * Run: node migrate_custom_clauses.js
 */
const sequelize = require("./config/database");

async function main() {
  await sequelize.query(`
    CREATE TABLE IF NOT EXISTS submission_custom_clauses (
      clause_id INT NOT NULL AUTO_INCREMENT,
      submission_id INT NOT NULL,
      part ENUM('Main','AnnexA','AnnexB') NOT NULL,
      anchor_section_key VARCHAR(64) NULL,
      title VARCHAR(500) NOT NULL,
      body TEXT NOT NULL,
      client_temp_code VARCHAR(32) NOT NULL DEFAULT 'C1',
      status ENUM('pending','approved','declined','withdrawn') NOT NULL DEFAULT 'pending',
      final_number VARCHAR(64) NULL,
      admin_body TEXT NULL,
      decline_reason TEXT NULL,
      decided_by INT NULL,
      decided_at DATETIME NULL,
      created_at DATETIME NOT NULL,
      updated_at DATETIME NOT NULL,
      PRIMARY KEY (clause_id),
      KEY idx_custom_clauses_submission (submission_id),
      KEY idx_custom_clauses_status (status),
      CONSTRAINT fk_custom_clauses_submission
        FOREIGN KEY (submission_id) REFERENCES ClientAnnexASubmission (submission_id)
        ON DELETE CASCADE ON UPDATE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);
  console.log("✅ submission_custom_clauses table ready");
  process.exit(0);
}

main().catch((err) => {
  console.error("❌ migrate_custom_clauses failed:", err.message);
  process.exit(1);
});
