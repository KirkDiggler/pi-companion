# Activity and extension status

## What is working now?

Open a conversation. The lead’s Ready/Working status is independent of background activity. Fold the bar for counts and **Current**, or open a group and its rows. ⓘ shows extra information on hover, focus or tap; Escape dismisses it. No browser control starts or stops a job.

### Observed jobs (no setup)

Companion listens for session-matched `subagent:async-started` and `subagent:async-complete` events while the terminal is connected. Tested with `pi-subagents` 0.40.0 and 0.91.0. These are **observed jobs**, not an authoritative fleet snapshot. A foreground workflow can launch jobs that emit these events. A detached **Workflow** parent and its workers count as separate jobs. The parent retains approved labels for later worker starts until it ends or sharing stops. A pending job has no observed completion. A lost event can leave it pending. An unmatched end means the start was not seen. Ended includes failures. No events means no indicator, not zero work.

A browser refresh gets the current in-memory projection. A terminal disconnect, reload or session change discards it. The first 256 distinct IDs are retained locally for deduplication; overflow indicates incomplete coverage. At most 24 rows appear, pending first, then the most recent starts among ended jobs. Unknown roles become Job. No polling or extra model calls. The observer matches explicitly public `subagent` labels to launch descriptions or result traces. Use `Public: Check reconnect | Verify the late join count` as a label (80 characters maximum, plain English; explanation optional). The prefix opts that text into sharing with all paired browsers. Do not include private details. Unmarked labels, raw tasks, IDs and result text are not forwarded.

Matching run IDs in a `subagent` result may add recognized model names, rounded duration, turns and token counts. Detached launches that return an empty results list before completion show no usage: the later lifecycle event has no counters. Missing data is omitted. A failed count is a subset of ended jobs. A completion is not a verified finding. The Current line uses approved lead activity or a configured provider’s public description; it does not infer a background worker’s current command.

## Optional snapshots (experimental)

A cooperating Pi extension can publish complete replacement snapshots from its own current session state. A snapshot can answer a late connection that missed the start. This is **not** a feature of stock `pi-subagents` 0.40.0. No example provider is installed automatically.

Create `~/.config/pi-companion/displays.json` on the workstation only if using such an extension. Reload Pi. This example authorizes one source:

```json
{
  "checks": {
    "title": "Tests",
    "metrics": [{"key":"passed","label":"passed","tone":"ok"}, {"key":"failed","label":"failed","tone":"warn"}],
    "rows": {
      "names":["Navigation","Recovery"], "states":["Passed","Failed"],
      "done":[0], "warning":[1],
      "briefs":[["Reconnect", "Check that a late subscriber receives current counts."]],
      "fields":[{"key":"attempts","label":"attempts"}]
    }
  }
}
```

An extension listens for `companion:status:v1:request` on `pi.events` and answers on `companion:status:v1:snapshot` with an object like:

```json
{"source":"checks","passed":12,"failed":1,"rows":[{"slot":1,"name":1,"state":1,"brief":0,"attempts":2}]}
```

- Send on request, on change, and renew within 12 seconds while available. Unchanged renewals do not repaint. Silence replaces old figures with **no recent signal**. Send `{"source":"checks","unavailable":true}` for explicit unavailability, or `{"source":"checks","removed":true}` to withdraw. No initial answer means no row. Publishers must scope their data to the current Pi session. The event bus is local, not an authenticated boundary.
- Use stable positive integer slots within a source. Names, states and optional brief or choice indices are zero-based. `briefs` pairs provide a short purpose and optional ⓘ text for any type of row. Never put sensitive values in configuration. Only configured text and validated selections/counts are projected; unknown payload fields aren't forwarded.
- A metric marked `detail:true` appears only on expansion. Keep at least one summary metric. Tones are `ok`, `busy`, `warn` or plain. Fields can use `seconds:true` or a `choices` list. For optional row activity, set `rows.activity` to e.g. `{"key":"action","states":[1],"labels":["Checking results"]}` and `rows.lines` to a list of public captions. The provider selects `action` and `line` on a row and `currentSlot` on the snapshot. An active lead action takes precedence.
- Limits: 64 KiB local file, eight sources, six metrics, 24 rows, six fields per row. Use short plain labels and unique titles. Counts must be integers from 0 through 999999. Configuring source `subagents` replaces the event observer; only do so with a compatible publisher.

## Reproduce the boundary

After installing development dependencies, run `npm run walk:status` on Linux with Chrome. It exercises an already-populated test source answering at join, observer deduplication and missed starts, real hub transport, and an offline browser fixture. The snapshot assertion expects seven passed checks without a later event; removing the request must fail that assertion. No live provider, personal transcript or credentials required.
