# dash-bot

Discord bot for NetDash Super Donator+ slash commands.

## Requirements

- Node.js 20+
- A Discord application + bot token
- Backend API base URL + bearer token

## Environment variables

Required:
- `DISCORD_TOKEN`
- `DISCORD_CLIENT_ID`
- `NETDASH_API_BASE`
- `NETDASH_BEARER_TOKEN`

Optional:
- `DISCORD_GUILD_ID` (required when `COMMAND_SCOPE=guild`)
- `COMMAND_SCOPE` (`guild` or `global`, default `guild`)
- `FRONTEND_BASE_URL` (default `https://netransit.net`)

## Setup

1. Install deps:

```bash
npm install
```

2. Set environment variables.

3. Register slash commands:

```bash
npm run register
```

4. Start the bot:

```bash
npm run start
```

## Verify

- In Discord, run `/dash status`
- Run `/dash servers` and page with buttons
- Run `/dash server <serverId>` to open the dashboard link
- Run `/dash who <robloxUserId or name>`

## Coolify deployment notes

- Set the environment variables above in the service.
- Use `npm install` as the install command.
- Use `npm run build` as the build command.
- Use `npm run start` as the start command.
- Run `npm run register` once after deploy (or from a separate job) to register slash commands.
- The bot is stateless; ephemeral responses and caches are in-memory only.
