import { AsyncLocalStorage } from 'node:async_hooks';

/** Preserve the actual fork source in the native header before its first durable write. */
export function preserveNativeForkLineage(ctx) {
  const requests = new AsyncLocalStorage();
  const controller = ctx.sessionController;
  const agents = ctx.agents;
  const originalFork = controller.fork;
  const originalCreate = agents.create;
  function fork(request, ...rest) {
    return requests.run(request.sessionId, () => originalFork.call(this, request, ...rest));
  }
  function create(options, ...rest) {
    const parentSession = requests.getStore();
    if (parentSession && options.meta?.isSeeded && !options.parentAgent && !options.meta.origin &&
        options.inheritedEventCount !== undefined && options.seed) {
      options = { ...options, meta: { ...options.meta, parentSession } };
    }
    return originalCreate.call(this, options, ...rest);
  }
  controller.fork = fork;
  agents.create = create;
  ctx.on('dispose', () => {
    if (controller.fork === fork) controller.fork = originalFork;
    if (agents.create === create) agents.create = originalCreate;
    requests.disable();
  });
}
