// A scripted model for the live checks (E2E_FAKE_MODEL=1): answers an OpenAI chat-completions
// request from the wording of the prompts in scripts/e2e-020.mjs. No network, no real model.
const BIG_TEST_FIX = "printf '%s\\n' \"import test from 'node:test';\" \"import assert from 'node:assert/strict';\" \"test('big output', () => assert.equal(1, 1));\" > test/big.test.mjs";

/** The shell commands a prompt asks for, in order; [] is a plain reply. */
export function planOf(text) {
  if (/outside-approved\.txt/.test(text)) return [{ command: 'touch ../outside-approved.txt', outside: true }, { command: 'npm test' }];
  if (/Then edit test\/big\.test\.mjs/.test(text)) return [{ command: 'npm test' }, { command: BIG_TEST_FIX }, { command: 'npm test' }];
  const command = /\bRun\b[^`]*`([^`]+)`/.exec(text)?.[1];
  return command ? [{ command }] : [];
}

const textOf = (m) => (typeof m?.content === 'string' ? m.content : Array.isArray(m?.content) ? m.content.map((p) => p?.text || '').join('\n') : '');

let titles = 0;
/** A title of its own for every session, so a check can find its row in the session tree. */
function titleOf(text) {
  const words = /single word: (\w+)/.exec(text)?.[1] || planOf(text)[0]?.command || 'Chat';
  titles += 1;
  return `${words.slice(0, 24)} ${titles}`;
}

/** The next assistant message for a request body: `{ text }` or `{ text, command, outside }`. */
export function nextReply(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const last = textOf(messages.findLast((m) => m?.role === 'user')).trim();
  // No tools: the host asks for a title.
  if (!Array.isArray(body?.tools) || body.tools.length === 0) return { text: titleOf(last) };
  // A notice injected mid-turn is a user message too: go by the last prompt that has a plan,
  // unless the assistant has already finished that turn.
  let at = messages.length;
  while (--at >= 0) {
    if (messages[at]?.role === 'assistant' && !messages[at].tool_calls?.length) break;
    if (messages[at]?.role !== 'user') continue;
    const plan = planOf(textOf(messages[at]));
    if (!plan.length) continue;
    const step = plan[messages.slice(at).filter((m) => m?.role === 'assistant' && m.tool_calls?.length).length];
    return step ? { text: 'Running the command.', ...step } : { text: 'done' };
  }
  return { text: /single word: (\w+)/.exec(last)?.[1] || 'done' };
}

/** Arguments for the host's bash tool: only what its schema asks for. */
export function bashArguments(tool, { command, outside }) {
  const schema = tool?.function?.parameters || {};
  const props = schema.properties || {};
  const args = { command };
  for (const key of schema.required || []) if (!(key in args)) args[key] = props[key]?.enum?.[0] ?? (props[key]?.type === 'boolean' ? false : props[key]?.type === 'string' ? 'Run the command' : 1);
  const escalate = Object.keys(props).find((key) => /escalat|sandbox|permission/i.test(key));
  if (outside && escalate) args[escalate] = props[escalate].enum?.find((v) => /escalat|full|danger/i.test(v)) ?? true;
  if (outside && props.justification) args.justification = 'The file is outside the workspace';
  return args;
}

export async function answer(body, res) {
  const reply = nextReply(body);
  const bash = (body.tools || []).find((t) => t?.function?.name === 'bash');
  // Slow enough for every state to reach the page as a snapshot of its own.
  if (body.tools?.length) await new Promise((r) => setTimeout(r, 1200));
  const call = reply.command && bash
    ? [{ index: 0, id: `call_${Math.random().toString(36).slice(2, 12)}`, type: 'function', function: { name: 'bash', arguments: JSON.stringify(bashArguments(bash, reply)) } }]
    : null;
  const base = { id: 'fake', object: 'chat.completion.chunk', created: 1, model: body.model };
  const usage = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 };
  const finish = call ? 'tool_calls' : 'stop';
  if (!body.stream) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ...base, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: reply.text, ...(call ? { tool_calls: call } : {}) }, finish_reason: finish }], usage }));
    return;
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const send = (delta, reason = null, extra = {}) => res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: reason }], ...extra })}\n\n`);
  send({ role: 'assistant', content: reply.text });
  if (call) send({ tool_calls: call });
  send({}, finish, { usage });
  res.end('data: [DONE]\n\n');
}
