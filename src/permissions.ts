import { fetch } from "undici";
import { env } from "./env.js";

type PermissionResult = {
  allowed: boolean;
  reason?: "not_linked" | "missing_role" | "backend_error";
};

const cache = new Map<string, { at: number; allowed: boolean; reason?: PermissionResult["reason"] }>();

export async function checkPermissions(discordUserId: string): Promise<PermissionResult> {
  const cached = cache.get(discordUserId);
  const now = Date.now();
  if (cached && now - cached.at < 5000) {
    return { allowed: cached.allowed, reason: cached.reason };
  }

  const url = `${env.NETDASH_API_BASE}/bot/permissions?discordUserId=${encodeURIComponent(discordUserId)}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${env.NETDASH_BEARER_TOKEN}`
    }
  });

  if (!res.ok) {
    const result = { allowed: false, reason: "backend_error" } as const;
    cache.set(discordUserId, { at: now, ...result });
    return result;
  }

  const data = (await res.json()) as { allowed?: boolean; reason?: PermissionResult["reason"] };
  const allowed = Boolean(data.allowed);
  const result = { allowed, reason: data.reason };
  cache.set(discordUserId, { at: now, allowed, reason: data.reason });
  return result;
}
