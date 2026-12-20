export class ApiError extends Error {
  constructor(message, status = 500, fields = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.fields = fields;
  }
}

async function request(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && typeof options.body !== "string") {
    headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(options.body);
  }

  let res;
  try {
    res = await fetch(url, { ...options, headers });
  } catch {
    throw new ApiError("Could not reach the server. Please check that the app is running.", 0);
  }

  const contentType = res.headers.get("Content-Type") || "";
  const isJson = contentType.includes("application/json");
  const payload = isJson ? await res.json().catch(() => null) : await res.text();

  if (!res.ok) {
    const message = (payload && payload.error) || `Request failed (${res.status})`;
    const fields = (payload && payload.fields) || {};
    throw new ApiError(message, res.status, fields);
  }
  return payload;
}

export const api = {
  getSummary: (days = 30) => request(`/api/summary?days=${encodeURIComponent(days)}`),
  getPrompts: () => request("/api/prompts"),
  getSettings: () => request("/api/settings"),
  updateSettings: (data) => request("/api/settings", { method: "PATCH", body: data }),
  getCalendar: (year, month) => request(`/api/calendar?year=${year}&month=${month}`),

  listEntries: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "" && v !== false) {
        qs.set(k, String(v));
      }
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request(`/api/entries${suffix}`);
  },
  getEntry: (id) => request(`/api/entries/${id}`),
  createEntry: (data) => request("/api/entries", { method: "POST", body: data }),
  updateEntry: (id, data) => request(`/api/entries/${id}`, { method: "PATCH", body: data }),
  toggleFavorite: (id, isFavorite) =>
    request(`/api/entries/${id}/favorite`, { method: "PATCH", body: { is_favorite: isFavorite } }),
  deleteEntry: (id) => request(`/api/entries/${id}`, { method: "DELETE" }),
  clearAllEntries: () => request("/api/entries", { method: "DELETE" }),

  logBreathing: (technique, durationSeconds) =>
    request("/api/breathing", {
      method: "POST",
      body: { technique, duration_seconds: durationSeconds },
    }),
  listBreathing: (limit = 10) => request(`/api/breathing?limit=${limit}`),

  seedDemo: () => request("/api/seed-demo", { method: "POST", body: {} }),
  importBackup: (payload) => request("/api/import", { method: "POST", body: payload }),
};
