// Passive, bounded view of events seen in this session, not a job registry.
const MAX_JOBS = 256;
const MAX_ID_LENGTH = 256;
const MAX_ROWS = 24;
const ROLES = new Map([
  ['worker', 'Worker'],
  ['scout', 'Scout'],
  ['reviewer', 'Reviewer'],
]);

/** Observe pi-subagents async events for one exact session. Returns an unsubscribe function. */
export function observeJobs(events, owner, change) {
  const jobs = new Map();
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
          fields: [`Job ${slot}`, job.started ? 'Start seen' : 'Start not seen'],
          info: 'Only events seen since this session connected. Pending means no end was seen; starts and finishes can be missed. One job may contain multiple workers.',
          done: job.ended,
          warning: job.failed || !job.started,
        });
      }
    }
    const metrics = [];
    if (pending) metrics.push({ label: 'pending', value: pending, tone: 'busy' });
    metrics.push({ label: 'ended', value: ended, tone: 'plain' });
    if (unmatched) metrics.push({ label: 'unmatched', value: unmatched, tone: 'plain' });
    // This is a flag, not a count: after saturation discarded IDs cannot be deduplicated.
    if (overflow) metrics.push({ label: 'overflow', value: 1, tone: 'plain' });
    change({ title: 'Observed jobs', state: 'live', metrics, rows });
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
      job.name = ROLES.get(payload.agent) ?? 'Job';
    } else {
      if (job.ended) return;
      job.ended = true;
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
  return () => {
    if (!active) return;
    active = false;
    jobs.clear();
    try {
      unsubscribeStart();
    } finally {
      unsubscribeComplete();
    }
  };
}
