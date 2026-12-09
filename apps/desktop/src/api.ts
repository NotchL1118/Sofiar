export async function api<T>(httpUrl: string, path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(new URL(path, httpUrl).href, { cache: "no-store", ...init })
  if (!response.ok) {
    const detail = await response.json().catch(() => undefined)
    throw new Error(typeof detail?.error === "string" ? detail.error : `HTTP ${response.status}`)
  }
  return response.json() as Promise<T>
}

export function write<T>(httpUrl: string, path: string, body: unknown): Promise<T> {
  return api<T>(httpUrl, path, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}
