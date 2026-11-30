const Permission = require('../Models/Permission');
const Page = require('../Models/Page');
const Role = require('../Models/Role');

/** Legacy UI names → current `pages.name` values (DB preset renames). */
const PAGE_NAME_ALIASES = {
  Verification: 'PEOPLE_VERIFY',
  EmployeeList: 'PEOPLE_DIRECTORY',
  EmployeeEdit: 'PEOPLE_EDIT',
  'Roles & Permissions': 'PEOPLE_ROLES',
  Headquarters: 'NETWORK_HEADQUARTERS',
  Airports: 'NETWORK_AIRPORTS',
  Airlines: 'NETWORK_AIRLINES',
  AircraftTypes: 'NETWORK_AIRCRAFT_TYPES',
  Categories: 'NETWORK_CATEGORIES',
  AircraftCategory: 'NETWORK_AIRCRAFT_CATEGORIES',
  FlightType: 'NETWORK_FLIGHT_TYPES',
  'Aircraft Options': 'NETWORK_AIRCRAFT_OPTIONS',
  Clients: 'CLIENTS_MANAGE',
  'Client Registratiion Link': 'CLIENTS_INVITE',
  'Main Agreement Template': 'TEMPLATES_MAIN_AGREEMENT',
  'Section Template': 'TEMPLATES_SECTIONS',
  'Services Price': 'PRICING_SERVICES',
  'Additional Charges': 'PRICING_ADDITIONAL',
  'Add New SGHA': 'CLIENT_NEW_SGHA',
  'SGHA Agreement list': 'CLIENT_AGREEMENTS',
  'Report Summary': 'CLIENT_SUBMISSIONS',
  'Client Dashboard': 'CLIENT_HOME',
  CLIENT_HUB: 'CLIENT_HOME',
};

function roleIdFrom(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

async function findPageByName(pageName) {
  const name = String(pageName || '').trim();
  if (!name) return null;

  const direct = await Page.findOne({ where: { name } });
  if (direct) return direct;

  const alias = PAGE_NAME_ALIASES[name];
  if (alias) {
    return Page.findOne({ where: { name: alias } });
  }

  return null;
}

async function isSuperAdminRole(roleId) {
  const id = roleIdFrom(roleId);
  if (!id) return false;
  const role = await Role.findByPk(id, { attributes: ['Role_id', 'role_name'] });
  return String(role?.role_name || '').toLowerCase() === 'superadmin';
}

async function roleAllowedOnPage(roleId, action, pageName) {
  const id = roleIdFrom(roleId);
  if (!id) {
    return { allowed: false, error: 'Missing role_id in request data' };
  }

  if (await isSuperAdminRole(id)) {
    return { allowed: true };
  }

  const page = await findPageByName(pageName);
  if (!page) {
    return { allowed: false, error: `Page "${pageName}" not found` };
  }

  const permission = await Permission.findOne({
    where: {
      role_id: id,
      page_id: page.page_id,
    },
  });

  if (!permission || !permission[`can_${action}`]) {
    return {
      allowed: false,
      error: `Access denied: ${action} permission required`,
    };
  }

  return { allowed: true };
}

module.exports = {
  PAGE_NAME_ALIASES,
  findPageByName,
  isSuperAdminRole,
  roleAllowedOnPage,
  roleIdFrom,
};
