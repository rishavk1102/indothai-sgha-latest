/**
 * Per-SGHA overrides for the Main Agreement "Parties" block.
 *
 * Stored on the airport's form data (and so on that submission's form_details)
 * as `parties_override`. They apply to that one SGHA only and never change the
 * client profile, the handling company record or any other agreement.
 */

export const PARTY_OVERRIDE_KEYS = [
  "carrier_name",
  "carrier_office",
  "handling_name",
  "handling_office",
];

const clean = (value) => (typeof value === "string" ? value.trim() : "");

/** The non-empty overrides on a form row or form_details object. */
export function readPartyOverrides(record) {
  const raw = record?.parties_override;
  if (!raw || typeof raw !== "object") return {};
  const out = {};
  PARTY_OVERRIDE_KEYS.forEach((key) => {
    const v = clean(raw[key]);
    if (v) out[key] = v;
  });
  return out;
}

/**
 * Keep only the values that differ from the defaults, so a default that later
 * changes (e.g. the client's city) still flows through where nothing was edited.
 * Returns null when nothing is overridden.
 */
export function buildPartyOverrides(values = {}, defaults = {}) {
  const out = {};
  PARTY_OVERRIDE_KEYS.forEach((key) => {
    const v = clean(values[key]);
    if (v && v !== clean(defaults[key])) out[key] = v;
  });
  return Object.keys(out).length ? out : null;
}

/** Defaults with any overrides applied on top. */
export function resolveParties(defaults = {}, record) {
  return { ...defaults, ...readPartyOverrides(record) };
}
