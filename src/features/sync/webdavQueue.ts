let tail: Promise<void> = Promise.resolve();

/**
 * Serializes every WebDAV sync, whether started manually or automatically.
 * A failed operation rejects to its caller but never blocks the next one.
 */
export function runWebDavExclusively<T>(
  operation: () => Promise<T>,
): Promise<T> {
  const result = tail.then(operation, operation);
  tail = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}
