export const activityHeadings = Object.freeze(['Reviewing documentation', 'Checking configuration', 'Comparing options', 'Investigating a problem', 'Editing files', 'Running tests', 'Verifying changes']);
const approved = new Set(activityHeadings);
const actions = Object.freeze({ read: 'Reading a file', bash: 'Running a command', edit: 'Editing a file', write: 'Writing a file', update_page: 'Page update', update_section: 'Page update', update_shape_map: 'Map update' });
const safeTarget = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._ -]{0,63}$/.test(value) && !value.endsWith(' ');
// Only fixed action/heading labels and explicitly approved targets cross the bridge.
export function activity({ resolveTarget } = {}) {
  const calls = new Map();
  let latest = null, next = 0;
  const recent = [];
  let groups = [], current = null, focus = false;
  const pending = new Map();
  const newGroup = () => ({ heading: 'Activity', items: [] });
  const record = (text) => { recent.unshift(text); if (recent.length > 20) recent.pop(); };
  const label = (name) => (name === 'update_page' || name === 'update_section') ? 'Page update' :
    name === 'update_shape_map' ? 'Map update' : 'Tool';
  function finish(call, error, interrupted = false) {
    if (call.label !== 'Tool') {
      call.item.receipt = call.ack === true ? 'updated' : call.ack === false ? 'unchanged' : call.ack === 'failed' ? 'failed' : 'unknown';
      const subject = call.label === 'Page update' ? 'Page' : 'Map';
      latest = call.ack === true ? `${subject} updated` :
        call.ack === false ? `${subject} unchanged` :
        call.ack === 'failed' ? `${subject} update failed` : `${subject} update outcome unknown`;
      record(latest);
    } else {
      const outcome = interrupted ? 'Tool outcome unknown' : error ? 'Tool failed' : 'Tool finished';
      record(outcome);
      if (error && !latest?.endsWith(' update outcome unknown')) latest = 'Tool failed';
    }
  }
  return {
    turn() { current = null; focus = false; },
    batch() { current = null; },
    start(id, name, args, cwd) {
      if (name === 'public_activity_heading') { current = newGroup(); pending.set(id, current); return; }
      if (!current) current = newGroup();
      focus = true;
      const item = { label: Object.hasOwn(actions, name) ? actions[name] : 'Tool', status: 'in progress' };
      if (['read', 'edit', 'write'].includes(name) && typeof args?.path === 'string' && typeof resolveTarget === 'function') {
        try { const target = resolveTarget(cwd, args.path); if (safeTarget(target)) item.target = target; } catch { /* fail closed */ }
      }
      if (!current.items.length) { groups.unshift(current); if (groups.length > 8) groups.pop(); }
      current.items.push(item);
      if (current.items.length > 20) current.items.shift();
      calls.set(id, { label: label(name), number: ++next, item });
    },
    heading(id, value) { const group = pending.get(id); if (group && approved.has(value)) group.heading = value; },
    ack(id, result) {
      const call = calls.get(id);
      if (call && call.label !== 'Tool' && [true, false, 'failed'].includes(result)) call.ack = result;
    },
    end(id, error) {
      pending.delete(id);
      const call = calls.get(id);
      if (!call) return;
      calls.delete(id);
      call.item.status = error ? 'failed' : 'finished';
      finish(call, error);
    },
    interrupt() {
      for (const call of calls.values()) { call.item.status = 'not completed'; finish(call, false, true); }
      pending.clear(); current = null; focus = false;
      calls.clear();
    },
    reset() { calls.clear(); pending.clear(); groups = []; current = null; focus = false; recent.length = 0; latest = null; next = 0; },
    view() { return { active: [...calls.values()].slice(0, 20).map((call) => `${call.label} ${call.number}`), latest, recent: [...recent], focus, groups: groups.filter(group => group.items.length).map(group => ({ heading: group.heading, items: group.items.map(item => ({ ...item })) })) }; },
  };
}
