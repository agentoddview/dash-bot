import { fetch } from "undici";
import { env } from "./env.js";

export type Summary = {
  playersOnline?: number;
  serversOnline?: number;
  lastUpdated?: string;
  roleBreakdown?: Record<string, number>;
};

export type ServerInfo = {
  id: string;
  name?: string;
  players?: number;
  roleBreakdown?: Record<string, number>;
  lastUpdated?: string;
  lastSeen?: string;
};

export type PlayerInfo = {
  userId?: number | string;
  username?: string;
  displayName?: string;
  serverId?: string;
  serverName?: string;
  role?: string;
  miles?: number;
  cash?: number;
};

export type BotPlayerSearchItem = {
  userId: string;
  username?: string;
  online?: boolean;
  lastSeen?: string;
  serverId?: string;
  serverName?: string;
};

export type BotCashLog = {
  amount?: number;
  createdAt?: string;
  source?: string;
};

export type BotPlayerDetail = {
  userId: string;
  username?: string;
  online?: boolean;
  lastSeen?: string;
  serverId?: string;
  serverName?: string;
  totalPlayTimeSeconds?: number;
  lastCash?: number;
  groupRank?: number;
  cashLogs: BotCashLog[];
};

export type PlayerDetail = {
  userId: string;
  username?: string;
  online?: boolean;
  lastSeen?: string;
  serverId?: string;
  serverName?: string;
  totalPlayTimeSeconds?: number;
  lastCash?: number;
  groupRank?: number;
};

export type PlayerCashLogRow = {
  ts?: number;
  cash?: number;
  source?: string;
  serverId?: string | null;
};

export type PlayerCashLogResponse = {
  robloxUserId?: string;
  rows: PlayerCashLogRow[];
};

export type PlayerEntitlementEntry = {
  key: string;
  owned?: number | boolean;
  access?: number | boolean;
  lastChangedAt?: string | number;
  firstSeenAt?: string | number;
  lastSource?: string;
  lastServerId?: string | null;
};

export type PlayerEntitlementsResponse = {
  robloxUserId?: string;
  buses: PlayerEntitlementEntry[];
  wraps: PlayerEntitlementEntry[];
};

export type EntitlementCatalogItem = {
  entitlementId: string;
  name?: string;
  type?: string;
  model?: string;
  busModel?: string;
};

const summaryCache = {
  at: 0,
  value: null as Summary | null
};

const serversCache = {
  at: 0,
  value: null as unknown
};

const catalogCache = {
  at: 0,
  value: null as EntitlementCatalogItem[] | null
};

const mapCache = new Map<string, { at: number; data: Uint8Array }>();

const MAP_CACHE_TTL_MS = 8000;
const MAP_TZ = "America/Los_Angeles";

const baseHeaders = {
  Authorization: `Bearer ${env.NETDASH_BEARER_TOKEN}`
};

async function fetchWithRetries(
  url: string,
  retries = 2,
  headers: Record<string, string> = baseHeaders
): Promise<Awaited<ReturnType<typeof fetch>>> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetch(url, { headers });
      if (res.status === 429 || res.status >= 500) {
        if (attempt < retries) {
          await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
          continue;
        }
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
        continue;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Request failed");
}

async function fetchJson<T>(url: string, retries = 2): Promise<T> {
  const res = await fetchWithRetries(url, retries);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Request failed ${res.status}: ${text}`);
  }
  return (await res.json()) as T;
}

export async function getSummary(): Promise<Summary> {
  const now = Date.now();
  if (summaryCache.value && now - summaryCache.at < 2000) {
    return summaryCache.value;
  }
  const data = await fetchJson<Summary>(`${env.NETDASH_API_BASE}/summary`);
  summaryCache.value = data;
  summaryCache.at = now;
  return data;
}

export async function getServers(): Promise<ServerInfo[]> {
  const raw = await getServersRaw();
  const servers = normalizeServersPayload(raw);
  return servers
    .map((server) => toServerInfo(server))
    .filter((server): server is ServerInfo => Boolean(server.id));
}

export async function getServersRaw(): Promise<unknown> {
  const now = Date.now();
  if (serversCache.value !== null && now - serversCache.at < 5000) {
    return serversCache.value;
  }
  const data = await fetchJson<unknown>(`${env.NETDASH_API_BASE}/servers`);
  serversCache.value = data;
  serversCache.at = now;
  return data;
}

export async function getServerById(serverId: string): Promise<ServerInfo | null> {
  try {
    const data = await fetchJson<ServerInfo>(`${env.NETDASH_API_BASE}/servers/${encodeURIComponent(serverId)}`);
    return data;
  } catch {
    const raw = await getServersRaw();
    const servers = normalizeServersPayload(raw);
    const match = servers.find((server) => {
      const id = pickString(server, ["id", "serverId"]);
      return id === serverId;
    });
    return match ? toServerInfo(match) : null;
  }
}

export async function getServerRawById(serverId: string): Promise<Record<string, unknown> | null> {
  try {
    const data = await fetchJson<Record<string, unknown>>(
      `${env.NETDASH_API_BASE}/servers/${encodeURIComponent(serverId)}`
    );
    return isRecord(data) ? data : null;
  } catch {
    const raw = await getServersRaw();
    const servers = normalizeServersPayload(raw);
    return servers.find((server) => pickString(server, ["id", "serverId"]) === serverId) ?? null;
  }
}

export async function getPlayers(): Promise<PlayerInfo[]> {
  return fetchJson<PlayerInfo[]>(`${env.NETDASH_API_BASE}/players`);
}

export async function searchPlayers(query: string): Promise<Array<{ userId?: string | number; username?: string }>> {
  const url = `${env.NETDASH_API_BASE}/players/search?q=${encodeURIComponent(query)}`;
  try {
    const data = await fetchJson<unknown>(url);
    if (Array.isArray(data)) {
      return data
        .filter((item): item is Record<string, unknown> => isRecord(item))
        .map((item) => ({
          userId: item.userId as string | number | undefined,
          username: item.username as string | undefined
        }));
    }
    if (isRecord(data) && Array.isArray(data.players)) {
      return data.players
        .filter((item): item is Record<string, unknown> => isRecord(item))
        .map((item) => ({
          userId: item.userId as string | number | undefined,
          username: item.username as string | undefined
        }));
    }
  } catch {
    return [];
  }
  return [];
}

export async function botPlayerSearch(query: string): Promise<BotPlayerSearchItem[]> {
  const url = `${env.NETDASH_API_BASE}/bot/players/search?query=${encodeURIComponent(query)}&limit=25`;
  try {
    const data = await fetchJson<unknown>(url);
    const list = extractPlayersList(data);
    return list
      .map((item) => normalizeBotSearchItem(item))
      .filter((item): item is BotPlayerSearchItem => Boolean(item));
  } catch {
    return [];
  }
}

export async function botPlayerDetail(userId: string): Promise<BotPlayerDetail | null> {
  const url = `${env.NETDASH_API_BASE}/bot/players/${encodeURIComponent(userId)}`;
  const res = await fetchWithRetries(url);
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Request failed ${res.status}: ${text}`);
  }
  const data = (await res.json()) as unknown;
  if (!isRecord(data)) {
    return null;
  }
  return normalizeBotDetail(data, userId);
}

export async function getPlayerDetail(robloxUserId: string): Promise<PlayerDetail | null> {
  const url = `${env.NETDASH_API_BASE}/players/${encodeURIComponent(robloxUserId)}`;
  const res = await fetchWithRetries(url);
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    console.log(`[whois] endpoint /players/${robloxUserId} status ${res.status}`);
    const text = await res.text();
    throw new Error(`Request failed ${res.status}: ${text}`);
  }
  const data = (await res.json()) as unknown;
  if (!isRecord(data)) {
    return null;
  }
  return normalizePlayerDetail(data, robloxUserId);
}

export async function getPlayerCashLog(robloxUserId: string, limit = 200): Promise<PlayerCashLogResponse> {
  const url = `${env.NETDASH_API_BASE}/players/${encodeURIComponent(robloxUserId)}/cash-log?limit=${limit}`;
  const res = await fetchWithRetries(url);
  if (!res.ok) {
    console.log(`[whois] endpoint /players/${robloxUserId}/cash-log status ${res.status}`);
    return { robloxUserId, rows: [] };
  }
  const data = (await res.json()) as unknown;
  return normalizeCashLogResponse(data, robloxUserId);
}

export async function getPlayerEntitlements(robloxUserId: string): Promise<PlayerEntitlementsResponse> {
  const url = `${env.NETDASH_API_BASE}/players/${encodeURIComponent(robloxUserId)}/entitlements`;
  const res = await fetchWithRetries(url);
  if (!res.ok) {
    console.log(`[whois] endpoint /players/${robloxUserId}/entitlements status ${res.status}`);
    return { robloxUserId, buses: [], wraps: [] };
  }
  const data = (await res.json()) as unknown;
  return normalizePlayerEntitlementsResponse(data, robloxUserId);
}

export async function getEntitlementsCatalog(): Promise<EntitlementCatalogItem[]> {
  const now = Date.now();
  if (catalogCache.value && now - catalogCache.at < 10 * 60 * 1000) {
    return catalogCache.value;
  }
  const url = `${env.NETDASH_API_BASE}/entitlements/catalog`;
  const res = await fetchWithRetries(url);
  if (!res.ok) {
    console.log(`[whois] endpoint /entitlements/catalog status ${res.status}`);
    return catalogCache.value ?? [];
  }
  const data = (await res.json()) as unknown;
  const catalog = normalizeCatalog(data);
  catalogCache.value = catalog;
  catalogCache.at = now;
  return catalog;
}

export type MapFetchError = {
  message: string;
  url?: string;
  status?: number;
  bodySnippet?: string;
};

export async function fetchServerMapPng(
  serverId: string,
  label: string,
  options?: { force?: boolean }
): Promise<{ data?: Uint8Array; error?: MapFetchError }> {
  const now = Date.now();
  const cacheKey = `${serverId}|${label}`;
  const cached = mapCache.get(cacheKey);
  if (!options?.force && cached && now - cached.at < MAP_CACHE_TTL_MS) {
    return { data: cached.data };
  }
  let requestUrl = "";
  try {
    const url = new URL(
      `${env.NETDASH_API_BASE.replace(/\/$/, "")}/bot/servers/${encodeURIComponent(serverId)}/map.png`
    );
    url.searchParams.set("serverLabel", label);
    url.searchParams.set("includeTimestamp", "1");
    if (MAP_TZ) {
      url.searchParams.set("tz", MAP_TZ);
    }
    requestUrl = url.toString();
    const res = await fetchWithRetries(requestUrl, 2, baseHeaders);
    if (!res.ok) {
      let bodySnippet = "";
      try {
        const text = await res.text();
        bodySnippet = text.slice(0, 200);
      } catch {
        bodySnippet = "";
      }
      return {
        error: {
          message: "server map request failed",
          url: requestUrl,
          status: res.status,
          bodySnippet
        }
      };
    }
    const buffer = new Uint8Array(await res.arrayBuffer());
    mapCache.set(cacheKey, { at: now, data: buffer });
    return { data: buffer };
  } catch (err) {
    const message = err instanceof Error ? err.message : "request failed";
    return {
      error: {
        message: "server map request failed",
        url: requestUrl || undefined,
        bodySnippet: message.slice(0, 200)
      }
    };
  }
}

function extractPlayersList(data: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(data)) {
    return data.filter((item): item is Record<string, unknown> => isRecord(item));
  }
  if (isRecord(data)) {
    const players = data.players;
    if (Array.isArray(players)) {
      return players.filter((item): item is Record<string, unknown> => isRecord(item));
    }
  }
  return [];
}

function normalizeBotSearchItem(item: Record<string, unknown>): BotPlayerSearchItem | null {
  const userId = pickString(item, ["userId", "robloxUserId", "id"]);
  if (!userId) {
    return null;
  }
  const username = pickString(item, ["username", "displayName", "name"]);
  const online = pickOnline(item);
  const lastSeen = pickString(item, ["lastSeen", "last_seen", "lastSeenAt", "updatedAt"]);
  const serverId = pickString(item, ["serverId", "server_id", "server"]);
  const serverName = pickString(item, ["serverName", "server_name"]);
  return { userId, username, online, lastSeen, serverId, serverName };
}

function normalizeBotDetail(item: Record<string, unknown>, fallbackUserId: string): BotPlayerDetail {
  const userId = pickString(item, ["userId", "robloxUserId", "id"]) ?? fallbackUserId;
  const username = pickString(item, ["username", "displayName", "name"]);
  const online = pickOnline(item);
  const lastSeen = pickString(item, ["lastSeen", "last_seen", "lastSeenAt", "updatedAt", "lastUpdated"]);
  const serverId = pickString(item, ["serverId", "server_id"]);
  const serverName = pickString(item, ["serverName", "server_name"]);
  const totalPlayTimeSeconds = pickNumber(item, [
    "totalPlayTimeSeconds",
    "playTimeSeconds",
    "total_play_time_seconds",
    "totalPlaytimeSeconds"
  ]);
  const lastCash = pickNumber(item, ["lastCash", "last_cash", "cash"]);
  const groupRank = pickNumber(item, ["groupRank", "group_rank", "rank"]);
  const cashLogs = normalizeCashLogs(item);

  return {
    userId,
    username,
    online,
    lastSeen,
    serverId,
    serverName,
    totalPlayTimeSeconds,
    lastCash,
    groupRank,
    cashLogs
  };
}

function normalizePlayerDetail(item: Record<string, unknown>, fallbackUserId: string): PlayerDetail {
  const userId = pickString(item, ["userId", "robloxUserId", "id"]) ?? fallbackUserId;
  const username = pickString(item, ["username", "displayName", "name"]);
  const online = pickOnline(item);
  const lastSeen = pickString(item, ["lastSeen", "last_seen", "lastSeenAt", "updatedAt", "lastUpdated"]);
  const serverId = pickString(item, ["serverId", "server_id"]);
  const serverName = pickString(item, ["serverName", "server_name"]);
  const totalPlayTimeSeconds = pickNumber(item, [
    "totalPlayTimeSeconds",
    "playTimeSeconds",
    "total_play_time_seconds",
    "totalPlaytimeSeconds"
  ]);
  const lastCash = pickNumber(item, ["lastCash", "last_cash", "cash"]);
  const groupRank = pickNumber(item, ["groupRank", "group_rank", "rank"]);

  return {
    userId,
    username,
    online,
    lastSeen,
    serverId,
    serverName,
    totalPlayTimeSeconds,
    lastCash,
    groupRank
  };
}

function normalizeCashLogResponse(data: unknown, fallbackUserId: string): PlayerCashLogResponse {
  if (isRecord(data) && Array.isArray(data.rows)) {
    return {
      robloxUserId: pickString(data, ["robloxUserId", "userId"]) ?? fallbackUserId,
      rows: normalizeCashLogRows(data.rows)
    };
  }
  if (Array.isArray(data)) {
    return {
      robloxUserId: fallbackUserId,
      rows: normalizeCashLogRows(data)
    };
  }
  return { robloxUserId: fallbackUserId, rows: [] };
}

function normalizeCashLogRows(rows: unknown[]): PlayerCashLogRow[] {
  return rows
    .filter((entry): entry is Record<string, unknown> => isRecord(entry))
    .map((entry) => {
      const cash = pickNumber(entry, ["cash", "amount", "value", "balance"]);
      const ts = pickNumber(entry, ["ts", "timestamp", "createdAt", "created_at", "time", "at"]);
      const source = pickString(entry, ["source", "type", "reason", "interval"]);
      const serverId = pickString(entry, ["serverId", "server_id"]) ?? null;
      return { cash, ts, source, serverId };
    })
    .filter((entry) => entry.cash !== undefined || entry.ts !== undefined || entry.source !== undefined);
}

function normalizePlayerEntitlementsResponse(data: unknown, fallbackUserId: string): PlayerEntitlementsResponse {
  if (isRecord(data)) {
    const buses = Array.isArray(data.buses) ? data.buses : [];
    const wraps = Array.isArray(data.wraps) ? data.wraps : [];
    return {
      robloxUserId: pickString(data, ["robloxUserId", "userId"]) ?? fallbackUserId,
      buses: normalizeEntitlementEntries(buses),
      wraps: normalizeEntitlementEntries(wraps)
    };
  }
  return { robloxUserId: fallbackUserId, buses: [], wraps: [] };
}

function normalizeEntitlementEntries(entries: unknown[]): PlayerEntitlementEntry[] {
  return entries
    .filter((entry): entry is Record<string, unknown> => isRecord(entry))
    .map((entry) => normalizeEntitlementEntry(entry))
    .filter((entry): entry is PlayerEntitlementEntry => Boolean(entry));
}

function normalizeEntitlementEntry(entry: Record<string, unknown>): PlayerEntitlementEntry | null {
  const key = pickString(entry, ["key", "entitlementId", "id", "entitlement", "sku"]);
  if (!key) {
    return null;
  }
  const owned = pickBoolean(entry, ["owned", "isOwned"]) ?? pickNumber(entry, ["owned"]) ?? undefined;
  const access = pickBoolean(entry, ["access", "hasAccess"]) ?? pickNumber(entry, ["access"]) ?? undefined;
  const lastChangedAt = pickString(entry, ["lastChangedAt", "updatedAt", "updated_at", "changedAt", "ts"])
    ?? pickNumber(entry, ["lastChangedAt", "ts"]);
  const firstSeenAt = pickString(entry, ["firstSeenAt", "first_seen_at"]) ?? pickNumber(entry, ["firstSeenAt"]);
  const lastSource = pickString(entry, ["lastSource", "source"]);
  const lastServerId = pickString(entry, ["lastServerId", "serverId", "server_id"]) ?? null;

  return {
    key,
    owned,
    access,
    lastChangedAt,
    firstSeenAt,
    lastSource,
    lastServerId
  };
}

function normalizeCatalog(data: unknown): EntitlementCatalogItem[] {
  const list = Array.isArray(data)
    ? data
    : isRecord(data) && Array.isArray(data.items)
    ? data.items
    : [];

  return list
    .filter((entry): entry is Record<string, unknown> => isRecord(entry))
    .map((entry) => {
      const entitlementId = pickString(entry, ["entitlementId", "id", "entitlement", "key", "sku"]) ?? "";
      const name = pickString(entry, ["name", "title", "label"]);
      const type = pickString(entry, ["type", "category", "kind", "itemType"]);
      const model = pickString(entry, ["model", "modelName", "bus", "busModelName"]);
      const busModel = pickString(entry, ["busModel", "busModelName", "busModelId", "busModelID", "bus"]);
      return { entitlementId, name, type, model, busModel };
    })
    .filter((entry) => entry.entitlementId.length > 0);
}

function normalizeCashLogs(item: Record<string, unknown>): BotCashLog[] {
  const candidates = pickArray(item, [
    "cashLogs",
    "cashLog",
    "cashHistory",
    "cash_history",
    "recentCash",
    "recent_cash"
  ]);
  if (!candidates) {
    return [];
  }

  return candidates
    .filter((entry): entry is Record<string, unknown> => isRecord(entry))
    .map((entry) => {
      const amount = pickNumber(entry, ["delta", "amount", "change", "value"]);
      const createdAt = pickString(entry, ["createdAt", "created_at", "timestamp", "time", "at"]);
      const source = pickString(entry, ["source", "type", "reason", "interval"]);
      return { amount, createdAt, source };
    })
    .filter((entry) => entry.amount !== undefined || entry.createdAt !== undefined || entry.source !== undefined);
}

function pickOnline(source: Record<string, unknown>) {
  const direct = pickBoolean(source, ["online", "isOnline"]);
  if (direct !== undefined) {
    return direct;
  }
  const status = pickString(source, ["status", "state"]);
  if (!status) {
    return undefined;
  }
  if (status.toLowerCase() === "online") {
    return true;
  }
  if (status.toLowerCase() === "offline") {
    return false;
  }
  return undefined;
}

function normalizeServersPayload(raw: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is Record<string, unknown> => isRecord(item));
  }
  if (isRecord(raw) && Array.isArray(raw.servers)) {
    return raw.servers.filter((item): item is Record<string, unknown> => isRecord(item));
  }
  return [];
}

function toServerInfo(server: Record<string, unknown>): ServerInfo {
  const id = pickString(server, ["id", "serverId"]) ?? "";
  const name = pickString(server, ["name", "serverName"]);
  const players = pickNumber(server, ["playerCount", "count"]) ?? getPlayersLength(server.players);
  const roleBreakdown = pickRoleBreakdown(server, ["roleBreakdown", "roleCounts", "roles"]);
  const lastSeen = pickString(server, ["lastSeen"]);
  const lastUpdated = pickString(server, ["lastUpdated", "updatedAt"]);
  return {
    id,
    name,
    players,
    roleBreakdown,
    lastSeen,
    lastUpdated
  };
}

function pickString(source: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value;
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      return String(value);
    }
  }
  return undefined;
}

function pickNumber(source: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === "string" && value.trim().length > 0) {
      const num = Number(value);
      if (Number.isFinite(num)) {
        return num;
      }
    }
  }
  return undefined;
}

function pickBoolean(source: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "boolean") {
      return value;
    }
  }
  return undefined;
}

function pickArray(source: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = source[key];
    if (Array.isArray(value)) {
      return value;
    }
  }
  return undefined;
}

function getPlayersLength(value: unknown) {
  if (Array.isArray(value)) {
    return value.length;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  return 0;
}

function pickRoleBreakdown(source: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = source[key];
    if (isRecord(value)) {
      const cleaned = Object.fromEntries(
        Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === "number")
      );
      if (Object.keys(cleaned).length > 0) {
        return cleaned;
      }
    }
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
