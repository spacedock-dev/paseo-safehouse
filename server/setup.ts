const queues = new Map<string, Promise<unknown>>();
export async function serializeSetup<T>(root: string, operation: () => Promise<T>): Promise<T> {
  const next = (queues.get(root) ?? Promise.resolve()).catch(() => {}).then(operation);
  queues.set(root, next);
  try { return await next; } finally { if (queues.get(root) === next) queues.delete(root); }
}
