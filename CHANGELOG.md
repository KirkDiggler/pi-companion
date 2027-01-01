# Changelog

This log tracks changes on the public repository’s default branch. Package versions identify source snapshots, not necessarily Git tags or GitHub releases.

## Unreleased

## 0.10.0 · Saved workspaces and conversations · 2027-01-01

- Create a named local workspace with `/workspace create <name>`. Use `/workspace join <name>` in another connected, persistent Pi conversation to share full editing access after terminal confirmation. The original session keeps its binding. Conversations keep separate histories, drafts, Pages and Maps. All paired browsers can read all saved workspaces, including after writers disconnect while the hub is running.
- Browse saved Pages beside chat. Open a Page directly, use the Pages picker to move between related topics, and choose **+ Peek workspace** for comparison. Resize the sidebar and split. Switching live conversations in one tab restores independent reference views. Narrow screens have a drawer and a return to the draft.
- Match explicitly public job captions to observed workflows and delayed children. Show available usage from matching results. Detached launches may lack usage. Fix configuration loading across extension upgrades.
- **Upgrade as a unit:** terminal and hub versions must match. Save drafts, wait for idle sessions and stop the old hub before upgrading. Restart Pi processes and resume existing conversations; `/reload` can retain old modules. Refresh paired browsers. See [upgrade and rollback](README.md#upgrading-to-0100) before linking additional writers.

- Show observed background jobs, independently collapsible status groups, row information and a Current line. Optional extension snapshots support locally approved counters. Lifecycle events alone cannot establish a complete running count.

- Compare read-only Page snapshots with **Peek…** without changing the conversation. Resize, fold or focus a reference while working on a draft.

- Switch sessions from a compact or collapsible desktop sidebar with status, draft markers and per-session reading positions.

- **Sharing change:** Sessions connected to the same hub can read each other’s current Page sections, including through different model providers. `list_sessions` lists other connected sessions and their optional one-line pitches. Use `set_session_pitch` to describe your own session. Disconnecting ends new reads, not access to previously returned text.

- List, read and replace individual Page sections by heading name or index. A stale edit requires a fresh section read. Companion now uses the incoming turn’s tool selection rather than restoring tools from the previous runtime loadout.

- Keep selected Page text and its original revision available for feedback when an update arrives. The latest Page waits until the selection and feedback dialog are clear.

- Send or follow up from the message field with Ctrl+Enter; Enter and Shift+Enter still add new lines.
- Use Pi’s current active selection each run when restoring Companion Page, Map, dispatch and activity tools and adding their guidance, rather than retaining the first run’s selection. While connected, an earlier handler’s prompt-only removal of an active Companion tool may be re-added; dispatch still requires separate opt-in.
- Group observed session actions under optional fixed public focus headings, with progress, failure and explicit Page/Map unknowns. Current focus clears between turns; recent outcomes remain in memory while sharing. File target labels are off by default and can be explicitly configured locally for exact read/edit/write paths. A disconnected view is last known, and activity is neither complete nor durable.
- Adjust the desktop conversation/work split with a draggable, keyboard-accessible divider. Reset the split or keep the browser-local preference across sessions and reloads.
- Reduce redundant rendering when multiple assistant draft updates arrive together, while preserving conversation events and scroll behavior.
- Shared conversations initially render the newest 50 messages, with explicit earlier and newer pages. Live following rolls a window with a notice, retains the capacity of explicitly loaded pages, and removes only fully offscreen messages; an away reader's position is preserved. A clearly labeled jump replaces the displayed window only on request. Full history and map threads remain available; snapshots are not yet transfer-limited.

- Pi can answer a specific Shape Map question in place and link a selected prior exchange to a revised drawing. `reply_to_map_question` now returns JSON with `questionId`, `replyId` and `answer` to the model. Historical links show read-only context, not a new answer or approval. **View original** returns to the source revision.

- Once Pi notifies Companion of manual `/compact`, browser sends keep the draft and ask you to retry instead of reporting a dropped message as submitted or starting a turn for a map question.

- Shared conversations show a received cue on user messages that have entered Pi, distinct from queued follow-ups. A compact activity cue shows safe tool activity and the latest observed Page or Map outcome.

- Keep the conversation and composer beside the Page or Shape Map on desktop, with a focus toggle and independent scrolling. Drafts and chat position survive navigation and session switches.

- Shared sessions now receive guidance to track outcomes, evidence and which goals need your input.

- Preview on-demand macOS access with `/remote connect tailscale`. Direct HTTPS on the Mac’s tunnel address replaces the need for a Serve socket on this platform. Physical Mac-to-phone verification remains open in [#4](https://github.com/KirkDiggler/pi-companion/issues/4). Persistent Travel Mode remains Linux-only.

- Comment on a Page or quote selected text. Pi can read the exact revision you saw without overwriting later edits.

- Reorganized installation, pairing and Travel Mode instructions by use case. Removed references to versions that predate the public repository.

- View and enlarge shared screenshots directly on a session Page without loading external images.

## 0.9.0 · On-demand hosting on macOS

[PR #2](https://github.com/KirkDiggler/pi-companion/pull/2) added native macOS hub locking and desktop pairing, in-memory TLS certificates on both platforms, and Linux and macOS CI for Git installation and paired browser sessions. Managed installation, persistent Travel Mode and Konsole dispatch remain Linux-only.

## 0.8.1 · Initial public snapshot

The [first public commit](https://github.com/KirkDiggler/pi-companion/commit/238e0ff) included the multi-session dashboard, browser pairing, chat and photos, living Markdown Pages, selectable Shape Maps, branch-aware artifact recovery, optional Linux Travel Mode with passkeys, and opt-in reviewed dispatch. The project is distributed under the [MIT license](LICENSE).
