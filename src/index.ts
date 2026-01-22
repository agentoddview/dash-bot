import { Client, Events, GatewayIntentBits, Interaction } from "discord.js";
import { env } from "./env.js";
import {
  handleHealthCommand,
  handleServersButton,
  handleServersCommand,
  handleServerAutocomplete,
  handleServerCommand,
  handleWhoisAutocomplete,
  handleWhoisButton,
  handleWhoisCommand
} from "./commands/dash.js";
import { registerCommands } from "./commands/register.js";
import { buildNoticeEmbed } from "./ui/embeds.js";

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, (ready) => {
  console.log(`Logged in as ${ready.user.tag}`);
});

process.on("unhandledRejection", (err) => {
  console.error("unhandledRejection", err);
});

process.on("uncaughtException", (err) => {
  console.error("uncaughtException", err);
});

client.on("error", (err) => {
  console.error("client error", err);
});

client.on(Events.InteractionCreate, async (interaction: Interaction) => {
  try {
    if (interaction.isChatInputCommand()) {
      switch (interaction.commandName) {
        case "servers":
          await handleServersCommand(interaction);
          break;
        case "server":
          await handleServerCommand(interaction);
          break;
        case "whois":
          await handleWhoisCommand(interaction);
          break;
        case "health":
          await handleHealthCommand(interaction);
          break;
        default:
          break;
      }
      return;
    }
    if (interaction.isAutocomplete()) {
      switch (interaction.commandName) {
        case "server":
          await handleServerAutocomplete(interaction);
          break;
        case "whois":
          await handleWhoisAutocomplete(interaction);
          break;
        default:
          await interaction.respond([]);
          break;
      }
      return;
    }
    if (interaction.isButton()) {
      if (interaction.customId.startsWith("whois:")) {
        await handleWhoisButton(interaction);
        return;
      }
      await handleServersButton(interaction);
    }
  } catch (err) {
    if (isIgnorableInteractionError(err)) {
      return;
    }
    console.error("interaction error", err);
    if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
      await interaction.reply({
        embeds: [buildNoticeEmbed("NetDashBot", "Something went wrong. Try again soon.")]
      });
    } else if (interaction.isRepliable() && interaction.deferred) {
      await interaction.editReply({
        embeds: [buildNoticeEmbed("NetDashBot", "Something went wrong. Try again soon.")]
      });
    } else if (interaction.isRepliable()) {
      await interaction.followUp({
        embeds: [buildNoticeEmbed("NetDashBot", "Something went wrong. Try again soon.")]
      });
    }
  }
});

void registerCommandsIfReady();

client.login(env.DISCORD_TOKEN).catch((err) => {
  console.error("login failed", err);
  process.exit(1);
});

async function registerCommandsIfReady() {
  const scope = env.COMMAND_SCOPE;
  if (scope === "guild" && !env.DISCORD_GUILD_ID) {
    console.log("Command registration skipped (guild scope requires DISCORD_GUILD_ID).");
    return;
  }

  try {
    await registerCommands();
    console.log(`Command registration ran (${scope}).`);
  } catch (err) {
    console.error("Command registration failed", err);
  }
}

function isIgnorableInteractionError(err: unknown) {
  if (!err || typeof err !== "object") {
    return false;
  }
  const code = (err as { code?: number }).code;
  return code === 10062 || code === 40060;
}
