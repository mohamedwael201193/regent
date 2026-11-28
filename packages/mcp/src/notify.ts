// ntfy push notifications (plan 2 / 4.2). Best-effort: never throws, never
// blocks the daemon. The topic comes from REGENT_NTFY_TOPIC only; when it
// is unset, notify() is a no-op. No secret is ever sent in a notification.
import { stderr } from 'node:process';

export function ntfyTopic(): string | null {
  const t = process.env.REGENT_NTFY_TOPIC;
  return t && t.trim().length > 0 ? t.trim() : null;
}

export async function notify(message: string, title = 'Regent'): Promise<boolean> {
  const topic = ntfyTopic();
  if (!topic) return false;
  try {
    const res = await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
      method: 'POST',
      headers: { Title: title },
      body: message.slice(0, 1000),
      signal: AbortSignal.timeout(10_000),
    });
    return res.ok;
  } catch (err) {
    stderr.write(`[regent] ntfy failed: ${err instanceof Error ? err.message : String(err)}\n`);
    return false;
  }
}
