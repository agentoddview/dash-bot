import {
  ActionRowBuilder,
  AutocompleteInteraction,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  ChatInputCommandInteraction,
  EmbedBuilder,
  InteractionEditReplyOptions,
  InteractionReplyOptions,
  PermissionsBitField,
  SlashCommandBuilder
} from "discord.js";
import type { GuildMember } from "discord.js";
import {
  botPlayerSearch,
  EntitlementCatalogItem,
  fetchServerMapPng,
  getEntitlementsCatalog,
  getPlayerCashLog,
  getPlayerDetail,
  getPlayerEntitlements,
  getServerRawById,
  getServersRaw,
  MapFetchError,
  PlayerCashLogRow,
  PlayerDetail,
  PlayerEntitlementEntry,
  PlayerEntitlementsResponse
} from "../api.js";
import { env } from "../env.js";
import { checkPermissions, PermissionLevel } from "../permissions.js";
import {
  buildHealthEmbed,
  buildNoticeEmbed,
  buildServerCardEmbed,
  buildServerDisplayLabelMap,
  buildServersEmbed
} from "../ui/embeds.js";
import { resolveServerDisplayLabel } from "../ui/servers.js";
import {
  buildServerJoinButtons,
  decodeServerRefreshCustomId,
  decodeServersCustomId,
  encodeServerRefreshCustomId,
  encodeServersCustomId,
  ServersPageParams
} from "../ui/components.js";
import { getServerColor } from "../ui/colors.js";

export type WhoisSearchCacheEntry = {
  at: number;
  results: Array<{ userId: string; username?: string; online?: boolean; lastSeen?: string; serverId?: string }>;
};

type WhoisDataCacheEntry = {
  at: number;
  detail: PlayerDetail;
  cashRows: PlayerCashLogRow[];
  entitlements: PlayerEntitlementsResponse;
};

type WhoisSection = "overview" | "cash" | "ownership";

type OwnershipEntry = {
  key: string;
  name: string;
  status: "Owned" | "Access";
  lastChangedAt?: string | number;
  busModelId?: string;
};

type OwnershipGroup = {
  busModelId: string;
  busDisplayName: string;
  busStatus?: "Owned" | "Access";
  busLastChangedAt?: string | number;
  wraps: OwnershipEntry[];
};

const whoisSearchCache = new Map<string, WhoisSearchCacheEntry>();
const whoisDataCache = new Map<string, WhoisDataCacheEntry>();
const mapErrorLogged = new Set<string>();

const CASH_PAGE_SIZE = 15;
const OVERVIEW_CASH_ROWS = 12;
const WHOIS_CACHE_TTL_MS = 8000;
const REFRESH_COOLDOWN_MS = 3000;
const SERVERS_PAGE_SIZE = 2;

const refreshCooldowns = new Map<string, number>();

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
  try {
    const pageParams = decodeServersCustomId(interaction.customId);
    const serverRefreshParams = decodeServerRefreshCustomId(interaction.customId);

    if (!pageParams && !serverRefreshParams) {
      return;
    }

    const deferred = await safeDeferUpdate(interaction);
    if (!deferred) {
      return;
    }

    if (serverRefreshParams) {
      const refreshCheck = await canRefreshServers(interaction, serverRefreshParams.invokerId);
      if (!refreshCheck.allowed) {
        await safeFollowUp(interaction, refreshCheck.message ?? "You don't have access to refresh.");
        return;
      }
      await handleServerRefresh(interaction, serverRefreshParams.serverId, serverRefreshParams.invokerId);
      return;
    }

    if (!pageParams) {
      return;
    }

    if (pageParams.action === "refresh") {
      const refreshCheck = await canRefreshServers(interaction, pageParams.invokerId);
      if (!refreshCheck.allowed) {
        await safeFollowUp(interaction, refreshCheck.message ?? "You don't have access to refresh.");
        return;
      }
    } else {
      const allowed = await ensurePermissions(interaction);
      if (!allowed) {
        return;
      }
    }

    await handleServersPageUpdate(
      interaction,
      pageParams.page,
      pageParams.sort,
      pageParams.action === "refresh",
      pageParams.invokerId
    );
  } catch (err) {
    if (isIgnorableInteractionError(err)) {
      return;
    }
    console.error("servers button failed", err);
  }
}

export async function handleWhoisButton(interaction: ButtonInteraction) {
  const params = decodeWhoisCustomId(interaction.customId);
  if (!params) {
    return;
  }
  const allowed = await ensurePermissions(interaction);
  if (!allowed) {
    return;
  }

  try {
    const data = await getWhoisData(params.userId);
    if (!data) {
      await interaction.update({
        embeds: [buildNoticeEmbed("NetDash Player", "Player not found.")],
        components: []
      });
      return;
    }

    if (params.section === "cash") {
      const cashEmbed = buildCashPageEmbed(data.detail, data.cashRows, params.page);
      const components = buildWhoisComponents("cash", params.userId, data.cashRows.length, 0, params.page, 1);
      await interaction.update({ embeds: [cashEmbed], components });
      return;
    }

    if (params.section === "ownership") {
      const catalog = await getEntitlementsCatalog();
      const ownershipGroups = buildOwnershipGroups(data.entitlements, catalog);
      const ownershipEmbed = buildOwnershipPageEmbed(data.detail, ownershipGroups, params.page);
      const components = buildWhoisComponents(
        "ownership",
        params.userId,
        0,
        ownershipGroups.length,
        1,
        params.page
      );
      await interaction.update({ embeds: [ownershipEmbed], components });
      return;
    }

    const catalog = await getEntitlementsCatalog();
    const overview = buildWhoisOverviewEmbed(data.detail, data.cashRows, data.entitlements, catalog);
    const components = buildWhoisComponents("overview", params.userId, data.cashRows.length, data.entitlements.wraps.length, 1, 1);
    await interaction.update({ embeds: [overview], components });
  } catch (err) {
    console.error("whois button failed", err);
    await interaction.reply({
      embeds: [buildNoticeEmbed("NetDash Player", "Could not load player data right now. Try again soon.")]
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
    const result = buildServersEmbed(data, page, sort, SERVERS_PAGE_SIZE);
    if (result.embeds.length === 0) {
      await replyOrEdit(interaction, {
        embeds: [buildNoticeEmbed("NetDash Servers", "No servers online.")]
      });
      return;
    }
    const { embeds, files } = await buildServerEmbedsWithMaps(result.servers, result.displayLabels);
    const components = buildServersComponents(
      result.servers,
      result.displayLabels,
      result.page,
      result.totalPages,
      sort,
      interaction.user.id
    );
    await replyOrEdit(interaction, { embeds, components, files });
  } catch (err) {
    console.error("servers fetch failed", err);
    await replyOrEdit(interaction, {
      embeds: [buildNoticeEmbed("NetDash Servers", "Could not load servers right now. Try again soon.")]
    });
  }
}

async function handleServersPageUpdate(
  interaction: ButtonInteraction,
  page: number,
  sort: ServersPageParams["sort"],
  isRefresh: boolean,
  invokerId: string
) {
  try {
    const data = await fetchServersForList();
    const result = buildServersEmbed(data, page, sort, SERVERS_PAGE_SIZE);
    if (result.embeds.length === 0) {
      await safeEditReply(interaction, {
        embeds: [buildNoticeEmbed("NetDash Servers", "No servers online.")],
        components: []
      });
      return;
    }
    const { embeds, files } = await buildServerEmbedsWithMaps(result.servers, result.displayLabels, isRefresh);
    const components = buildServersComponents(
      result.servers,
      result.displayLabels,
      result.page,
      result.totalPages,
      sort,
      invokerId
    );
    await safeEditReply(interaction, { embeds, components, files });
  } catch (err) {
    console.error("servers fetch failed", err);
    if (isRefresh) {
      await safeFollowUp(interaction, "Could not refresh right now. Try again soon.");
      return;
    }
    await safeEditReply(interaction, {
      embeds: [buildNoticeEmbed("NetDash Servers", "Could not load servers right now. Try again soon.")]
    });
  }
}

async function handleServerRefresh(interaction: ButtonInteraction, serverId: string, invokerId: string) {
  try {
    const data = await getServerRawById(serverId);
    if (!data) {
      await safeFollowUp(interaction, "Server not found.");
      return;
    }
    const servers = await fetchServersForList();
    const labelMap = buildServerDisplayLabelMap(servers, "players");
    const actualId = pickString(data, ["id", "serverId"]) ?? serverId;
    const displayLabel = labelMap.get(actualId);
    const embed = buildServerCardEmbed(data, displayLabel);
    const components = buildServerComponents(data, displayLabel ?? undefined, actualId, invokerId);
    const { embed: mappedEmbed, file } = await attachServerMapToEmbed(embed, actualId, displayLabel, { force: true });
    await safeEditReply(interaction, { embeds: [mappedEmbed], components, files: file ? [file] : [] });
  } catch (err) {
    console.error("server refresh failed", err);
    await safeFollowUp(interaction, "Could not refresh right now. Try again soon.");
  }
}

function buildServersComponents(
  servers: Array<Record<string, unknown>>,
  displayLabels: string[],
  page: number,
  totalPages: number,
  sort: ServersPageParams["sort"],
  invokerId: string
) {
  const rows = buildServerJoinButtons(servers, displayLabels);
  const controls = buildServersControlButtons(page, totalPages, sort, invokerId);
  return appendControlsToRows(rows, controls);
}

async function buildServerEmbedsWithMaps(
  servers: Array<Record<string, unknown>>,
  displayLabels: string[],
  forceRefresh = false
): Promise<{ embeds: EmbedBuilder[]; files: AttachmentBuilder[] }> {
  const results = await Promise.all(
    servers.map(async (server, index) => {
      const embed = buildServerCardEmbed(server, displayLabels[index]);
      const serverId = pickString(server, ["id", "serverId"]);
      if (!serverId) {
        return { embed };
      }
      return attachServerMapToEmbed(embed, serverId, displayLabels[index], { force: forceRefresh, fileSuffix: String(index + 1) });
    })
  );

  const embeds = results.map((entry) => entry.embed);
  const files = results.flatMap((entry) => (entry.file ? [entry.file] : []));
  return { embeds, files };
}

async function attachServerMapToEmbed(
  embed: EmbedBuilder,
  serverId: string,
  displayLabel?: string,
  options?: { force?: boolean; fileSuffix?: string }
): Promise<{ embed: EmbedBuilder; file?: AttachmentBuilder }> {
  try {
    const displayName = resolveServerDisplayLabel(serverId, displayLabel);
    const serverLabel = `Server ${displayName}`;
    const result = await fetchServerMapPng(serverId, serverLabel, {
      force: options?.force
    });
    if (!result.data) {
      if (result.error) {
        logMapErrorOnce(serverId, result.error);
      }
      return { embed };
    }
    const shortId = serverId.slice(0, 8) || "server";
    const suffix = options?.fileSuffix ? `-${options.fileSuffix}` : "";
    const name = `map-${shortId}${suffix}.png`;
    embed.setImage(`attachment://${name}`);
    const file = new AttachmentBuilder(Buffer.from(result.data), { name });
    return { embed, file };
  } catch (err) {
    logMapErrorOnce(serverId, { message: "server map fetch failed" }, err);
    return { embed };
  }
}

function buildServerComponents(
  server: Record<string, unknown>,
  displayLabel: string | undefined,
  serverId: string,
  invokerId: string
) {
  const rows = buildServerJoinButtons([server], displayLabel ? [displayLabel] : undefined);
  const refreshButton = new ButtonBuilder()
    .setCustomId(encodeServerRefreshCustomId(serverId, invokerId))
    .setLabel("Refresh")
    .setStyle(ButtonStyle.Secondary);
  return appendControlsToRows(rows, [refreshButton]);
}

function buildServersControlButtons(
  page: number,
  totalPages: number,
  sort: ServersPageParams["sort"],
  invokerId: string
) {
  const buttons: ButtonBuilder[] = [];
  if (Number.isFinite(totalPages) && totalPages > 1) {
    buttons.push(
      new ButtonBuilder()
        .setCustomId(encodeServersCustomId({ action: "prev", page: Math.max(1, page - 1), sort, invokerId }))
        .setLabel("Prev")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page <= 1)
    );
    buttons.push(
      new ButtonBuilder()
        .setCustomId(encodeServersCustomId({ action: "next", page: Math.min(totalPages, page + 1), sort, invokerId }))
        .setLabel("Next")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(page >= totalPages)
    );
  }
  buttons.push(
    new ButtonBuilder()
      .setCustomId(encodeServersCustomId({ action: "refresh", page, sort, invokerId }))
      .setLabel("Refresh")
      .setStyle(ButtonStyle.Secondary)
  );
  return buttons;
}

function appendControlsToRows(
  rows: Array<ActionRowBuilder<ButtonBuilder>>,
  buttons: ButtonBuilder[]
) {
  if (buttons.length === 0) {
    return rows;
  }
  if (rows.length === 0) {
    return [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)];
  }
  const lastRow = rows[rows.length - 1];
  const available = 5 - lastRow.components.length;
  if (available >= buttons.length) {
    lastRow.addComponents(buttons);
    return rows;
  }
  const head = buttons.slice(0, available);
  if (head.length > 0) {
    lastRow.addComponents(head);
  }
  const remaining = buttons.slice(available);
  if (remaining.length > 0 && rows.length < 5) {
    rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(remaining));
  }
  return rows;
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
    const servers = await fetchServersForList();
    const labelMap = buildServerDisplayLabelMap(servers, "players");
    const actualId = pickString(data, ["id", "serverId"]) ?? serverId;
    const displayLabel = labelMap.get(actualId);
    const embed = buildServerCardEmbed(data, displayLabel);
    const components = buildServerComponents(data, displayLabel ?? undefined, actualId, interaction.user.id);
    const { embed: mappedEmbed, file } = await attachServerMapToEmbed(embed, actualId, displayLabel);
    await replyOrEdit(interaction, { embeds: [mappedEmbed], components, files: file ? [file] : [] });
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
    const data = await getWhoisData(robloxUserId);
    if (!data) {
      await replyOrEdit(interaction, {
        embeds: [buildNoticeEmbed("NetDash Player", "Player not found.")]
      });
      return;
    }

    const catalog = await getEntitlementsCatalog();
    const embed = buildWhoisOverviewEmbed(data.detail, data.cashRows, data.entitlements, catalog);
    const components = buildWhoisComponents(
      "overview",
      data.detail.userId,
      data.cashRows.length,
      data.entitlements.wraps.length,
      1,
      1
    );
    await replyOrEdit(interaction, { embeds: [embed], components });
  } catch (err) {
    console.error("players fetch failed", err);
    await replyOrEdit(interaction, {
      embeds: [buildNoticeEmbed("NetDash Player", "Could not load players right now. Try again soon.")]
    });
  }
}

function buildWhoisOverviewEmbed(
  detail: PlayerDetail,
  cashRows: PlayerCashLogRow[],
  entitlements: PlayerEntitlementsResponse,
  catalog: EntitlementCatalogItem[]
) {
  const embed = buildWhoisBaseEmbed(detail);

  const cashLines = buildCashLogLines(cashRows, OVERVIEW_CASH_ROWS);
  embed.addFields({
    name: "Recent Cash",
    value: cashLines.length > 0 ? cashLines.join("\n") : "No recent cash activity.",
    inline: false
  });

  const ownershipData = buildOwnershipData(entitlements, catalog);
  embed.addFields({
    name: "Ownership",
    value: ownershipData.summary,
    inline: false
  });
  embed.addFields({
    name: "Top Buses",
    value: ownershipData.busLines.length > 0 ? ownershipData.busLines.join("\n") : "No buses listed.",
    inline: false
  });
  embed.addFields({
    name: "Top Wraps",
    value: ownershipData.wrapLines.length > 0 ? ownershipData.wrapLines.join("\n") : "No wraps listed.",
    inline: false
  });

  return embed;
}

function buildCashPageEmbed(detail: PlayerDetail, cashRows: PlayerCashLogRow[], page: number) {
  const embed = buildWhoisBaseEmbed(detail);

  const totalPages = Math.max(1, Math.ceil(cashRows.length / CASH_PAGE_SIZE));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const start = (currentPage - 1) * CASH_PAGE_SIZE;
  const slice = cashRowsSorted(cashRows).slice(start, start + CASH_PAGE_SIZE);
  const lines = buildCashLogLines(slice, CASH_PAGE_SIZE);

  embed.addFields({
    name: `Cash Log (Page ${currentPage}/${totalPages})`,
    value: lines.length > 0 ? lines.join("\n") : "No cash log entries.",
    inline: false
  });

  return embed;
}

function buildOwnershipPageEmbed(detail: PlayerDetail, groups: OwnershipGroup[], page: number) {
  const embed = buildWhoisBaseEmbed(detail);

  const groupsPerPage = getOwnershipGroupsPerPage(groups.length);
  const totalPages = Math.max(1, Math.ceil(groups.length / groupsPerPage));
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const start = (currentPage - 1) * groupsPerPage;
  const slice = groups.slice(start, start + groupsPerPage);

  embed.addFields({
    name: `Ownership (Bus ${currentPage}/${totalPages})`,
    value: slice.length > 0 ? "See below." : "No ownership data.",
    inline: false
  });

  for (const group of slice) {
    const status = group.busStatus ? ` - ${group.busStatus}${formatOwnershipTime(group.busLastChangedAt)}` : "";
    const header = `${group.busDisplayName}${status}`;
    const wrapLines = group.wraps.map((wrap) => {
      const time = formatOwnershipTime(wrap.lastChangedAt);
      return `- ${wrap.name} - ${wrap.status}${time}`;
    });
    const lines = truncateLines([header, ...wrapLines], 1024, group.wraps.length > wrapLines.length);
    embed.addFields({
      name: "Bus Group",
      value: lines.join("\n"),
      inline: false
    });
  }

  return embed;
}

function buildWhoisBaseEmbed(detail: PlayerDetail) {
  const username = detail.username ?? `User ${detail.userId}`;
  const profileUrl = `${env.FRONTEND_BASE_URL.replace(/\/$/, "")}/players/${encodeURIComponent(detail.userId)}`;
  const status = formatPlayerStatus(detail.online, detail.serverId);
  const lastSeen = formatRelativeTime(detail.lastSeen) ?? "-";
  const totalPlayTime = detail.totalPlayTimeSeconds !== undefined
    ? formatPlayTime(detail.totalPlayTimeSeconds)
    : "-";
  const lastCash = detail.lastCash !== undefined ? formatCurrency(detail.lastCash) : "-";
  const groupRank = Number.isFinite(detail.groupRank) ? String(detail.groupRank) : "-";

  return new EmbedBuilder()
    .setTitle(username)
    .setDescription(`[Open in NetDash](${profileUrl})`)
    .addFields(
      { name: "Status", value: status, inline: true },
      { name: "Last seen", value: lastSeen, inline: true },
      { name: "Total play time", value: totalPlayTime, inline: true },
      { name: "Last cash", value: lastCash, inline: true },
      { name: "Group rank", value: groupRank, inline: true }
    );
}

function buildCashLogLines(rows: PlayerCashLogRow[], max: number) {
  const sorted = cashRowsSorted(rows).slice(0, max);
  const lines = sorted.map((entry, index) => {
    const cash = formatCurrency(entry.cash ?? 0);
    const next = sorted[index + 1];
    const delta = next ? (entry.cash ?? 0) - (next.cash ?? 0) : undefined;
    const deltaText = delta !== undefined
      ? ` (${delta >= 0 ? "+" : ""}${formatDelta(delta)})`
      : "";
    const source = entry.source ? ` - ${entry.source}` : "";
    const time = entry.ts ? ` - ${formatRelativeTime(entry.ts)}` : "";
    return `${cash}${deltaText}${source}${time}`;
  });

  return truncateLines(lines, 1024);
}

function buildOwnershipData(entitlements: PlayerEntitlementsResponse, catalog: EntitlementCatalogItem[]) {
  const catalogMap = new Map(catalog.map((item) => [item.entitlementId, item]));
  const busModelMap = buildBusModelMap(catalog);

  const buses = entitlements.buses
    .map((entry) => mapOwnershipEntry(entry, catalogMap))
    .filter((entry): entry is OwnershipEntry => Boolean(entry));
  const wraps = entitlements.wraps
    .map((entry) => mapOwnershipEntry(entry, catalogMap, true))
    .filter((entry): entry is OwnershipEntry => Boolean(entry));

  const counts = countOwnership(entitlements);
  const summary = `Buses: Owned ${counts.busesOwned}, Access ${counts.busesAccess}\nWraps: Owned ${counts.wrapsOwned}, Access ${counts.wrapsAccess}`;
  const busLines = formatOwnershipLines(buses, 5);
  const wrapLines = formatOwnershipLines(wraps, 8);

  return { summary, busLines, wrapLines, catalogMap, busModelMap, buses, wraps };
}

function buildOwnershipGroups(entitlements: PlayerEntitlementsResponse, catalog: EntitlementCatalogItem[]) {
  const catalogMap = new Map(catalog.map((item) => [item.entitlementId, item]));
  const groups = new Map<string, OwnershipGroup>();
  let unknownWraps = 0;

  for (const entry of entitlements.buses) {
    const status = resolveOwnershipStatus(entry);
    if (!status) {
      continue;
    }
    const busModelId = parseBusKey(entry.key) ?? entry.key;
    const busDisplayName = getBusDisplayName(busModelId, catalogMap);
    const group = groups.get(busModelId) ?? {
      busModelId,
      busDisplayName,
      wraps: []
    };
    group.busStatus = status;
    group.busLastChangedAt = entry.lastChangedAt;
    groups.set(busModelId, group);
  }

  for (const entry of entitlements.wraps) {
    const status = resolveOwnershipStatus(entry);
    if (!status) {
      continue;
    }
    const parsed = parseWrapKey(entry.key);
    const busModelId = parsed?.busModelId ?? "Unknown";
    const wrapName = getWrapDisplayName(entry.key, parsed?.wrapIdOrName, catalogMap);
    if (!parsed) {
      unknownWraps += 1;
    }
    const group = groups.get(busModelId) ?? {
      busModelId,
      busDisplayName: busModelId === "Unknown" ? "Unknown Bus" : getBusDisplayName(busModelId, catalogMap),
      wraps: []
    };
    group.wraps.push({
      key: entry.key,
      name: wrapName,
      status,
      lastChangedAt: entry.lastChangedAt,
      busModelId
    });
    groups.set(busModelId, group);
  }

  for (const group of groups.values()) {
    group.wraps.sort((a, b) => {
      const statusOrder = ownershipStatusRank(a.status) - ownershipStatusRank(b.status);
      if (statusOrder !== 0) {
        return statusOrder;
      }
      return a.name.localeCompare(b.name);
    });
  }

  const list = Array.from(groups.values());
  list.sort((a, b) => {
    const aHasBus = a.busStatus ? 1 : 0;
    const bHasBus = b.busStatus ? 1 : 0;
    if (aHasBus !== bHasBus) {
      return bHasBus - aHasBus;
    }
    return a.busDisplayName.localeCompare(b.busDisplayName);
  });

  console.log(`[whois] ownership groups=${list.length} wraps=${entitlements.wraps.length} buses=${entitlements.buses.length} unknownWraps=${unknownWraps}`);
  return list;
}

function mapOwnershipEntry(
  entry: PlayerEntitlementEntry,
  catalogMap: Map<string, EntitlementCatalogItem>,
  isWrap = false
): OwnershipEntry | null {
  const status = resolveOwnershipStatus(entry);
  if (!status) {
    return null;
  }
  const item = catalogMap.get(entry.key);
  const name = isWrap
    ? item?.name ?? item?.model ?? cleanWrapName(entry.key)
    : item?.model ?? item?.name ?? cleanBusName(entry.key);

  return {
    key: entry.key,
    name,
    status,
    lastChangedAt: entry.lastChangedAt
  };
}

function resolveOwnershipStatus(entry: PlayerEntitlementEntry) {
  if (entry.owned === true || entry.owned === 1) {
    return "Owned" as const;
  }
  if (entry.access === true || entry.access === 1) {
    return "Access" as const;
  }
  return null;
}

function parseBusKey(key: string) {
  const trimmed = key.trim();
  if (!trimmed.startsWith("bus:")) {
    return null;
  }
  const parts = trimmed.split(":");
  if (parts.length < 2) {
    return null;
  }
  const busModelId = parts[1]?.trim();
  return busModelId ? busModelId : null;
}

function parseWrapKey(key: string) {
  const trimmed = key.trim();
  if (!trimmed.startsWith("wrap:")) {
    return null;
  }
  const parts = trimmed.split(":");
  if (parts.length < 3) {
    return null;
  }
  const busModelId = parts[1]?.trim();
  const wrapIdOrName = parts.slice(2).join(":").trim();
  if (!busModelId || !wrapIdOrName) {
    return null;
  }
  return { busModelId, wrapIdOrName };
}

function cleanBusName(key: string) {
  return parseBusKey(key) ?? key;
}

function cleanWrapName(key: string) {
  const parsed = parseWrapKey(key);
  if (parsed) {
    return parsed.wrapIdOrName;
  }
  return key;
}

function getBusDisplayName(busModelId: string, catalogMap: Map<string, EntitlementCatalogItem>) {
  const entry = catalogMap.get(`bus:${busModelId}`);
  return entry?.model ?? entry?.name ?? busModelId;
}

function getWrapDisplayName(
  key: string,
  wrapIdOrName: string | undefined,
  catalogMap: Map<string, EntitlementCatalogItem>
) {
  const entry = catalogMap.get(key);
  if (entry?.name || entry?.model) {
    return entry.name ?? entry.model ?? key;
  }
  if (wrapIdOrName && wrapIdOrName.length > 0) {
    return wrapIdOrName;
  }
  return key;
}

function ownershipStatusRank(status: OwnershipEntry["status"]) {
  return status === "Owned" ? 0 : 1;
}

function countOwnership(entitlements: PlayerEntitlementsResponse) {
  let busesOwned = 0;
  let busesAccess = 0;
  let wrapsOwned = 0;
  let wrapsAccess = 0;

  for (const entry of entitlements.buses) {
    if (entry.owned === true || entry.owned === 1) {
      busesOwned += 1;
    } else if (entry.access === true || entry.access === 1) {
      busesAccess += 1;
    }
  }

  for (const entry of entitlements.wraps) {
    if (entry.owned === true || entry.owned === 1) {
      wrapsOwned += 1;
    } else if (entry.access === true || entry.access === 1) {
      wrapsAccess += 1;
    }
  }

  return { busesOwned, busesAccess, wrapsOwned, wrapsAccess };
}

function buildBusModelMap(catalog: EntitlementCatalogItem[]) {
  const map = new Map<string, string>();
  for (const item of catalog) {
    if (item.model) {
      const label = item.model ?? item.name ?? item.entitlementId;
      map.set(item.model, label);
    }
  }
  return map;
}

function formatOwnershipLines(entries: OwnershipEntry[], max: number) {
  const sorted = entries.slice().sort((a, b) => (toUnixSeconds(b.lastChangedAt) ?? 0) - (toUnixSeconds(a.lastChangedAt) ?? 0));
  const lines = sorted.slice(0, max).map((entry) => {
    const time = formatOwnershipTime(entry.lastChangedAt);
    return `${entry.name} - ${entry.status}${time}`;
  });

  return truncateLines(lines, 1024, entries.length > max);
}

function formatOwnershipTime(value?: string | number) {
  const time = formatRelativeTime(value);
  return time ? ` (last changed ${time})` : "";
}

function getOwnershipGroupsPerPage(count: number) {
  if (count <= 2) {
    return 2;
  }
  return 1;
}

function buildWhoisComponents(
  section: WhoisSection,
  userId: string,
  cashRows: number,
  ownershipGroupsCount: number,
  cashPage: number,
  ownershipPage: number
) {
  const rows: Array<ActionRowBuilder<ButtonBuilder>> = [];

  const toggleRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(encodeWhoisCustomId("cash", userId, cashPage))
      .setLabel("Cash ▶")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(section === "cash"),
    new ButtonBuilder()
      .setCustomId(encodeWhoisCustomId("ownership", userId, ownershipPage))
      .setLabel("Ownership ▶")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(section === "ownership")
  );
  rows.push(toggleRow);

  if (section === "cash") {
    const totalPages = Math.max(1, Math.ceil(cashRows / CASH_PAGE_SIZE));
    if (totalPages > 1) {
      const row = new ActionRowBuilder<ButtonBuilder>();
      if (cashPage > 1) {
        row.addComponents(
          new ButtonBuilder()
            .setCustomId(encodeWhoisCustomId("cash", userId, cashPage - 1))
            .setLabel("Prev")
            .setStyle(ButtonStyle.Secondary)
        );
      }
      if (cashPage < totalPages) {
        row.addComponents(
          new ButtonBuilder()
            .setCustomId(encodeWhoisCustomId("cash", userId, cashPage + 1))
            .setLabel("Next")
            .setStyle(ButtonStyle.Secondary)
        );
      }
      if (row.components.length > 0) {
        rows.push(row);
      }
    }
  }

  if (section === "ownership") {
    const groupsPerPage = getOwnershipGroupsPerPage(ownershipGroupsCount);
    const totalPages = Math.max(1, Math.ceil(ownershipGroupsCount / groupsPerPage));
    if (totalPages > 1) {
      const row = new ActionRowBuilder<ButtonBuilder>();
      if (ownershipPage > 1) {
        row.addComponents(
          new ButtonBuilder()
            .setCustomId(encodeWhoisCustomId("ownership", userId, ownershipPage - 1))
            .setLabel("Prev")
            .setStyle(ButtonStyle.Secondary)
        );
      }
      if (ownershipPage < totalPages) {
        row.addComponents(
          new ButtonBuilder()
            .setCustomId(encodeWhoisCustomId("ownership", userId, ownershipPage + 1))
            .setLabel("Next")
            .setStyle(ButtonStyle.Secondary)
        );
      }
      if (row.components.length > 0) {
        rows.push(row);
      }
    }
  }

  return rows;
}

function encodeWhoisCustomId(section: WhoisSection, userId: string, page: number) {
  return `whois:${section}:${userId}:${page}`;
}

function decodeWhoisCustomId(customId: string) {
  if (!customId.startsWith("whois:")) {
    return null;
  }
  const parts = customId.split(":");
  if (parts.length !== 4) {
    return null;
  }
  const section = parts[1] as WhoisSection;
  if (section !== "cash" && section !== "ownership" && section !== "overview") {
    return null;
  }
  const userId = parts[2];
  const page = Number(parts[3]);
  if (!Number.isFinite(page) || page < 1) {
    return null;
  }
  return { section, userId, page };
}

function cashRowsSorted(rows: PlayerCashLogRow[]) {
  return [...rows].sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0));
}

function formatDelta(value: number) {
  const abs = Math.abs(value);
  return new Intl.NumberFormat("en-US").format(abs);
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

async function getWhoisData(robloxUserId: string) {
  const now = Date.now();
  const cached = whoisDataCache.get(robloxUserId);
  if (cached && now - cached.at < WHOIS_CACHE_TTL_MS) {
    return cached;
  }

  const [detail, cashLog, entitlements] = await Promise.all([
    getPlayerDetail(robloxUserId),
    getPlayerCashLog(robloxUserId, 200),
    getPlayerEntitlements(robloxUserId)
  ]);

  if (!detail) {
    return null;
  }

  console.log(`[whois] id=${robloxUserId} cashRows=${cashLog.rows.length} buses=${entitlements.buses.length} wraps=${entitlements.wraps.length}`);

  const entry: WhoisDataCacheEntry = {
    at: now,
    detail,
    cashRows: cashLog.rows,
    entitlements
  };
  whoisDataCache.set(robloxUserId, entry);
  return entry;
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

function toUnixSeconds(value: string | number | undefined) {
  if (value === undefined) {
    return null;
  }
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
  interaction: ChatInputCommandInteraction | ButtonInteraction,
  level: PermissionLevel = "basic"
) {
  try {
    const result = await checkPermissions(interaction.user.id, level);
    if (!result.allowed) {
      const message = permissionMessage(result.reason);
      if (interaction.isRepliable() && (interaction.deferred || interaction.replied)) {
        if (interaction.isButton()) {
          await safeFollowUp(interaction, message);
        } else {
          await interaction.followUp({
            embeds: [buildNoticeEmbed("Access denied", message)],
            ephemeral: true
          });
        }
      } else {
        await interaction.reply({
          embeds: [buildNoticeEmbed("Access denied", message)]
        });
      }
      return false;
    }
  } catch (err) {
    console.error("permissions check failed", err);
    const message = permissionMessage("backend_error");
    if (interaction.isRepliable() && (interaction.deferred || interaction.replied)) {
      if (interaction.isButton()) {
        await safeFollowUp(interaction, message);
      } else {
        await interaction.followUp({
          embeds: [buildNoticeEmbed("Permissions", message)],
          ephemeral: true
        });
      }
    } else {
      await interaction.reply({
        embeds: [buildNoticeEmbed("Permissions", message)]
      });
    }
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

function logMapErrorOnce(serverId: string, error: MapFetchError, err?: unknown) {
  if (mapErrorLogged.has(serverId)) {
    return;
  }
  mapErrorLogged.add(serverId);
  const urlText = error.url ? ` url=${error.url}` : "";
  const statusText = error.status ? ` status=${error.status}` : "";
  const snippet = error.bodySnippet ? ` body="${error.bodySnippet}"` : "";
  const message = `${error.message}: ${serverId}${urlText}${statusText}${snippet}`;
  if (err) {
    console.warn(message, err);
    return;
  }
  console.warn(message);
}

async function canRefreshServers(interaction: ButtonInteraction, invokerId: string) {
  const now = Date.now();
  const last = refreshCooldowns.get(interaction.user.id);
  if (last && now - last < REFRESH_COOLDOWN_MS) {
    return { allowed: false, message: "Please wait a moment before refreshing again." };
  }

  if (interaction.user.id === invokerId) {
    refreshCooldowns.set(interaction.user.id, now);
    return { allowed: true };
  }

  if (interaction.memberPermissions?.has(PermissionsBitField.Flags.Administrator)) {
    refreshCooldowns.set(interaction.user.id, now);
    return { allowed: true };
  }

  const roleIds = getSuperDonatorRoleIds();
  if (roleIds.length === 0) {
    return { allowed: false, message: "You don't have access to refresh." };
  }

  const member = await getFullGuildMember(interaction);
  if (!member) {
    return { allowed: false, message: "Couldn't verify roles; try again." };
  }

  const hasRole = hasSuperDonatorPlus(member, roleIds);
  if (hasRole) {
    refreshCooldowns.set(interaction.user.id, now);
    return { allowed: true };
  }

  return { allowed: false, message: "You don't have access to refresh." };
}

function getSuperDonatorRoleIds() {
  const combined = [env.SUPER_DONATOR_ROLE_IDS, env.SUPER_DONATOR_ROLE_ID]
    .filter((value): value is string => Boolean(value));
  if (combined.length === 0) {
    return [];
  }
  return combined
    .join(",")
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}

async function getFullGuildMember(interaction: ButtonInteraction): Promise<GuildMember | null> {
  if (!interaction.guild) {
    return null;
  }
  try {
    return await interaction.guild.members.fetch(interaction.user.id);
  } catch (err) {
    console.warn("refresh role lookup failed", err);
    return null;
  }
}

function hasSuperDonatorPlus(member: GuildMember, roleIds: string[]) {
  return roleIds.some((roleId) => member.roles.cache.has(roleId));
}

async function safeDeferUpdate(interaction: ButtonInteraction) {
  try {
    await interaction.deferUpdate();
    return true;
  } catch (err) {
    if (isIgnorableInteractionError(err)) {
      return false;
    }
    throw err;
  }
}

async function safeEditReply(interaction: ButtonInteraction, payload: InteractionEditReplyOptions) {
  try {
    await interaction.editReply(payload);
  } catch (err) {
    if (isIgnorableInteractionError(err)) {
      return;
    }
    throw err;
  }
}

async function safeFollowUp(interaction: ButtonInteraction, message: string) {
  try {
    await interaction.followUp({
      content: message,
      ephemeral: true
    });
  } catch (err) {
    if (isIgnorableInteractionError(err)) {
      return;
    }
    throw err;
  }
}

function isIgnorableInteractionError(err: unknown) {
  if (!err || typeof err !== "object") {
    return false;
  }
  const code = (err as { code?: number }).code;
  const status = (err as { status?: number }).status;
  return code === 10062 || code === 40060 || status === 404;
}

