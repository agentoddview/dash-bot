import { fetch } from "undici";
import { env } from "./env.js";

export type PermissionLevel = "basic" | "refresh";

export type PermissionResult = {
  allowed: boolean;
  reason?: "not_linked" | "missing_role" | "backend_error";
  level?: "basic" | "super";
};

type CacheEntry = {
  at: number;
  allowed: boolean;
  reason?: PermissionResult["reason"];
  level?: PermissionResult["level"];
};

const cache = new Map<string, CacheEntry>();

export async function checkPermissions(
  discordUserId: string,
  level: PermissionLevel = "basic"
): Promise<PermissionResult> {
  const cacheKey = `${discordUserId}:${level}`;
  const cached = cache.get(cacheKey);
  const now = Date.now();
  if (cached && now - cached.at < 5000) {
    return { allowed: cached.allowed, reason: cached.reason, level: cached.level };
  }

  const url = new URL(`${env.NETDASH_API_BASE}/bot/permissions`);
  url.searchParams.set("discordUserId", discordUserId);
  if (level === "refresh") {
    url.searchParams.set("level", "refresh");
  }

  const res = await fetch(url.toString(), {
    headers: {
      Authorization: `Bearer ${env.NETDASH_BEARER_TOKEN}`
    }
  });

  if (!res.ok) {
    const result = { allowed: false, reason: "backend_error" } as const;
    cache.set(cacheKey, { at: now, ...result });
    return result;
  }

  const data = (await res.json()) as {
    allowed?: boolean;
    reason?: PermissionResult["reason"];
    level?: PermissionResult["level"];
  };
  const allowed = Boolean(data.allowed);
  const result = { allowed, reason: data.reason, level: data.level };
  cache.set(cacheKey, { at: now, allowed, reason: data.reason, level: data.level });
  return result;
}
