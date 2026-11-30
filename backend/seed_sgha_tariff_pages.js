// Seed SGHA Tariffs page + SuperAdmin/Admin permissions.
// Page `name` must match PAGE_PERMISSION_NAMES.sghaTariffs ("SGHA Tariffs").
// Run: node seed_sgha_tariff_pages.js

const sequelize = require('./config/database');
const MenuGroup = require('./Models/MenuGroup');
const Page = require('./Models/Page');
const { grantFullAccessToStaffRoles } = require('./seed_grant_role_pages');

const TARIFF_PAGE = {
  name: 'SGHA Tariffs',
  path: '/dashboard/sgha_tariffs',
  icon_url: 'FiDollarSign',
  order_index: 25,
  show_in_menu: false,
  description: 'Frozen tariffs from completed SGHAs',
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
      group = await MenuGroup.findOne({
        where: { name: 'Agreements' },
        transaction,
      });
    }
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
      console.log('created menu group Pricing');
    } else {
      console.log(`using menu group ${group.name}`);
    }

    let page = await Page.findOne({
      where: { name: TARIFF_PAGE.name },
      transaction,
    });
    if (!page) {
      page = await Page.create(
        {
          ...TARIFF_PAGE,
          menu_group_id: group.menu_group_id,
        },
        { transaction }
      );
      console.log(`created page ${TARIFF_PAGE.name}`);
    } else {
      await page.update(
        {
          path: TARIFF_PAGE.path,
          icon_url: TARIFF_PAGE.icon_url,
          show_in_menu: TARIFF_PAGE.show_in_menu,
          menu_group_id: page.menu_group_id || group.menu_group_id,
        },
        { transaction }
      );
      console.log(`updated page ${TARIFF_PAGE.name} show_in_menu=${TARIFF_PAGE.show_in_menu}`);
    }

    await grantFullAccessToStaffRoles(page.page_id, transaction);

    await transaction.commit();
    console.log('SGHA Tariffs page/permissions seeded');
  } catch (error) {
    await transaction.rollback();
    console.error('Error:', error.message);
    console.error(error);
    process.exitCode = 1;
  } finally {
    await sequelize.close();
  }
}

seed();
