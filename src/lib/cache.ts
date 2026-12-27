/**
 * Remembers one answer for a while. Callers that arrive while it is being worked out share the same
 * work instead of all asking the database at once. A failure is not remembered.
 */
export function remember<T>(ms: number, load: () => Promise<T>): () => Promise<T> {
  let value: Promise<T> | undefined;
  let until = 0;
  return () => {
    if (!value || Date.now() >= until) {
      until = Date.now() + ms;
      const started = load();
      value = started;
      started.catch(() => {
        if (value === started) value = undefined;
      });
    }
    return value;
  };
}
