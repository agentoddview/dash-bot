import {
  AutocompleteInteraction,
  ButtonInteraction,
  ChatInputCommandInteraction,
  SlashCommandBuilder
} from "discord.js";
import {
  getPlayers,
  getServerRawById,
  getServersRaw,
  getSummary,
  PlayerInfo,
  searchPlayers
} from "../api.js";
import { checkPermissions } from "../permissions.js";
import {
  buildHealthEmbed,
  buildNoticeEmbed,
  buildServerCardEmbed,
  buildServersEmbed,
  buildStatusEmbed,
  buildWhoEmbed
} from "../ui/embeds.js";
import {
  buildServerJoinButtons,
  buildServersButtons,
  decodeServersCustomId,
  ServersPageParams
} from "../ui/components.js";

export function dashCommandDefinition() {
  return new SlashCommandBuilder()
    .setName("dash")
    .setDescription("Super Donator+ NetDash commands")
    .addSubcommand((sub) =>
      sub.setName("status").setDescription("Show NetDash summary")
    )
    .addSubcommand((sub) =>
      sub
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
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("server")
        .setDescription("Get a single server")
        .addStringOption((opt) =>
          opt.setName("serverid").setDescription("Server id").setRequired(true)
        )
    )
    .addSubcommand((sub) =>
      sub
        .setName("who")
        .setDescription("Find a player by Roblox userId or name")
        .addStringOption((opt) =>
          opt.setName("query").setDescription("Roblox userId or name").setRequired(true)
        )
    );
}

export function summaryCommandDefinition() {
  return new SlashCommandBuilder()
    .setName("summary")
    .setDescription("Show NetDash summary");
}

export function serversCommandDefinition() {
  return new SlashCommandBuilder()
    .setName("servers")
    .setDescription("List active servers");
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

export function playerCommandDefinition() {
  return new SlashCommandBuilder()
    .setName("player")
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

export async function handleDashCommand(interaction: ChatInputCommandInteraction) {
  const allowed = await ensurePermissions(interaction);
  if (!allowed) {
    return;
  }

  const subcommand = interaction.options.getSubcommand();
  if (subcommand === "status") {
    await handleStatus(interaction);
    return;
  }
  if (subcommand === "servers") {
    const page = interaction.options.getInteger("page") ?? 1;
    const sort = (interaction.options.getString("sort") ?? "players") as ServersPageParams["sort"];
    await handleServers(interaction, page, sort);
    return;
  }
  if (subcommand === "server") {
    const serverId = interaction.options.getString("serverid", true);
    await handleServerById(interaction, serverId);
    return;
  }
  if (subcommand === "who") {
    await handleWho(interaction);
  }
}

export async function handleSummaryCommand(interaction: ChatInputCommandInteraction) {
  const allowed = await ensurePermissions(interaction);
  if (!allowed) {
    return;
  }
  await handleStatus(interaction);
}

export async function handleServersCommand(interaction: ChatInputCommandInteraction) {
  const allowed = await ensurePermissions(interaction);
  if (!allowed) {
    return;
  }
  await handleServers(interaction, 1, "players");
}

export async function handleServerCommand(interaction: ChatInputCommandInteraction) {
  const allowed = await ensurePermissions(interaction);
  if (!allowed) {
    return;
  }
  const serverId = interaction.options.getString("server")?.trim();
  if (!serverId) {
    await handleServers(interaction, 1, "players");
    return;
  }
  await handleServerById(interaction, serverId);
}

export async function handlePlayerCommand(interaction: ChatInputCommandInteraction) {
  const allowed = await ensurePermissions(interaction);
  if (!allowed) {
    return;
  }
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
    const joinButtons = buildServerJoinButtons(result.servers);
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
    const choices = servers.slice(0, 25).map((server) => {
      const serverId = pickString(server, ["id", "serverId"]) ?? "unknown";
      const shortId = serverId.slice(0, 8);
      const count = pickNumber(server, ["playerCount", "count", "players"]) ?? getPlayersLength(server.players);
      return {
        name: `${shortId} — ${count} players`,
        value: serverId
      };
    });
    await interaction.respond(choices);
  } catch (err) {
    console.error("server autocomplete failed", err);
    await interaction.respond([]);
  }
}

export async function handlePlayerAutocomplete(interaction: AutocompleteInteraction) {
  const focused = interaction.options.getFocused(true);
  if (focused.name !== "query") {
    await interaction.respond([]);
    return;
  }

  try {
    const results = await searchPlayers(focused.value);
    const choices = results
      .filter((player) => player.username)
      .slice(0, 25)
      .map((player) => ({
        name: player.username ?? "Unknown",
        value: String(player.userId ?? player.username ?? "")
      }))
      .filter((choice) => choice.value.length > 0);
    await interaction.respond(choices);
  } catch (err) {
    console.error("player autocomplete failed", err);
    await interaction.respond([]);
  }
}

async function handleStatus(interaction: ChatInputCommandInteraction) {
  try {
    const summary = await getSummary();
    const embed = buildStatusEmbed(summary);
    await interaction.reply({ embeds: [embed] });
  } catch (err) {
    console.error("summary fetch failed", err);
    await interaction.reply({
      embeds: [buildNoticeEmbed("NetDash Summary", "Could not load summary right now. Try again soon.")]
    });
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
      await interaction.reply({
        embeds: [buildNoticeEmbed("NetDash Servers", "No servers online.")]
      });
      return;
    }
    const joinButtons = buildServerJoinButtons(result.servers);
    const paging = buildServersButtons(result.page, result.totalPages, sort);
    await interaction.reply({ embeds: result.embeds, components: [...joinButtons, ...paging] });
  } catch (err) {
    console.error("servers fetch failed", err);
    await interaction.reply({
      embeds: [buildNoticeEmbed("NetDash Servers", "Could not load servers right now. Try again soon.")]
    });
  }
}

async function handleServerById(interaction: ChatInputCommandInteraction, serverId: string) {
  try {
    const data = await getServerRawById(serverId);
    if (!data) {
      await interaction.reply({
        embeds: [buildNoticeEmbed("NetDash Server", "Server not found.")]
      });
      return;
    }
    const embed = buildServerCardEmbed(data);
    const joinButtons = buildServerJoinButtons([data]);
    await interaction.reply({ embeds: [embed], components: joinButtons });
  } catch (err) {
    console.error("server fetch failed", err);
    await interaction.reply({
      embeds: [buildNoticeEmbed("NetDash Server", "Could not load that server right now. Try again soon.")]
    });
  }
}

async function handleWho(interaction: ChatInputCommandInteraction) {
  const query = interaction.options.getString("query", true).trim();
  const isNumeric = /^[0-9]+$/.test(query);

  try {
    const players = await getPlayers();
    const matches = findPlayers(players, query, isNumeric);
    if (!matches.ok) {
      await interaction.reply({
        embeds: [buildNoticeEmbed("NetDash Player", matches.message)]
      });
      return;
    }
    if (matches.players.length === 0) {
      await interaction.reply({
        embeds: [buildNoticeEmbed("NetDash Player", "No matching players found.")]
      });
      return;
    }
    const embed = buildWhoEmbed(matches.players, query);
    await interaction.reply({ embeds: [embed] });
  } catch (err) {
    console.error("players fetch failed", err);
    await interaction.reply({
      embeds: [buildNoticeEmbed("NetDash Player", "Could not load players right now. Try again soon.")]
    });
  }
}

function findPlayers(players: PlayerInfo[], query: string, isNumeric: boolean) {
  if (isNumeric) {
    const userId = Number(query);
    const matches = players.filter((player) => Number(player.userId) === userId);
    return { ok: true as const, players: matches };
  }

  if (players.length > 2000) {
    return {
      ok: false as const,
      message: "Too many players to search by name right now. Use Roblox userId."
    };
  }

  const q = query.toLowerCase();
  const matches = players.filter((player) => {
    const username = player.username?.toLowerCase() ?? "";
    const displayName = player.displayName?.toLowerCase() ?? "";
    return username.includes(q) || displayName.includes(q);
  });
  return { ok: true as const, players: matches };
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
