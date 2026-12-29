// Pi delivers custom follow-ups to the model as user text, but preserves their type on the branch.
export const questionType = 'companion-map-question';
export const replyTool = 'reply_to_map_question';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function validReference({ questionId, revision, panel, anchor, name }) {
  return (
    [questionId, revision, panel, anchor, name].every((s) => typeof s === 'string' && s.trim()) &&
    uuid.test(questionId) &&
    /^[a-f0-9]{40}$/.test(revision) &&
    /^[A-Za-z]\w{0,47}$/.test(panel) &&
    /^[A-Za-z]\w{0,47}(?:--[A-Za-z]\w{0,47})?$/.test(anchor)
  );
}

export function mapLine(message, session) {
  if (!session) return;
  if (
    (message.role === 'custom' || message.type === 'custom_message') &&
    message.customType === questionType &&
    typeof message.content === 'string'
  ) {
    const text = message.content;
    const match = text.match(
      /^Map question · (\S+) \/ (\S+) \/ (\S+) · questionId: (\S+)\n[^\n]+\n([^\n]+)\n[\s\S]*?\n\n([\s\S]+)$/,
    );
    if (!match || message.details?.session !== session) return { role: 'user', text };
    const [, revision, panel, anchor, questionId, name, body] = match;
    const mapQuestion = { questionId, revision, panel, anchor, name };
    if (!validReference(mapQuestion) || !body.trim() || body.length > 4000)
      return { role: 'user', text };
    return { role: 'user', text: body, mapQuestion };
  }
  if (message.role !== 'toolResult' || message.toolName !== replyTool || message.isError !== false)
    return;
  const receipt = message.details?.mapReply;
  if (!receipt || receipt.session !== session) return;
  const { questionId, replyId, revision, panel, anchor, name, answer } = receipt;
  if (
    !validReference(receipt) ||
    typeof replyId !== 'string' ||
    !uuid.test(replyId) ||
    typeof answer !== 'string' ||
    !answer.trim() ||
    answer.length > 4000
  )
    return;
  return {
    role: 'assistant',
    text: answer,
    mapReply: { questionId, replyId, revision, panel, anchor, name },
  };
}

export function resolveQuestion(history, questionId) {
  const matches = history.filter(
    (line) => line?.role === 'user' && line.mapQuestion?.questionId === questionId,
  );
  if (!questionId || matches.length !== 1 || !validReference(matches[0].mapQuestion))
    throw Error('Unknown or ambiguous map question on this branch. Use the exact questionId.');
  return matches[0].mapQuestion;
}
