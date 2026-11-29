/**
 * Browser / Metro stub for network-body-spill.
 *
 * Metro remaps `./dist/utils/network-body-spill.js` → this stub via the
 * package.json `"browser"` field. Disk and Metro uploads stay no-ops.
 * `serializeBodyText` is pure and is what `network-log` uses to build hop
 * previews — returning undefined drops every captured body on device.
 */
import { utf8ByteLength } from './crypto-digest';

export const NETWORK_LOG_INLINE_BODY_PREVIEW_BYTES = 512_000;
export const NETWORK_BODY_SPILL_MAX_BYTES = 2_000_000;

export interface NetworkBodySpillRefs {
  requestBodyRef?: string;
  responseBodyRef?: string;
  requestBodyTruncated?: boolean;
  responseBodyTruncated?: boolean;
}

export interface ScheduleNetworkBodySpillInput {
  eventId: string;
  requestId?: string | null;
  requestBodyText?: string;
  responseBodyText?: string;
  outputDir?: string;
  metroPort?: number;
  metroBaseUrl?: string;
}

export function setNetworkBodySpillEnabled(_enabled: boolean): void {
  // Browser stub: spill disabled
}

export function isNetworkBodySpillEnabled(): boolean {
  return false;
}

export function getNetworkBodySpillSnapshot(): Record<string, string> {
  return {};
}

export function resetNetworkBodySpillRuntime(): void {
  // Browser stub: nothing to reset
}

/** Compact JSON text for a body. Same contract as the Node module (no size cap). */
export function serializeBodyText(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  let text: string;
  if (typeof value === 'string') {
    text = value;
  } else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  }
  return text || undefined;
}

/** Spill text capped at {@link NETWORK_BODY_SPILL_MAX_BYTES}. Oversized values are omitted. */
export function serializeBodyForSpill(value: unknown): string | undefined {
  const text = serializeBodyText(value);
  if (!text) return undefined;
  if (utf8ByteLength(text) <= NETWORK_BODY_SPILL_MAX_BYTES) return text;
  return undefined;
}

export function safeSpillKey(eventId: string, requestId?: string | null): string {
  const raw = (requestId?.trim() || eventId || 'hop').slice(0, 80);
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned || 'hop';
}

export function networkBodySpillRelPath(
  eventId: string,
  requestId: string | null | undefined,
  side: 'req' | 'res'
): string {
  return `bodies/${safeSpillKey(eventId, requestId)}-${side}.json`;
}

export function resolveNetworkEventBodyRelPaths(event: {
  id?: string;
  requestId?: string | null;
  requestBodyRef?: string;
  responseBodyRef?: string;
}): { req: string; res: string } {
  const id = event.id || 'hop';
  const req = event.requestBodyRef?.trim();
  const res = event.responseBodyRef?.trim();
  return {
    req: req || networkBodySpillRelPath(id, event.requestId, 'req'),
    res: res || networkBodySpillRelPath(id, event.requestId, 'res'),
  };
}

export function flushNetworkBodySpillsToDir(_atlasHtmlDir: string): number {
  return 0;
}

export function bufferNetworkBodySpill(
  _relativePath: string,
  _text: string
): string | undefined {
  return undefined;
}

export function writeNetworkBodySpillMap(
  _atlasHtmlDir: string,
  _map?: Record<string, string>
): number {
  return 0;
}

export function scheduleNetworkBodySpill(
  _input: ScheduleNetworkBodySpillInput
): NetworkBodySpillRefs {
  return {};
}
