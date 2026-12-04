import { normalizeDomain, type NormalizeDomainOptions } from '@talysman/core/browser';

/**
 * Count every pasted or imported entry, using the same normalization as the policy service.
 * `raw` is already split into candidates (see `parseDomainRules`).
 */
export function prepareDomainPaste(
  raw: string[],
  existing: string[],
  room: number,
  options: NormalizeDomainOptions = {},
) {
  const seen = new Set(existing);
  const additions: string[] = [];
  let duplicates = 0;
  let overLimit = 0;
  let invalid = 0;
  /** The first few rejected entries with their reasons, for feedback. */
  const rejected: { value: string; reason: string }[] = [];
  for (const entry of raw) {
    const normalized = normalizeDomain(entry, options);
    if ('error' in normalized) {
      invalid++;
      if (rejected.length < 3) rejected.push({ value: entry, reason: normalized.error });
      continue;
    }
    const domain = normalized.domain;
    if (seen.has(domain)) {
      duplicates++;
      continue;
    }
    seen.add(domain);
    if (additions.length >= Math.max(0, room)) {
      overLimit++;
      continue;
    }
    additions.push(domain);
  }
  return { additions, duplicates, overLimit, invalid, rejected };
}
