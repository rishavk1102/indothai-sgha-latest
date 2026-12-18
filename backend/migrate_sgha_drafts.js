/**
 * Additive migration for SGHA drafts (Phase B).
 * Run: node migrate_sgha_drafts.js
 *
 * - Creates sgha_drafts if missing
 * - Seeds pages.CLIENT_DRAFTS + Client (role 4) permissions
 */
require('dotenv').config();
const sequelize = require('./config/database');
const Page = require('./Models/Page');
const Permission = require('./Models/Permission');
const Role = require('./Models/Role');
require('./NewModels/SghaDraft');

async function ensureTable() {
  await sequelize.query(`
    CREATE TABLE IF NOT EXISTS sgha_drafts (
      draft_id INT NOT NULL AUTO_INCREMENT,
      client_registration_id INT NOT NULL,
      title VARCHAR(255) NULL,
      payload JSON NOT NULL,
      current_step VARCHAR(64) NOT NULL DEFAULT 'wizard-airport',
      wizard_step INT NULL DEFAULT 1,
      status ENUM('Draft', 'Submitted', 'Abandoned') NOT NULL DEFAULT 'Draft',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (draft_id),
      KEY idx_sgha_drafts_client_status (client_registration_id, status),
      CONSTRAINT fk_sgha_drafts_client_reg
        FOREIGN KEY (client_registration_id)
        REFERENCES Client_Registration (client_registration_id)
        ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
  `);
  console.log('✅ sgha_drafts table ready');
}

async function seedPageAndPermissions() {
  const [page] = await Page.findOrCreate({
    where: { name: 'CLIENT_DRAFTS' },
    defaults: {
      name: 'CLIENT_DRAFTS',
      description: 'Client SGHA drafts list and resume',
      path: '/dashboard/sgha_drafts',
      icon_url: 'FiInbox',
      order_index: 25,
      show_in_menu: true,
    },
  });

  if (page.path !== '/dashboard/sgha_drafts') {
    await page.update({
      path: '/dashboard/sgha_drafts',
      description: 'Client SGHA drafts list and resume',
      show_in_menu: true,
    });
  }

  const clientRole =
    (await Role.findOne({ where: { role_name: 'Client' } })) ||
    (await Role.findByPk(4));

  if (!clientRole) {
    console.warn('⚠️ Client role not found; skipped permission seed');
    return page;
  }

  const [perm] = await Permission.findOrCreate({
    where: {
      role_id: clientRole.Role_id,
      page_id: page.page_id,
    },
    defaults: {
      role_id: clientRole.Role_id,
      page_id: page.page_id,
      can_view: true,
      can_add: true,
      can_edit: true,
      can_delete: true,
    },
  });

  if (!perm.can_view) {
    await perm.update({
      can_view: true,
      can_add: true,
      can_edit: true,
      can_delete: true,
    });
  }

  console.log(
    `✅ Page CLIENT_DRAFTS (page_id=${page.page_id}) + Client permissions ready`,
  );
  return page;
}

(async () => {
  try {
    await sequelize.authenticate();
    await ensureTable();
    // Also let Sequelize sync model shape (additive)
    await sequelize.sync();
    await seedPageAndPermissions();
    console.log('✅ migrate_sgha_drafts complete');
    process.exit(0);
  } catch (err) {
    console.error('❌ migrate_sgha_drafts failed:', err.message);
    process.exit(1);
  }
})();
