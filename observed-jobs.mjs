// Passive, bounded view of events seen in this session, not a job registry.
const MAX_JOBS = 256;
const MAX_ID_LENGTH = 256;
const MAX_ROWS = 24;
const ROLES = new Map([
  ['worker', 'Worker'],
  ['scout', 'Scout'],
  ['reviewer', 'Reviewer'],
]);

// A caller must explicitly mark the label. Never use task, goal, finalOutput, paths or tool arguments as display text.
function publicBrief(value) {
  if (
    typeof value !== 'string' ||
    value.length > 80 ||
    !/^Public: [A-Za-z0-9][A-Za-z0-9 .,?()'-]*(?: \| [A-Za-z0-9 .,?()'-]+)?$/.test(value)
  )
    return;
  const [purpose, info] = value.slice(8).split(' | ');
  return { purpose, ...(info ? { info } : {}) };
}
function usageFields(row, durationMs) {
  const out = [];
  const model =
    typeof row.model === 'string' &&
    /^(?:openai-codex\/)?gpt-(\d+(?:\.\d+)?)-(luna|terra|sol|astra)$/.exec(row.model);
  if (model) out.push(`${model[2][0].toUpperCase() + model[2].slice(1)} ${model[1]}`);
  else if (row.model === 'zai/glm-5.4' || row.model === 'glm-5.4') out.push('GLM 5.4');
  if (Number.isFinite(durationMs) && durationMs >= 0 && durationMs < 1e10)
    out.push(`${Math.round(durationMs / 1000)}s`);
  for (const [key, label] of [
    ['turns', 'turns'],
    ['input', 'input'],
    ['output', 'output'],
    ['cacheRead', 'cache read'],
  ]) {
    const n = row.usage?.[key];
    if (Number.isSafeInteger(n) && n >= 0)
      out.push(`${n.toLocaleString('en-US')} ${key === 'turns' && n === 1 ? 'turn' : label}`);
  }
  return out;
}

/** Observe pi-subagents async events for one exact session. Returns an unsubscribe function. */
export function observeJobs(events, owner, change) {
  const jobs = new Map(),
    calls = new Map(),
    receipts = new Map();
  function tool(ev) {
    if (!active || !validOwner || ev.toolName !== 'subagent' || !ev.toolCallId) return;
    if (ev.type === 'tool_execution_start') {
      if (calls.size >= 32) return;
      const args = ev.args ?? {};
      const list = Array.isArray(args.tasks) ? args.tasks.slice(0, MAX_ROWS) : [args];
      const labels = new Map();
      for (const item of list) {
        const label = item?.label,
          brief = publicBrief(label);
        if (brief) labels.set(label, brief);
      }
      calls.set(ev.toolCallId, labels);
      return;
    }
    if (ev.type !== 'tool_execution_end' || !calls.has(ev.toolCallId)) return;
    const labels = calls.get(ev.toolCallId);
    calls.delete(ev.toolCallId);
    const data = ev.result?.details,
      trace = data?.workflow?.trace;
    if (!Array.isArray(data?.results) || data.results.length > MAX_JOBS) return;
    // The receipt can precede the parent start or follow a worker start.
    // Retain only approved captions, scoped to the exact workflow ID.
    let changed = false;
    const parent = jobs.get(data.runId);
    if (
      !ev.isError &&
      data.mode === 'workflow' &&
      data.toolCallId === ev.toolCallId &&
      data.asyncId === data.runId &&
      typeof data.runId === 'string' &&
      data.runId.length > 0 &&
      data.runId.length <= MAX_ID_LENGTH &&
      !parent?.ended
    ) {
      if (!parent && receipts.size < MAX_JOBS) receipts.set(data.runId, labels);
      if (parent?.name === 'Workflow') {
        parent.labels = labels;
        for (const child of jobs.values()) {
          if (child.awaiting !== data.runId) continue;
          child.brief = labels.get(child.candidate);
          delete child.awaiting;
          delete child.candidate;
          if (child.brief) changed = true;
        }
      }
    }
    const mapped = new Map();
    for (const result of data.results) {
      const id = result?.runId;
      if (jobs.has(id)) mapped.set(id, mapped.has(id) ? null : result);
    }
    for (const [id, result] of mapped) {
      if (!result) continue;
      const job = jobs.get(id);
      const matches =
        Array.isArray(trace) && trace.length <= 1024 ? trace.filter((t) => t?.runId === id) : [];
      const detail = matches.length === 1 ? matches[0] : undefined;
      const brief = labels.get(detail?.label);
      if (brief) job.brief = brief;
      job.usage = usageFields(result, detail?.durationMs);
      changed = true;
    }
    if (changed) publish();
  }
  const validOwner = typeof owner === 'string' && owner.length > 0;
  let overflow = false;
  let active = true;

  function publish() {
    let pending = 0;
    let ended = 0;
    let unmatched = 0;
    const rows = [];
    const visible = [...jobs.values()].sort(
      (a, b) => Number(a.ended) - Number(b.ended) || (a.ended ? b.slot - a.slot : a.slot - b.slot),
    );
    for (const job of visible) {
      if (job.ended) {
        ended++;
        if (!job.started) unmatched++;
      } else {
        pending++;
      }
      if (rows.length < MAX_ROWS) {
        const slot = job.slot;
        rows.push({
          slot,
          name: job.name,
          state: job.ended ? (job.failed ? 'Failed' : 'Ended') : 'Pending',
          ...(job.brief ?? (job.usage?.length ? { purpose: `Job ${slot}` } : {})),
          fields: job.usage?.length
            ? job.usage
            : [`Job ${slot}`, job.started ? 'Start seen' : 'Start not seen'],
          done: job.ended,
          warning: job.failed || !job.started,
        });
      }
    }
    const metrics = [];
    if (pending) metrics.push({ label: 'pending', value: pending, tone: 'busy' });
    metrics.push({ label: 'ended', value: ended, tone: 'plain' });
    const failed = visible.filter((j) => j.failed).length;
    if (failed) metrics.push({ label: 'failed', value: failed, tone: 'warn' });
    if (unmatched) metrics.push({ label: 'unmatched', value: unmatched, tone: 'plain' });
    // This is a flag, not a count: after saturation discarded IDs cannot be deduplicated.
    if (overflow) metrics.push({ label: 'overflow', value: 1, tone: 'plain' });
    change({
      title: 'Observed jobs',
      info: 'Only events seen since this session connected. Pending means no end was seen; starts and finishes can be missed. One job may contain multiple workers.',
      state: 'live',
      metrics,
      rows,
    });
  }

  function markOverflow() {
    if (!overflow) {
      overflow = true;
      publish();
    }
  }

  function handle(payload, started) {
    if (!active || !validOwner || !payload || typeof payload !== 'object' || payload.sessionId !== owner)
      return;
    const id = started ? payload.id : payload.runId ?? payload.id;
    if (typeof id !== 'string' || !id.length) return;
    if (id.length > MAX_ID_LENGTH) {
      markOverflow();
      return;
    }
    let job = jobs.get(id);
    if (!job) {
      // Never evict a remembered ID: otherwise a replay could be mistaken for a new job.
      if (jobs.size >= MAX_JOBS) {
        markOverflow();
        return;
      }
      job = { slot: jobs.size + 1, started: false, ended: false, failed: false, name: 'Job' };
      jobs.set(id, job);
    }
    if (started) {
      if (job.started) return;
      job.started = true;
      const origin = calls.get(payload.toolCallId);
      const parent = jobs.get(payload.parentWorkflowRunId);
      job.name = payload.mode === 'workflow' ? 'Workflow' : ROLES.get(payload.agent) ?? 'Job';
      if (job.name === 'Workflow') {
        if (!job.ended) job.labels = receipts.get(id) ?? origin;
        receipts.delete(id);
      } else if (parent?.name === 'Workflow') {
        job.brief = parent.labels?.get(payload.description);
        if (
          !parent.ended &&
          !parent.labels &&
          [...calls.values()].some((labels) => labels.has(payload.description))
        ) {
          job.awaiting = payload.parentWorkflowRunId;
          job.candidate = payload.description;
        }
      } else if (origin) job.brief = origin.get(payload.description);
      else {
        // Workflow jobs can carry a child call ID, not the outer tool call ID.
        const candidates = [...calls.values()].filter((labels) => labels.has(payload.description));
        if (candidates.length === 1) job.brief = candidates[0].get(payload.description);
      }
    } else {
      if (job.ended) return;
      job.ended = true;
      receipts.delete(id);
      delete job.labels;
      if (job.name === 'Workflow')
        for (const child of jobs.values()) {
          if (child.awaiting !== id) continue;
          delete child.awaiting;
          delete child.candidate;
        }
      job.failed = payload.success === false;
    }
    publish();
  }

  const unsubscribeStart = events.on('subagent:async-started', (payload) => handle(payload, true));
  let unsubscribeComplete;
  try {
    unsubscribeComplete = events.on('subagent:async-complete', (payload) => handle(payload, false));
  } catch (error) {
    active = false;
    unsubscribeStart();
    throw error;
  }
  function stop() {
    if (!active) return;
    active = false;
    jobs.clear();
    calls.clear();
    receipts.clear();
    try {
      unsubscribeStart();
    } finally {
      unsubscribeComplete();
    }
  }
  return Object.assign(stop, { tool });
}
