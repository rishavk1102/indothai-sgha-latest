import api from "./axios";

export async function listSghaDrafts() {
  const response = await api.get("/api/client/sgha-drafts");
  return {
    data: response.data?.data || [],
    count: response.data?.count || 0,
  };
}

export async function getSghaDraftCount() {
  const response = await api.get("/api/client/sgha-drafts-count");
  return Number(response.data?.count) || 0;
}

export async function getSghaDraft(draftId) {
  const response = await api.get(`/api/client/sgha-drafts/${draftId}`);
  return response.data?.data || null;
}

export async function upsertSghaDraft({
  draftId,
  payload,
  current_step,
  wizard_step,
  title,
}) {
  const response = await api.put("/api/client/sgha-drafts", {
    draft_id: draftId || undefined,
    payload,
    current_step,
    wizard_step,
    title,
  });
  return response.data?.data || null;
}

export async function deleteSghaDraft(draftId) {
  await api.delete(`/api/client/sgha-drafts/${draftId}`);
}

export async function markSghaDraftSubmitted(draftId) {
  if (!draftId) return null;
  const response = await api.post(
    `/api/client/sgha-drafts/${draftId}/submitted`,
  );
  return response.data?.data || null;
}
