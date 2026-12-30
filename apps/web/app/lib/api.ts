export const API_BASE = (
  process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api'
).replace(/\/+$/, '');

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export type ApiFetchOptions = {
  method?: string;
  body?: unknown;
  skipAuth?: boolean;
};

export type ApiFetch = <T = unknown>(
  path: string,
  options?: ApiFetchOptions,
) => Promise<T>;

export type ApiClientConfig = {
  getTokens: () => { accessToken: string; refreshToken: string } | null;
  onRefreshed: (tokens: { accessToken: string; refreshToken: string }) => void;
  onSessionExpired: () => void;
};

function extractMessage(body: unknown, status: number): string {
  if (body && typeof body === 'object' && 'message' in body) {
    const message = (body as { message: unknown }).message;
    if (typeof message === 'string' && message.trim()) return message;
    if (Array.isArray(message) && message.length > 0) {
      return message.map((item) => String(item)).join(', ');
    }
  }
  if (typeof body === 'string' && body.trim()) return body;
  return `Permintaan gagal (kode ${status}).`;
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

export function toArray<T>(data: unknown, keys: string[] = ['items', 'data']): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>;
    for (const key of keys) {
      if (Array.isArray(record[key])) return record[key] as T[];
    }
  }
  return [];
}

export function createApiFetch(config: ApiClientConfig): ApiFetch {
  let refreshPromise: Promise<string> | null = null;

  async function rawRequest<T>(
    path: string,
    options: ApiFetchOptions,
    accessToken: string | null,
  ): Promise<T> {
    const headers: Record<string, string> = {};
    if (accessToken && !options.skipAuth) {
      headers.Authorization = `Bearer ${accessToken}`;
    }
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    let res: Response;
    try {
      res = await fetch(`${API_BASE}${path}`, {
        method: options.method ?? 'GET',
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        cache: 'no-store',
      });
    } catch {
      throw new ApiError(
        'Tidak dapat terhubung ke server API. Pastikan backend berjalan dan dapat diakses.',
        0,
      );
    }

    const body = await readBody(res);
    if (!res.ok) {
      throw new ApiError(extractMessage(body, res.status), res.status);
    }
    return body as T;
  }

  async function refreshAccessToken(): Promise<string> {
    const tokens = config.getTokens();
    if (!tokens?.refreshToken) {
      throw new ApiError('Sesi tidak tersedia.', 401);
    }

    const data = await rawRequest<Partial<{
      accessToken: string;
      refreshToken: string;
    }>>('/auth/refresh', {
      method: 'POST',
      body: { refreshToken: tokens.refreshToken },
      skipAuth: true,
    }, null);

    if (
      !data ||
      typeof data.accessToken !== 'string' ||
      typeof data.refreshToken !== 'string'
    ) {
      throw new ApiError('Respons perpanjangan sesi tidak valid.', 401);
    }

    config.onRefreshed({
      accessToken: data.accessToken,
      refreshToken: data.refreshToken,
    });
    return data.accessToken;
  }

  return async function apiFetch<T = unknown>(
    path: string,
    options: ApiFetchOptions = {},
  ): Promise<T> {
    const tokens = config.getTokens();
    const accessToken = tokens?.accessToken ?? null;

    try {
      return await rawRequest<T>(path, options, accessToken);
    } catch (error) {
      if (
        !(error instanceof ApiError) ||
        error.status !== 401 ||
        options.skipAuth ||
        !tokens?.refreshToken
      ) {
        throw error;
      }

      let newAccessToken: string;
      try {
        if (!refreshPromise) {
          refreshPromise = refreshAccessToken().finally(() => {
            refreshPromise = null;
          });
        }
        newAccessToken = await refreshPromise;
      } catch (refreshError) {
        config.onSessionExpired();
        throw refreshError instanceof Error
          ? refreshError
          : new ApiError('Sesi telah berakhir. Silakan masuk kembali.', 401);
      }

      return rawRequest<T>(path, options, newAccessToken);
    }
  };
}

export function bestEffortServerLogout(accessToken: string): void {
  void fetch(`${API_BASE}/auth/logout`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
  }).catch(() => undefined);
}
