/** All outbound calls to third-party APIs go through here so tests can substitute a fake (nothing in the test-suite touches the real internet). */
export const net = {
  fetch: (url: string, init?: RequestInit): Promise<Response> => globalThis.fetch(url, { signal: AbortSignal.timeout(15_000), ...init }),
};
