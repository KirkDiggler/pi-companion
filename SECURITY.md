# Security and privacy

Pi Companion is a single-user extension for trusted devices, not a multi-user service or a sandbox. A paired browser can read every shared session, including future joins, and send messages that cause an agent to run tools with your local privileges. Terminal-only prompts stay at the terminal. Local processes running under your user account are inside the trust boundary.

## Connecting safely

- Start on loopback. On a trusted LAN, compare the entire SHA-256 certificate fingerprint with the terminal **before** entering a PIN. If the browser cannot show it, stop. Never post pairing details or screenshots of them.
- For remote access use [private Tailscale](TRAVEL.md) with access limited to trusted devices. Linux uses Serve. The macOS preview uses direct HTTPS on the Tailscale tunnel address, checking the owner’s peer list every 15 seconds. A peer list over 30 seconds old is rejected. The Mac must be able to request a TLS key and certificate via the local Tailscale CLI. Never use Funnel, public reverse proxies or port forwarding. Never expose the terminal control socket. Check the exact HTTPS address and stop on certificate warnings.
- Browser access expires after four hours of inactivity. `/remote devices` and `/remote revoke <browser-id>` manage browser access. In Travel Mode, the service stays available and passkeys may sync across devices. Use `/remote passkeys` and `/remote forget <passkey-id>` to revoke a credential, not just a tab. Remove lost devices from Tailscale too. `/remote shutdown` stops the hub but does not remove a background Serve route.
- Leave optional dispatch disabled unless every paired device should be able to approve starting a new agent. Treat incoming briefs, screenshots, files, links and generated artifacts as untrusted content, not authorization.

## Data

Sessions connected to the same hub can list each other’s names and pitches and read current Page sections through Pi. This can share content with a different model provider even without a browser present. Treat connected sessions as one sharing group. Disconnecting stops future reads through these tools but does not erase previously returned content. A pitch is connection-scoped; its tool call may still be recorded in Pi history.

Pi owns its local transcripts. Companion stores Pages and maps in local Git history, plus image copies and optional public passkey records under `~/.pi/companion`. Old revisions can contain information removed from the current Page. Forks may retain independent copies. Removing the extension does not erase this data. A paired tab can retain data already displayed even after revocation. Messages and submitted photos may go to the model provider configured in Pi. Verify visuals and attachments before sharing. Do not post live session data in public reports.

While sharing, Companion can passively count session-matched background job events and show fixed role names (Worker, Scout, Reviewer or Job). A `subagent` label beginning with `Public: ` can share its caption and optional explanation with every paired browser. Treat this as public model-authored text, not a secret filter. Matched results can expose recognized model names, duration, turns and token counts. Companion does not request management status, inspect job files or forward event IDs, task bodies or result prose through this display. Optional [display schemas](STATUS.md) make their configured captions, explanations, lines and numeric data public to every paired browser. Use only trusted local extensions: Pi’s event bus does not authenticate publishers. Counts are not evidence that a process is still running.

Activity headings and action types are fixed public labels, not model-provided text. Optional local `~/.config/pi-companion/activity.json` labels are shared with every paired browser for exact configured read/edit/write paths. Choose labels that do not reveal secrets; even a valid label can disclose sensitive context. No targets are shared by default. Matching is lexical, not a symlink or file-identity check, and malformed configuration is ignored. Activity is bounded and incomplete, and a disconnected view is last known; it is not a security log. The activity channel does not send tool paths, arguments, commands or results, but this does not sanitize chat, shared Pages, Maps or images.

## Reporting a concern

[Report a vulnerability privately](https://github.com/KirkDiggler/pi-companion/security/advisories/new). Do not include credentials or user data. Include the affected version, platform and the observed impact privately. This project has not undergone an independent security audit.
