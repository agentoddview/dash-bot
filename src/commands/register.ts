import { REST, Routes } from "discord.js";
import { fileURLToPath } from "url";
import { env } from "../env.js";
import {
  dashCommandDefinition,
  healthCommandDefinition,
  playerCommandDefinition,
  serverCommandDefinition,
  serversCommandDefinition,
  summaryCommandDefinition
} from "./dash.js";

export async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(env.DISCORD_TOKEN);
  const commands = [
    dashCommandDefinition().toJSON(),
    summaryCommandDefinition().toJSON(),
    serversCommandDefinition().toJSON(),
    serverCommandDefinition().toJSON(),
    playerCommandDefinition().toJSON(),
    healthCommandDefinition().toJSON()
  ];

  if (env.COMMAND_SCOPE === "guild") {
    if (!env.DISCORD_GUILD_ID) {
      throw new Error("DISCORD_GUILD_ID is required for guild scope");
    }
    await rest.put(Routes.applicationGuildCommands(env.DISCORD_CLIENT_ID, env.DISCORD_GUILD_ID), {
      body: commands
    });
    return;
  }

  await rest.put(Routes.applicationCommands(env.DISCORD_CLIENT_ID), { body: commands });
}

const isDirectRun = process.argv[1] === fileURLToPath(import.meta.url);
if (isDirectRun) {
  registerCommands().then(
    () => {
      console.log(`Commands registered (${env.COMMAND_SCOPE})`);
    },
    (err) => {
      console.error(err);
      process.exit(1);
    }
  );
}
