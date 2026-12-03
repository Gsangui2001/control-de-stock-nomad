import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

type ReceiptLine = {
  name?: unknown; quantity?: unknown; unit?: unknown; unitCost?: unknown;
  lineTotal?: unknown; receiptCategory?: unknown;
};
type Baseline = { version: string; salt: string; rows: string[]; signature: string };
const release = /^[0-9a-f]{40}$/;
const digest = /^[0-9a-f]{64}$/;
const mac = (secret: string, value: unknown) =>
  createHmac('sha256', secret).update(JSON.stringify(value)).digest('hex');
const label = (value: unknown) => typeof value === 'string' ? value.trim().normalize('NFC').toLowerCase() : '';
const amount = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;
function fingerprint(secret: string, salt: string, row: ReceiptLine) {
  return mac(secret, ['ticket-line-v1', salt, label(row.name), amount(row.quantity), label(row.unit),
    amount(row.unitCost), amount(row.lineTotal), label(row.receiptCategory)]);
}
function signature(secret: string, boat: string, destination: string, version: string, salt: string, rows: string[]) {
  return mac(secret, ['ticket-review-v1', boat, destination, version, salt, rows]);
}

// The client holds only per-scan opaque digests. A retry of a frozen request keeps the scan version.
export function createPhotoReviewBaseline(secret: string, boat: string, destination: string, version: string | undefined, lines: ReceiptLine[]) {
  if (!version || !release.test(version) || !Array.isArray(lines) || lines.length > 100) return undefined;
  const salt = randomBytes(16).toString('hex');
  const rows = lines.map(line => fingerprint(secret, salt, line));
  return { version, salt, rows, signature: signature(secret, boat, destination, version, salt, rows) };
}

export function measurePhotoReview(secret: string, boat: string, destination: string, proof: unknown, lines: ReceiptLine[]) {
  if (!proof || typeof proof !== 'object' || !Array.isArray(lines) || !lines.length || lines.length > 100) return null;
  const { version, salt, rows, signature: signed } = proof as Partial<Baseline>;
  if (typeof version !== 'string' || !release.test(version) || typeof salt !== 'string' || !/^[0-9a-f]{32}$/.test(salt) ||
      !Array.isArray(rows) || rows.length > 100 || rows.some(v => typeof v !== 'string' || !digest.test(v)) ||
      typeof signed !== 'string' || !digest.test(signed)) return null;
  const expected = signature(secret, boat, destination, version, salt, rows);
  if (!timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(signed, 'hex'))) return null;
  // Reordering does not create edits; each scanned occurrence can match only one confirmed line.
  const remaining = new Map<string, number>();
  for (const hash of rows) remaining.set(hash, (remaining.get(hash) || 0) + 1);
  let corrected = 0;
  for (const line of lines) {
    const hash = fingerprint(secret, salt, line);
    const n = remaining.get(hash) || 0;
    if (n) remaining.set(hash, n - 1);
    else corrected++;
  }
  return { schema: 1, version, corrected, confirmed: lines.length };
}
