const { roleAllowedOnPage } = require('./pagePermission');

const checkSocketPermission = async (role_id, action, pageName) => {
  try {
    return await roleAllowedOnPage(role_id, action, pageName);
  } catch (err) {
    return { allowed: false, error: err.message };
  }
};

module.exports = checkSocketPermission;
