import { EmbedBuilder } from "discord.js";
import { PlayerInfo, ServerInfo, Summary } from "../api.js";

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

export function buildServersEmbed(servers: Array<Record<string, unknown>>, page: number, sort: "players" | "name") {
  const sorted = [...servers].sort((a, b) => {
    if (sort === "name") {
      return getServerName(a).localeCompare(getServerName(b));
    }
    return getPlayerCount(b) - getPlayerCount(a);
  });

  const totalPages = Math.max(1, Math.ceil(sorted.length / 5));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const start = (currentPage - 1) * 5;
  const slice = sorted.slice(start, start + 5);

  const lines = slice.map((server) => {
    const name = getServerName(server);
    const players = getPlayerCount(server);
    const roles = formatRoleBreakdown(extractRoleCounts(server));
    const last = getLastSeenOrUpdated(server);
    const parts = [`**${name}**`, `${players} players`];
    if (roles) {
      parts.push(roles);
    }
    if (last) {
      parts.push(last);
    }
    return parts.join(" — ");
  });

  const embed = new EmbedBuilder()
    .setTitle(`Servers (${currentPage}/${totalPages})`)
    .setDescription(lines.length ? lines.join("\n") : "No servers online.");

  return { embed, page: currentPage, totalPages };
}

function getServerName(server: Record<string, unknown>) {
  return (
    pickString(server, ["name", "serverName", "id", "serverId"]) ??
    "(unknown server)"
  );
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
  return pickString(server, ["lastSeen", "updatedAt", "lastUpdated"]);
}

function extractRoleCounts(server: Record<string, unknown>) {
  const breakdown = pickRecord(server, ["roleBreakdown", "roleCounts", "roles"]);
  if (!breakdown) {
    return undefined;
  }
  const filtered = Object.fromEntries(
    Object.entries(breakdown).filter((entry): entry is [string, number] => typeof entry[1] === "number")
  );
  return Object.keys(filtered).length > 0 ? filtered : undefined;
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

function pickRecord(source: Record<string, unknown>, keys: string[]) {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "object" && value !== null) {
      return value as Record<string, unknown>;
    }
  }
  return undefined;
}

export function buildServerEmbed(server: ServerInfo, serverId: string) {
  const title = server.name ? `${server.name} (${serverId})` : `Server ${serverId}`;
  const embed = new EmbedBuilder().setTitle(title);

  embed.addFields({
    name: "Players",
    value: String(server.players ?? 0),
    inline: true
  });

  const roles = formatRoleBreakdown(server.roleBreakdown);
  if (roles) {
    embed.addFields({ name: "Role Breakdown", value: roles, inline: false });
  }
  if (server.lastSeen) {
    embed.addFields({ name: "Last Seen", value: server.lastSeen, inline: false });
  }
  if (server.lastUpdated) {
    embed.addFields({ name: "Last Updated", value: server.lastUpdated, inline: false });
  }

  return embed;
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
