# Private remote access

## macOS · on-demand preview

**Not yet verified on a physical Mac and phone.** See [the acceptance checklist](https://github.com/KirkDiggler/pi-companion/issues/4). Start with the Tailscale Standalone app, signed into the same account on both devices. Enable MagicDNS and HTTPS certificates, restrict access to trusted devices, and allow the phone to reach the Mac on TCP 8443. Issuing a certificate publishes the machine DNS name in certificate transparency logs. Avoid sensitive machine names.

The Mac host uses **direct HTTPS** on its Tailscale IPv4 address. Do **not** run the Linux Serve commands, enable Funnel or forward a router port. The [Mac sandbox can block Serve’s Unix-socket connection](https://github.com/tailscale/tailscale/issues/21900). The Mac code does not rely on forwarded identity headers. It checks the local tunnel address and matches the peer’s Tailscale address to the desktop owner before browser authentication.

1. [Install through Pi](README.md#quick-start). On the Mac verify the VPN is connected and `tailscale status` works as your regular user. If the CLI is not on PATH, Companion also checks `/Applications/Tailscale.app/Contents/MacOS/Tailscale`. Do not run Pi as root.
2. Stop any existing dashboard with `/remote shutdown`. In Pi enter `/remote connect tailscale`. Wait for the trusted `https://…ts.net:8443/` URL and PIN. The hub requests a certificate using `tailscale cert` and keeps the key in memory. If status, the tunnel, or certificate issuance is unavailable, stop and check your local Tailscale app, account and CLI permissions. There is no fallback to the LAN.
3. Turn off Wi-Fi on the phone, leave Tailscale on and open the exact URL including the port. Never accept a certificate warning. Enter the PIN. Check `/remote devices`, send a test message and reply, and run `/join` in a second Pi terminal. Confirm you see both conversations. Try `/remote revoke <browser-id>` and verify that browser returns to pairing.
4. `/remote shutdown` ends access. No Serve route needs cleanup. To return to LAN use `/remote connect <private IPv4>`. Four idle hours or the last terminal leaving also stops the on-demand hub. Reconnect after a VPN or identity change.

## Linux · choose a mode

Choose **[on-demand access](#on-demand-access)** if someone at the computer can start the dashboard and issue a PIN. Choose **[Travel Mode](#travel-mode)** if you want to return days later and unlock with a passkey. Both use [Tailscale Serve](https://tailscale.com/kb/1312/serve) for private HTTPS. Neither requires public internet exposure.

| | On demand | Travel Mode |
| --- | --- | --- |
| Installation | Pi Git package or managed Linux | Managed Linux only |
| Start | `/remote connect tailscale` | systemd user service |
| Browser access | Desktop-issued PIN | Desktop enrollment, then passkey |
| After four idle hours | Browser locks; an unused dashboard stops | Browser locks; dashboard stays available |
| After the last terminal leaves | Dashboard stops | Dashboard stays available with no sessions |

## Before you start

- Use a trusted Linux host and a browser device signed into Tailscale as the same user. Enable MagicDNS and HTTPS certificates. Certificate issuance can put the host’s DNS name in public certificate transparency logs. Restrict tailnet access to trusted devices. Tagged hosts and Funnel are not supported.
- Use a Tailscale version with Unix-socket Serve support (tested with 1.106.6). Run `tailscale status` and `tailscale serve status`. These instructions assume HTTPS port 443 is unused and Funnel is off. Do not reset or replace unrelated routes.
- Run shell commands on the host as your regular desktop user. Use `sudo` only for the Serve commands if required. The shell and Pi must share `XDG_RUNTIME_DIR`. **Proxy `serve.sock` only. Never expose `hub.sock`**, the terminal control channel.
- Save unsent drafts and any board notes. If another Companion hub is running, enter `/remote shutdown` in a connected Pi terminal. This disconnects browsers but leaves Pi running.

## On-demand access

1. If needed, [install the extension](README.md#quick-start). In an idle Pi terminal, run `/reload` and then `/remote connect tailscale`. Pi prints a private HTTPS URL and a one-time PIN.
2. In a separate shell, start Serve and keep that shell open:

   ```sh
   sudo tailscale serve --https=443 "unix:${XDG_RUNTIME_DIR:?}/pi-companion/serve.sock"
   ```

3. On the second device, connect to Tailscale. Open the exact HTTPS address shown by Pi and Serve. **Stop on any certificate warning or address mismatch.** Enter the PIN within five minutes. If the first invitation expires and the hub stops, repeat the connect command. Use `/join` in any additional Pi terminals you want to share.
4. To stop, enter `/remote shutdown` in Pi, press Ctrl+C in the Serve shell and check `tailscale serve status`.

## Travel Mode

The service keeps the dashboard available; it does not start agents or keep Pi terminals alive across logout or reboot. The computer must remain awake, connected and signed into Tailscale. You'll need a passkey-capable browser, a systemd user manager, Pi, Node.js 22.19+, npm, Git, OpenSSL, `flock`, `tar` and GNU coreutils. For startup without a desktop login, check `loginctl show-user "$USER" -p Linger`. If it says `no`, check your system’s policy before enabling lingering. Companion does not change it.

### Install one copy

Run `pi list` to identify your installation:

- **Already using the managed package** at `~/.local/share/pi-companion/app`? Skip to [Enable the service](#enable-the-service). For an upgrade, see [Update or remove](#update-or-remove).
- **Installed through Pi from Git?** Stop the on-demand hub and its foreground Serve command first. Run `pi remove git:github.com/KirkDiggler/pi-companion` before installing the managed copy. Do not register both.
- **First install or switching from Git:** use a trusted checkout. If you already have one, run `bash install.sh` from its root instead of cloning again.

```sh
git clone https://github.com/KirkDiggler/pi-companion.git
cd pi-companion
bash install.sh
pi list
```

The installer registers a copy under `~/.local/share/pi-companion/app`. It does not install Pi, start a service or change Tailscale settings.

### Enable the service

```sh
bash ~/.local/share/pi-companion/app/travel.sh enable
bash ~/.local/share/pi-companion/app/travel.sh status
test -S "${XDG_RUNTIME_DIR:?}/pi-companion/serve.sock" && echo 'Serve socket ready'
```

Wait for an active service and the `Serve socket ready` message. If needed, repeat the socket check after a few seconds. If it fails, inspect `journalctl --user -u pi-companion-travel.service -n 30` before continuing.

Start private Serve in the background **once**, after confirming port 443 is available:

```sh
sudo tailscale serve --bg --https=443 "unix:${XDG_RUNTIME_DIR:?}/pi-companion/serve.sock"
tailscale serve status
```

### Enroll a browser at the desktop

1. In an idle Pi terminal run `/reload`, then `/remote status`. Run `/join` if disconnected. Repeat for each session you intend to share. The service does not issue a PIN on startup.
2. In a connected terminal run `/remote pair`. On the other device, open the exact HTTPS URL shown by both Pi and Serve. **Never accept certificate warnings.** Enter the one-time PIN there.
3. Find **Browser N** on the Sessions screen. Confirm the number with `/remote devices` in Pi. For browser 2, run `/remote trust 2`. Only that PIN-paired browser can create one credential within five minutes.
4. Select **Create passkey** on the Sessions screen and complete device verification. Run `/remote passkeys` in Pi and note the credential ID. Your password manager may sync the passkey, so a credential ID is not a physical device ID.
5. Before leaving, use a fresh browser tab on a different network with Tailscale connected. Select **Unlock with passkey** and send a harmless test message. Confirm the right terminal receives it. Optionally restart the service with `systemctl --user restart pi-companion-travel.service` while at home. Unlock again and verify previously enrolled terminals return when idle.

## Lost access or a lost device

- `/remote revoke <browser-id>` ends one temporary browser session. It does **not** forget a passkey.
- `/remote forget <passkey-id>` removes that credential and ends access derived from it, including the registering browser. Also remove a lost device from Tailscale and revoke remaining PIN-only sessions. Revocation cannot recall information already displayed.
- If you lose every passkey, return to the desktop and repeat PIN pairing and enrollment. An existing passkey login alone cannot register another passkey. A changed Tailscale identity or invalid credential store needs local investigation. Do not edit the stored identity to bypass a refusal.
- `/remote disconnect` forgets one terminal’s enrollment. `/remote shutdown` stops the dashboard and clears the travel startup marker. The separate Serve route can report a proxy error while the dashboard is stopped. To restart, run the `travel.sh enable` command above. You do not need a new Serve route if it is still configured.

## Update or remove

**Update:** Save drafts and board notes. Run `/remote shutdown` from a connected Pi terminal, or `bash ~/.local/share/pi-companion/app/travel.sh disable` from the desktop if no terminal is connected. Leave the dedicated Serve route in place. From an updated, trusted checkout run `bash install.sh`. Restart idle Pi processes and resume the original conversations with `pi -r` rather than relying on `/reload` to replace cached modules. Start the service again with `bash ~/.local/share/pi-companion/app/travel.sh enable`. Check `/remote status`, use `/join` where needed and unlock with your passkey.

**Remove:** Disable the service before unregistering the extension. Only turn off the HTTPS route below if it is dedicated to Companion.

```sh
bash ~/.local/share/pi-companion/app/travel.sh disable
sudo tailscale serve --https=443 off
tailscale serve status
pi remove "$HOME/.local/share/pi-companion/app"
```

Run `/reload` in open Pi terminals. Disabling and unregistering do not delete the managed files, local artifacts or public credential records in `~/.pi/companion/travel/passkeys.json`. For details, see [Security and privacy](SECURITY.md).
