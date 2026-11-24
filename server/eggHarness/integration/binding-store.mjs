import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { withFileLock } from '@deepseek-ai/dsh-atomic-write';

export function bindingStore(home) {
  const path = join(home, 'eggist-bindings.json');

  async function read() {
    let text;
    try {
      text = await readFile(path, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const data = JSON.parse(text);
    if (data?.version !== 1 || !Array.isArray(data.bindings)) {
      throw new Error('Invalid Eggist binding database');
    }
    const keys = new Set();
    const sessions = new Set();
    for (const record of data.bindings) {
      if (!record || typeof record.projectId !== 'string' || typeof record.cardId !== 'string' ||
          typeof record.sessionId !== 'string' || !['pending', 'ready'].includes(record.state) ||
          (record.state === 'ready' && (!record.messageMap || typeof record.messageMap !== 'object'))) {
        throw new Error('Invalid Eggist binding record');
      }
      const key = JSON.stringify([record.projectId, record.cardId]);
      if (keys.has(key) || sessions.has(record.sessionId)) throw new Error('Duplicate Eggist binding record');
      keys.add(key);
      sessions.add(record.sessionId);
    }
    return data.bindings;
  }

  async function write(bindings) {
    const temp = join(home, `.eggist-bindings-${randomUUID()}.tmp`);
    try {
      const handle = await open(temp, 'wx', 0o600);
      try {
        await handle.writeFile(JSON.stringify({ version: 1, bindings }));
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(temp, path);
      if (process.platform !== 'win32') {
        const directory = await open(home, 'r');
        try { await directory.sync(); } finally { await directory.close(); }
      }
    } finally {
      await rm(temp, { force: true });
    }
  }

  return {
    read,
    async transact(operation) {
      await mkdir(home, { recursive: true, mode: 0o700 });
      return withFileLock(path, async () => operation(await read(), write), { waitMs: 30000 });
    },
  };
}
