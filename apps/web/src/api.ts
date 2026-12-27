import type { SimulateBallOverride } from "@krikbuzz/shared";
import type {
  AskResponseDto,
  BallRecord,
  CachedSnapshot,
  ChatMessageRecord,
  LeaderboardEntryDto,
  MatchSnapshot,
  PredictionBucket,
  PredictionDto,
  StoredAuth,
} from "./types";

const AUTH_STORAGE_KEY = "krikbuzz:auth";

export class ApiError extends Error {
  public readonly status: number;
  public readonly retryAfterSeconds?: number;

  constructor(message: string, status: number, retryAfterSeconds?: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

async function apiRequest<T>(
  path: string,
  options?: {
    method?: string;
    body?: unknown;
    token?: string | null;
    signal?: AbortSignal;
  },
): Promise<{ data: T; headers: Headers }> {
  const headers: Record<string, string> = {};
  if (options?.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (options?.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const res = await fetch(path, {
    method: options?.method ?? "GET",
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options?.signal,
  });

  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    let retryAfter: number | undefined;
    try {
      const payload = (await res.json()) as {
        error?: string;
        retryAfterSeconds?: number;
      };
      if (payload.error) message = payload.error;
      if (typeof payload.retryAfterSeconds === "number") {
        retryAfter = payload.retryAfterSeconds;
      }
    } catch {
      // Keep default HTTP message.
    }
    const headerRetry = Number(res.headers.get("retry-after"));
    if (!retryAfter && Number.isFinite(headerRetry) && headerRetry > 0) {
      retryAfter = headerRetry;
    }
    throw new ApiError(message, res.status, retryAfter);
  }

  const data = (await res.json()) as T;
  return { data, headers: res.headers };
}

export function loadStoredAuth(): StoredAuth | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as StoredAuth;
  } catch {
    return null;
  }
}

export function saveStoredAuth(auth: StoredAuth | null): void {
  try {
    if (!auth) localStorage.removeItem(AUTH_STORAGE_KEY);
    else localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(auth));
  } catch {
    // Ignore storage quota errors.
  }
}

export function loadCachedSnapshot(matchId: string): CachedSnapshot | null {
  try {
    const raw = localStorage.getItem(`krikbuzz:snapshot:${matchId}`);
    if (!raw) return null;
    return JSON.parse(raw) as CachedSnapshot;
  } catch {
    return null;
  }
}

export function saveCachedSnapshot(
  matchId: string,
  snapshot: MatchSnapshot,
  instanceId: string | null,
  balls?: BallRecord[],
): void {
  try {
    const payload: CachedSnapshot = {
      savedAt: new Date().toISOString(),
      snapshot,
      ...(balls ? { balls } : {}),
      instanceId,
    };
    localStorage.setItem(`krikbuzz:snapshot:${matchId}`, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors.
  }
}

export async function fetchMatchSnapshot(
  matchId: string,
  signal?: AbortSignal,
): Promise<{ snapshot: MatchSnapshot; instanceId: string | null }> {
  const { data, headers } = await apiRequest<MatchSnapshot>(
    `/api/matches/${encodeURIComponent(matchId)}`,
    { signal },
  );
  return {
    snapshot: data,
    instanceId: headers.get("x-instance-id"),
  };
}

export async function fetchBallsSinceApi(
  matchId: string,
  since: number,
  limit = 1000,
  signal?: AbortSignal,
): Promise<BallRecord[]> {
  const allBalls: BallRecord[] = [];
  let cursor = since;
  const MAX_PAGES = 10;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const { data } = await apiRequest<{
      balls: BallRecord[];
      hasMore?: boolean;
      nextSince?: number;
    }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${cursor}&limit=${limit}`,
      { signal },
    );
    allBalls.push(...data.balls);
    if (!data.hasMore || data.balls.length === 0) {
      break;
    }
    const next = data.nextSince ?? data.balls[data.balls.length - 1]!.seq;
    if (next <= cursor) break;
    cursor = next;
  }

  return allBalls;
}

export async function fetchHealth(): Promise<string | null> {
  const { headers } = await apiRequest<{ status: string }>("/api/health");
  return headers.get("x-instance-id");
}

export async function signupApi(input: {
  email: string;
  password: string;
  name: string;
}): Promise<StoredAuth> {
  const { data } = await apiRequest<StoredAuth>("/api/auth/signup", {
    method: "POST",
    body: input,
  });
  return data;
}

export async function loginApi(input: {
  email: string;
  password: string;
}): Promise<StoredAuth> {
  const { data } = await apiRequest<StoredAuth>("/api/auth/login", {
    method: "POST",
    body: input,
  });
  return data;
}

export async function submitPredictionApi(
  matchId: string,
  token: string,
  body: { innings: 1 | 2; over: number; bucket: PredictionBucket },
): Promise<PredictionDto> {
  const { data } = await apiRequest<{ prediction: PredictionDto }>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions`,
    { method: "POST", body, token },
  );
  return data.prediction;
}

export async function fetchMyPredictionsApi(
  matchId: string,
  token: string,
): Promise<PredictionDto[]> {
  const { data } = await apiRequest<{ predictions: PredictionDto[] }>(
    `/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
    { token },
  );
  return data.predictions;
}

export async function fetchLeaderboardApi(
  matchId: string,
  token?: string | null,
): Promise<{
  leaderboard: LeaderboardEntryDto[];
  viewerRank: LeaderboardEntryDto | null;
}> {
  const { data } = await apiRequest<{
    leaderboard: LeaderboardEntryDto[];
    viewerRank: LeaderboardEntryDto | null;
  }>(`/api/matches/${encodeURIComponent(matchId)}/leaderboard`, { token });
  return data;
}

export async function fetchChatApi(matchId: string): Promise<ChatMessageRecord[]> {
  const { data } = await apiRequest<{ messages: ChatMessageRecord[] }>(
    `/api/matches/${encodeURIComponent(matchId)}/chat`,
  );
  return data.messages;
}

export async function postChatApi(
  matchId: string,
  token: string,
  text: string,
): Promise<ChatMessageRecord> {
  const { data } = await apiRequest<{ message: ChatMessageRecord }>(
    `/api/matches/${encodeURIComponent(matchId)}/chat`,
    { method: "POST", body: { text }, token },
  );
  return data.message;
}

export async function askMatchApi(
  matchId: string,
  question: string,
): Promise<AskResponseDto> {
  const { data } = await apiRequest<AskResponseDto>(
    `/api/matches/${encodeURIComponent(matchId)}/ask`,
    { method: "POST", body: { question } },
  );
  return data;
}

export async function simulateBallApi(
  matchId: string,
  token: string,
  override?: SimulateBallOverride,
): Promise<unknown> {
  const { data } = await apiRequest<unknown>(
    `/api/matches/${encodeURIComponent(matchId)}/simulate`,
    { method: "POST", body: override ?? {}, token },
  );
  return data;
}

export async function fetchVapidPublicKeyApi(): Promise<{
  enabled: boolean;
  publicKey: string | null;
}> {
  const { data } = await apiRequest<{
    enabled: boolean;
    publicKey: string | null;
  }>("/api/push/vapid-public-key");
  return data;
}

export async function subscribePushApi(
  token: string,
  matchId: string,
  subscription: PushSubscriptionJSON,
): Promise<{ subscribed: boolean; testPushSent: boolean; pushEnabled: boolean }> {
  const { data } = await apiRequest<{
    subscribed: boolean;
    testPushSent: boolean;
    pushEnabled: boolean;
  }>("/api/push/subscribe", {
    method: "POST",
    token,
    body: { matchId, subscription },
  });
  return data;
}

export async function fetchPushStatusApi(
  token: string,
  matchId: string,
  endpoint?: string,
): Promise<{ subscribed: boolean; matchId: string }> {
  const qs = new URLSearchParams({ matchId });
  if (endpoint) qs.set("endpoint", endpoint);
  const { data } = await apiRequest<{ subscribed: boolean; matchId: string }>(
    `/api/push/status?${qs.toString()}`,
    { token },
  );
  return data;
}

export async function unsubscribePushApi(
  token: string,
  endpoint: string,
): Promise<void> {
  await apiRequest("/api/push/subscribe", {
    method: "DELETE",
    token,
    body: { endpoint },
  });
}

export interface DemoStatusDto {
  running: boolean;
  manualPaused: boolean;
  idlePaused: boolean;
  activeClients: number;
}

export async function fetchDemoStatusApi(): Promise<DemoStatusDto> {
  const { data } = await apiRequest<DemoStatusDto>("/api/demo/status");
  return data;
}

export async function toggleDemoApi(token: string): Promise<DemoStatusDto> {
  const { data } = await apiRequest<DemoStatusDto>("/api/demo/toggle", {
    method: "POST",
    token,
  });
  return data;
}
