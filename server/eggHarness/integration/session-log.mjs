import { createHash } from 'node:crypto';
import { SESSION_FORMAT_VERSION, Session, buildForkSeed } from '@deepseek-ai/dsh-session';
import { freezeMessage } from '@deepseek-ai/dsh-llm';
import { foldSessionTitle, normalizeSessionTitle } from '@deepseek-ai/dsh-session-title';

export function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function attachmentSummary(block) {
  const { attachmentId, name, bytes, mediaType, width, height } = block.attachment;
  return { attachmentId, name: name || '附件', size: bytes, ...(mediaType ? { mediaType, width, height } : {}) };
}

async function importAttachment(store, { name, text, reference }) {
  if (!reference) return { type: 'file', attachment: await store.saveFile({ name, data: Buffer.from(text) }) };
  if (reference.mediaType) return { type: 'image', attachment: (await store.readImage(reference)).ref };
  for await (const _chunk of store.readFileStream(reference)) {
    // Completion verifies the digest and exact byte length.
  }
  return { type: 'file', attachment: reference };
}

function textFrom(blocks, type) {
  return blocks.filter(block => block.type === type).map(block => block.text).join('');
}

function turnError(reason) {
  switch (reason.kind) {
    case 'completed':
    case 'forked': return null;
    case 'aborted': return '已停止生成';
    case 'blocked': return '请求未获准执行';
    case 'interrupted': return '生成已中断';
    case 'max-tokens': return '已达到模型输出上限';
    default: return 'Harness 请求失败，可在原生会话中查看详情';
  }
}

export function projectSession(observation, binding, state, attempt) {
  const { events, header, inheritedEventCount } = observation;
  const cutoff = Math.max(inheritedEventCount, binding?.historyCutoff || 0);
  const messages = [];
  const sourceUrls = new Map();
  const webSearchCalls = new Set();
  let user, assistant, turn;
  for (const event of events) {
    const { type, data, seq, time } = event;
    const inherited = seq < cutoff;
    if (type === 'turn/start') {
      user = assistant = undefined;
      sourceUrls.clear();
      webSearchCalls.clear();
      turn = data.turn;
    } else if (type === 'user/message' && data.source.kind === 'user' && event.surfaceOp === 'append') {
      const attachments = data.content.filter(block => block.type === 'file' || block.type === 'image').map(attachmentSummary);
      user = { id: data.id, role: 'user', text: textFrom(data.content, 'text'), atSeq: seq, time, inherited };
      if (attachments.length) user.attachments = attachments;
      if (data.source.rpcId) user.requestId = data.source.rpcId;
      messages.push(user);
    } else if (type === 'assistant/message' && event.surfaceOp === 'append') {
      const { id, content } = data.message;
      const text = textFrom(content, 'text');
      const reasoning = textFrom(content, 'reasoning');
      if (!text && !reasoning) continue;
      assistant = { id, role: 'assistant', text, atSeq: seq, time, inherited };
      if (user) assistant.replyTo = user.id;
      if (reasoning) assistant.reasoning = reasoning;
      if (sourceUrls.size) assistant.sources = [...sourceUrls.values()];
      messages.push(assistant);
    } else if (type === 'tool/call' && data.name === 'web_search') {
      webSearchCalls.add(data.callId);
    } else if (type === 'tool/result' && webSearchCalls.has(data.message.toolCallId) && Array.isArray(data.meta?.sources)) {
      for (const source of data.meta.sources) {
        if (typeof source?.url !== 'string' || !/^https?:\/\//i.test(source.url)) continue;
        const entry = { url: source.url, title: typeof source.title === 'string' ? source.title : source.url };
        if (typeof source.snippet === 'string') entry.snippet = source.snippet;
        sourceUrls.set(source.url, entry);
      }
    } else if (type === 'turn/end') {
      const error = turnError(data.reason);
      if (error && (assistant || user)) {
        if (assistant) assistant.error = error;
        else messages.push({ id: `${header.id}-turn-${data.turn}`, role: 'assistant', text: '', error,
          atSeq: seq, inherited, time, replyTo: user.id });
      }
      turn = undefined;
    }
  }
  if (turn !== undefined && assistant) assistant.pending = true;
  if (attempt && (attempt.text || attempt.reasoning)) {
    messages.push({ id: `pending-${attempt.id}`, role: 'assistant', text: attempt.text,
      ...(attempt.reasoning ? { reasoning: attempt.reasoning } : {}), ...(user ? { replyTo: user.id } : {}),
      pending: true, inherited: false });
  }
  const firstUser = messages.find(message => message.role === 'user' && !message.inherited) ??
    messages.find(message => message.role === 'user');
  const fallbackTitle = firstUser?.text.trim().slice(0, 48) || firstUser?.attachments?.[0]?.name || '新的对话';
  return {
    sessionId: header.id,
    bound: binding?.state === 'ready',
    ...(binding?.projectId ? { projectId: binding.projectId, cardId: binding.cardId } : {}),
    title: foldSessionTitle(events)?.title ?? fallbackTitle,
    parentSessionId: binding?.parentSessionId ?? header.parentSession ?? null,
    parentMessageId: binding?.parentMessageId ?? null,
    inheritedEventCount,
    messages,
    messageMap: binding?.messageMap ?? {},
    running: Boolean(state?.running || state?.queue?.length || turn !== undefined || attempt),
  };
}

export async function prepareSession(ctx, { sessionId, createdAt, title, source, boundary, history, messages }) {
  const prefixLength = source ? boundary + 1 : 0;
  const seed = source ? buildForkSeed(source.events, boundary) : [];
  const messageMap = {};
  const note = (type, data, fields) => seed.push({ seq: seed.length, time: createdAt, type, data, ...fields });
  const normalizedTitle = normalizeSessionTitle(title, 256);
  if (normalizedTitle) note('session/title', { title: normalizedTitle, messageSeqs: [], source: { kind: 'user' } });

  let turn = seed.findLast(event => event.type === 'turn/start')?.data.turn ?? 0;
  const step = 1;
  let open = false;
  function closeTurn() {
    if (!open) return;
    note('step/end', { turn, step });
    note('turn/end', { turn, reason: { kind: 'completed' } });
    open = false;
  }
  async function appendMessage(message) {
    if (message.role === 'user') closeTurn();
    if (!open) {
      note('turn/start', { turn: ++turn });
      note('step/start', { turn, step });
      open = true;
    }
    const id = digest([sessionId, message.id]).slice(0, 32);
    const content = message.text ? [{ type: 'text', text: message.text }] : [];
    const atSeq = seed.length;
    if (message.role === 'user') {
      for (const attachment of message.attachments) {
        content.push(await importAttachment(ctx.attachments, attachment));
      }
      note('user/message', freezeMessage({ id, role: 'user', content, source: { kind: 'user' } }), { surfaceOp: 'append' });
    } else {
      const reply = freezeMessage({ id, role: 'assistant', content,
        source: { kind: 'model', provider: 'eggist-import', model: 'legacy' } });
      note('assistant/message', { turn, step, message: reply, stream: [] }, { surfaceOp: 'append' });
      closeTurn();
    }
    Object.defineProperty(messageMap, message.id, { value: { id, atSeq }, enumerable: true });
  }

  for (const message of history) await appendMessage(message);
  const historyCutoff = history.length ? seed.length : 0;
  for (const message of messages) await appendMessage(message);
  closeTurn();
  if (!source) note('session/end-seed', {});

  const header = {
    version: SESSION_FORMAT_VERSION,
    id: sessionId,
    createdAt,
    cwd: source?.header.cwd ?? process.cwd(),
    isSeeded: Boolean(source),
    delegationDepth: 0,
    ...(source ? { parentSession: source.header.id } : {}),
    ...(source?.header.agentPreset ? { agentPreset: source.header.agentPreset } : {}),
  };
  const session = Session.create(sessionId, seed, header, prefixLength, ctx.sessions.messageProjections);
  return { session, events: seed, messageMap, historyCutoff };
}
