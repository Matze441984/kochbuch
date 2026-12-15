export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
  get offline() { return this.status === 0; }
}

export async function api(method, path, body) {
  const headers = {};
  const init = { method, headers, credentials: 'same-origin' };
  if (method !== 'GET') headers['X-Requested-With'] = 'kochbuch';
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(`/api${path}`, init);
  } catch {
    throw new ApiError(0, 'Keine Verbindung zum Server.');
  }
  if (res.status === 401) {
    // Sitzung abgelaufen: Seite neu laden zeigt die Anmeldung
    location.reload();
    throw new ApiError(401, 'Bitte neu anmelden.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || 'Das hat nicht geklappt.');
  return data;
}

export const get = (p) => api('GET', p);
export const post = (p, b = {}) => api('POST', p, b);
export const put = (p, b = {}) => api('PUT', p, b);
export const patch = (p, b = {}) => api('PATCH', p, b);
export const del = (p) => api('DELETE', p);
