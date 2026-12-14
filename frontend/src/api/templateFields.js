import api from "./axios";

export async function listTemplateFields(year = null) {
  const res = await api.get("/api/template-fields", {
    params: year != null ? { year } : undefined,
  });
  return res.data?.data || [];
}

export async function createTemplateField(payload) {
  const res = await api.post("/api/template-fields", payload);
  return res.data?.data;
}

export async function updateTemplateField(fieldId, payload) {
  const res = await api.patch(`/api/template-fields/${fieldId}`, payload);
  return res.data;
}

export async function deleteTemplateField(fieldId) {
  const res = await api.delete(`/api/template-fields/${fieldId}`);
  return res.data;
}

export function slugifyFieldLabel(label) {
  return String(label || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 120);
}
