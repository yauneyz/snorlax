// Block/allow list entry matching — the extension's copy of `host_matches` in
// native/engine/src/policy_match.rs (keep the two in step; tests/electron/unit/extension-rules
// covers this side). Pure, no `chrome.*`.
//
// An entry is one of:
//   * a domain, "reddit.com" or "*.reddit.com": the domain and its subdomains;
//   * a glob, any other "*", which matches any run of characters, dots included ("reddit.*",
//     "*bet*.com");
//   * a regex, "/…/", case-insensitive and unanchored over the host.
// Every kind covers subdomains: it matches a host when it matches the host or any parent domain.
//
// Concatenated into the background and site-content bundles (scripts/build-extension.mjs), so
// top-level names here must not collide with any other module's.

/** @param {string} entry */
export function patternRegexSource(entry) {
  const p = String(entry || '').trim();
  return p.length > 2 && p.startsWith('/') && p.endsWith('/') ? p.slice(1, -1) : null;
}

/** @param {string} entry @returns {'domain'|'glob'|'regex'} */
export function patternKind(entry) {
  if (patternRegexSource(entry) !== null) return 'regex';
  return String(entry || '').trim().replace(/^\*\./, '').includes('*') ? 'glob' : 'domain';
}

/** "*.Reddit.com." → "reddit.com" */
export function patternDomainBase(entry) {
  return String(entry || '').trim().toLowerCase().replace(/^\*\./, '').replace(/\.+$/, '');
}

/** A glob lowercased, `**` collapsed, the redundant leading "*." dropped. */
export function patternGlobBody(entry) {
  return String(entry || '')
    .trim()
    .toLowerCase()
    .replace(/\.+$/, '')
    .replace(/^\*\./, '')
    .replace(/\*{2,}/g, '*');
}

function patternEscapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A glob body as a regex source matching exactly a host ("*" spans any host characters). */
export function patternGlobToRegexSource(body) {
  return body.split('*').map(patternEscapeRegex).join('[^/?#:@]*');
}

const patternCompiled = new Map();

function patternCompile(kind, body) {
  const key = `${kind}:${body}`;
  if (patternCompiled.has(key)) return patternCompiled.get(key);
  if (patternCompiled.size > 1024) patternCompiled.clear();
  let re;
  try {
    re = kind === 'glob' ? new RegExp(`^${patternGlobToRegexSource(body)}$`) : new RegExp(body, 'i');
  } catch {
    re = null; // matches nothing; the desktop rejects invalid regexes before they reach a policy
  }
  patternCompiled.set(key, re);
  return re;
}

/** `host` and each parent domain, longest first. */
function patternHostAndParents(host) {
  const out = [host];
  for (let i = host.indexOf('.'); i >= 0; i = host.indexOf('.', i + 1)) out.push(host.slice(i + 1));
  return out;
}

/**
 * Does `hostname` match list `entry`?
 * @param {string} hostname
 * @param {string} entry
 */
export function hostMatchesEntry(hostname, entry) {
  const host = String(hostname || '').toLowerCase().replace(/\.+$/, '');
  if (!host) return false;
  const kind = patternKind(entry);
  if (kind === 'domain') {
    const base = patternDomainBase(entry);
    return base !== '' && (host === base || host.endsWith(`.${base}`));
  }
  const re = patternCompile(kind, kind === 'glob' ? patternGlobBody(entry) : patternRegexSource(entry));
  return !!re && patternHostAndParents(host).some((h) => re.test(h));
}

/** @param {string} hostname @param {string[]} entries */
export function hostMatchesAnyEntry(hostname, entries) {
  return (entries || []).some((entry) => hostMatchesEntry(hostname, entry));
}
