const { roleAllowedOnPage } = require('./pagePermission');

const checkPermission = (action) => {
  return async (req, res, next) => {
    try {
      const user = req.user;
      const page_name =
        req.params?.page_name || req.body?.page_name || req.query?.page_name;
      const roleId = user?.Role_id || user?.role_id || user?.roleId;

      const { allowed, error } = await roleAllowedOnPage(
        roleId,
        action,
        page_name
      );
      if (!allowed) {
        const status = String(error || '').includes('not found') ? 404 : 403;
        return res.status(status).json({ message: error });
      }

      next();
    } catch (error) {
      console.error('Permission check error:', error);
      res.status(500).json({ message: 'Internal server error during permission check' });
    }
  };
};

module.exports = { checkPermission };
