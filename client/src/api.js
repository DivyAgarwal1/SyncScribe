async function request(path, options = {}) {
  const res = await fetch(path, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  // Auth
  me: () => request('/api/auth/me'),
  register: (payload) =>
    request('/api/auth/register', { method: 'POST', body: JSON.stringify(payload) }),
  login: (payload) =>
    request('/api/auth/login', { method: 'POST', body: JSON.stringify(payload) }),
  logout: () => request('/api/auth/logout', { method: 'POST' }),
  updateProfile: (payload) =>
    request('/api/auth/me', { method: 'PATCH', body: JSON.stringify(payload) }),

  // Documents
  listDocs: () => request('/api/docs'),
  createDoc: (payload) =>
    request('/api/docs', { method: 'POST', body: JSON.stringify(payload) }),
  getDoc: (id) => request(`/api/docs/${encodeURIComponent(id)}`),
  updateDoc: (id, payload) =>
    request(`/api/docs/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteDoc: (id) =>
    request(`/api/docs/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Permissions
  addCollaborator: (docId, payload) =>
    request(`/api/docs/${encodeURIComponent(docId)}/permissions`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  removeCollaborator: (docId, userId) =>
    request(
      `/api/docs/${encodeURIComponent(docId)}/permissions/${encodeURIComponent(userId)}`,
      { method: 'DELETE' }
    ),

  // Version History Snapshots
  listSnapshots: (docId) =>
    request(`/api/docs/${encodeURIComponent(docId)}/snapshots`),
  createSnapshot: (docId, label) =>
    request(`/api/docs/${encodeURIComponent(docId)}/snapshots`, {
      method: 'POST',
      body: JSON.stringify({ label }),
    }),
  restoreSnapshot: (docId, snapId) =>
    request(
      `/api/docs/${encodeURIComponent(docId)}/snapshots/${encodeURIComponent(snapId)}/restore`,
      { method: 'POST' }
    ),
};
