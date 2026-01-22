import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import { env } from "../env.js";
import { resolveServerDisplayLabel } from "./servers.js";

export type ServersPageParams = {
  page: number;
  sort: "players" | "name";
};

export type ServersButtonParams = {
  action: "prev" | "next" | "refresh";
  page: number;
  sort: "players" | "name";
  invokerId: string;
  requestKey?: string;
};

export type ServerRefreshParams = {
  serverId: string;
  invokerId: string;
};

const serversCustomIdPrefix = "servers";
const serverRefreshPrefix = "server";

export function encodeServersCustomId(params: ServersButtonParams) {
  const base = `${serversCustomIdPrefix}:${params.action}:p=${params.page}:s=${params.sort}:i=${params.invokerId}`;
  return params.requestKey ? `${base}:k=${params.requestKey}` : base;
}

export function decodeServersCustomId(customId: string): ServersButtonParams | null {
  if (!customId.startsWith(`${serversCustomIdPrefix}:`)) {
    return null;
  }
  const parts = customId.split(":");
  if (parts.length < 5 || parts.length > 6) {
    return null;
  }
  const action = parts[1];
  if (action !== "prev" && action !== "next" && action !== "refresh") {
    return null;
  }
  const pagePart = parts[2];
  const sortPart = parts[3];
  const invokerPart = parts[4];
  if (!pagePart.startsWith("p=") || !sortPart.startsWith("s=") || !invokerPart.startsWith("i=")) {
    return null;
  }
  const page = Number(pagePart.slice(2));
  const sortValue = sortPart.slice(2);
  const sort = sortValue === "name" ? "name" : "players";
  const invokerId = invokerPart.slice(2);
  if (!Number.isFinite(page) || page < 1) {
    return null;
  }
  if (!invokerId) {
    return null;
  }
  const requestPart = parts[5];
  const requestKey = requestPart && requestPart.startsWith("k=") ? requestPart.slice(2) : undefined;
  return { action, page, sort, invokerId, requestKey };
}

export function encodeServerRefreshCustomId(serverId: string, invokerId: string) {
  return `${serverRefreshPrefix}:refresh:id=${encodeURIComponent(serverId)}:i=${invokerId}`;
}

export function decodeServerRefreshCustomId(customId: string): ServerRefreshParams | null {
  const prefix = `${serverRefreshPrefix}:refresh:id=`;
  if (!customId.startsWith(prefix)) {
    return null;
  }
  const invokerIndex = customId.lastIndexOf(":i=");
  if (invokerIndex <= prefix.length) {
    return null;
  }
  const encodedId = customId.slice(prefix.length, invokerIndex);
  const invokerId = customId.slice(invokerIndex + 3);
  if (!encodedId || !invokerId) {
    return null;
  }
  let serverId: string;
  try {
    serverId = decodeURIComponent(encodedId);
  } catch {
    return null;
  }
  if (!serverId) {
    return null;
  }
  return { serverId, invokerId };
}

export function buildServersButtons(
  page: number,
  totalPages: number,
  sort: ServersPageParams["sort"],
  invokerId: string
) {
  if (!Number.isFinite(totalPages) || totalPages <= 1) {
    return [];
  }

  const prev = new ButtonBuilder()
    .setCustomId(encodeServersCustomId({ action: "prev", page: Math.max(1, page - 1), sort, invokerId }))
    .setLabel("Prev")
    .setStyle(ButtonStyle.Secondary)
    .setDisabled(page <= 1);

  const next = new ButtonBuilder()
    .setCustomId(encodeServersCustomId({ action: "next", page: Math.min(totalPages, page + 1), sort, invokerId }))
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
    const displayLabel = resolveServerDisplayLabel(serverId, displayLabels?.[index]);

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
