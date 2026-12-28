# Pi Companion

## 0.9.0

- Install the on-demand dashboard directly through Pi on macOS and Linux. macOS uses a native file lock and `open`; direct HTTPS certificates are created in memory on both platforms.
- Add Linux and macOS GitHub Actions coverage for the current Git revision, real Pi sessions and a paired browser. Managed installation, persistent Travel Mode and Konsole dispatch remain Linux-only.

## 0.8.1

- Restore missing Pages and Shape Maps after joining a Pi fork or clone, using the exact revisions seen on the copied branch. Preserve earlier history, pinned selections and any edits already made in the new session. No enrollment by name or automatic sharing of a new terminal.

## 0.8.0

- Send a camera or gallery photo, or paste a screenshot into the message field. Preview or remove it before sending. One photo per message, with optional text, for image-capable Pi sessions.
- Show sent photos in conversation history. Prevent long captions from wrapping the image viewer’s Close button.

## 0.7.0

- Connected Pi sessions can publish a screenshot with `share_image`. Tap a chat preview to enlarge it. The private copy survives cleanup of the original file. Plain paths never load files.
- Open HTTP(S) links from conversations and Pages in a new tab. No automatic external image downloads.

## 0.6.0

- Connected Pi sessions get native tools and turn-by-turn guidance for proactively maintaining a living Markdown Page and an optional interactive Shape map. No separate model runs. The hub binds reads and writes to the originating session.
- Skip unchanged updates, reject stale revisions, protect custom maps, and keep active map questions on their original revision until the reader selects Latest.

## 0.5.0

- Opt into travel mode on private Tailscale Serve with a systemd user service. Browser inactivity locks access after four hours without shutting down the service. Ordinary LAN and on-demand mode remain separate.
- Register a passkey after PIN pairing and `/remote trust <browser-id>`. Unlock using device verification. Manage credentials with `/remote passkeys` and `/remote forget <passkey-id>`. See [TRAVEL.md](TRAVEL.md) before switching.

## 0.4.0

- Add `/remote connect tailscale` for private HTTPS via Tailscale Serve. A separate local Unix socket checks the forwarded HTTPS host and desktop owner's identity before browser pairing. Direct LAN mode stays available separately.
- No public listener, service installation or automatic Tailscale configuration. Browser idle expiry and terminal-only enrollment remain in effect.

## 0.3.1

- Replace the fixed four-hour cutoff with independent browser inactivity limits. Reconnect stalled streams without replaying sends.
- Remember explicit enrollment in the same running Pi session and wait for the operator to restart the hub. `/remote disconnect` opts out; `/remote shutdown` stops the hub without forgetting enrollment. Browsers must pair again after a restart.

## 0.3.0

- Read Mermaid diagrams inline in chat, including earlier messages. Completed messages use the same sandbox as Page, with expandable source and a plain-text fallback.

## 0.2.1

- Fix `/reload` after a package upgrade: an open Pi terminal now reads the installed version when reloading rather than retaining the previous handshake version.
- Keep the reason a connection was refused visible instead of replacing it with “Companion disconnected.”

## 0.2.0

- Use a phone and desktop browser on the same dashboard. `/remote pair` creates a one-time invitation without replacing existing browser access. Verify the certificate fingerprint on every new browser.
- `/remote devices` lists pairing IDs and connection status. Match the ID on the Sessions page and use `/remote revoke <id>` to remove one pairing, including its open streams and pending launch reviews.
- Browsers can review the same proposed work independently. Launching it consumes the offer for everyone.
- After upgrading, reload the extension in each Pi session, reconnect the hub, and pair each browser. Pairings last for this hub run only.
