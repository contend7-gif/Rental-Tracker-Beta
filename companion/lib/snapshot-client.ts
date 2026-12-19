export async function readSnapshotResponse<T>(request: () => Promise<Response>): Promise<T> {
  const unavailable = 'The companion could not load the latest snapshot. Try refreshing in a moment.';
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let response: Response | undefined;
    try {
      response = await request();
    } catch {
      // A brief network interruption can clear before the next attempt.
    }
    if (response?.status === 401 || response?.status === 403 || response?.redirected) {
      throw new Error('Sign in again to refresh the desktop snapshot.');
    }
    if (response?.ok) {
      const data: unknown = await response.json().catch(() => null);
      if (data && typeof data === 'object' && Object.hasOwn(data, 'snapshot')) return data as T;
    } else if (response && response.status < 500 && response.status !== 429) {
      throw new Error(unavailable);
    }
    if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 350 * (attempt + 1)));
  }
  throw new Error(unavailable);
}
