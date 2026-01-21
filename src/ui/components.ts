import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import { env } from "../env.js";
import { getServerColor } from "./colors.js";

export type ServersPageParams = {
  page: number;
  sort: "players" | "name";
};

const serversCustomIdPrefix = "dash_servers";
const serversRefreshPrefix = "servers_refresh";
const serverRefreshPrefix = "server_refresh";

export function encodeServersCustomId(params: ServersPageParams) {
  return `${serversCustomIdPrefix}:${params.page}:${params.sort}`;
}

export function decodeServersCustomId(customId: string): ServersPageParams | null {
  if (!customId.startsWith(`${serversCustomIdPrefix}:`)) {
    return null;
  }
  const parts = customId.split(":");
  if (parts.length !== 3) {
    return null;
  }
  const page = Number(parts[1]);
  const sort = parts[2] === "name" ? "name" : "players";
  if (!Number.isFinite(page) || page < 1) {
    return null;
  }
  return { page, sort };
}

export function encodeServersRefreshCustomId(params: ServersPageParams) {
  return `${serversRefreshPrefix}:${params.page}:${params.sort}`;
}

export function decodeServersRefreshCustomId(customId: string): ServersPageParams | null {
  if (!customId.startsWith(`${serversRefreshPrefix}:`)) {
    return null;
  }
  const parts = customId.split(":");
  if (parts.length !== 3) {
    return null;
  }
  const page = Number(parts[1]);
  const sort = parts[2] === "name" ? "name" : "players";
  if (!Number.isFinite(page) || page < 1) {
    return null;
  }
  return { page, sort };
}

export function encodeServerRefreshCustomId(serverId: string) {
  return `${serverRefreshPrefix}:${serverId}`;
}

export function decodeServerRefreshCustomId(customId: string) {
  if (!customId.startsWith(`${serverRefreshPrefix}:`)) {
    return null;
  }
  const parts = customId.split(":");
  if (parts.length !== 2) {
    return null;
  }
  return parts[1];
}

export function buildServersButtons(page: number, totalPages: number, sort: ServersPageParams["sort"]) {
  if (!Number.isFinite(totalPages) || totalPages <= 1) {
    return [];
  }

  const prev = new ButtonBuilder()
    .setCustomId(encodeServersCustomId({ page: Math.max(1, page - 1), sort }))
    .setLabel("Prev")
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(page <= 1);

  const next = new ButtonBuilder()
    .setCustomId(encodeServersCustomId({ page: Math.min(totalPages, page + 1), sort }))
    .setLabel("Next")
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(page >= totalPages);

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(prev, next);
  return [row];
}

export function buildServerJoinButtons(servers: Array<Record<string, unknown>>, displayLabels?: string[]) {
  const rows: Array<ActionRowBuilder<ButtonBuilder>> = [];

  servers.forEach((server, index) => {
    const placeId = pickString(server, ["placeId", "placeID", "place_id"]);
    const jobId = pickString(server, ["jobId", "gameInstanceId", "instanceId"]);
    const serverId = pickString(server, ["id", "serverId"]) ?? "unknown";
    const color = getServerColor(serverId);
    const displayLabel = displayLabels?.[index] ?? color.name;

    const rowButtons: ButtonBuilder[] = [];

    if (placeId && jobId) {
      const base = env.NETDASH_API_BASE.replace(/\/$/, "");
      rowButtons.push(
        new ButtonBuilder()
          .setLabel(`Join ${displayLabel}`)
          .setStyle(ButtonStyle.Link)
          .setURL(`${base}/join?placeId=${encodeURIComponent(placeId)}&jobId=${encodeURIComponent(jobId)}`)
      );
    } else {
      const missing = [!placeId ? "placeId" : null, !jobId ? "jobId" : null]
        .filter(Boolean)
        .join(", ");
      if (missing.length > 0) {
        console.log(`join button skipped: ${serverId} missing ${missing}`);
      }
    }

    if (rowButtons.length > 0) {
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(rowButtons));
    }
  });

  return rows;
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
