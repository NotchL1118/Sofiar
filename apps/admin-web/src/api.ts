export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { cache: "no-store", ...init })
  if (!response.ok) {
    const detail = await response.json().catch(() => undefined)
    throw new Error(typeof detail?.error === "string" ? detail.error : `HTTP ${response.status}`)
  }
  return response.json() as Promise<T>
}

export function write<T>(path: string, body: unknown): Promise<T> {
  return api<T>(path, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
}
