const assert = require("assert");
const {
  isUnrestrictedRole,
  allowsAirport,
  submissionAirportId,
  allowsSubmission,
  airportWhere,
} = require("./airportScope");

assert.strictEqual(isUnrestrictedRole("SuperAdmin"), true);
assert.strictEqual(isUnrestrictedRole("Admin"), true);
assert.strictEqual(isUnrestrictedRole("Station Admin"), false);
assert.strictEqual(isUnrestrictedRole("Employee"), false);

const kolkata = { unrestricted: false, isClient: false, airportIds: [1] };
assert.strictEqual(allowsAirport(kolkata, 1), true);
assert.strictEqual(allowsAirport(kolkata, "1"), true);
assert.strictEqual(allowsAirport(kolkata, 3), false);
assert.strictEqual(allowsAirport({ unrestricted: true, airportIds: [] }, 3), true);
assert.strictEqual(allowsAirport({ unrestricted: false, airportIds: [] }, 1), false);

assert.strictEqual(submissionAirportId({ airport_id: "1" }), 1);
assert.strictEqual(allowsSubmission(kolkata, { form_details: { airport_id: 1 } }), true);
assert.strictEqual(allowsSubmission(kolkata, { form_details: { airport_id: 4 } }), false);
assert.strictEqual(allowsSubmission(kolkata, { form_details: {} }), false);

assert.deepStrictEqual(airportWhere(kolkata, "airport_id").airport_id, { [require("sequelize").Op.in]: [1] });
assert.deepStrictEqual(airportWhere({ unrestricted: true }, "airport_id"), {});

console.log("airportScope checks passed");
