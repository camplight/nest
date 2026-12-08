import { apiUrl } from "./config";

const API_HEADERS = { "content-type": "application/json" };

export async function apiFetch(path: string, init?: RequestInit) {
  const res = await fetch(apiUrl(path), { credentials: "include", ...init });
  if (!res.ok) {
    const text = await res.text();
    // The status lets callers tell a refusal (403) from other failures without parsing the body.
    throw Object.assign(new Error(text || `Request failed: ${res.status}`), { status: res.status });
  }
  return res;
}

export async function apiJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(path, init);
  return (await res.json()) as T;
}

export function getApiHeaders() {
  return API_HEADERS;
}

export function apiErrorStatus(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : undefined;
}
