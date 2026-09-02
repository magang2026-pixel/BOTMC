# Minecraft Bedrock Edition — Test Bot

A **clearly-identified TEST bot** for Minecraft Bedrock Edition servers that you
own or have explicit permission to test. It is built to verify that the protocol
library, server connection, handshake, chat, and movement packets work correctly
against your own server. It is **not** designed to bypass anti-bot, CAPTCHA or
anti-cheat systems, and does not attempt to hide that it is a bot.

> **Ethical use only.** Only run this against servers you own or are authorized
> to test. It announces itself as a test bot, never attacks players, never
> griefs, never spams, and never exploits bugs.

---

## Requirements

- **Windows** (instructions use `npm.cmd`, but it works on Linux/macOS with `npm`)
- **Node.js** 16+ (tested on Node 24)
  - Some dependencies (`raknet-native`) require native binaries; a prebuilt
    binary is fetched automatically. If it fails, a pure-JS fallback
    (`jsp-raknet`) is available — see [Troubleshooting](#troubleshooting).
- A **Minecraft Bedrock server** you have permission to test.

## Supported Bedrock version

The installed `bedrock-protocol` library (`3.58.3`) targets the **1.26.x** line
and supports up to **1.26.40** (protocol **2168**).

- If your server advertises 1.26.x, the bot negotiates the version automatically
  via the server's ping response (no hardcoded version is required).
- The library supports a wide range of older versions too. To pin a specific
  version, set it explicitly in `src/bot.ts` (`createClient({ version: '...' })`).
- **Compatibility limitation:** if your server runs a Bedrock version *newer*
  than 1.26.40, the library may not have protocol data for it yet. In that case
  the connection may fail. Update `bedrock-protocol` (`npm.cmd update
  bedrock-protocol`) to get the newest supported version.

## Installation (Windows / CMD)

```cmd
npm.cmd install
npm.cmd run build
```

## `.env` setup

Copy the example and edit it:

```cmd
copy .env.example .env
```

Key variables (see `.env.example` for the full list):

```ini
BEDROCK_HOST=magang.progamer.me
BEDROCK_PORT=12753
BOT_USERNAME=EverpeakTestBot
BEDROCK_OFFLINE=false
```

- `BEDROCK_OFFLINE=false` → Xbox/Microsoft authenticated login.
- `BEDROCK_OFFLINE=true` → connect without Xbox auth (only works on servers with
  **Online Mode: OFF**).

## Authentication (Xbox / Microsoft)

When `BEDROCK_OFFLINE=false`, `bedrock-protocol` uses `prismarine-auth` to sign
in with Microsoft/Xbox Live. On first run it will print a code and URL (device
code flow); complete the login in a browser. The resulting token is cached
locally (`.minecraft/`) and reused on later runs.

- **Never** store Microsoft passwords in this project.
- **Never** put credentials in `.env` or commit them.
- **Never** log authentication tokens. This project only logs connection status,
  never tokens or passwords.
- If your Microsoft account requires MFA or you use a specific flow, follow the
  prompts printed by the library.

## How to start

```cmd
npm.cmd start
```

Development (transpile + run):

```cmd
npm.cmd run dev
```

The bot:

1. Resolves the server host (DNS).
2. Connects over RakNet/Bedrock UDP.
3. Completes the handshake (including encryption and authentication if enabled).
4. Joins the world and (if `AUTO_MOVE=true`) starts the deterministic test
   movement state machine.
5. Listens for server chat and reconnects automatically after unexpected drops.

## How to stop

- Type `quit` and press Enter at the `>` prompt, **or**
- Press `Ctrl+C` (SIGINT).

Graceful shutdown closes the connection cleanly and the process exits with code
0.

## Commands (local console)

| Command          | Description                                      |
|------------------|--------------------------------------------------|
| `status`         | Show server/connection/bot state                 |
| `move`           | Start deterministic movement (state machine)     |
| `stop`           | Stop movement (return to IDLE)                   |
| `look [deg]`     | Turn in place by degrees (default 30)            |
| `jump`           | Perform a single jump                            |
| `say <message>`  | Send a message to server chat (rate-limited)     |
| `reconnect`      | Force a reconnect now                            |
| `quit`           | Disconnect and exit                              |
| `help`           | Show command help                                |

Example:

```
> status
> move
> stop
> jump
> say hello
> quit
```

## Server chat & test commands

The bot displays server chat messages in the local console with timestamps:

```
[INFO] 2026-01-01 12:00:00 [Chat] <SomePlayer> hello
```

The bot only *responds* to explicit, documented test commands in chat:

- `!bot status` — respond with the current status.
- `!bot stop` — stop movement.
- `!bot move` — start movement.

There is no automatic interaction with other players, no chat flooding, and chat
is rate-limited (a minimum interval between outgoing messages).

## Movement

Movement exists only to verify that movement packets are accepted and that the
world responds. It is a small deterministic state machine with gentle, regular
behaviour:

```
IDLE → WALKING → TURNING → WALKING → JUMPING → TURNING → PAUSED → ...
```

States: `IDLE`, `WALKING`, `TURNING`, `JUMPING`, `PAUSED`, plus the connection
states `DISCONNECTED` and `RECONNECTING`. It moves slowly, turns, and jumps on a
fixed schedule — it does **not** mimic a human and does **not** hide that it is
a bot.

## Reconnection

Unexpected disconnects trigger automatic reconnection with **exponential
backoff**:

- `RECONNECT_BASE_DELAY_MS` (default `2000`) — initial delay.
- `RECONNECT_MAX_DELAY_MS` (default `30000`) — backoff cap.
- `RECONNECT_MAX_ATTEMPTS` (default `10`, `-1` = never give up) — max attempts.

Reconnecting stops after the configured maximum attempts are exhausted.

## Logging

Structured, leveled logs:

```
[INFO]      general information
[WARN]      warnings (e.g. rate limiting, kicks)
[ERROR]     errors
[CONNECT]   connection events
[DISCONNECT] disconnection/reconnect events
[MOVE]      movement state changes
[DEBUG]     debug detail (only when LOG_LEVEL=DEBUG)
```

Secrets (passwords, tokens) are **never** logged.

## Safety & rate limiting

- Outgoing chat is rate-limited.
- The bot does not spam commands, flood packets, attack players, grief, exploit
  bugs, or bypass server protections.
- It does not automatically interact with unrelated players.

## Troubleshooting

| Problem | Fix |
|---------|-----|
| `No data available` / `Unsupported version` | Your server version is newer than the library supports. Run `npm.cmd update bedrock-protocol`. |
| `Connect timed out` / `Unable to connect` | Server is offline, wrong host/port, or UDP blocked (Bedrock uses UDP `19132` default). |
| Native build errors with `raknet-native` | Set `raknetBackend: 'jsp-raknet'` in `src/bot.ts` (pure-JS RakNet fallback). |
| Windows Firewall blocks UDP | Allow inbound UDP on `19132` (or your server's port) so the server can reach you. |
| Authentication fails / needs sign-in | Complete the Microsoft device-code flow printed on startup (used for online-mode servers). |
| `BEDROCK_OFFLINE` mismatch | Offline bots only work on servers with Online Mode OFF. |
| Bot connects but immediately gets kicked | Server uses a newer unsupported protocol, or your account lacks permission. Check the disconnect reason in logs. |

## Server permission requirements

- The **server must be configured for "Online Mode" appropriately**: offline bots
  (Xbox auth disabled) are only accepted when the server allows them.
- Bedrock UDP port (default `19132`, here `12753`) must be reachable.
- Only test a server **you own** or have **explicit permission** to test.

## Known protocol limitations

- `bedrock-protocol` supports up to **1.26.40** (protocol `2168`) with the
  installed version. Newer Bedrock releases beyond that will need a library
  update.
- Movement is implemented with the standard `move_player` packets, which the
  server uses to update position/rotation. Some servers may also expect
  `player_auth_input` for strict anti-cheat checks; this test bot does not
  implement player input spoofing (and intentionally does not try to fool
  anti-cheat).

---

**Package versions (verified):** see `package.json` and the `npm ls` output.
The exact installed versions are reported at the end of the setup/verification
run.

## Test checklist

Use this checklist to verify the bot works against your test server.

1. **Application starts** — `npm.cmd start` prints the start banner.
2. **Configuration validation works** — an invalid `BEDROCK_PORT` (e.g. non-numeric)
   produces a descriptive error and non-zero exit.
3. **Server DNS resolution works** — log shows `Resolved <host> -> <ip>:<port>`.
4. **Connection succeeds** — server advertises on the Bedrock ping.
5. **Login/authentication succeeds** — for online mode, complete the Microsoft
   device-code flow; for offline mode the server must allow it.
6. **Join game succeeds** — `Logged in and spawned into the world` is logged.
7. **Chat packets can be received** — server chat appears as `[Chat] <name> msg`.
8. **Movement state starts** — `move` prints `Phase -> WALKING`.
9. **Stop movement works** — `stop` prints `Movement stopped`.
10. **Reconnect works** — unplugging/stopping the server triggers exponential
    backoff retries and stops after `RECONNECT_MAX_ATTEMPTS`.
11. **Graceful shutdown works** — `quit` logs `Bot shutdown complete` and exits 0.
12. **No process remains after shutdown** — verify with Task Manager / `tasklist`
    that no `node.exe` from this bot is left running.

---

**Security note (`npm audit`):** `npm install` reports vulnerabilities in
*transitive build/auth dependencies* pulled in by `bedrock-protocol`, namely
`cmake-js` → `axios`/`tar` (used to compile the `raknet-native` native binary)
and `@azure/msal-node` → `uuid` (used by Microsoft/Xbox login). These are not in
this project's code. The suggested `npm audit fix --force` would downgrade
`bedrock-protocol` to `3.5.1` (breaking 1.26 support), so it is **not**
recommended. Review the advisories and pin a patched transitive dependency only
if your deployment requires it.
