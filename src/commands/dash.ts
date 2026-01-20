import {
  AutocompleteInteraction,
  ButtonInteraction,
  ChatInputCommandInteraction,
  EmbedBuilder,
  InteractionEditReplyOptions,
  InteractionReplyOptions,
  SlashCommandBuilder
} from "discord.js";
import {
  botPlayerSearch,
  EntitlementCatalogItem,
  getEntitlementsCatalog,
  getPlayerCashLog,
  getPlayerDetail,
  getPlayerEntitlements,
  getServerRawById,
  getServersRaw,
  PlayerCashLogItem,
  PlayerDetail,
  PlayerEntitlementItem
} from "../api.js";
import { env } from "../env.js";
import { checkPermissions } from "../permissions.js";
import {
  buildHealthEmbed,
  buildNoticeEmbed,
  buildServerCardEmbed,
  buildServersEmbed
} from "../ui/embeds.js";
import {
  buildServerJoinButtons,
  buildServersButtons,
  decodeServersCustomId,
  ServersPageParams
} from "../ui/components.js";
import { getServerColor } from "../ui/colors.js";

export type WhoisSearchCacheEntry = {
  at: number;
  results: Array<{ userId: string; username?: string; online?: boolean; lastSeen?: string; serverId?: string }>;
};

const whoisSearchCache = new Map<string, WhoisSearchCacheEntry>();

export function serversCommandDefinition() {
  return new SlashCommandBuilder()
    .setName("servers")
    .setDescription("List active servers")
    .addIntegerOption((opt) =>
      opt
        .setName("page")
        .setDescription("Page number")
        .setMinValue(1)
    )
    .addStringOption((opt) =>
      opt
        .setName("sort")
        .setDescription("Sort order")
        .addChoices(
          { name: "players", value: "players" },
          { name: "name", value: "name" }
        )
    );
}

export function serverCommandDefinition() {
  return new SlashCommandBuilder()
    .setName("server")
    .setDescription("Get a single server")
    .addStringOption((opt) =>
      opt
        .setName("server")
        .setDescription("Server id")
        .setAutocomplete(true)
        .setRequired(false)
    );
}

export function whoisCommandDefinition() {
  return new SlashCommandBuilder()
    .setName("whois")
    .setDescription("Find a player by Roblox userId or name")
    .addStringOption((opt) =>
      opt
        .setName("query")
        .setDescription("Roblox userId or name")
        .setAutocomplete(true)
        .setRequired(true)
    );
}

export function healthCommandDefinition() {
  return new SlashCommandBuilder()
    .setName("health")
    .setDescription("Check NetDashBot health");
}

export async function handleServersCommand(interaction: ChatInputCommandInteraction) {
  const allowed = await ensurePermissions(interaction);
  if (!allowed) {
    return;
  }
  await interaction.deferReply();
  const page = interaction.options.getInteger("page") ?? 1;
  const sort = (interaction.options.getString("sort") ?? "players") as ServersPageParams["sort"];
  await handleServers(interaction, page, sort);
}

export async function handleServerCommand(interaction: ChatInputCommandInteraction) {
  const allowed = await ensurePermissions(interaction);
  if (!allowed) {
    return;
  }
  await interaction.deferReply();
  const serverId = interaction.options.getString("server")?.trim();
  if (!serverId) {
    await handleServers(interaction, 1, "players");
    return;
  }
  await handleServerById(interaction, serverId);
}

export async function handleWhoisCommand(interaction: ChatInputCommandInteraction) {
  const allowed = await ensurePermissions(interaction);
  if (!allowed) {
    return;
  }
  await interaction.deferReply();
  await handleWho(interaction);
}

export async function handleHealthCommand(interaction: ChatInputCommandInteraction) {
  const allowed = await ensurePermissions(interaction);
  if (!allowed) {
    return;
  }
  await interaction.reply({ embeds: [buildHealthEmbed()] });
}

export async function handleServersButton(interaction: ButtonInteraction) {
  const params = decodeServersCustomId(interaction.customId);
  if (!params) {
    return;
  }
  const allowed = await ensurePermissions(interaction);
  if (!allowed) {
    return;
  }

  try {
    const data = await fetchServersForList();
    const result = buildServersEmbed(data, params.page, params.sort);
    if (result.embeds.length === 0) {
      await interaction.update({
        embeds: [buildNoticeEmbed("NetDash Servers", "No servers online.")],
        components: []
      });
      return;
    }
    const joinButtons = buildServerJoinButtons(result.servers, result.displayLabels);
    const paging = buildServersButtons(result.page, result.totalPages, params.sort);
    await interaction.update({ embeds: result.embeds, components: [...joinButtons, ...paging] });
  } catch (err) {
    console.error("servers fetch failed", err);
    await interaction.reply({
      embeds: [buildNoticeEmbed("NetDash Servers", "Could not load servers right now. Try again soon.")]
    });
  }
}

export async function handleServerAutocomplete(interaction: AutocompleteInteraction) {
  const focused = interaction.options.getFocused(true);
  if (focused.name !== "server") {
    await interaction.respond([]);
    return;
  }

  try {
    const raw = await getServersRaw();
    const servers = normalizeServersPayload(raw);
    const colorCounts = new Map<string, number>();
    const choices = servers.slice(0, 25).map((server) => {
      const serverId = pickString(server, ["id", "serverId"]) ?? "unknown";
      const count = pickNumber(server, ["playerCount", "count", "players"]) ?? getPlayersLength(server.players);
      const colorName = getServerColor(serverId).name;
      const next = (colorCounts.get(colorName) ?? 0) + 1;
      colorCounts.set(colorName, next);
      const displayColorName = next === 1 ? colorName : `${colorName} ${next}`;
      return {
        name: formatServerAutocompleteName(displayColorName, serverId, count),
        value: serverId
      };
    });
    await interaction.respond(choices);
  } catch (err) {
    console.error("server autocomplete failed", err);
    await interaction.respond([]);
  }
}

export async function handleWhoisAutocomplete(interaction: AutocompleteInteraction) {
  const focused = interaction.options.getFocused(true);
  if (focused.name !== "query") {
    await interaction.respond([]);
    return;
  }

  const query = String(focused.value ?? "").trim();
  if (!query) {
    await interaction.respond([]);
    return;
  }

  try {
    const results = await getWhoisSearchResults(query);
    const choices = results.slice(0, 25).map((player) => buildWhoisChoice(player));
    await interaction.respond(choices);
  } catch (err) {
    console.error("whois autocomplete failed", err);
    await interaction.respond([]);
  }
}

async function handleServers(
  interaction: ChatInputCommandInteraction,
  page: number,
  sort: ServersPageParams["sort"]
) {
  try {
    const data = await fetchServersForList();
    const result = buildServersEmbed(data, page, sort);
    if (result.embeds.length === 0) {
      await replyOrEdit(interaction, {
        embeds: [buildNoticeEmbed("NetDash Servers", "No servers online.")]
      });
      return;
    }
    const joinButtons = buildServerJoinButtons(result.servers, result.displayLabels);
    const paging = buildServersButtons(result.page, result.totalPages, sort);
    await replyOrEdit(interaction, { embeds: result.embeds, components: [...joinButtons, ...paging] });
  } catch (err) {
    console.error("servers fetch failed", err);
    await replyOrEdit(interaction, {
      embeds: [buildNoticeEmbed("NetDash Servers", "Could not load servers right now. Try again soon.")]
    });
  }
}

async function handleServerById(interaction: ChatInputCommandInteraction, serverId: string) {
  try {
    const data = await getServerRawById(serverId);
    if (!data) {
      await replyOrEdit(interaction, {
        embeds: [buildNoticeEmbed("NetDash Server", "Server not found.")]
      });
      return;
    }
    const embed = buildServerCardEmbed(data);
    const joinButtons = buildServerJoinButtons([data]);
    await replyOrEdit(interaction, { embeds: [embed], components: joinButtons });
  } catch (err) {
    console.error("server fetch failed", err);
    await replyOrEdit(interaction, {
      embeds: [buildNoticeEmbed("NetDash Server", "Could not load that server right now. Try again soon.")]
    });
  }
}

async function handleWho(interaction: ChatInputCommandInteraction) {
  const robloxUserId = interaction.options.getString("query", true).trim();

  try {
    const [detail, cashLog, entitlements, catalog] = await Promise.all([
      getPlayerDetail(robloxUserId),
      getPlayerCashLog(robloxUserId, 10),
      getPlayerEntitlements(robloxUserId),
      getEntitlementsCatalog()
    ]);

    if (!detail) {
      await replyOrEdit(interaction, {
        embeds: [buildNoticeEmbed("NetDash Player", "Player not found.")]
      });
      return;
    }

    const embed = buildPlayerDetailEmbed(detail, cashLog, entitlements, catalog);
    await replyOrEdit(interaction, { embeds: [embed] });
  } catch (err) {
    console.error("players fetch failed", err);
    await replyOrEdit(interaction, {
      embeds: [buildNoticeEmbed("NetDash Player", "Could not load players right now. Try again soon.")]
    });
  }
}

function buildPlayerDetailEmbed(
  detail: PlayerDetail,
  cashLog: PlayerCashLogItem[],
  entitlements: PlayerEntitlementItem[],
  catalog: EntitlementCatalogItem[]
) {
  const username = detail.username ?? `User ${detail.userId}`;
  const profileUrl = `${env.FRONTEND_BASE_URL.replace(/\/$/, "")}/players/${encodeURIComponent(detail.userId)}`;
  const status = formatPlayerStatus(detail.online, detail.serverId);
  const lastSeen = formatRelativeTime(detail.lastSeen) ?? "-";
  const totalPlayTime = detail.totalPlayTimeSeconds !== undefined
    ? formatPlayTime(detail.totalPlayTimeSeconds)
    : "-";
  const lastCash = detail.lastCash !== undefined ? formatCurrency(detail.lastCash) : "-";
  const groupRank = Number.isFinite(detail.groupRank) ? String(detail.groupRank) : "-";

  const embed = new EmbedBuilder()
    .setTitle(username)
    .setDescription(`[Open in NetDash](${profileUrl})`)
    .addFields(
      { name: "Status", value: status, inline: true },
      { name: "Last seen", value: lastSeen, inline: true },
      { name: "Total play time", value: totalPlayTime, inline: true },
      { name: "Last cash", value: lastCash, inline: true },
      { name: "Group rank", value: groupRank, inline: true }
    );

  const cashLines = buildCashLogLines(cashLog, 10);
  embed.addFields({
    name: "Recent Cash",
    value: cashLines.length > 0 ? cashLines.join("\n") : "No recent cash activity.",
    inline: false
  });

  const ownership = buildOwnershipSummary(entitlements, catalog, 5, 8);
  embed.addFields({
    name: "Ownership",
    value: ownership.summary,
    inline: false
  });
  embed.addFields({
    name: "Top Buses",
    value: ownership.busLines.length > 0 ? ownership.busLines.join("\n") : "No buses listed.",
    inline: false
  });
  embed.addFields({
    name: "Top Wraps",
    value: ownership.wrapLines.length > 0 ? ownership.wrapLines.join("\n") : "No wraps listed.",
    inline: false
  });

  return embed;
}

async function getWhoisSearchResults(query: string) {
  const now = Date.now();
  const key = query.toLowerCase();
  const cached = whoisSearchCache.get(key);
  if (cached && now - cached.at < 3000) {
    return cached.results;
  }
  const results = await botPlayerSearch(query);
  whoisSearchCache.set(key, { at: now, results });
  return results;
}

function buildWhoisChoice(player: { userId: string; username?: string; online?: boolean; lastSeen?: string; serverId?: string }) {
  const username = player.username ?? `User ${player.userId}`;
  const online = player.online === true;
  let statusLabel = "Offline";
  if (online) {
    const serverLabel = player.serverId ? getServerColor(player.serverId).name : "Unknown";
    statusLabel = player.serverId ? `Online - Server ${serverLabel}` : "Online";
  } else {
    const lastSeen = formatRelativeTime(player.lastSeen) ?? "unknown";
    statusLabel = `Offline - last seen ${lastSeen}`;
  }

  const label = `${username} (${statusLabel})`;
  return {
    name: truncateLabel(label, 100),
    value: player.userId
  };
}

function buildCashLogLines(cashLog: PlayerCashLogItem[], max: number) {
  const lines = cashLog
    .filter((entry) => entry.cash !== undefined)
    .slice(0, max)
    .map((entry) => {
      const cash = formatCurrency(entry.cash as number);
      const source = entry.source ? ` (${entry.source})` : "";
      const time = entry.ts ? formatRelativeTime(entry.ts) : null;
      return time ? `${cash}${source} - ${time}` : `${cash}${source}`;
    });

  return truncateLines(lines, 1024);
}

function buildOwnershipSummary(
  entitlements: PlayerEntitlementItem[],
  catalog: EntitlementCatalogItem[],
  maxBuses: number,
  maxWraps: number
) {
  const catalogMap = new Map(catalog.map((item) => [item.entitlementId, item]));
  const buses: OwnershipEntry[] = [];
  const wraps: OwnershipEntry[] = [];

  for (const entry of entitlements) {
    const item = catalogMap.get(entry.entitlementId);
    const category = detectCategory(item);
    const label = formatOwnershipLabel(entry.entitlementId, item, category);
    const status = entry.owned ? "Owned" : "Access";
    const updatedAt = entry.updatedAt;
    const ownershipEntry: OwnershipEntry = { label, status, updatedAt };

    if (category === "wrap") {
      wraps.push(ownershipEntry);
    } else {
      buses.push(ownershipEntry);
    }
  }

  const summary = buildOwnershipCounts(entitlements, catalogMap);
  const busLines = formatOwnershipLines(buses, maxBuses);
  const wrapLines = formatOwnershipLines(wraps, maxWraps);

  return { summary, busLines, wrapLines };
}

type OwnershipEntry = {
  label: string;
  status: "Owned" | "Access";
  updatedAt?: string;
};

function buildOwnershipCounts(
  entitlements: PlayerEntitlementItem[],
  catalogMap: Map<string, EntitlementCatalogItem>
) {
  let busesOwned = 0;
  let busesAccess = 0;
  let wrapsOwned = 0;
  let wrapsAccess = 0;

  for (const entry of entitlements) {
    const item = catalogMap.get(entry.entitlementId);
    const category = detectCategory(item);
    if (category === "wrap") {
      if (entry.owned) {
        wrapsOwned += 1;
      } else {
        wrapsAccess += 1;
      }
    } else {
      if (entry.owned) {
        busesOwned += 1;
      } else {
        busesAccess += 1;
      }
    }
  }

  return `Buses: Owned ${busesOwned}, Access ${busesAccess}\nWraps: Owned ${wrapsOwned}, Access ${wrapsAccess}`;
}

function formatOwnershipLines(entries: OwnershipEntry[], max: number) {
  const lines = entries.slice(0, max).map((entry) => {
    const time = entry.updatedAt ? formatRelativeTime(entry.updatedAt) : null;
    return time
      ? `${entry.label} - ${entry.status} (last changed ${time})`
      : `${entry.label} - ${entry.status}`;
  });

  return truncateLines(lines, 1024, entries.length > max);
}

function detectCategory(item?: EntitlementCatalogItem) {
  if (!item) {
    return "bus";
  }
  const type = item.type?.toLowerCase() ?? "";
  if (type.includes("wrap")) {
    return "wrap";
  }
  if (type.includes("bus") || type.includes("vehicle")) {
    return "bus";
  }
  const name = item.name?.toLowerCase() ?? "";
  if (name.includes("wrap")) {
    return "wrap";
  }
  return "bus";
}

function formatOwnershipLabel(entitlementId: string, item: EntitlementCatalogItem | undefined, category: string) {
  if (!item) {
    return entitlementId;
  }
  const base = item.model ?? item.name ?? entitlementId;
  if (category === "wrap" && item.busModel) {
    return `${base} (${item.busModel})`;
  }
  return base;
}

function truncateLines(lines: string[], maxLength: number, forceMore = false) {
  const result: string[] = [];
  let total = 0;
  for (const line of lines) {
    const nextLength = total + line.length + (result.length > 0 ? 1 : 0);
    if (nextLength > maxLength) {
      result.push("(more...)");
      return result;
    }
    result.push(line);
    total = nextLength;
  }
  if (forceMore) {
    result.push("(more...)");
  }
  return result;
}

function formatPlayerStatus(online: boolean | undefined, serverId?: string) {
  if (online) {
    if (serverId) {
      const colorLabel = getServerColor(serverId).name;
      return `Online - Server ${colorLabel}`;
    }
    return "Online";
  }
  return "Offline";
}

function formatCurrency(value: number) {
  const formatter = new Intl.NumberFormat("en-US");
  return `$${formatter.format(value)}`;
}

function formatPlayTime(seconds: number) {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  return `${minutes}m`;
}

function formatRelativeTime(value?: string | number | null) {
  if (value === null || value === undefined) {
    return null;
  }
  const unix = toUnixSeconds(value);
  if (!unix) {
    return null;
  }
  return `<t:${unix}:R>`;
}

function toUnixSeconds(value: string | number) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 1e12 ? Math.floor(value / 1000) : Math.floor(value);
  }
  const asNumber = Number(value);
  if (Number.isFinite(asNumber)) {
    return asNumber > 1e12 ? Math.floor(asNumber / 1000) : Math.floor(asNumber);
  }
  const parsed = Date.parse(String(value));
  if (Number.isNaN(parsed)) {
    return null;
  }
  return Math.floor(parsed / 1000);
}

function truncateLabel(value: string, maxLength: number) {
  if (value.length <= maxLength) {
    return value;
  }
  return value.slice(0, maxLength);
}

async function replyOrEdit(
  interaction: ChatInputCommandInteraction,
  payload: InteractionReplyOptions
) {
  if (interaction.deferred || interaction.replied) {
    await interaction.editReply(payload as InteractionEditReplyOptions);
    return;
  }
  await interaction.reply(payload);
}

let serversShapeLogged = false;

async function fetchServersForList() {
  const raw = await getServersRaw();
  const servers = normalizeServersPayload(raw);
  if (!serversShapeLogged) {
    serversShapeLogged = true;
    if (Array.isArray(raw)) {
      console.log("servers payload top-level keys: [array]");
    } else if (raw && typeof raw === "object") {
      console.log("servers payload top-level keys:", Object.keys(raw));
    } else {
      console.log("servers payload top-level keys: [non-object]");
    }
    const sample = servers[0];
    if (sample) {
      console.log("servers payload sample:", JSON.stringify(sample).slice(0, 800));
    }
  }
  return servers;
}

function normalizeServersPayload(raw: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is Record<string, unknown> => isRecord(item));
  }
  if (isRecord(raw) && Array.isArray(raw.servers)) {
    return raw.servers.filter((item): item is Record<string, unknown> => isRecord(item));
  }
  return [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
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

function formatServerAutocompleteName(displayColorName: string, serverId: string, count: number) {
  const shortId = serverId.slice(0, 8);
  const name = `Server ${displayColorName} - ${shortId} (${count}p)`;
  if (name.length <= 100) {
    return name;
  }
  return name.slice(0, 100);
}

function getPlayersLength(value: unknown) {
  if (Array.isArray(value)) {
    return value.length;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  return 0;
}

async function ensurePermissions(
  interaction: ChatInputCommandInteraction | ButtonInteraction
) {
  try {
    const result = await checkPermissions(interaction.user.id);
    if (!result.allowed) {
      const message = permissionMessage(result.reason);
      await interaction.reply({
        embeds: [buildNoticeEmbed("Access denied", message)]
      });
      return false;
    }
  } catch (err) {
    console.error("permissions check failed", err);
    await interaction.reply({
      embeds: [buildNoticeEmbed("Permissions", permissionMessage("backend_error"))]
    });
    return false;
  }
  return true;
}

function permissionMessage(reason?: string) {
  switch (reason) {
    case "not_linked":
      return "Your Discord account is not linked. Link it in the dashboard to use these commands. (not_linked)";
    case "missing_role":
      return "Your account is linked, but it does not have access to NetDash bot commands. (missing_role)";
    case "backend_error":
      return "Permissions check failed. Try again in a minute. (backend_error)";
    default:
      return "You do not have access to this command.";
  }
}
