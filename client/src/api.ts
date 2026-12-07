export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch('/api' + path, options);
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(data?.error ?? 'Сервер недоступен.', response.status);
  return data as T;
}

export const json = (body: unknown, method = 'POST'): RequestInit => ({
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
});
