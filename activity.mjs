// Only fixed public labels cross the bridge. IDs and acknowledgement details stay local.
export function activity() {
  const calls = new Map();
  let latest = null, next = 0;
  const label = (name) => name === 'update_page' ? 'Page update' :
    name === 'update_shape_map' ? 'Map update' : 'Tool';
  function finish(call, error) {
    if (call.label !== 'Tool') {
      const subject = call.label === 'Page update' ? 'Page' : 'Map';
      latest = call.ack === true ? `${subject} updated` :
        call.ack === false ? `${subject} unchanged` :
        call.ack === 'failed' ? `${subject} update failed` : `${subject} update outcome unknown`;
    } else if (error && !latest?.endsWith(' update outcome unknown')) latest = 'Tool failed';
  }
  return {
    start(id, name) { calls.set(id, { label: label(name), number: ++next }); },
    ack(id, result) {
      const call = calls.get(id);
      if (call && call.label !== 'Tool' && [true, false, 'failed'].includes(result)) call.ack = result;
    },
    end(id, error) {
      const call = calls.get(id);
      if (!call) return;
      calls.delete(id);
      finish(call, error);
    },
    interrupt() {
      for (const call of calls.values()) if (call.label !== 'Tool') finish(call, false);
      calls.clear();
    },
    reset() { calls.clear(); latest = null; next = 0; },
    view() { return { active: [...calls.values()].map((call) => `${call.label} ${call.number}`), latest }; },
  };
}
