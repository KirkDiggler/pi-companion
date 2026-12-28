# Pi Companion 0.5.0 — travel mode

Use the desktop for this upgrade. Save browser drafts and any in-memory board notes first. **Stopping the current hub disconnects your phone.** Pi terminals keep running. This replaces the on-demand hub, not your Pi installation or Claude Code.

## Switch from the foreground 0.4.0 setup

1. In one connected Pi terminal: `/remote shutdown`. In the separate foreground `tailscale serve` terminal press Ctrl+C. Confirm `tailscale serve status` shows no other route on 443 and Funnel is off. Do not reset unrelated services. Only use this on a personal, trusted machine with Tailscale access restricted to your devices.
2. In Konsole, from the checked-out 0.5.0 source directory:

   ```bash
   bash install.sh
   bash ~/.local/share/pi-companion/app/travel.sh enable
   bash ~/.local/share/pi-companion/app/travel.sh status
   ```

   `enable` is a deliberate opt-in. It installs a user service and records the current Node executable. The service requires Node 22+, Tailscale signed in with HTTPS enabled, the same private DNS name and account, and systemd's user manager. `loginctl show-user "$USER" -p Linger` should say `yes` for startup without login. Neither installation nor the service modifies Tailscale, system linger or networking. Check that `systemctl --user is-active pi-companion-travel.service` reports active and `test -S "$XDG_RUNTIME_DIR/pi-companion/serve.sock"` succeeds before continuing.

3. In Konsole, explicitly enable private Serve in the background:

   ```bash
   sudo tailscale serve --bg --https=443 "unix:${XDG_RUNTIME_DIR:?}/pi-companion/serve.sock"
   tailscale serve status
   ```

   Only proxy **serve.sock**. Never expose `hub.sock`, forward a router port or use Funnel. Verify the HTTPS URL matches the one in Pi and there is no certificate warning. No separate Serve window is needed. If the URL is different or Serve was already configured for other work, stop and inspect the configuration.

4. In each Pi terminal you want to share run `/reload` while idle. Check `/remote version` (0.5.0) and `/remote status`. Use `/join` if not already connected. Older terminals must reload before joining. New or switched sessions always need explicit enrollment. A stopped session is never relaunched.
5. In a connected Pi terminal run `/remote pair`. This is the only way to get the initial PIN in travel mode. On the Pixel open the verified private URL with Tailscale on. Enter the PIN. On **Sessions**, read the browser number; check it against `/remote devices` at the desktop.
6. Run `/remote trust <browser-id>` in Pi, replacing the placeholder with that number. Only that PIN-paired browser can register one credential for five minutes. Choose **Create passkey** in Sessions and verify with Android. Check `/remote passkeys` and note the handle. The OS or password manager may sync it: a passkey handle is not a physical device ID.
7. Before leaving, close the tab, turn off Wi-Fi and open the same URL in a fresh tab. Select **Unlock with passkey**. Confirm the correct shared sessions and send a harmless test message. Try a service restart while still at home: `systemctl --user restart pi-companion-travel.service`. Reopen the page, unlock again and check idle enrolled terminals return within a few seconds. A restart clears browser tokens, dispatch tickets and board state. The four-hour inactivity lock now expires individual browser access, not the service.

## Loss, shutdown and rollback

- `/remote devices` and `/remote revoke <browser-id>` affect temporary access only. `/remote passkeys` shows durable handles and last use. `/remote forget <passkey-id>` forgets a passkey and ends all access derived from it, including the original enrolling browser. Remove a lost device from Tailscale too. Revoke any remaining PIN-only sessions. Previously displayed text cannot be recalled. Only an explicitly PIN-paired browser can register a replacement, never a passkey-only login.
- `/remote disconnect` opts out one terminal. `/remote shutdown` stops Companion and clears the travel startup marker. The private Serve route is separate and may return a proxy error until you turn it off. To restore travel mode, run `bash ~/.local/share/pi-companion/app/travel.sh enable`. With zero shared sessions, you can unlock but cannot send anything or launch Pi automatically.
- Without Pi, or before updating/removing the app, run `bash ~/.local/share/pi-companion/app/travel.sh disable`. For this dedicated 443 route only, run `sudo tailscale serve --https=443 off` and verify `tailscale serve status`. Use `/remote connect tailscale` with foreground Serve for on-demand mode, or `/remote connect <private IPv4>` for LAN mode. Public credential records remain under `~/.pi/companion/travel/passkeys.json`; no private passkeys or durable browser tokens are stored by Companion. If the user service cannot start, inspect `journalctl --user -u pi-companion-travel.service -n 30`. An identity mismatch or invalid store requires local investigation. Do not change the stored identity to bypass a refusal.
- The service does not keep Pi processes alive across logout or reboot, start remote agents automatically, or recover an offline desktop. Network, desktop power, your Tailscale session and a running Pi terminal still matter.
