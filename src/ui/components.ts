import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import { env } from "../env.js";

export type ServersPageParams = {
  page: number;
  sort: "players" | "name";
};

const serversCustomIdPrefix = "dash_servers";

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

export function buildServerLinkButton(serverId: string) {
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setLabel("Open in Dashboard")
      .setStyle(ButtonStyle.Link)
      .setURL(`${env.FRONTEND_BASE_URL}/servers/${encodeURIComponent(serverId)}`)
  );
  return [row];
}

export function buildServerJoinButtons(servers: Array<Record<string, unknown>>) {
  const buttons = servers.flatMap((server) => {
    const placeId = pickString(server, ["placeId", "placeID", "place_id"]);
    const jobId = pickString(server, ["jobId", "gameInstanceId", "instanceId"]);
    const serverId = pickString(server, ["id", "serverId"]) ?? "unknown";
    const shortId = serverId.slice(0, 8);

    const rowButtons: ButtonBuilder[] = [];
    if (placeId && jobId) {
      const base = env.NETDASH_API_BASE.replace(/\/$/, "");
      rowButtons.push(
        new ButtonBuilder()
          .setLabel(`Join ${shortId}`)
          .setStyle(ButtonStyle.Link)
          .setURL(`${base}/join?placeId=${encodeURIComponent(placeId)}&jobId=${encodeURIComponent(jobId)}`)
      );
    } else {
      const missing = [!placeId ? "placeId" : null, !jobId ? "jobId" : null]
        .filter(Boolean)
        .join(", ");
      if (missing.length > 0) {
        console.log(`join button skipped for ${serverId}: missing ${missing}`);
      }
    }
    if (placeId) {
      rowButtons.push(
        new ButtonBuilder()
          .setLabel(`Open ${shortId}`)
          .setStyle(ButtonStyle.Link)
          .setURL(`https://www.roblox.com/games/${encodeURIComponent(placeId)}/`)
      );
    }
    return rowButtons;
  });

  const rows: Array<ActionRowBuilder<ButtonBuilder>> = [];
  for (let i = 0; i < buttons.length; i += 5) {
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(buttons.slice(i, i + 5)));
  }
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
