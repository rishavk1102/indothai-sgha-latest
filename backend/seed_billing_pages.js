// Seed Billing Review page + SuperAdmin/Admin permissions.
// Run: node seed_billing_pages.js

const sequelize = require('./config/database');
const MenuGroup = require('./Models/MenuGroup');
const Page = require('./Models/Page');
const { grantFullAccessToStaffRoles } = require('./seed_grant_role_pages');

const BILLING_PAGE = {
  name: 'Billing Review',
  path: '/dashboard/billing',
  icon_url: 'FiDollarSign',
  order_index: 30,
  show_in_menu: false,
  description: 'Rate-to-invoice billing review',
};

async function seed() {
  const transaction = await sequelize.transaction();
  try {
    await sequelize.authenticate();

    let group = await MenuGroup.findOne({
      where: { name: 'Pricing' },
      transaction,
    });
    if (!group) {
      const maxOrder = await MenuGroup.max('order_index', { transaction });
      group = await MenuGroup.create(
        {
          name: 'Pricing',
          icon_url: 'FiDollarSign',
          order_index: (maxOrder || 50) + 1,
        },
        { transaction }
      );
    }

    let page = await Page.findOne({
      where: { name: BILLING_PAGE.name },
      transaction,
    });
    if (!page) {
      page = await Page.create(
        {
          ...BILLING_PAGE,
          menu_group_id: group.menu_group_id,
        },
        { transaction }
      );
      console.log(`created page ${BILLING_PAGE.name}`);
    } else {
      await page.update(
        {
          path: BILLING_PAGE.path,
          show_in_menu: false,
        },
        { transaction }
      );
      console.log(`page exists ${BILLING_PAGE.name}`);
    }

    await grantFullAccessToStaffRoles(page.page_id, transaction);
    await transaction.commit();
    console.log('Billing page seeded (hidden from live menu)');
  } catch (error) {
    await transaction.rollback();
    console.error('Error:', error.message);
    process.exitCode = 1;
  } finally {
    await sequelize.close();
  }
}

seed();
