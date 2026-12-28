# Pi Companion

[MIT License](LICENSE) · [Security](SECURITY.md) · [Travel mode](TRAVEL.md)

Continue a [Pi](https://pi.dev/) coding session from your phone or another browser. Your terminal keeps running the agent. You choose which sessions to share, and you can disconnect them without stopping Pi.

- Follow streaming replies, switch between sessions and send a follow-up with a photo.
- Read a living Markdown Page, inspect diagrams and ask about a specific connection on a Shape Map.
- Start on localhost or your home network. Optional private remote access uses Tailscale Serve and passkeys.

<p>
  <img src="docs/screenshots/sessions.png" alt="Four example Pi sessions with one waiting for a terminal prompt" width="290" />
  <img src="docs/screenshots/map.png" alt="A selected connection from Document to Reader in the sample Shape Map" width="290" />
</p>

**Treat a paired browser like an unlocked terminal.** Messages can trigger your agent’s tools. Read the [security model](SECURITY.md) before connecting a second device. No public internet listener is required.

**Returning from your phone after days away?** [Travel mode setup and recovery](TRAVEL.md) adds an opt-in user service, private background Serve, and passkeys. The on-demand instructions below stay unchanged unless you enable travel mode. Installing alone does not turn it on.

## Install once

### On-demand hosting · macOS or Linux

Use **one** installation method. If `pi list` already shows the managed Linux installation, keep it; do not install a second copy.

With Pi, Node.js, npm and Git available, run this in a shell:

```sh
pi install git:github.com/KirkDiggler/pi-companion
```

In an idle Pi terminal, run `/reload`, then `/remote version` and `/remote connect`. This starts a **loopback-only** dashboard; a phone cannot reach that address. For phone access use the private IPv4 instructions below. Installation does not open any ports.

- **macOS:** CI exercises Apple Silicon on macOS 15, Node 22.21.1, Pi 1.10.0 and Chrome. On-demand mode uses the macOS file lock and `open`, without Homebrew utilities or a separate OpenSSL CLI. Intel Macs, Safari and physical phone pairing are not covered by this CI test.
- **Linux:** On-demand mode uses `flock` (util-linux) and `xdg-open` for the pairing page. The persistent service and optional Konsole dispatch are Linux-only.

### Managed Linux installation · required for Travel Mode

Linux, Pi 1.10.0, Node 22.19+, npm, Git, OpenSSL, `flock`, `tar` and a desktop with `xdg-open`. From a trusted checkout:

```sh
bash install.sh
pi list
```

This installs the package in `~/.local/share/pi-companion/app` and registers it with Pi using `pi install`. It does not install Pi, open a listener, edit your projects or depend on the checkout afterward. Pi supplies its own runtime and `typebox`. For development only, `npm ci --legacy-peer-deps --ignore-scripts` followed by `pi -e "$PWD/bridge.ts"` loads a single test terminal. Visible dispatch requires a personal installation.

**Try it on this computer first.** In an idle Pi terminal, run `/reload`, then `/remote connect` with no address. Open the printed loopback URL. Compare the browser certificate fingerprint with the one in the terminal before entering the one-use PIN. Run `/remote shutdown` to stop the local dashboard before changing connection mode.

## Daily use

1. In the first Pi terminal run `/remote connect <private IPv4>` with the actual workstation address. Omitting the address on first startup binds only to `127.0.0.1`. One hub runs per user runtime directory, with a default HTTPS port of **8443**. To change it, set `PI_COMPANION_PORT` (1024–65535) before starting Pi. No automatic fallback to a different port.
2. Scan the desktop QR code or open the displayed HTTPS address in Chrome on the same trusted home network. **Verify the complete certificate SHA-256 fingerprint in the browser’s own certificate viewer against the desktop before trusting it or entering the PIN.** Stop if the fingerprint differs or you cannot verify it. The self-signed certificate and one-use PIN are new for each hub run. Five minutes and five attempts to pair. The URL itself contains no credentials.
3. In each additional terminal run `/join`. No new QR or service. `/name` changes the label. `/remote status` reports whether this session is connected, the build, hub address, session count and pairing state. It never prints the PIN.
4. `/remote disconnect` forgets this terminal’s enrollment, even while waiting. Quitting Pi, changing sessions, forking or navigating the session tree also clears it. `/reload` in the same session preserves enrollment. Nothing is stored on disk for automatic rejoining.

**Recovery:** The last departure, four hours without browser activity, or `/remote shutdown` stops the hub. Pi keeps working. Already enrolled terminals wait for a hub on the same address; they never start a listener on their own. To restart, run `/remote connect <same private IPv4>` once in an idle terminal and pair the browsers again. Other enrolled terminals rejoin automatically when idle (allow a few seconds). `/remote status` shows who is waiting. A different bind address or incompatible version requires a deliberate join. New sessions remain private. A hub restart loses the in-memory board, browser credentials, and unsaved drafts. Check delivery before resending a message interrupted by an outage.

### Mac-to-phone acceptance checklist

1. Use a trusted Wi-Fi network. Find your Mac's IPv4 address in System Settings → Network → Wi-Fi → Details → TCP/IP. Stop any loopback hub with `/remote shutdown`, then run `/remote connect <private IPv4>` using that address. Allow local network access for the hosting application if prompted. Do not disable the firewall or forward a router port.
2. Verify the QR page opens on the Mac. On your phone, verify the complete certificate fingerprint against the Mac **before** entering the PIN. Stop if your browser cannot show the fingerprint.
3. Send a message, open the Page, and try a non-sensitive photo with a vision-capable model. Run `/join` in a second terminal and verify both sessions are distinct. `/remote shutdown` should end access without closing either terminal.

### Optional Tailscale Serve mode (Linux, v0.4.0)

Use this **instead of** the LAN listener. Requires Tailscale with Unix-socket Serve support (target: 1.106.6), MagicDNS, HTTPS certificates, a user-owned desktop and a phone signed into the same account. Certificate issuance publishes the machine DNS name in certificate transparency logs. Restrict tailnet access to the intended devices. Companion also requires the desktop owner's Tailscale login, the exact HTTPS origin, and its own browser pairing. Tagged devices and Funnel are not supported.

1. Check `tailscale serve status` first. Use this recipe only if HTTPS port 443 is unused and Funnel is off. Stop any previous LAN hub with `/remote shutdown`.
2. In Pi run `/remote connect tailscale`. This opens a private HTTP Unix socket under the user runtime directory, not a TCP listener. It prints the private HTTPS URL and a one-use PIN in that terminal. No Tailscale settings are changed by Pi.
3. In a separate shell, while that PIN is valid, start the foreground proxy. **Use `serve.sock`, never `hub.sock`** (the latter is the private terminal control channel).

   ```bash
   sudo tailscale serve --https=443 "unix:${XDG_RUNTIME_DIR:?}/pi-companion/serve.sock"
   ```

4. Leave that shell open. On the connected phone, open the exact `https://…ts.net/` URL from Pi, check it matches Serve and stop on any certificate warning. Enter the PIN there. Use `/remote pair` for another browser. `/join` shares additional Pi sessions. If the initial invitation times out, reconnect from Pi. A 403 is not a reason to disable identity checks.
5. To end access, `/remote shutdown` in Pi, then Ctrl+C in the Serve terminal and check `tailscale serve status`. Never use Funnel or forward a router port. To return to LAN use `/remote connect <private IPv4>` and explicitly join the desired sessions.

This is private connectivity, **not unattended access**. The four-hour inactivity limit still applies; restarting or authorizing a new browser requires an enrolled terminal at home. HTTPS is terminated by Tailscale Serve, not by Companion. The LAN fingerprint instructions apply only to direct IP mode.

### Pair a second browser (v0.2.0)

Leave the first tab open. In **any connected Pi terminal**, run `/remote pair`. Open the same URL in the new browser, verify the certificate, and enter the fresh PIN. Only the latest unused PIN works; issuing another, using up the five attempts or waiting five minutes does not affect already paired browsers. Each browser expires independently after four hours of inactivity. Taps, typing, scrolling and submitted actions count; passive streams and page refreshes do not. Browser activity updates are throttled to once a minute and carry no key or pointer data. The initial five-minute timeout still stops a hub that has never paired. A Wi-Fi interruption retries the streams without resending messages. In LAN mode a fresh hub generates a fresh certificate; verify the fingerprint before re-pairing.

- `/remote devices` lists each pairing by its numeric ID, browser/platform hint and online or offline status. Match the ID to **Browser N** on the Sessions screen. The label is a hint, not proof of device identity. Online means an active stream.
- `/remote revoke 2` cuts off browser 2 only. It stops its streams, rejects subsequent requests and invalidates its pending launch reviews. It does not undo actions already submitted. If a tab is lost, revoke its ID, then use `/remote pair` without restarting Pi.
- Pairing credentials are held in tab session storage. Reloading keeps the pairing, but closing a tab may lose it. A duplicated tab can inherit the original credential and will be revoked with it. Pair separately for independent access. Session selection, drafts and reading positions are local to each tab; messages and artifact revisions are shared.

**Access:** a paired tab has real prompt access to every connected session, including future joins, and can authorize new local work. Treat that as workstation access. Don't expose the service to the internet, forward it, share terminal screenshots containing credentials or trust an unverified certificate. Other software running under the same local account is inside the trust boundary. Disconnecting cannot recall text already shown. Close the paired tab when done.

## Send a photo to Pi (0.8.0)

Open the intended conversation and use **Choose photo** or **Take photo** beside the message field. On desktop you can paste a screenshot into the field. Camera availability and the picker depend on your browser and OS. Use one still JPEG, PNG or WebP at a time (12 MiB, up to 24 MP; on high-resolution phones choose standard resolution). A new selection replaces the previous preview. Add optional text, check the session title, and press **Send** or **Follow up**. **Remove** discards the selection. The preview stays in this tab until you send; switching sessions keeps separate drafts. Reloading or disconnecting loses unsent drafts.

Sending uploads the photo to your desktop. The relay applies orientation, strips metadata, and fits the image within 1568 × 1568 before submitting it to Pi. The image is available to the selected model/provider, the Pi session history and authorized browsers sharing the conversation. Avoid sensitive content. The original file path is not sent. A text-only model must be switched to a vision model in Pi before sending. Check the conversation before retrying an uncertain delivery; no automatic retries. Deleting a stored preview cannot recall an image already sent to Pi or its provider.

## Screenshots and links (0.7.0)

In a connected conversation, ask Pi to **share the screenshot**. The session gets a `share_image` tool and guidance to use it instead of sending a bare workstation path. It takes an absolute `path` and a short `caption`. Mentioning `/tmp/shot.png` alone does not share it, including in older conversations. Only share visuals you have reviewed and intend every paired browser to see. Inspect screenshots for visible secrets; stripping metadata cannot hide text in the pixels.

- Tap a preview to enlarge, tap the enlarged image to toggle natural size, and scroll to inspect details. Close or press Escape to return.
- Still PNG, JPEG and WebP files owned by your desktop user, up to 24 megapixels and 12 MiB per file and published copy. Companion applies orientation and saves a lossless WebP without EXIF under `~/.pi/companion/<session-id>.images` (or `COMPANION_HOME`). The transcript holds a reference, not the bytes. Copies persist after the original file is removed and consume disk until removed locally. Delete the appropriate session’s `.images` directory to remove its copies; this breaks those previews in history. Only authenticated browsers with the shared branch can fetch an attachment. Revocation cannot recall an image already delivered.
- Explicit HTTP(S) URLs and Markdown web links in chat and Pages open in a new tab without a referrer. File paths and non-web schemes are not opened. Remote images are not automatically downloaded. No image publishing on Pages or image comments in this version.

## Living session pages (0.6.0)

After a successful connection, the next normal Pi turn gets instructions to maintain this session’s **Page** as the work evolves. Expect current understanding, decisions, evidence and open questions, not an activity log. The agent chooses the format and whether a change merits a revision. It can also make a selectable **Shape map** when relationships matter. No background agent, extra prompt on join, automatic transcript dump, guaranteed pre-compaction write, or cross-session publishing. Normal tool calls consume tokens within the working session. You can tell the agent what to keep or not to publish.

- `read_page` → `update_page` with `base`, full `markdown`, and a one-line `summary`. Preserve human edits and never publish private reasoning, secrets, or credentials. Paired browsers can read the history as well as the latest page.
- `read_shape_map` → `update_shape_map` with `base`, `title`, `nodes` (`id`, `name`, optional `detail`), directed `links` (`from`, `to`, `label`) and `summary`. Order up to 12 nodes top to bottom, with up to 16 unique links. Keep IDs stable. Existing custom drawings are readable but protected against replacement by the automatic layout; use their original source and the CLI to revise them.
- Use the base from the read (`new` only when empty). A stale update must be reconciled against a fresh read. Identical content is a no-op. A selected map stays pinned when an update arrives; use **Latest** when ready. The hub resolves the owning session; these tools never take a session ID or file path.

### Continuing a conversation in a fork or clone

A new Pi session stays private until you connect it. On joining, Companion looks for successful Page and Shape Map tool results on the **active branch**. For each missing artifact it imports the last revision that branch actually read or published, including its earlier Git history. This keeps old map selections working without pulling in subsequent changes from the parent. Parent and child can then evolve independently. Existing child revisions always win, including earlier manual recoveries.

Recovery needs Pi’s recorded parent file and the corresponding local Git history. Companion follows up to 16 same-workspace ancestors in the same session directory. It never matches by display name or guesses a revision from timestamps. A new chat, an unrelated branch, a missing parent, or a drawing only published via the CLI and never read by the tools may have no recoverable reference. Open the original session to inspect it. This feature is for Pages and Shape Maps, not attachment migration or automatic terminal enrollment.

## Working from the dashboard

- Select a session. Messages during active work are submitted as follow-ups. Check chat before retrying an uncertain delivery. Answer blocking Pi prompts in the terminal. Drafts and scroll positions survive switching, not a browser reload.
- **Chat** renders fenced `mermaid` blocks in completed messages and saved history. Expand **Diagram source** to see the original text. If a diagram cannot render, its source opens automatically. Plain text and ASCII diagrams stay as written.
- **Page** renders Markdown and fenced Mermaid. **Shape map** has its own Git history. Select a component or connection, preview the outgoing context, then ask or send a decision. Chat references open the pinned revision. Older revisions accept questions but not new decisions. Only the [example map](examples/preview.html) vocabulary is supported; imported scripts and HTML are not executed.
- In a Pi shell, `node ~/.local/share/pi-companion/app/document.mjs` prints the base and page. Publish with `node ~/.local/share/pi-companion/app/document.mjs FILE BASE 'What changed'`. Use `publish-map.mjs` the same way for a map. `BASE` is `new` for a first publication; otherwise use the exact revision read before editing. Reconcile stale writes instead of overwriting. Git storage stays in `~/.pi/companion/<session-id>.git` or `COMPANION_HOME`.

## Optional reviewed dispatch (Linux with Konsole)

**Off by default.** No launch settings come from a browser. To opt in, create `~/.config/pi-companion/dispatch.json` as a regular file owned by you, mode `0600`. Replace every example below with your own trusted settings. Use absolute paths including the Pi executable, not a shell command or `~`. Restart the hub to load changes. Invalid configuration disables dispatch.

```json
{
  "owner": "example",
  "repositories": ["library", "viewer"],
  "directory": "/absolute/path/to/workspace",
  "konsole": "/usr/bin/konsole",
  "pi": "/absolute/path/to/pi"
}
```

This permits any paired browser to approve starting a new agent with workstation privileges. Only enable it if you trust all paired browsers. The allowlist restricts issue references, not what an agent can do. Remove the file and restart the hub to turn it off.

- Ask a connected agent to use `add_gap` with an initiative, provider issue, consumer issue, title, blocked work, independent work and brief. No work starts merely by listing a gap. A matching issue reference in a connected session's name offers **Open existing**. This is a name check, not a search of worktrees, closed sessions or GitHub. Verify ownership before launching.
- **Review brief → Launch session** explicitly starts work in a named Konsole window, joins the new terminal and delivers the reviewed brief once. Watch for startup trust prompts at the desk. A launched worker can use `companion_report` for focus, findings, decisions and handoffs. The source receives a handoff notification, not a new automatic prompt. The board is in memory for the hub's lifetime. Issues are the durable work record.

Use `repository#number` for both references, for example `library#42` and `viewer#17`. The integration expects a single GitHub owner and the Konsole command-line interface. No GitHub token is required.

## Update or remove

**Git installation:** Save drafts and run `/remote shutdown`. Use `pi update --extensions` (updates installed extensions) or `pi remove git:github.com/KirkDiggler/pi-companion` to uninstall. Run `/reload` in each idle terminal. When updating, reconnect and pair again. This does not erase local pages or images.

**Managed Linux Travel Mode upgrade:** Save drafts and board notes first. From the desktop run `/remote shutdown`, then `bash install.sh` from the new checkout. Run `/reload` in each idle Pi terminal **before** restarting with `bash ~/.local/share/pi-companion/app/travel.sh enable`. Leave the existing background Tailscale Serve route alone. Unlock with your passkey. Check `/remote status` and use `/join` only where needed. See [TRAVEL.md](TRAVEL.md) for removal and recovery.

**Managed Linux on-demand mode:** Save needed board notes and drafts first. Stop the installed hub with `/remote shutdown`, then run `bash install.sh` from the updated source and `/reload` in each terminal. Start a new hub with `/remote connect <private IPv4>` in the first terminal and pair each browser again. When upgrading **from 0.3.0 or earlier**, use `/join` once in each other terminal: the previous extension could not retain enrollment. The installer does not stop your Pi terminals or delete existing Git pages and maps. Updates refuse to replace a running hub. `pi remove "$HOME/.local/share/pi-companion/app"` unregisters the package. Reload existing terminals. Removing registration does not delete Git artifacts.

## Development checks

`npm run walk:travel` uses a private temporary home, loopback HTTPS test proxy and Chrome virtual authenticators. It does not configure a real service, use a live PIN or register credentials on your phone.

```sh
npm ci --ignore-scripts --legacy-peer-deps
npm test
npm run walk:host
# Linux integration checks:
npm run walk
npm run walk:dispatch
```

`npm run walk:host` uses Git **HEAD**, not uncommitted changes. It redirects a test Git source to an isolated local mirror, checks the installed revision, and runs paired Chrome with two Pi RPC processes, a local scripted model, and no real credentials. Set `CHROME` to override the standard Chrome executable path. The Linux integration walks additionally require `script`. The dispatch walk also uses Xvfb, `xauth`, a private D-Bus session, Konsole and `xwininfo`. It does not dispatch a real GitHub issue. The test fixture is not included in the installation.
