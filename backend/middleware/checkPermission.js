const Role = require('../Models/Role');
const checkSocketPermission = require('./checkSocketPermission');

const roleIdFromRequest = (req) => req.user?.Role_id || req.user?.role_id || null;

const isSuperAdmin = async (roleId) => {
  const role = await Role.findByPk(roleId);
  return Boolean(role && String(role.role_name).toLowerCase() === 'superadmin');
};

const checkPermission = (action, fixedPageName) => {
  return async (req, res, next) => {
    try {
      const roleId = roleIdFromRequest(req);
      if (!roleId) {
        return res.status(403).json({ message: 'Access denied: missing role' });
      }

      if (await isSuperAdmin(roleId)) {
        return next();
      }

      const pageName = fixedPageName || req.params?.page_name || req.body?.page_name || req.query?.page_name;
      const result = await checkSocketPermission(roleId, action, pageName);
      if (!result.allowed) {
        return res.status(403).json({ message: result.error || `Access denied: ${action} permission required` });
      }

      next();
    } catch (error) {
      console.error('Permission check error:', error);
      res.status(500).json({ message: 'Internal server error during permission check' });
    }
  };
};

const checkTemplateSavePermission = (req, res, next) => {
  const action = req.body?.template_id ? 'edit' : 'add';
  return checkPermission(action)(req, res, next);
};

module.exports = { checkPermission, checkTemplateSavePermission };
