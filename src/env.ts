import { z } from "zod";

const envSchema = z.object({
  DISCORD_TOKEN: z.string().min(1),
  DISCORD_CLIENT_ID: z.string().min(1),
  DISCORD_GUILD_ID: z.string().min(1).optional(),
  COMMAND_SCOPE: z.enum(["guild", "global"]).default("guild"),
  NETDASH_API_BASE: z.string().url(),
  NETDASH_BEARER_TOKEN: z.string().min(1),
  FRONTEND_BASE_URL: z.string().url().default("https://netransit.net"),
  SUPER_DONATOR_ROLE_IDS: z.string().optional(),
  SUPER_DONATOR_ROLE_ID: z.string().optional()
});

export const env = envSchema.parse(process.env);
