// A Pi fork copies a branch, not necessarily the parent's latest turn. Its tool receipts
// already pin the exact artifacts that branch saw, including pre-upgrade sessions.
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { dirname, basename, resolve } from 'node:path';

async function parentHeader(file, dir) {
  if (typeof file !== 'string' || dirname(file) !== resolve(dir) || !file.endsWith('.jsonl')) return;
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.uid !== process.getuid()) return;
    const bytes = Buffer.alloc(16384);
    const { bytesRead } = await handle.read(bytes);
    const end = bytes.subarray(0, bytesRead).indexOf(10);
    if (end < 0) return;
    const parent = JSON.parse(bytes.toString('utf8', 0, end));
    if (
      parent.type === 'session' &&
      /^[a-f0-9-]{16,64}$/i.test(parent.id) &&
      basename(file).endsWith(`_${parent.id}.jsonl`)
    )
      return parent;
  } finally {
    await handle.close();
  }
}
export async function lineage(header, dir, branch) {
  if (!header?.parentSession || !dir) return;
  const pins = {};
  for (const entry of branch) {
    const msg = entry.message;
    if (entry.type !== 'message' || msg?.role !== 'toolResult' || msg.isError) continue;
    const match = /^(read|update)_(page|shape_map)$/.exec(msg.toolName);
    const kind = match?.[2] ?? (['list_sections', 'get_section', 'update_section'].includes(msg.toolName) ? 'page' : undefined);
    if (!kind) continue;
    try {
      const { base } = JSON.parse(msg.content[0].text);
      const revision = !match && typeof base === 'string' ? base.match(/^([a-f0-9]{40}):\d+:[a-f0-9]{32}$/)?.[1] ?? base : base;
      if (/^[a-f0-9]{40}$/.test(revision)) pins[kind] = revision;
    } catch {
      /* Never infer a revision from free text. */
    }
  }
  if (!Object.keys(pins).length) return;
  const ancestors = [];
  let file = header.parentSession;
  while (file && ancestors.length < 16) {
    const parent = await parentHeader(file, dir).catch(() => undefined);
    if (!parent || parent.cwd !== header.cwd || parent.id === header.id || ancestors.includes(parent.id))
      break;
    ancestors.push(parent.id);
    file = parent.parentSession;
  }
  if (ancestors.length) return { ancestors, pins };
}
