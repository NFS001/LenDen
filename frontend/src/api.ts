export class ApiError extends Error {
  status: number;
  field?: string;
  constructor(status: number, message: string, field?: string) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

export async function apiRequest<T = any>(
  path: string,
  options: RequestInit & { token?: string | null } = {}
): Promise<T> {
  const { token, headers, body, ...rest } = options;
  const finalHeaders: Record<string, string> = {
    ...(headers as Record<string, string>),
  };

  if (token) {
    finalHeaders['Authorization'] = `Bearer ${token}`;
  }

  if (body && !(body instanceof FormData) && !finalHeaders['Content-Type']) {
    finalHeaders['Content-Type'] = 'application/json';
  }

  const res = await fetch(`/api${path}`, {
    ...rest,
    headers: finalHeaders,
    body,
  });

  const text = await res.text();
  let data: any = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    if (data && typeof data === 'object' && 'detail' in data) {
      if (typeof data.detail === 'string') {
        msg = data.detail;
      } else if (Array.isArray(data.detail)) {
        msg = data.detail
          .map((e: any) => `${(e.loc || []).join('.')}: ${e.msg}`)
          .join('; ');
      } else {
        msg = JSON.stringify(data.detail);
      }
    } else if (typeof data === 'string' && data.trim()) {
      msg = data;
    }
    const location = Array.isArray(data?.detail) ? data.detail[0]?.loc : null;
    const field = location?.[0] === 'body' && typeof location[1] === 'string' ? location[1] : undefined;
    throw new ApiError(res.status, msg, field);
  }

  return data as T;
}

export function parseJwtPayload(token: string | null): Record<string, any> | null {
  if (!token) return null;
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(json);
  } catch {
    return null;
  }
}
