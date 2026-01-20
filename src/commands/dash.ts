import { ButtonInteraction, ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import { getPlayers, getServerById, getServersRaw, getSummary, PlayerInfo } from "../api.js";
import { checkPermissions } from "../permissions.js";
import {
  buildHealthEmbed,
  buildNoticeEmbed,
  buildServersEmbed,
  buildServerEmbed,
  buildStatusEmbed,
  buildWhoEmbed
} from "../ui/embeds.js";
import {
  buildServerLinkButton,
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

export function playerCommandDefinition() {
  return new SlashCommandBuilder()
    .setName("player")
    .setDescription("Find a player by Roblox userId or name")
    .addStringOption((opt) =>
      opt.setName("query").setDescription("Roblox userId or name").setRequired(true)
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
    await handleServers(interaction);
    return;
  }
  if (subcommand === "server") {
    await handleServer(interaction);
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
  await handleServers(interaction);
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
  await interaction.reply({ embeds: [buildHealthEmbed()], ephemeral: true });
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
    const embed = buildServersEmbed(data, params.page, params.sort);
    const buttons = buildServersButtons(embed.page, embed.totalPages, params.sort);
    await interaction.update({ embeds: [embed.embed], components: buttons });
  } catch (err) {
    console.error("servers fetch failed", err);
    await interaction.reply({
      embeds: [buildNoticeEmbed("NetDash Servers", "Could not load servers right now. Try again soon.")],
      ephemeral: true
    });
  }
}

async function handleStatus(interaction: ChatInputCommandInteraction) {
  try {
    const summary = await getSummary();
    const embed = buildStatusEmbed(summary);
    await interaction.reply({ embeds: [embed], ephemeral: true });
  } catch (err) {
    console.error("summary fetch failed", err);
    await interaction.reply({
      embeds: [buildNoticeEmbed("NetDash Summary", "Could not load summary right now. Try again soon.")],
      ephemeral: true
    });
  }
}

async function handleServers(interaction: ChatInputCommandInteraction) {
  const page = interaction.options.getInteger("page") ?? 1;
  const sort = (interaction.options.getString("sort") ?? "players") as ServersPageParams["sort"];

  try {
    const data = await fetchServersForList();
    const embed = buildServersEmbed(data, page, sort);
    const buttons = buildServersButtons(embed.page, embed.totalPages, sort);
    await interaction.reply({ embeds: [embed.embed], components: buttons, ephemeral: true });
  } catch (err) {
    console.error("servers fetch failed", err);
    await interaction.reply({
      embeds: [buildNoticeEmbed("NetDash Servers", "Could not load servers right now. Try again soon.")],
      ephemeral: true
    });
  }
}

async function handleServer(interaction: ChatInputCommandInteraction) {
  const serverId = interaction.options.getString("serverid", true);

  try {
    const data = await getServerById(serverId);
    if (!data) {
      await interaction.reply({
        embeds: [buildNoticeEmbed("NetDash Server", "Server not found.")],
        ephemeral: true
      });
      return;
    }
    const embed = buildServerEmbed(data, serverId);
    await interaction.reply({ embeds: [embed], components: buildServerLinkButton(serverId), ephemeral: true });
  } catch (err) {
    console.error("server fetch failed", err);
    await interaction.reply({
      embeds: [buildNoticeEmbed("NetDash Server", "Could not load that server right now. Try again soon.")],
      ephemeral: true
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
        embeds: [buildNoticeEmbed("NetDash Player", matches.message)],
        ephemeral: true
      });
      return;
    }
    if (matches.players.length === 0) {
      await interaction.reply({
        embeds: [buildNoticeEmbed("NetDash Player", "No matching players found.")],
        ephemeral: true
      });
      return;
    }
    const embed = buildWhoEmbed(matches.players, query);
    await interaction.reply({ embeds: [embed], ephemeral: true });
  } catch (err) {
    console.error("players fetch failed", err);
    await interaction.reply({
      embeds: [buildNoticeEmbed("NetDash Player", "Could not load players right now. Try again soon.")],
      ephemeral: true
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

async function ensurePermissions(
  interaction: ChatInputCommandInteraction | ButtonInteraction
) {
  try {
    const allowed = await checkPermissions(interaction.user.id);
    if (!allowed) {
      await interaction.reply({
        embeds: [buildNoticeEmbed("Access denied", "Super Donator+ only.")],
        ephemeral: true
      });
      return false;
    }
  } catch (err) {
    console.error("permissions check failed", err);
    await interaction.reply({
      embeds: [buildNoticeEmbed("Permissions", "Permissions check failed. Try again in a minute.")],
      ephemeral: true
    });
    return false;
  }
  return true;
}
