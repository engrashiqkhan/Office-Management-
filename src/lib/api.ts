// In-memory unlock token (never persisted in localStorage/sessionStorage per security standards)
let inMemoryUnlockToken: string | null = null;
let tokenExpiresAt = 0;

export function setInMemoryUnlockToken(token: string, expiresAt: number): void {
  inMemoryUnlockToken = token;
  tokenExpiresAt = expiresAt;
}

export function clearInMemoryUnlockToken(): void {
  inMemoryUnlockToken = null;
  tokenExpiresAt = 0;
}

export function hasActiveUnlockToken(): boolean {
  if (!inMemoryUnlockToken) return false;
  if (Date.now() > tokenExpiresAt) {
    clearInMemoryUnlockToken();
    return false;
  }
  return true;
}

export async function apiRequest<T = any>(
  url: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    body?: unknown;
    formData?: FormData;
  } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (hasActiveUnlockToken() && inMemoryUnlockToken) {
    headers['Authorization'] = `Bearer ${inMemoryUnlockToken}`;
  }
  if (!options.formData && options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(url, {
    method: options.method || 'GET',
    headers,
    body: options.formData ? options.formData : options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text || 'Unexpected server response' };
  }

  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`) as Error & {
      status?: number;
      code?: string;
    };
    err.status = res.status;
    err.code = data?.code;
    throw err;
  }

  return data as T;
}
