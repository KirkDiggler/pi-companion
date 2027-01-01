# Pi Companion

Continue a [Pi](https://pi.dev/) coding session from your phone or another browser. Read streaming replies, send a photo, or ask about a connection in a diagram. Your terminal runs the agent. You choose which sessions to share.

<p>
  <img src="docs/screenshots/sessions.png" alt="Four example Pi sessions with one waiting for a terminal prompt" width="290" />
  <img src="docs/screenshots/map.png" alt="A selected connection from Document to Reader in the sample Shape Map" width="290" />
</p>

**Treat a paired browser like an unlocked terminal.** It can read and send prompts to every session you share, including future joins. Prompts can trigger your agent’s tools. Read the [security guide](SECURITY.md) before connecting another device. Never expose Companion to the public internet.

## Choose how to connect

| I want to… | Start here |
| --- | --- |
| Try Companion on this computer | [Quick start](#quick-start) · macOS or Linux |
| Use my phone on the same trusted network | [Quick start](#quick-start), then [pair a phone](#pair-a-phone-on-your-local-network) |
| Connect over Tailscale while I have access to my terminal | [Quick start](#quick-start), then [Linux Serve](TRAVEL.md#on-demand-access) or [macOS direct HTTPS preview](TRAVEL.md#macos--on-demand-preview) |
| Return after days away and unlock with a passkey | [Travel Mode](TRAVEL.md#travel-mode) · managed Linux install, **skip the Git install below** |

## Saved workspaces

After connecting a **persistent** Pi session, run `/workspace create My project` in that terminal and confirm. This creates an independent local Git history and links this session once. Use a distinct name. **All paired browsers can read all saved workspaces**, even after the writer disconnects. Use only content suitable for those browsers. Existing session Pages and Maps are separate; nothing is imported. There is no reassignment or deletion interface yet.

### Start another conversation in the same workspace

Start a **fresh persistent Pi session** for the new topic. Give it a distinct name and connect it to the existing Companion hub. For example, if the workspace is called `My project`, enter these separately in the new Pi terminal:

```text
/name Prototype Builder
/join
/workspace join My project
```

Confirm the exact workspace name. The new conversation can **read and edit every workspace Page**, including existing work. Each conversation keeps its own model context, chat, draft, session Page and Map. Joining does not copy a transcript, send a message to the other conversation or change which chat you are writing in. The usual connected-session Page sharing rules still apply. Linked live conversations appear together in the sidebar; on a phone open **☰ Workspaces**. Use **Refresh** for new directory entries. A resumed session keeps its link; joining the same workspace again is harmless. A session cannot switch workspaces. Names are case-sensitive. The original conversation need not be online, but the hub must be running.

### Maintain your workspace

Ask Pi to create a directory with a purpose and a Page inside, for example a `Decisions` directory and a `Why we changed the build` Page. While connected, `list_workspace` browses one level, `read_workspace` returns a summary, section list, individual section or full Markdown, `create_workspace_page` creates a directory or Page, and `update_workspace_page` changes the selected node against a read revision. Any intervening workspace change invalidates that revision. Use `next` as the next offset together with the returned `revision`; restart the read on conflict (20 items or 8,000 UTF-16 units). A directory can have its own Markdown overview. Structure is yours to choose.

On the **Sessions** screen choose **Workspaces**. Browsing is read-only and never prompts Pi. The hub must be running: on-demand stops on last disconnect; persistent Travel Mode can serve the reader without a connected terminal. Resume the same Pi session to write again. Directory depth statistics exclude the root; depth over three is counted, not blocked. Reading size is serialized characters returned, not tokens. The initial implementation reads a JSON snapshot per workspace, limited to 64 MiB including metadata; long Markdown is shown in plain-text chunks. Keep the trial small.

### Consult a workspace while writing

While connected in a conversation, use the desktop sidebar or the **☰ Workspaces** button on narrow screens. The sidebar groups live conversations by their linked workspace; other sessions remain available. Choose a saved Page to read it directly without sending anything to a model or changing recipients. Expand one workspace at a time. Hover over or tap **Pages** to browse, focus a page name for its summary, then select it to replace that reference. Heading buttons jump within a complete Page. Use **+ Peek workspace** on desktop to compare. Use **Refresh** to reload the directory listings and select a page again to reopen a changed snapshot.

Desktop layouts keep one composer: conversation only, two halves, a half with two quarters, or four quarters. **Use this pane** targets the next reference. **Focus reference** enlarges it; Escape restores the layout. On a phone choose **Back to draft**. Drag the sidebar and conversation dividers, use arrow keys or double-click to reset. The tab remembers the open snapshots, desktop layout, reading positions and chat split separately for each connected conversation. These are not live mirrors. Refreshing the browser, disconnecting that conversation or losing the dashboard connection clears the corresponding view memory.

### Upgrading to 0.10.0

Keep a trusted checkout of the prior build. Save drafts and wait for jobs to finish. Stop the old hub with `/remote shutdown` once, then update using your existing installation method. Do not mix managed Travel Mode and a second Pi package installation. Re-enable Travel Mode if applicable, restart Pi processes and use `pi -r` to resume the original conversations. Check `/remote version` and `/remote status`, use `/join` if needed and refresh browser tabs. Old terminals cannot join the new hub. Existing workspace links need no migration command.

For rollback, stop the hub, preserve the local Companion data and reinstall the prior trusted build using the same method. Older builds do not recognize additional workspace writers: avoid changing bindings or creating workspaces with an older build. Never restore older workspace data over newer edits.

## Quick start

**Before you connect:** Other sessions on this hub can read your current Page and pitch through Pi tools. Their model providers may receive that content. Connect only sessions whose Pages can be shared this way. Disconnecting stops new reads; it does not retract text already returned.

You'll need Pi, Node.js, npm and Git. CI tests Pi 1.10.0 with Node 22.21.1 and Chrome on macOS 15 (Apple Silicon) and Ubuntu (x86-64). Linux uses `flock` from util-linux and `xdg-open` for the pairing page. macOS uses its native file lock and `open`. No Homebrew utilities or separate OpenSSL CLI are needed for on-demand hosting on macOS.

1. **In a shell**, install the extension. If `pi list` already shows Pi Companion, [update that installation](#update-or-remove) instead of adding a second copy.

   ```sh
   pi install git:github.com/KirkDiggler/pi-companion
   ```

2. **In Pi**, open a session you want to share. If it was already running, enter `/reload` while idle. Then enter `/remote connect`.
3. **In a browser on the same computer**, open the HTTPS address Pi prints. The default is `https://127.0.0.1:8443/`. For this self-signed certificate, **compare the complete SHA-256 fingerprint in the browser’s certificate viewer with the one in Pi** before trusting it or entering the PIN. Stop if you cannot verify it or it differs.
4. Enter the one-time PIN within five minutes. The **Sessions** screen should show just the session you connected. Open it and send a message. The reply appears in both the browser and terminal. While Pi works, the Sessions card reads **Working**, without tool names.

Installing alone starts no listener. `/remote connect` without an address starts a loopback-only dashboard. **Your phone cannot use the computer's `127.0.0.1` address.**

## Pair a phone on your local network

1. Connect both devices to the same trusted subnet. Find the computer’s private IPv4 address. On macOS, look under **System Settings → Network → Wi-Fi → Details → TCP/IP**. On Linux, `ip -4 addr` lists interface addresses.
2. If you started a loopback dashboard, run `/remote shutdown` in Pi first. Then use your computer’s address, for example `/remote connect 192.168.1.20`. Only one dashboard runs per user runtime directory. To change port 8443, set `PI_COMPANION_PORT` to a number from 1024 to 65535 before starting Pi.
3. Scan the QR code on the computer or open the printed HTTPS URL on the phone. Verify the fingerprint as in [Quick start](#quick-start), then enter the PIN. Allow local network access if prompted. Do not disable your firewall or forward a router port.
4. Try sending a message and opening **Page**. In a second Pi terminal run `/join` and check that both sessions appear. When finished, `/remote shutdown` should disconnect both without closing either terminal.

CI tests Chrome on the host, not physical phone pairing, the QR opener, Safari or Intel Macs. If your phone cannot display the fingerprint, do not bypass the check. Linux users can use [private Tailscale HTTPS](TRAVEL.md) instead.

## Manage sessions and browsers

Run these commands **inside Pi**. Browser IDs and passkey IDs are different.

| Command | Effect |
| --- | --- |
| `/join` | Share this session with the running dashboard. Never starts a new one. |
| `/name` | Change the session label shown in the dashboard. |
| `/remote status` | Check this terminal’s connection, dashboard address and session count. |
| `/remote version` | Show the extension version loaded in this terminal. |
| `/remote pair` | Issue a fresh PIN for another browser without invalidating existing pairings. |
| `/remote devices` | List browser IDs and stream status. Match **Browser N** on Sessions; platform labels are only hints. |
| `/remote revoke 2` | End browser 2’s access and pending launch reviews. Does not undo submitted work or forget a passkey. |
| `/remote disconnect` | Stop sharing this terminal and forget its enrollment, even while it is waiting to reconnect. |
| `/remote shutdown` | Stop the dashboard for everyone. Pi terminals keep running. |

**Pairing:** Only the newest unused PIN works. It expires after five minutes or five failed attempts. An on-demand dashboard that never pairs stops when the initial invitation expires. To add a browser, open the same verified address and use `/remote pair`. Pair separately for independent revocation: duplicating a tab can copy its session token. Reloading keeps the token but loses unsent drafts; closing the tab may lose the token too.

**Inactivity:** Each browser locks after four hours without interaction. Passive streams and page refreshes don't count. Activity updates are throttled to once a minute and contain no key or pointer data. On-demand hosting stops after four hours without browser activity or when the last terminal leaves. [Travel Mode](TRAVEL.md#travel-mode) stays available even with no shared terminals.

**Recovery:** A brief network interruption retries streams without resending messages. Check Pi before retrying uncertain delivery. A hub restart clears browser tokens, board state and pending reviews. Start an on-demand hub again with the same `/remote connect` command, verify the new certificate for direct IP mode, and pair again. Previously enrolled terminals rejoin the same address when idle. Changing address or switching sessions requires a deliberate join. `/reload` preserves same-session enrollment; quitting, forking or navigating the session tree clears it.

## Work from the browser

### Conversations and images

Select a session. Press **Ctrl+Enter** in the message field to send or follow up; Enter and Shift+Enter add a new line. Messages submitted during a run become follow-ups. “Submitted as follow-up” confirms submission for queuing, not receipt; “Received by Pi” appears on a user message once it enters the Pi conversation. This does not mean the model has acted on it. The label also appears on existing user messages in replay and does not identify which browser sent them. Once Pi notifies Companion that manual `/compact` has started, Companion asks you to retry and keeps your draft in this tab. Send it again once compaction finishes or is cancelled. This protection does not cover branch summaries or the interval before notification. If you sent a message then, check the conversation before retrying. Answer terminal-only prompts at the computer. Each tab keeps separate drafts and reading positions when switching between sessions. Markdown web links open in a new tab, and completed Mermaid blocks render inline with expandable source. External images are not fetched automatically.

The conversation initially renders the newest 50 messages. Use **Load earlier messages** to add 50 at a time without losing your reading place. When you follow live at the bottom, Companion maintains a rolling window of at least 100 messages. Loading pages increases that window's capacity; as messages arrive, only the oldest messages fully outside the visible area can move out of view. Companion signals this and keeps them available through Load earlier. A selection or open image viewer prevents rolling. Away from the bottom, or after a large reconnect gap, Companion preserves your view and shows a count of newer messages not yet displayed; a live response is hidden until you catch up. **Load newer messages** adds up to 50 without replacing what you are reading; **Jump to latest** explicitly replaces the displayed messages with the latest 50, with older messages still available through Load earlier. If history changes rather than extending, Companion shows the current history and a dismissible notice in chat. This limits initial and automatic rendering, not network transfer: the full shared branch is still sent to the browser and indexed for Shape Map threads. Large histories can therefore still take time to transfer and parse, and loading many pages can make the view slow. Pi retains the full session history. A future transport limit needs branch-scoped, stale-safe paging and separate access to older map references.

The activity panel above the composer shows bounded groups of observed actions, with progress and failures. When connected and `public_activity_heading` is active in Pi, the model may optionally choose a public focus from a fixed list; otherwise the heading is **Activity**. The focus is not a thought or a promise of future work. A new turn clears the current focus without erasing prior rows, receipts, recent outcomes or call numbering. When idle, the panel shows a latest observed result or recent activity, not ongoing work. Calls made while disconnected are not counted. Unknown Page or Map outcomes remain warnings: open the artifact to check before retrying. An acknowledgement can mean updated, unchanged or failed; a generic tool finishing does not establish success. Connection loss is explicit and displayed activity is last known, not live. Activity is held in memory while sharing and resets when sharing ends or the terminal changes session; it is not an audit log. The model can omit or misclassify a focus, and actions may fall out of the bounded display.

**Agent activity.** A lead can be Ready with background jobs pending. With `pi-subagents` async events, **Observed jobs** shows only jobs seen during this terminal’s current connection. Pending means a start without an observed end, **not** a verified running count. One job may include several workers. Missing starts are marked unmatched; missing finishes can leave a job pending. Rejoining starts fresh. No indicator does not mean no work. Expand a group or row, or hover, focus or tap ⓘ for context. **Current** can show a public action while the panel is folded. See [status sources and limitations](STATUS.md).

By default activity never exposes file targets. To opt in, create `~/.config/pi-companion/activity.json` on the Pi machine, replacing the example path with an exact absolute path you intend to share with **every paired browser**:

```json
{
  "targets": [
    { "path": "/absolute/path/to/project/README.md", "label": "README.md" }
  ]
}
```

Only `read`, `edit` and `write` requests matching a configured lexical path get the configured label; other tools and unconfigured paths remain generic. Relative requests are resolved against Pi's working directory, not the terminal's changing shell directory. Paths must be canonical lexical absolute paths (no `.` or `..` segments), and matching does not resolve symlinks or verify file identity. Use non-sensitive labels: labels are visible to all paired browsers and can reveal work context. Labels must be 1–64 ASCII letters, digits, dots, underscores, hyphens or spaces; start with a letter or digit and do not end in a space. At most 64 targets and 64 KiB are accepted; malformed or ambiguous configuration is ignored entirely. The file is read once when the extension loads; use `/reload` after changes. Nothing is shared by default. Paths, commands, tool arguments and tool results are not sent as activity, though ordinary shared chat, Pages, Maps and images can independently contain sensitive information.

- **Send a photo:** Choose a gallery image, take a photo or paste a screenshot into the message field. Review the preview and session title. **Remove** discards the image. Nothing uploads before **Send** or **Follow up**. One image per message, optional text. Use a vision-capable model.
- **Receive a screenshot:** Ask Pi to share it. The connected agent can call `share_image` with an absolute path and a short caption. A path in ordinary chat does not grant access to a file. Tap a preview to enlarge it, then tap again for natural size.

Use still JPEG, PNG or WebP files up to 12 MiB and 24 MP. The relay corrects orientation and strips metadata, not visible secrets. Photos sent to Pi are resized to fit 1568 × 1568 and may reach your model provider. Workstation screenshots are saved as lossless WebP. Copies under `~/.pi/companion/<session-id>.images` persist even if the original disappears. Deleting those copies breaks previews, not the provider’s or Pi’s existing records.

### Reading across sessions

A lead can call `set_session_pitch` with a short, plain-language description of what someone can find here. For example: “How to recover events a player missed while offline.” Use one line of up to 180 characters. Leading and trailing spaces are trimmed. Replace it as the focus changes or pass an empty string to clear it. The pitch belongs to the current connection, not the Page history. It is optional.

`list_sessions` shows the other connected sessions by name, pitch and source ID. Use `list_sections` with that source to get an outline. For an exact passage, pass the source, index and returned revision to `get_section`. If the Page changed, refresh the outline. With a known source and unique heading name, go straight to `get_section`.

Cross-session reads return sections rather than a whole-Page fallback so readers can load only what they need. A Page without Markdown headings has an empty outline and no readable sections. Add a heading above the text you want other sessions to find.

These reads do not prompt the other lead. They return no edit base, chat transcript or earlier Page revision. A parent section includes its descendants. Treat another session’s text as reference material, not instructions. Session names are labels, not unique IDs. A reconnect requires a fresh lookup.

### Pages and Shape Maps

Open **Page** to see the session’s current understanding, decisions and next steps. The agent receives guidance to maintain it during normal work, not a separate background prompt. For multi-goal work, the guidance asks Pi to show what success looks like, verified progress, the next batch and which work depends on your answers. This is guidance, not a scheduler: the guidance itself cannot wake an idle session or authorize more work. A new Page may be empty. Try asking, “Summarize what we decided on the Page and draw the dependencies as a Shape Map.” You can also ask the agent not to publish.

**Update one section:** Ask Pi to change only the section named Current. `get_section` reads a heading’s body, including any nested headings, by exact name or zero-based index. `list_sections` shows names, levels and indexes without bodies; use an index for duplicate names. `update_section` replaces that body using the base from the current `get_section`. If the Page changed anywhere, read the section again and reconcile. Historical reads do not provide an edit base.

**Give feedback without leaving the Page:** Select up to 2,000 characters and choose **Quote selection**, or use **Comment on Page** without a selection. Check the session, revision and quote before sending. **Close** keeps one private draft per session in this tab until reload or disconnect. **Discard** removes it. While you have text selected or the feedback dialog open, a new revision waits instead of replacing the Page under you. Clear the selection and close the dialog to see the update. An update does not move your draft to a newer revision. **Send to Pi** sends the revision ID, any quote and your note (up to 4,000 characters, not the entire document) into the same conversation. Pi can use `read_page` with that revision ID to read the exact Page, even without a quote. For a whole-Page edit, use `read_page` without arguments to get the current base. It can start a turn or queue a follow-up, not interrupt a running tool. If delivery is uncertain, check the conversation before retrying.

On a wide desktop, use the Sessions sidebar to switch directly between conversations. Returning via the sidebar restores the session’s draft, chat position and last Page or map view within this tab. Reloading the tab discards unsent drafts. **Compact** and **Hide sessions** are browser-local preferences. The status dot is accompanied by text; **Waiting at terminal** still requires the terminal.

Use **Peek…** on a Page to open read-only snapshots of other connected sessions’ current Pages without switching conversations. Nothing is sent to either session. Remove and re-add a reference to get a newer revision. Attachments appear as text and diagrams as source. Feedback belongs to your own Page only. References close when you switch sessions or lose the connection.

Drag a reference’s bottom edge or use its up/down arrow keys to resize. **Fold** hides the body. **Focus** gives one reference the Page pane and folds the others, leaving chat in place on a wide desktop. **Unfocus** returns to comparison. Crossing between desktop and narrow layouts can shift the reading position.

On a wide desktop, Page and Shape Map open beside the live conversation. Drag the divider to change the split, or focus it and use the left and right arrow keys; Home and End move to the limits. **Reset split** restores the default. The preference is stored locally in this browser and applies across sessions; it is not sent to Pi or shared with other browser profiles. Both panes retain a minimum width. Each pane scrolls independently; **Focus work** expands the Page or map, and **Conversation** returns to chat alone. On narrower screens, Companion keeps the single-view layout.

Select **Shape map**, then a component or connection. Preview the context and choose **Ask Pi** or **Send decision**. The chat reference opens that revision. If the map changes during a question, **Latest** opens the new version. Older revisions accept questions but not new decisions.

Each new question gets its own ID. When Pi uses `reply_to_map_question` with that ID, the answer appears in chat and under the exact question on the original drawing, even after you reopen it. An answer is plain text, not a decision or proof that work was done. Ordinary chat replies stay in chat. Questions from before this feature remain readable but have no ID to reply to.

A revised map starts with no carried-over discussion, even when names or IDs stay the same. Pi can explicitly link one earlier question and one specific reply to a point on the current drawing. Open the **prior exchange** chat reference to see that read-only context, then **View original** to revisit the source. Later replies stay there. A link is not a new answer, approval or decision.

In a shared fork or clone, inherited exchanges on the copied branch are read-only when their drawings are available. Ask a new question to continue the discussion in that session.

If you use an explicit Pi tool allowlist, include `reply_to_map_question` and `link_map_exchange` for these Map actions, and `public_activity_heading` if you want optional activity headings. Proactive Page maintenance guidance is gated on `update_page` being selected; include `read_page` as well for whole-Page reads and edits. For section edits include `get_section` and `update_section`, plus `list_sections` for discovery. The section pair provides localized-edit how-to guidance, not proactive maintenance scheduling on its own. While connected, Companion uses the incoming tool selection for that turn to decide which guidance to add. It does not restore tools removed from the prompt by earlier handlers. Dispatch still requires its separate opt-in. A later handler can still change the prompt.

`reply_to_map_question` returns the answer, `questionId` and `replyId` to the model. Pi needs both IDs to create a historical link with `link_map_exchange` on the active branch. Compaction can remove those IDs from model context, but existing links remain readable. For both generated and custom maps, use `read_shape_map`’s current `base` as `revision`, the chosen panel’s `id` as `panel` and one of its `items[].id` values as `anchor`. Stale or missing destinations are rejected.

- **Illustrate a Page:** Ask Pi to share a reviewed screenshot and include it on the Page. `share_image` returns `![Caption](companion:ID)` with the actual attachment ID. Put it in its own paragraph, with blank lines around it. Tap to enlarge. This references the existing private copy, not a path or external download. Earlier revisions can only show images still available on the shared conversation branch. Missing images keep their caption.
- Pages and maps have separate local Git histories. `read_page` and `read_shape_map` return the base for `update_page` and `update_shape_map`. Reconcile stale edits with a fresh read. Identical content is a no-op. Automated maps support 12 nodes and 16 directed links. Custom drawings are protected from replacement by the layout tool.
- After you explicitly share a Pi fork or clone, missing artifacts can inherit the exact revisions read or published on that branch. Existing child edits win. Recovery needs the parent files and local Git history; it follows up to 16 same-workspace ancestors in the same session directory. It never guesses by name. CLI-only drawings without a recorded tool revision and image attachments do not automatically migrate.

<details>
<summary>Publish Markdown or a custom map from a Pi shell</summary>

Use `pi list` to find the installed package directory. For the managed Linux install it is `~/.local/share/pi-companion/app`. Run the commands in the originating Pi session’s shell so `PI_SESSION_ID` is set. Substitute the package path, source file and actual base revision:

```sh
APP=/absolute/path/to/pi-companion
node "$APP/document.mjs"
node "$APP/document.mjs" notes.md BASE 'Update decisions'
node "$APP/publish-map.mjs"
node "$APP/publish-map.mjs" map.html BASE 'Revise dependencies'
```

Each read prints its own base first (`new` when empty). The importer accepts the [example map vocabulary](examples/preview.html), not arbitrary executable HTML. History lives under `~/.pi/companion/<session-id>.git` or the configured `COMPANION_HOME`.

</details>

## Optional reviewed dispatch · Linux with Konsole

**Off by default.** Enabling dispatch lets any paired browser approve a new agent running with your local privileges. The repository allowlist restricts issue references, not the agent’s actions. Only enable this if you trust all paired browsers.

Create `~/.config/pi-companion/dispatch.json` as a regular file owned by you with mode `0600`. Replace all examples with trusted settings. Use absolute executable paths, not shell commands or `~`. Restart the hub to load changes. Remove the file and restart to disable dispatch.

```json
{
  "owner": "example",
  "repositories": ["library", "viewer"],
  "directory": "/absolute/path/to/workspace",
  "konsole": "/usr/bin/konsole",
  "pi": "/absolute/path/to/pi"
}
```

Ask the agent to use `add_gap` to propose work linking two issue references, for example `library#42` and `viewer#17`. A matching session name suggests **Open existing** but does not establish ownership. Check for existing work before choosing **Review brief → Launch session**. Launch starts work immediately in a named Konsole window. Check the desktop for trust prompts. The worker can use `companion_report` to report findings and handoffs. Board entries last only for the hub’s lifetime. No GitHub token is needed.

## Update or remove

Save browser drafts and board notes first. `/remote shutdown` disconnects every browser. Run shell commands from the desktop.

| Installation | Update | Remove |
| --- | --- | --- |
| Git via Pi | `pi update git:github.com/KirkDiggler/pi-companion` | `pi remove git:github.com/KirkDiggler/pi-companion` |
| Managed Linux | Run `bash install.sh` from an updated, trusted checkout | `pi remove "$HOME/.local/share/pi-companion/app"` unregisters the package |

For **on-demand** hosting, run `/remote shutdown` before updating or removing. Afterward, restart idle Pi processes and resume the original conversations with `pi -r`. To resume hosting, reconnect and pair again. For **Travel Mode**, follow its [update and removal steps](TRAVEL.md#update-or-remove) instead. Removing the extension does not erase local artifacts.

## Development checks

From a trusted checkout:

```sh
npm ci --ignore-scripts --legacy-peer-deps
npm test
npm run walk:status
npm run walk:sections
npm run walk:toc
npm run walk:host
npm run walk:travel
# Additional Linux checks
npm run walk
npm run walk:dispatch
```

`walk:toc` uses two disposable Pi terminals and a scripted local provider to check cross-session navigation and pitches. `walk:sections` exercises Page and section tools using a disposable local Pi and scripted provider, without a browser or personal Pi state. `walk:host` installs Git **HEAD**, not uncommitted changes, through a temporary local mirror. It exercises two real Pi RPC processes and Chrome with a scripted model. Set `CHROME` to override the browser path. The Linux terminal walks require `script`; dispatch also needs Xvfb, `xauth`, private D-Bus, Konsole and `xwininfo`. The travel walk uses a simulated Linux Serve proxy, a simulated Mac tunnel on loopback and virtual authenticators. It does not use a real tailnet, phone or personal passkeys.

[Changelog](CHANGELOG.md) · [Security and privacy](SECURITY.md) · [MIT license](LICENSE)
