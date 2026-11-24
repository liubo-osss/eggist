import { randomUUID, timingSafeEqual } from 'node:crypto';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { isDeepStrictEqual } from 'node:util';
import { bindingStore } from './binding-store.mjs';
import { digest, prepareSession, projectSession } from './session-log.mjs';
import { preserveNativeForkLineage } from './native-fork.mjs';

const route = '/eggist-bridge';
const bodyLimit = 32 * 1024 * 1024;

export const inject = ['webServer', 'sessionController', 'sessions', 'agents', 'sessionQuery', 'sessionPersistence',
  'attachments', 'fileUploads', 'agentDefaultModel'];

class BridgeError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function required(value, label) {
  if (typeof value !== 'string' || !value.trim() || value.length > 256) {
    throw new BridgeError(400, `Invalid ${label}`);
  }
  return value;
}

function sessionId(value, label) {
  const id = required(value, label);
  if (!/^[a-z0-9][a-z0-9._~-]*$/i.test(id)) throw new BridgeError(400, `Invalid ${label}`);
  return id;
}

function attachments(input = [], allowReferences = false) {
  if (!Array.isArray(input)) throw new BridgeError(400, 'Invalid attachments');
  return input.map(attachment => {
    const name = required(attachment?.name, 'attachment name');
    if (typeof attachment.text === 'string') return { name, text: attachment.text };
    if (!allowReferences || typeof attachment.attachmentId !== 'string' ||
        !/^sha256:[a-f0-9]{64}$/.test(attachment.attachmentId) || !Number.isSafeInteger(attachment.size) || attachment.size < 0) {
      throw new BridgeError(400, 'Invalid text attachment or native attachment reference');
    }
    const reference = { attachmentId: attachment.attachmentId, name, bytes: attachment.size };
    if (attachment.mediaType !== undefined) {
      if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(attachment.mediaType) ||
          !Number.isSafeInteger(attachment.width) || attachment.width < 1 ||
          !Number.isSafeInteger(attachment.height) || attachment.height < 1) {
        throw new BridgeError(400, 'Invalid native image reference');
      }
      Object.assign(reference, { mediaType: attachment.mediaType, width: attachment.width, height: attachment.height });
    }
    return { reference };
  });
}

function oldMessages(input, ancestor = false) {
  if (!Array.isArray(input)) throw new BridgeError(400, 'Expected an array of messages');
  return input.filter(message => message && !message.pending && !message.error).map((message, index) => {
    const id = ancestor && message.id === undefined ? `ancestor-${index}` : required(message.id, 'message ID');
    const role = message.role === 'ai' ? 'assistant' : message.role;
    if (role !== 'user' && role !== 'assistant') throw new BridgeError(400, 'Invalid message role');
    const text = message.text ?? message.content ?? '';
    if (typeof text !== 'string') throw new BridgeError(400, 'Invalid message text');
    return { id, role, text, attachments: attachments(message.attachments, true) };
  });
}

async function jsonBody(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > bodyLimit) {
      req.resume();
      throw new BridgeError(413, 'Request body too large');
    }
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch { /* the same response covers malformed JSON and non-object bodies */ }
  throw new BridgeError(400, 'Expected a JSON object');
}

function reply(res, status, data) {
  if (res.destroyed) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

function result(binding) {
  return { sessionId: binding.sessionId, messageMap: binding.messageMap };
}

function eventPrefixMatches(prefix, events) {
  return events.length >= prefix.length && prefix.every((event, index) => isDeepStrictEqual(event, events[index]));
}

function anchorFor(observation, binding, messageId, atSeq) {
  const projected = projectSession(observation, binding).messages;
  const fromMap = messageId && Object.hasOwn(binding?.messageMap ?? {}, messageId) && binding.messageMap[messageId].atSeq;
  const fromMessage = messageId && observation.events.find(event =>
    (event.type === 'assistant/message' && event.data.message.id === messageId) ||
    (event.type === 'user/message' && event.data.id === messageId))?.seq;
  const messageSeq = typeof fromMap === 'number' ? fromMap : fromMessage;
  if ((messageId && messageSeq === undefined) || (messageId && atSeq !== undefined && messageSeq !== atSeq)) {
    throw new BridgeError(400, 'Invalid parent message anchor');
  }
  const boundary = atSeq ?? messageSeq;
  if (!Number.isSafeInteger(boundary) || boundary < 0 || observation.events[boundary]?.seq !== boundary) {
    throw new BridgeError(400, 'An existing parent event anchor is required');
  }
  const anchor = projected.findLast(message => message.atSeq <= boundary && !message.pending && !message.error);
  return { boundary, parentMessageId: messageId ?? anchor?.id ?? null };
}

async function persistSession(ctx, { session, events }) {
  const live = ctx.sessions.get(session.id);
  if (live) {
    using observation = await ctx.sessionQuery.observeSession(session.id, { projectionMode: 'none' });
    if (!isDeepStrictEqual(live.header, session.header) || !eventPrefixMatches(events, observation.events)) {
      throw new BridgeError(409, 'The saved native session does not match the pending binding');
    }
    if (!await ctx.sessions.flush(live)) throw new Error('Native session has no durability listener');
    return;
  }
  const stored = await ctx.sessionPersistence.stat(session.id);
  const writer = stored ? await ctx.sessionPersistence.open(session.id, 'write') :
    await ctx.sessionPersistence.create(session.header, { inheritedEventCount: session.inheritedEventCount });
  try {
    if (stored) {
      const { events: previous } = await writer.read();
      const samePrefix = previous.length <= events.length ? eventPrefixMatches(previous, events) : eventPrefixMatches(events, previous);
      if (!isDeepStrictEqual(writer.header, session.header) || writer.inheritedEventCount !== session.inheritedEventCount || !samePrefix) {
        throw new BridgeError(409, 'The saved native session does not match the pending binding');
      }
      if (previous.length < events.length) await writer.append(events.slice(previous.length));
    } else if (events.length) {
      await writer.append(events);
    }
    await writer.flush();
  } finally {
    await writer.close();
  }
}

export function apply(ctx) {
  preserveNativeForkLineage(ctx);
  const home = process.env.EGGIST_HARNESS_HOME || process.env.DSH_HOME;
  const token = process.env.EGGIST_BRIDGE_TOKEN;
  if (!home || !token) throw new Error('Eggist bridge home and token are required');
  const store = bindingStore(resolve(home));
  const bearer = Buffer.from(`Bearer ${token}`);
  const attempts = new Map();

  ctx.on('agent/assistant-stream', ({ agent, frame }) => {
    if (frame.type === 'start') {
      attempts.set(agent.id, { id: frame.attemptId, text: '', reasoning: '' });
      return;
    }
    const attempt = attempts.get(agent.id);
    if (attempt?.id !== frame.attemptId) return;
    if (frame.type === 'end') attempts.delete(agent.id);
    else if (frame.chunk.type === 'text-delta') attempt.text += frame.chunk.text;
    else if (frame.chunk.type === 'reasoning-delta') attempt.reasoning += frame.chunk.text;
  });
  ctx.on('agent/disposed', agent => attempts.delete(agent.id));

  function authorized(header) {
    if (typeof header !== 'string') return false;
    const provided = Buffer.from(header);
    return provided.length === bearer.length && timingSafeEqual(provided, bearer);
  }

  async function observe(id) {
    try {
      return await ctx.sessionQuery.observeSession(id, { projectionMode: 'none' });
    } catch (error) {
      if (error.code === 'SESSION_QUERY_SESSION_NOT_FOUND') throw new BridgeError(404, 'Native session not found');
      throw error;
    }
  }

  async function readSession(id, binding, signal) {
    const state = await ctx.sessionController.state({ sessionId: id }, signal);
    using observation = await observe(id);
    return projectSession(observation, binding, state, attempts.get(id));
  }

  async function listBindings(projectId, signal) {
    const records = await store.read();
    const observations = new Map();
    const links = new Map();
    const recorded = new Map(records.map(binding => [binding.sessionId, binding]));
    try {
      const sessions = await ctx.sessionQuery.listSessions(signal);
      const headers = sessions.map(item => item.header).filter(header => header.cwd && !header.origin);
      for (const header of headers) {
        const binding = recorded.get(header.id);
        if (binding?.state === 'pending') continue;
        try {
          const observation = await observe(header.id);
          observations.set(header.id, observation);
          if (binding) links.set(header.id, binding);
        } catch (error) {
          if (binding?.projectId === projectId && !binding.hidden) throw error;
        }
      }
      // Upstream ordinary forks retain their inherited prefix but omit the parent id.
      // A prefix shared by multiple possible parents cannot identify a link safely.
      for (const header of headers.sort((a, b) => a.createdAt - b.createdAt)) {
        if (recorded.has(header.id)) continue;
        const child = observations.get(header.id);
        if (!child) continue;
        if (!child.events.some(event => event.type === 'user/message' || event.type === 'session/title') && !header.isSeeded) continue;
        const cut = child.inheritedEventCount;
        const prefix = cut ? child.events.slice(0, cut) : [];
        const candidates = header.parentSession ? [header.parentSession].filter(id => links.has(id)) : cut ?
          [...links.keys()].filter(id => {
            const parent = observations.get(id);
            return parent.header.createdAt <= header.createdAt && eventPrefixMatches(prefix, parent.events);
          }) : [];
        const parentSessionId = candidates.length === 1 ? candidates[0] : null;
        const parentLink = links.get(parentSessionId);
        const parentMessageId = parentLink && cut ?
          anchorFor(observations.get(parentSessionId), parentLink, undefined, cut - 1).parentMessageId : null;
        links.set(header.id, { sessionId: header.id, projectId: parentLink?.projectId,
          cardId: `native-${header.id}`, parentSessionId, parentMessageId });
      }
      const bindings = [];
      for (const [id, binding] of links) {
        if (binding.hidden || (binding.projectId && binding.projectId !== projectId)) continue;
        const state = await ctx.sessionController.state({ sessionId: id }, signal);
        bindings.push(projectSession(observations.get(id), binding, state, attempts.get(id)));
      }
      return { bindings };
    } finally {
      for (const observation of observations.values()) observation[Symbol.dispose]();
    }
  }

  async function restoreBinding(records, write, record) {
    if (record.hidden) {
      const restored = { ...record };
      delete restored.hidden;
      await write(records.map(item => item === record ? restored : item));
    }
    return result(record);
  }

  function adopt(input) {
    const projectId = required(input.projectId, 'project ID');
    const cardId = required(input.cardId, 'card ID');
    const id = sessionId(input.sessionId, 'session ID');
    return store.transact(async (records, write) => {
      const card = records.find(record => record.projectId === projectId && record.cardId === cardId);
      const binding = records.find(record => record.sessionId === id);
      const sameBinding = binding && binding === card && binding.state === 'ready';
      if (!sameBinding && (binding || card)) throw new BridgeError(409, 'Native session or card already has a binding');
      const explicitLineage = input.parentSessionId != null || input.parentMessageId != null || input.atSeq !== undefined;
      if (sameBinding && !explicitLineage) return restoreBinding(records, write, binding);

      using child = await observe(id);
      if (child.header.origin || !child.header.cwd) throw new BridgeError(400, 'Only ordinary native sessions can be adopted');
      const parentSessionId = input.parentSessionId == null ? child.header.parentSession ?? binding?.parentSessionId ?? null :
        sessionId(input.parentSessionId, 'parent session ID');
      if (parentSessionId === id || (child.header.parentSession && child.header.parentSession !== parentSessionId)) {
        throw new BridgeError(400, 'Invalid native parent session');
      }
      const requestedMessage = input.parentMessageId == null ? undefined : required(input.parentMessageId, 'parent message ID');
      if (!parentSessionId && (requestedMessage !== undefined || input.atSeq !== undefined)) {
        throw new BridgeError(400, 'A parent session is required for this anchor');
      }

      let parentMessageId = null;
      let messageMap = {};
      if (parentSessionId) {
        const parentBinding = records.find(record => record.sessionId === parentSessionId);
        if (!parentBinding || parentBinding.state !== 'ready' || parentBinding.projectId !== projectId) {
          throw new BridgeError(409, 'Adopt the parent session in the same project first');
        }
        using parent = await observe(parentSessionId);
        const cut = child.inheritedEventCount;
        if (!cut || (input.atSeq !== undefined && input.atSeq !== cut - 1) ||
            !eventPrefixMatches(child.events.slice(0, cut), parent.events)) {
          throw new BridgeError(400, 'Native fork does not match the supplied parent boundary');
        }
        const anchor = anchorFor(parent, parentBinding, undefined, cut - 1);
        if (requestedMessage) {
          const requested = anchorFor(parent, parentBinding, requestedMessage);
          if (requested.boundary >= cut) {
            throw new BridgeError(400, 'Parent message does not match the native fork boundary');
          }
        }
        parentMessageId = requestedMessage ?? anchor.parentMessageId;
        messageMap = Object.fromEntries(Object.entries(parentBinding.messageMap).filter(([, message]) => message.atSeq < cut));
      }

      const live = ctx.sessions.get(id);
      if (sameBinding && binding.fingerprint) return restoreBinding(records, write, binding);
      if (!sameBinding && live && !await ctx.sessions.flush(live)) throw new Error('Native session has no durability listener');
      const adopted = { sessionId: id, projectId, cardId, parentSessionId, parentMessageId, state: 'ready', messageMap };
      if (!sameBinding) await write([...records, adopted]);
      else if (!isDeepStrictEqual(binding, adopted)) await write(records.map(record => record === binding ? adopted : record));
      return result(adopted);
    });
  }

  function detach(input) {
    const projectId = required(input.projectId, 'project ID');
    const cardId = required(input.cardId, 'card ID');
    const id = input.sessionId == null ? undefined : sessionId(input.sessionId, 'session ID');
    return store.transact(async (records, write) => {
      const record = records.find(item => item.projectId === projectId && item.cardId === cardId);
      if (!record) return { detached: false };
      if (id !== undefined && record.sessionId !== id) throw new BridgeError(409, 'Card is bound to another native session');
      if (!record.hidden) await write(records.map(item => item === record ? { ...item, hidden: true } : item));
      return { detached: true, sessionId: record.sessionId };
    });
  }

  function bind(input, kind) {
    const projectId = required(input.projectId, 'project ID');
    const cardId = required(input.cardId, 'card ID');
    return store.transact(async (records, write) => {
      const index = records.findIndex(record => record.projectId === projectId && record.cardId === cardId);
      const current = records[index];
      if (current?.state === 'ready') return restoreBinding(records, write, current);

      const title = input.title ?? '';
      if (typeof title !== 'string' || title.length > 256) throw new BridgeError(400, 'Invalid title');
      const parentSessionId = kind === 'fork' || input.parentSessionId != null ? sessionId(input.parentSessionId, 'parent session ID') : null;
      const rawAnchor = kind === 'fork' ? input.messageId : input.parentMessageId;
      const messageId = rawAnchor != null ? required(rawAnchor, 'parent message ID') : undefined;
      if (!parentSessionId && messageId) throw new BridgeError(400, 'A parent session is required for this anchor');
      const parentBinding = records.find(record => record.sessionId === parentSessionId && record.state === 'ready');
      if (parentBinding && parentBinding.projectId !== projectId) throw new BridgeError(400, 'Parent session belongs to another project');
      using source = parentSessionId ? await observe(parentSessionId) : undefined;
      const { boundary, parentMessageId } = source ? anchorFor(source, parentBinding, messageId, input.atSeq) : {};

      const messages = kind === 'import' ? oldMessages(input.messages) : [];
      const ownedIds = new Set(messages.map(message => message.id));
      const history = kind === 'import' && !source ? oldMessages(input.history ?? [], true).filter(message => !ownedIds.has(message.id)) : [];
      if (new Set([...history, ...messages].map(message => message.id)).size !== history.length + messages.length) {
        throw new BridgeError(400, 'Message IDs must be unique');
      }
      const fingerprint = digest({ kind, parentSessionId, parentMessageId, boundary, title, history, messages });
      if (current && current.fingerprint !== fingerprint) throw new BridgeError(409, 'Retry the unfinished binding with its original input');
      const intent = current ?? { projectId, cardId, state: 'pending', sessionId: `session-${randomUUID()}`,
        createdAt: Date.now(), fingerprint, parentSessionId, parentMessageId: parentMessageId ?? null };
      const prepared = await prepareSession(ctx, { ...intent, title, source, boundary, history, messages });
      const next = records.slice();
      const position = index < 0 ? next.length : index;
      if (!current) {
        next[position] = intent;
        await write(next);
      }
      await persistSession(ctx, prepared);
      using verified = await observe(intent.sessionId);
      if (!eventPrefixMatches(prepared.events, verified.events)) {
        throw new Error('Native log did not preserve the import');
      }
      const inheritedMap = Object.fromEntries(Object.entries(parentBinding?.messageMap ?? {}).filter(([, message]) => message.atSeq <= boundary));
      const committed = { ...intent, state: 'ready', historyCutoff: prepared.historyCutoff,
        messageMap: { ...inheritedMap, ...prepared.messageMap } };
      delete committed.hidden;
      next[position] = committed;
      await write(next);
      return result(committed);
    });
  }

  async function prompt(input, signal) {
    const id = sessionId(input.sessionId, 'session ID');
    const requestId = input.requestId === undefined ? randomUUID() : required(input.requestId, 'request ID');
    if (input.text !== undefined && typeof input.text !== 'string') throw new BridgeError(400, 'Invalid prompt text');
    const files = attachments(input.attachments);
    if (!input.text?.trim() && !files.length) throw new BridgeError(400, 'A prompt or attachment is required');
    if (input.model !== undefined) {
      const selection = typeof input.model === 'string' ? { provider: ctx.agentDefaultModel.currentSelection().provider, model: input.model } : input.model;
      const provider = required(selection?.provider, 'provider');
      const model = required(selection?.model, 'model');
      const reasoningEffort = selection.reasoningEffort === undefined ? undefined : required(selection.reasoningEffort, 'reasoning effort');
      await ctx.sessionController.selectModel({ sessionId: id, provider, model, reasoningEffort });
    }
    const content = input.text ? [{ type: 'text', text: input.text }] : [];
    for (const file of files) {
      const upload = await ctx.fileUploads.uploadStream({ sessionId: id, name: file.name, signal,
        data: Readable.from([Buffer.from(file.text)]) });
      content.push({ type: 'file', receiptId: upload.receiptId });
    }
    const ack = await ctx.sessionController.prompt({ sessionId: id, requestId, mode: 'queue', content }, signal);
    return { sessionId: id, requestId, ...ack };
  }

  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: route, auth: 'anonymous', async handler(req, res) {
    if (!authorized(req.headers.authorization)) return reply(res, 401, { error: 'Unauthorized' });
    const signal = new AbortController();
    res.once('close', () => { if (!res.writableFinished) signal.abort(); });
    try {
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname.slice(route.length);
      let data;
      if (req.method === 'GET' && path === '/bindings') {
        data = await listBindings(required(url.searchParams.get('projectId'), 'project ID'), signal.signal);
      } else if (req.method === 'GET' && path === '/session') {
        const id = sessionId(url.searchParams.get('sessionId'), 'session ID');
        const binding = (await store.read()).find(record => record.sessionId === id && record.state === 'ready');
        data = await readSession(id, binding, signal.signal);
      } else if (req.method === 'POST' && (path === '/import' || path === '/fork')) {
        data = await bind(await jsonBody(req), path.slice(1));
      } else if (req.method === 'POST' && path === '/adopt') {
        data = await adopt(await jsonBody(req));
      } else if (req.method === 'POST' && path === '/detach') {
        data = await detach(await jsonBody(req));
      } else if (req.method === 'POST' && path === '/prompt') {
        data = await prompt(await jsonBody(req), signal.signal);
      } else if (req.method === 'POST' && path === '/cancel') {
        const input = await jsonBody(req);
        data = ctx.sessionController.cancel({ sessionId: sessionId(input.sessionId, 'session ID') });
      } else {
        throw new BridgeError(404, 'Unknown Eggist bridge route');
      }
      reply(res, 200, data);
    } catch (error) {
      if (error instanceof BridgeError) return reply(res, error.status, { error: error.message });
      if (error.code === 'session/not-found') return reply(res, 404, { error: 'Native session not found' });
      if (error.code === 'session/model-unavailable') return reply(res, 400, { error: 'Native model unavailable' });
      if (error.code === 'session/attachment-invalid') return reply(res, 400, { error: 'Native attachment unavailable' });
      if (['ATTACHMENT_NOT_FOUND', 'ATTACHMENT_CORRUPT', 'INVALID_ATTACHMENT_REF'].includes(error.code)) {
        return reply(res, 400, { error: 'Native attachment reference unavailable' });
      }
      const locations = error.stack?.split('\n').filter(line => /^\s+at /.test(line)).slice(0, 3).join('\n');
      ctx.logger.warn('Eggist bridge request failed (%s)\n%s', error.code || error.name || 'Error', locations || '');
      reply(res, 500, { error: 'Eggist bridge operation failed' });
    }
  } }), 'Eggist binding bridge');
}
