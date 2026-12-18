// Adds the admin-sent SGHA round-trip columns to ClientAnnexASubmission.
// Run with: node migrate_sgha_workflow.js

const sequelize = require('./config/database');
const { DataTypes } = require('sequelize');

const COLUMNS = {
  workflow_status: { type: DataTypes.STRING(32), allowNull: true },
  workflow: { type: DataTypes.JSON, allowNull: true },
};

async function migrate() {
  await sequelize.authenticate();
  const queryInterface = sequelize.getQueryInterface();
  const table = await queryInterface.describeTable('ClientAnnexASubmission');
  for (const [name, spec] of Object.entries(COLUMNS)) {
    if (table[name]) {
      console.log(`ℹ️  ${name} already exists`);
      continue;
    }
    await queryInterface.addColumn('ClientAnnexASubmission', name, spec);
    console.log(`✅ Added ${name}`);
  }
}

migrate()
  .then(() => sequelize.close())
  .then(() => process.exit(0))
  .catch(async (error) => {
    console.error('❌ Migration error:', error.message);
    await sequelize.close();
    process.exit(1);
  });
