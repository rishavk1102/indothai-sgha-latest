const { Op } = require("sequelize");
const sequelize = require("../config/database");
const User = require("../Models/User");
const Role = require("../Models/Role");
const UserAirport = require("../Models/UserAirports");

function roleKey(name) {
  return String(name || "").trim().toLowerCase();
}

function isUnrestrictedRole(roleName) {
  const key = roleKey(roleName);
  return key === "superadmin" || key === "admin";
}

function isClientRole(roleName) {
  return roleKey(roleName) === "client";
}

async function loadScope(userId, roleId) {
  const role = roleId ? await Role.findByPk(roleId) : null;
  const roleName = role?.role_name || "";
  if (isClientRole(roleName)) {
    return { isClient: true, unrestricted: true, airportIds: [], roleName, userId: Number(userId) || null };
  }

  const user = userId ? await User.findByPk(userId) : null;
  const name = user?.user_type || roleName;
  if (isUnrestrictedRole(name) || isUnrestrictedRole(roleName)) {
    return { isClient: false, unrestricted: true, airportIds: [], roleName: name, userId: user?.user_id || null };
  }
  if (!user) {
    return { isClient: false, unrestricted: false, airportIds: [], roleName: name, userId: null };
  }

  const links = await UserAirport.findAll({
    where: { user_id: user.user_id },
    attributes: ["airport_id"],
    raw: true,
  });
  const airportIds = [...new Set(links.map((row) => Number(row.airport_id)).filter((id) => id > 0))];
  return { isClient: false, unrestricted: false, airportIds, roleName: name, userId: user.user_id };
}

function allowsAirport(scope, airportId) {
  if (!scope || scope.unrestricted || scope.isClient) return true;
  const id = Number(airportId);
  return Number.isFinite(id) && scope.airportIds.includes(id);
}

function airportWhere(scope, field) {
  if (!scope || scope.unrestricted || scope.isClient) return {};
  return { [field]: { [Op.in]: scope.airportIds.length ? scope.airportIds : [0] } };
}

function submissionAirportId(formDetails) {
  const details = formDetails && typeof formDetails === "object" ? formDetails : {};
  const id = Number(details.airport_id ?? details.airportId);
  return Number.isFinite(id) && id > 0 ? id : null;
}

function allowsSubmission(scope, row) {
  if (!scope || scope.unrestricted || scope.isClient) return true;
  return allowsAirport(scope, submissionAirportId(row?.form_details));
}

function submissionScopeWhere(scope) {
  if (!scope || scope.unrestricted || scope.isClient) return null;
  if (!scope.airportIds.length) return { submission_id: 0 };
  return {
    [Op.or]: scope.airportIds.flatMap((id) => [
      sequelize.where(sequelize.json("form_details.airport_id"), id),
      sequelize.where(sequelize.json("form_details.airport_id"), String(id)),
    ]),
  };
}

async function scopeFromRequest(req) {
  if (req.scope) return req.scope;
  const roleId = req.user?.Role_id || req.user?.role_id;
  req.scope = await loadScope(req.user?.id, roleId);
  return req.scope;
}

async function scopeFromSocket(socket) {
  if (socket.scope) return socket.scope;
  if (!socket.user?.id) return null;
  socket.scope = await loadScope(socket.user.id, socket.user.Role_id || socket.user.role_id);
  return socket.scope;
}

async function requireSocketScope(socket, errorEvent) {
  const scope = await scopeFromSocket(socket);
  if (!scope) {
    socket.emit(errorEvent, { message: "Sign in required." });
    return null;
  }
  return scope;
}

function rejectAirport(res, scope, airportId) {
  if (allowsAirport(scope, airportId)) return false;
  res.status(403).json({ message: "This airport is outside your access." });
  return true;
}

module.exports = {
  isUnrestrictedRole,
  isClientRole,
  loadScope,
  allowsAirport,
  airportWhere,
  submissionAirportId,
  allowsSubmission,
  submissionScopeWhere,
  scopeFromRequest,
  scopeFromSocket,
  requireSocketScope,
  rejectAirport,
};
