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

const summaryCache = {
  at: 0,
  value: null as Summary | null
};

const serversCache = {
  at: 0,
  value: null as ServerInfo[] | null
};

const baseHeaders = {
  Authorization: `Bearer ${env.NETDASH_BEARER_TOKEN}`
};

async function fetchJson<T>(url: string, retries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetch(url, { headers: baseHeaders });
      if (res.status === 429 || res.status >= 500) {
        if (attempt < retries) {
          await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
          continue;
        }
      }
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Request failed ${res.status}: ${text}`);
      }
      return (await res.json()) as T;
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
  const now = Date.now();
  if (serversCache.value && now - serversCache.at < 5000) {
    return serversCache.value;
  }
  const data = await fetchJson<ServerInfo[]>(`${env.NETDASH_API_BASE}/servers`);
  serversCache.value = data;
  serversCache.at = now;
  return data;
}

export async function getServerById(serverId: string): Promise<ServerInfo | null> {
  try {
    const data = await fetchJson<ServerInfo>(`${env.NETDASH_API_BASE}/servers/${encodeURIComponent(serverId)}`);
    return data;
  } catch {
    const servers = await getServers();
    return servers.find((server) => server.id === serverId) ?? null;
  }
}

export async function getPlayers(): Promise<PlayerInfo[]> {
  return fetchJson<PlayerInfo[]>(`${env.NETDASH_API_BASE}/players`);
}
