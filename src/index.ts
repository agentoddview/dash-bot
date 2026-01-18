import { Client, Events, GatewayIntentBits, Interaction } from "discord.js";
import { env } from "./env.js";
import { handleDashCommand, handleServersButton } from "./commands/dash.js";

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, (ready) => {
  console.log(`Logged in as ${ready.user.tag}`);
});

client.on(Events.InteractionCreate, async (interaction: Interaction) => {
  try {
    if (interaction.isChatInputCommand()) {
      if (interaction.commandName === "dash") {
        await handleDashCommand(interaction);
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
        content: "Something went wrong. Try again soon.",
        ephemeral: true
      });
    }
  }
});

client.login(env.DISCORD_TOKEN).catch((err) => {
  console.error("login failed", err);
  process.exit(1);
});
