export class BrowserProviderResponseError extends Error {
 readonly status: number;
 readonly retryAt?: number;
 constructor(message: string, status: number, retryAt?: number) {
  super(message);
  this.status = status;
  this.retryAt = retryAt;
 }
}

export function providerRetryAt(value: string|null, now = Date.now()) {
 if (!value?.trim()) return now + 60_000;
 const seconds = value.trim();
 const at = /^\d+$/.test(seconds) ?
  Math.min(Number.MAX_SAFE_INTEGER, now + Number(seconds)*1000) : Date.parse(seconds);
 // Also guard providers that send zero, a stale date or malformed metadata.
 return Number.isFinite(at) ? Math.max(now+15_000,at) : now+60_000;
}
