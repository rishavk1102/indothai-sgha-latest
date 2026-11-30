const { Op } = require('sequelize');
const Role = require('./Models/Role');
const Permission = require('./Models/Permission');

async function grantFullAccessToStaffRoles(pageIds, transaction) {
  const ids = (Array.isArray(pageIds) ? pageIds : [pageIds]).filter(Boolean);
  const roles = await Role.findAll({
    where: { role_name: { [Op.in]: ['SuperAdmin', 'Admin'] } },
    transaction,
  });
  if (!roles.length) {
    throw new Error('No SuperAdmin or Admin role found');
  }

  for (const role of roles) {
    const roleId = role.Role_id;
    for (const pageId of ids) {
      const [perm, created] = await Permission.findOrCreate({
        where: { role_id: roleId, page_id: pageId },
        defaults: {
          role_id: roleId,
          page_id: pageId,
          can_view: true,
          can_add: true,
          can_edit: true,
          can_delete: true,
        },
        transaction,
      });
      if (!created) {
        await perm.update(
          { can_view: true, can_add: true, can_edit: true, can_delete: true },
          { transaction }
        );
      }
      console.log(`permission role=${role.role_name}(${roleId}) page=${pageId}`);
    }
  }
}

module.exports = { grantFullAccessToStaffRoles };
