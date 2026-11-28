# Watchalong

Watchalong is a private watch-room app. A signed-in host creates a room, searches for content, and sends an invitation link. Guests sign in with their own accounts to join. Replacing the invite link revokes the previous one.

## Local setup

Use Node.js 22.12 or newer, pnpm 9, and a Neon PostgreSQL database. From the workspace root, install dependencies with `pnpm install`.

Configure `apps/api/.env` using your own values. Generate the JWT secret with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.

```dotenv
DATABASE_URL=postgresql://USER:PASSWORD@NEON_HOST/DATABASE?sslmode=require
JWT_SECRET=replace-with-your-generated-secret
APP_ORIGIN=http://localhost:3000
MEDIA_ORIGINS=https://media.example.com
RELAY_ORIGINS=https://media.example.com
DISCOVERY_COUNTRY=IN
PORT=4000
```

Open the site at the exact `APP_ORIGIN` value. When `APP_ORIGIN` is unset in development, the API accepts both `http://localhost:3000` and `http://127.0.0.1:3000`.

Prisma CLI loads `packages/db/.env` ahead of `apps/api/.env`. If both files set `DATABASE_URL`, point them at the same database or set the intended URL in your shell. Apply the included migration to the intended database before starting the app.

```sh
pnpm --filter @repo/db db:generate
pnpm --filter @repo/db exec prisma migrate deploy
pnpm dev
```

Open `http://localhost:3000`, register, and create a room. Choose **YouTube**, **Sports**, or **Movies**, search, and select a result. Open the invite link in a separate browser profile and sign in with a second account to check the guest experience. Any signed-in participant in the room can play, pause, or seek in the shared player. Changes and periodic drift corrections travel over the room’s WebSocket. The player falls back to HTTP with staggered retries while the socket is offline. If a browser blocks automatic playback, click **Enable playback** once on that screen. For live HLS, synchronization uses each viewer’s seekable live window.

## Content discovery

Sports search reads the public listings from FanCode, NBA, and UFC and ranks matches by the event, team, or league entered. Relevant official provider pages appear separately. Movies looks up title and availability pages on JustWatch for `DISCOVERY_COUNTRY`.

Set `BRAVE_SEARCH_API_KEY` in `apps/api/.env` to add broader server-side web search across supported sports broadcasters and movie providers. Set `YOUTUBE_DATA_API_KEY` to search for embeddable YouTube videos. The Brave key can also supply YouTube search when the YouTube key is absent. Without either key, YouTube links can still be added manually. The API reads the keys server-side. Restart the API after changing these values.

Embeddable YouTube results and approved HLS or MP4 sources play in the room. Official match and film pages open on the provider’s site. Subscription, account, and regional availability are determined by each provider.

## Media delivery

Set `MEDIA_ORIGINS` to a comma-separated list of exact HTTPS origins you control or have permission to use. For hosts whose content you are authorized to redistribute, include those origins in `RELAY_ORIGINS` as well. The API automatically relays matching direct `.m3u8` and `.mp4` sources. The API must be able to reach the media over public IPv4 HTTPS. Add each HLS segment or variant origin to `RELAY_ORIGINS` and configure the origin to serve media directly.

The relay accepts clear HLS and MP4, blocks redirects, rejects unapproved hosts and non-media responses, and never forwards browser cookies or authorization headers. It issues temporary playback URLs after checking room access. Manually pasted HLS and MP4 URLs must be relay-enabled. Manual YouTube links use the official embed, and official discovery pages open separately. YouTube and provider pages still enforce their own ads, accounts, and availability. See [YouTube’s developer policies](https://developers.google.com/youtube/terms/developer-policies/).

## Live room chat

The room opens chat next to playback on a desktop and beneath the player on smaller screens. Paste emoji into the message box, choose a sticker, or attach a GIF, PNG, WebP, MP3, M4A, WAV, or Ogg file up to 2 MiB. Attachments travel over an authenticated HTTP endpoint and the live chat message carries only their metadata. Viewers can open attachments on demand. Messages and attachments persist in PostgreSQL for six hours from when they are sent. Each room loads up to 50 recent messages. Expired messages stop appearing at six hours and the running API purges them every minute. On restart, the API also purges anything that expired while it was offline. Deleting a room removes its messages.

## HTTPS deployment

Build with `pnpm build`. Start the API with `NODE_ENV=production` using `pnpm --filter @repo/api start`. The API also serves the built frontend in production. Set `APP_ORIGIN` to the exact public HTTPS origin and route it to the app through your HTTPS reverse proxy. The API binds to `127.0.0.1` by default. Set `TRUST_PROXY=loopback` only if the local reverse proxy overwrites forwarded headers, and set `BIND_HOST` if your deployment requires a different bind address.

Forward WebSocket upgrades for `/api/chat` through the reverse proxy. Chat history persists in PostgreSQL. Live WebSocket broadcasts and relay tickets currently run in a single API process. Avoid logging full paths under `/api/relay/`, since those paths contain temporary playback tickets.

Run `pnpm --filter @repo/api test:load` to repeat the isolated capacity test. See [PERFORMANCE_REPORT.txt](PERFORMANCE_REPORT.txt) for the measured workload, response times, and overload behavior, and [IMPLEMENTATION.txt](IMPLEMENTATION.txt) for feature details.

Access tokens expire after ten minutes and are held in browser memory. Refresh tokens rotate on use, are stored as hashes in PostgreSQL, and are delivered in an HTTP-only cookie with a seven-day session expiry. Production cookies require HTTPS. Signing out revokes the session.

## Admin API logs

To grant admin access, look up the ID of an existing account you control in the Neon SQL editor. Replace the example with your account email.

```sql
SELECT id FROM "User" WHERE email = 'your-account@example.com';
```

Add `ADMIN_USER_IDS=<account-id>` to `apps/api/.env`. Use commas for multiple account IDs. To provision a separate admin account, run `pnpm --filter @repo/api admin:provision`. Its generated credentials go to the ignored, owner-only `.local-admin.txt` file. Restart the API and sign in again. Open **API logs** from the dashboard or visit `/admin/logs`.

The server monitor shows room and WebSocket counts, pending joins, relay activity, API request latency, overload rejections, process memory, and event-loop delay. Run `pnpm audit:snapshot` to refresh the production dependency-advisory snapshot in the dashboard. The audit reflects the lockfile and package advisories. The runtime checks show configuration state.

The log shows the endpoint, HTTP status, diagnostic, and request ID. Use the request ID shown on an error screen to find that request. The viewer refreshes every 10 seconds and shows up to 200 recent entries. It requires a valid admin session.

The API writes to `apps/api/logs/api.log` and keeps one rotated copy, `api.log.1`, at about 1 MiB each. Set `API_LOG_FILE` to an absolute path on a persistent disk for deployment. Use the file or server console to diagnose startup failures or a database outage that prevents admin sign-in. Logs exclude passwords, tokens, cookies, request bodies, and URL query strings.

The legacy Worker proxy is retired. If an earlier version is running in Cloudflare, take that deployment offline separately. Rotate any database credentials previously embedded in source code before using the database again.

Stadium photography by [Daniele Simon on Unsplash](https://unsplash.com/photos/empty-soccer-stadium-at-dusk-with-lights-on-pojussMqLw0).
