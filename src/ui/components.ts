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
