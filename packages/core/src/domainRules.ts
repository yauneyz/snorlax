/**
 * Turn a pasted or imported rule list into candidate block/allow entries, one per line. The input
 * is whatever people actually have lying around: plain lists, bullet/numbered lists, hosts files
 * ("0.0.0.0 example.com"), adblock lists ("||example.com^"), dnsmasq ("address=/example.com/…"),
 * CSV-ish rows, with comments, headers, and trailing punctuation. Each candidate still goes
 * through `normalizeDomain`, which does the per-entry cleanup and validation.
 */

import { cleanDomainEntry, isRegexDomainPattern } from './policyNormalize.js';

/** Biggest file the import accepts (a large hosts file is a few MB). */
export const DOMAIN_IMPORT_MAX_BYTES = 5 * 1024 * 1024;

// Whole-line comments and headers: `#`, `!` (adblock), `//`, `;` (ini), `[Adblock Plus 2.0]`.
const COMMENT_LINE = /^(?:#|!|\/\/|;|\[)/;
// Boilerplate names every hosts file carries.
const HOSTS_BOILERPLATE = new Set([
  'localhost',
  'localhost.localdomain',
  'local',
  'broadcasthost',
  'ip6-localhost',
  'ip6-loopback',
  'ip6-localnet',
  'ip6-mcastprefix',
  'ip6-allnodes',
  'ip6-allrouters',
  'ip6-allhosts',
  '0.0.0.0',
]);
const IP_ADDRESS = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f]*:[0-9a-f:.]*(?:%\w+)?)$/i;
// List markers that survive splitting on whitespace: "-", "*", "•", "1.", "2)".
const LIST_MARKER = /^(?:[-*•·–—]|\d+[.)])$/;
const DNSMASQ_RULE = /^(?:address|server|local)=\/([^/]+)\//i;

/** Split one line into candidate entries (empty for comments and boilerplate). */
function lineEntries(rawLine: string): string[] {
  const line = rawLine.replace(/[\u200b-\u200d\u2060\ufeff]/g, '').trim();
  if (!line || COMMENT_LINE.test(line) || line.startsWith('@@')) return [];

  const cleaned = cleanDomainEntry(line);
  if (isRegexDomainPattern(cleaned)) return [cleaned];

  const dnsmasq = line.match(DNSMASQ_RULE);
  if (dnsmasq) return [dnsmasq[1]!];

  // Inline comments: "example.com  # because".
  const body = line.replace(/\s+[#!].*$/, '');
  let tokens = body.split(/[\s,;]+/).filter(Boolean);
  // hosts format: "<ip> name [aliases…]".
  if (tokens.length > 1 && IP_ADDRESS.test(tokens[0]!)) tokens = tokens.slice(1);
  return tokens.filter((token) => {
    const lower = token.toLowerCase();
    return !LIST_MARKER.test(token) && !HOSTS_BOILERPLATE.has(lower) && !IP_ADDRESS.test(token);
  });
}

/** Every candidate entry in `text`, in order (duplicates and invalid entries are the caller's). */
export function parseDomainRules(text: string): string[] {
  return String(text ?? '').split(/\r\n|\r|\n/).flatMap(lineEntries);
}
