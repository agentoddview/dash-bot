import { EmbedBuilder } from "discord.js";
import { PlayerInfo, Summary } from "../api.js";
import { env } from "../env.js";
import { getServerColor } from "./colors.js";
import { resolveServerDisplayLabel } from "./servers.js";

function formatRoleBreakdown(breakdown?: Record<string, number>) {
  if (!breakdown) {
    return null;
  }
  const entries = Object.entries(breakdown);
  if (entries.length === 0) {
    return null;
  }
  return entries
    .sort((a, b) => b[1] - a[1])
    .map(([role, count]) => `${role}: ${count}`)
    .join(" | ");
}

export function buildStatusEmbed(summary: Summary) {
  const embed = new EmbedBuilder().setTitle("NetDash Status");

  if (summary.playersOnline !== undefined) {
    embed.addFields({ name: "Players Online", value: String(summary.playersOnline), inline: true });
  }
  if (summary.serversOnline !== undefined) {
    embed.addFields({ name: "Servers Online", value: String(summary.serversOnline), inline: true });
  }
  if (summary.lastUpdated) {
    embed.addFields({ name: "Last Updated", value: summary.lastUpdated, inline: false });
  }
  const roles = formatRoleBreakdown(summary.roleBreakdown);
  if (roles) {
    embed.addFields({ name: "Role Breakdown", value: roles, inline: false });
  }

  return embed;
}

export function buildHealthEmbed() {
  return new EmbedBuilder()
    .setTitle("NetDashBot Health")
    .setDescription("OK");
}

export function buildNoticeEmbed(title: string, message: string) {
  return new EmbedBuilder()
    .setTitle(title)
    .setDescription(message);
}

export function buildServersEmbed(
  servers: Array<Record<string, unknown>>,
  page: number,
  sort: "players" | "name",
  pageSize = 5
) {
  const sorted = [...servers].sort((a, b) => {
    if (sort === "name") {
      return getServerName(a).localeCompare(getServerName(b));
    }
    return getPlayerCount(b) - getPlayerCount(a);
  });

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const start = (currentPage - 1) * pageSize;
  const slice = sorted.slice(start, start + pageSize);
  const displayLabels = buildServerDisplayLabels(slice);

  const embeds = slice.map((server, index) => buildServerCardEmbed(server, displayLabels[index]));

  return { embeds, page: currentPage, totalPages, servers: slice, displayLabels };
}

export function buildServerCardEmbed(server: Record<string, unknown>, displayLabel?: string) {
  const serverId = getServerId(server) ?? "unknown";
  const serverName = getServerName(server);
  const shortId = serverId ? serverId.slice(0, 8) : "unknown";
  const label = serverName === "(unknown server)" && serverId ? shortId : serverName;
  const color = getServerColor(serverId);
  const displayColorName = resolveServerDisplayLabel(serverId, displayLabel);

  const embed = new EmbedBuilder()
    .setTitle(`Server ${displayColorName} - ${label} (${getPlayerCount(server)} players)`)
    .setColor(color.hex);

  const details: string[] = [];
  if (serverId) {
    details.push(`ID: \`${serverId}\``);
  }
  const updated = getLastSeenOrUpdated(server);
  if (updated) {
    details.push(`Updated: ${updated}`);
  }
  if (details.length > 0) {
    embed.setDescription(details.join("\n"));
  }

  const players = getPlayersList(server).slice(0, 10);
  if (players.length > 0) {
    const lines = buildPlayerLines(players, 1024);
    embed.addFields({ name: "Top Players", value: lines.join("\n"), inline: false });
  } else {
    embed.addFields({ name: "Top Players", value: "No players listed.", inline: false });
  }

  return embed;
}

export function buildServerDisplayLabelMap(servers: Array<Record<string, unknown>>, sort: "players" | "name") {
  const sorted = [...servers].sort((a, b) => {
    if (sort === "name") {
      return getServerName(a).localeCompare(getServerName(b));
    }
    return getPlayerCount(b) - getPlayerCount(a);
  });
  const counts = new Map<string, number>();
  const labels = new Map<string, string>();
  for (const server of sorted) {
    const serverId = getServerId(server) ?? "unknown";
    const colorName = getServerColor(serverId).name;
    const next = (counts.get(colorName) ?? 0) + 1;
    counts.set(colorName, next);
    labels.set(serverId, next === 1 ? colorName : `${colorName} ${next}`);
  }
  return labels;
}

function buildServerDisplayLabels(servers: Array<Record<string, unknown>>) {
  const counts = new Map<string, number>();
  return servers.map((server) => {
    const serverId = getServerId(server) ?? "unknown";
    const colorName = getServerColor(serverId).name;
    const next = (counts.get(colorName) ?? 0) + 1;
    counts.set(colorName, next);
    return next === 1 ? colorName : `${colorName} ${next}`;
  });
}

function buildPlayerLines(players: Array<Record<string, unknown>>, maxLength: number) {
  const lines: string[] = [];
  let total = 0;
  for (const player of players) {
    const line = formatPlayerLine(player);
    const nextLength = total + line.length + (lines.length > 0 ? 1 : 0);
    if (nextLength > maxLength) {
      lines.push("(more...)");
      break;
    }
    lines.push(line);
    total = nextLength;
  }
  return lines;
}

function formatPlayerLine(player: Record<string, unknown>) {
  const rawName = sanitizeValue(pickString(player, ["username", "displayName"]) ?? "Unknown");
  const userId = getPlayerUserId(player);
  const name = userId
    ? `[**${rawName}**](${getPlayerUrl(userId)})`
    : `**${rawName}**`;
  const role = sanitizeValue(pickString(player, ["role", "team", "roleName"]) ?? "-");
  const vehicle = sanitizeValue(pickString(player, ["vehicle", "bus", "train"]) ?? "-");
  const speed = sanitizeValue(formatNumber(pickNumber(player, ["speed", "mph"])) ?? "-");
  const miles = formatMiles(pickNumber(player, ["miles", "distance"]));
  const cash = sanitizeValue(formatNumber(pickNumber(player, ["cash", "money"]), "$") ?? "-");

  const parts = [
    name,
    role,
    `vehicle ${vehicle}`,
    `${speed} mph`,
    `${miles} mi`,
    cash
  ];

  return parts.join(" | ");
}

function getPlayerUrl(userId: string) {
  const base = env.FRONTEND_BASE_URL.replace(/\/$/, "");
  return `${base}/players/${encodeURIComponent(userId)}`;
}

function getPlayerUserId(player: Record<string, unknown>) {
  const raw = pickString(player, ["userId", "robloxUserId"]);
  if (!raw) {
    return undefined;
  }
  const numeric = Number(raw);
  if (Number.isFinite(numeric)) {
    return String(numeric);
  }
  return undefined;
}

function getServerName(server: Record<string, unknown>) {
  return (
    pickString(server, ["name", "serverName", "id", "serverId"]) ??
    "(unknown server)"
  );
}

function getServerId(server: Record<string, unknown>) {
  return pickString(server, ["id", "serverId"]);
}

function getPlayerCount(server: Record<string, unknown>) {
  const direct = pickNumber(server, ["playerCount", "count", "players"]);
  if (direct !== undefined) {
    return direct;
  }
  if (Array.isArray(server.players)) {
    return server.players.length;
  }
  return 0;
}

function getLastSeenOrUpdated(server: Record<string, unknown>) {
  const value = pickString(server, ["lastSeen", "updatedAt", "lastUpdated"]);
  const unix = value ? toUnixSeconds(value) : null;
  if (!unix) {
    return value ?? undefined;
  }
  return `<t:${unix}:R>`;
}

function getPlayersList(server: Record<string, unknown>) {
  const candidates = pickArray(server, ["players", "playerList", "activePlayers"]);
  if (candidates) {
    return candidates.filter((item): item is Record<string, unknown> => isRecord(item));
  }
  return [];
}

function toUnixSeconds(value: string) {
  const asNumber = Number(value);
  if (Number.isFinite(asNumber)) {
    return asNumber > 1e12 ? Math.floor(asNumber / 1000) : Math.floor(asNumber);
  }
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return null;
  }
  return Math.floor(parsed / 1000);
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

function pickArray(source: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = source[key];
    if (Array.isArray(value)) {
      return value;
    }
  }
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function sanitizeValue(value: string) {
  return value
    .replace(/\uFFFD/g, "")
    .replace(/[\u0000-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function formatNumber(value: number | undefined, prefix = "") {
  if (value === undefined) {
    return undefined;
  }
  if (!Number.isFinite(value)) {
    return undefined;
  }
  return `${prefix}${value}`;
}

function formatMiles(value: number | undefined) {
  const safe = Number.isFinite(value) ? (value as number) : 0;
  return safe.toFixed(1);
}

export function buildWhoEmbed(players: PlayerInfo[], query: string) {
  const max = 10;
  const shown = players.slice(0, max);
  const lines = shown.map((player) => {
    const name = player.username ?? player.displayName ?? "Unknown";
    const serverLabel = player.serverName
      ? `${player.serverName} (${player.serverId ?? "unknown"})`
      : player.serverId ?? "Unknown server";
    const role = player.role ? `Role: ${player.role}` : "Role: unknown";
    const miles = player.miles !== undefined ? `Miles: ${player.miles}` : null;
    const cash = player.cash !== undefined ? `Cash: ${player.cash}` : null;
    const extras = [role, miles, cash].filter(Boolean).join(" | ");
    return `**${name}** - ${serverLabel}\n${extras}`;
  });

  const embed = new EmbedBuilder()
    .setTitle(`Player Search: ${query}`)
    .setDescription(lines.join("\n\n"));

  if (players.length > max) {
    embed.setFooter({ text: `Showing ${max} of ${players.length} matches` });
  }

  return embed;
}
