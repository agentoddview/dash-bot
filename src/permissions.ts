import { fetch } from "undici";
import { env } from "./env.js";

const cache = new Map<string, { at: number; allowed: boolean }>();

export async function checkPermissions(discordUserId: string): Promise<boolean> {
  const cached = cache.get(discordUserId);
  const now = Date.now();
  if (cached && now - cached.at < 5000) {
    return cached.allowed;
  }

  const url = `${env.NETDASH_API_BASE}/bot/permissions?discordUserId=${encodeURIComponent(discordUserId)}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${env.NETDASH_BEARER_TOKEN}`
    }
  });

  if (!res.ok) {
    throw new Error(`Permissions failed ${res.status}`);
  }

  const data = (await res.json()) as { allowed?: boolean };
  const allowed = Boolean(data.allowed);
  cache.set(discordUserId, { at: now, allowed });
  return allowed;
}
