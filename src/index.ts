import { Client, Events, GatewayIntentBits, Interaction } from "discord.js";
import { env } from "./env.js";
import {
  handleDashCommand,
  handleHealthCommand,
  handlePlayerCommand,
  handlePlayerAutocomplete,
  handleServersButton,
  handleServersCommand,
  handleServerAutocomplete,
  handleServerCommand,
  handleSummaryCommand
} from "./commands/dash.js";
import { registerCommands } from "./commands/register.js";
import { buildNoticeEmbed } from "./ui/embeds.js";

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, (ready) => {
  console.log(`Logged in as ${ready.user.tag}`);
});

client.on(Events.InteractionCreate, async (interaction: Interaction) => {
  try {
    if (interaction.isChatInputCommand()) {
      switch (interaction.commandName) {
        case "dash":
          await handleDashCommand(interaction);
          break;
        case "summary":
          await handleSummaryCommand(interaction);
          break;
        case "servers":
          await handleServersCommand(interaction);
          break;
        case "server":
          await handleServerCommand(interaction);
          break;
        case "player":
          await handlePlayerCommand(interaction);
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
        case "player":
          await handlePlayerAutocomplete(interaction);
          break;
        default:
          await interaction.respond([]);
          break;
      }
      return;
    }
    if (interaction.isButton()) {
      await handleServersButton(interaction);
    }
  } catch (err) {
    console.error("interaction error", err);
    if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
      await interaction.reply({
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
