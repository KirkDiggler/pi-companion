// Pi delivers custom follow-ups to the model as user text, but preserves their type on the branch.
export const questionType = 'companion-map-question';
export const replyTool = 'reply_to_map_question';
export const linkTool = 'link_map_exchange';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function validPoint({ revision, panel, anchor, name }) {
  return (
    [revision, panel, anchor, name].every((s) => typeof s === 'string' && s.trim()) &&
    /^[a-f0-9]{40}$/.test(revision) &&
    /^[A-Za-z]\w{0,47}$/.test(panel) &&
    /^[A-Za-z]\w{0,47}(?:--[A-Za-z]\w{0,47})?$/.test(anchor)
  );
}

const validId = (id) => typeof id === 'string' && uuid.test(id);
const validReference = (ref) => validId(ref?.questionId) && validPoint(ref);
const validReply = (ref) => validReference(ref) && validId(ref.replyId);
function replyRef({ questionId, replyId, revision, panel, anchor, name }) {
  return { questionId, replyId, revision, panel, anchor, name };
}

export function mapLine(message, session, lineage) {
  if (!session) return;
  // Only registration replays a verified lineage. Keep these candidates out of live/tool history
  // until the hub has checked the selections against the child's own recovered drawings.
  function project(owner, line, fallback) {
    if (owner === session) return line;
    if (lineage?.pins.shape_map && lineage.ancestors.includes(owner))
      return { inheritedFrom: owner, line, fallback };
    return fallback;
  }
  if (
    (message.role === 'custom' || message.type === 'custom_message') &&
    message.customType === questionType &&
    typeof message.content === 'string'
  ) {
    const text = message.content;
    const match = text.match(
      /^Map question · (\S+) \/ (\S+) \/ (\S+) · questionId: (\S+)\n[^\n]+\n([^\n]+)\n[\s\S]*?\n\n([\s\S]+)$/,
    );
    const fallback = { role: 'user', text };
    if (!match) return fallback;
    const [, revision, panel, anchor, questionId, name, body] = match;
    const mapQuestion = { questionId, revision, panel, anchor, name };
    if (!validReference(mapQuestion) || !body.trim() || body.length > 4000) return fallback;
    return project(message.details?.session, { role: 'user', text: body, mapQuestion }, fallback);
  }
  if (message.role !== 'toolResult' || message.isError !== false) return;
  if (message.toolName === linkTool) {
    const link = message.details?.mapLink;
    if (!link || !validPoint(link) || !validReply(link.source)) return;
    const { source, revision, panel, anchor, name } = link;
    if (source.revision === revision) return;
    return project(link.session, {
      role: 'assistant',
      text: `Context only · ${source.name} · ${source.revision.slice(0, 7)}`,
      mapLink: { source: replyRef(source), revision, panel, anchor, name },
    });
  }
  const receipt = message.details?.mapReply;
  if (message.toolName !== replyTool || !validReply(receipt)) return;
  const { answer } = receipt;
  if (typeof answer !== 'string' || !answer.trim() || answer.length > 4000) return;
  return project(receipt.session, { role: 'assistant', text: answer, mapReply: replyRef(receipt) });
}

export function resolveQuestion(history, questionId) {
  const matches = history.filter(
    (line) => line?.role === 'user' && !line.inherited && line.mapQuestion?.questionId === questionId,
  );
  if (!questionId || matches.length !== 1 || !validReference(matches[0].mapQuestion))
    throw Error('Unknown or ambiguous map question on this branch. Use the exact questionId.');
  return matches[0].mapQuestion;
}

export function resolveExchange(history, questionId, replyId) {
  const question = resolveQuestion(history, questionId);
  const matches = history.filter(
    (line) => line?.role === 'assistant' && !line.inherited && line.mapReply?.replyId === replyId,
  );
  const reply = matches[0]?.mapReply;
  if (
    matches.length !== 1 ||
    !validReply(reply) ||
    !Object.keys(question).every((key) => reply[key] === question[key])
  )
    throw Error('Unknown or ambiguous map exchange on this branch. Check questionId and replyId.');
  return reply;
}
