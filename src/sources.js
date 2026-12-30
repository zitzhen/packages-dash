import rawConfig from '../config/sources.json' with { type: 'json' };

const REQUIRED_FIELDS = [
  'id',
  'label',
  'description',
  'origin',
  'aptUrl',
  'gpgKeyId',
  'sourceRepo',
  'softwareListUrl',
  'logRepo',
  'secretPrefix',
];

const REPO_URL_RE = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(\.git)?\/?$/;
const REF_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._/@+-]*$/;
export const KNOWN_ARCHES = Object.freeze(['amd64', 'arm64']);
const KNOWN_ARCH_SET = new Set(KNOWN_ARCHES);

function validateSources(config) {
  if (!config || !Array.isArray(config.sources) || config.sources.length === 0) {
    throw new Error('config/sources.json must define a non-empty sources array');
  }
  const byId = new Map();
  for (const src of config.sources) {
    for (const field of REQUIRED_FIELDS) {
      if (!src[field] || typeof src[field] !== 'string' || !src[field].trim()) {
        throw new Error(`Source "${src?.id ?? '(unknown)'}" is missing required field "${field}"`);
      }
    }
    if (!/^[0-9A-F]{40}$/i.test(src.gpgKeyId)) {
      throw new Error(`Source "${src.id}" has invalid 40-hex gpgKeyId: ${src.gpgKeyId}`);
    }
    if (!Array.isArray(src.supportedArches) || src.supportedArches.length === 0) {
      throw new Error(`Source "${src.id}" is missing required non-empty array "supportedArches"`);
    }
    const archSet = new Set();
    for (const arch of src.supportedArches) {
      if (typeof arch !== 'string' || !KNOWN_ARCH_SET.has(arch)) {
        throw new Error(`Source "${src.id}" has unsupported architecture in supportedArches: ${arch}`);
      }
      archSet.add(arch);
    }
    if (!archSet.has('amd64')) {
      throw new Error(`Source "${src.id}" supportedArches must include "amd64"`);
    }
    const normalizedArches = Object.freeze(KNOWN_ARCHES.filter((a) => archSet.has(a)));
    if (byId.has(src.id)) {
      throw new Error(`Duplicate source id: ${src.id}`);
    }
    byId.set(src.id, Object.freeze({ ...src, supportedArches: normalizedArches }));
  }
  return byId;
}

const SOURCES_MAP = validateSources(rawConfig);

export function getSources() {
  return [...SOURCES_MAP.values()];
}

export function getSourceIds() {
  return [...SOURCES_MAP.keys()];
}

export function getSource(id) {
  return SOURCES_MAP.get(id) ?? null;
}

export function isValidSourceParam(value) {
  return value === 'all' || SOURCES_MAP.has(value);
}

/**
 * Normalize a GitHub repository URL supplied by an API caller.
 * Rejects any `#fragment` so callers cannot override the manifest ref.
 */
export function normalizeApiPackageUrl(raw) {
  if (typeof raw !== 'string') {
    return { ok: false, code: 'invalid_package', message: 'package must be a string' };
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, code: 'invalid_package', message: 'package is required' };
  }
  if (trimmed.includes('#')) {
    return {
      ok: false,
      code: 'ref_not_allowed',
      message: 'Callers may not specify a #ref fragment; ref is controlled by Software.list',
    };
  }
  const match = REPO_URL_RE.exec(trimmed);
  if (!match) {
    return {
      ok: false,
      code: 'invalid_package',
      message: 'Expected a GitHub HTTPS URL such as https://github.com/owner/repo',
    };
  }
  const owner = match[1];
  const repo = match[2].replace(/\.git$/, '');
  return {
    ok: true,
    url: `https://github.com/${owner}/${repo}`,
    owner,
    repo,
  };
}

export function parseGitHubOwnerRepo(url) {
  const match = REPO_URL_RE.exec(url);
  if (!match) return null;
  return {
    owner: match[1],
    repo: match[2].replace(/\.git$/, ''),
  };
}

/**
 * Validate optional `architectures` array supplied by an API caller.
 * Returns { ok: true, arches: null } when omitted (use Software.list default),
 * or { ok: true, arches: ['amd64', ...] } in canonical order.
 */
export function normalizeRequestedArches(raw) {
  if (raw === undefined || raw === null) {
    return { ok: true, arches: null };
  }
  if (!Array.isArray(raw) || raw.length === 0) {
    return {
      ok: false,
      code: 'invalid_architectures',
      message: 'architectures must be a non-empty array of supported architectures (amd64, arm64)',
    };
  }
  const seen = new Set();
  for (const item of raw) {
    if (typeof item !== 'string' || !KNOWN_ARCH_SET.has(item.trim())) {
      return {
        ok: false,
        code: 'invalid_architectures',
        message: `Unsupported architecture "${item}"; expected amd64 or arm64`,
      };
    }
    seen.add(item.trim());
  }
  return {
    ok: true,
    arches: KNOWN_ARCHES.filter((a) => seen.has(a)),
  };
}

/**
 * Resolve the effective build architectures for a (source, manifestEntry) pair.
 * - If requestedArches is null: use Software.list's arm64 flag (when supported by source).
 * - If requestedArches is specified: intersect with source.supportedArches and report any unsupported arches.
 */
export function resolveTargetArches(source, manifestEntry, requestedArches = null) {
  const supported = Array.isArray(source?.supportedArches) ? source.supportedArches : ['amd64'];
  if (!requestedArches) {
    const arches = manifestEntry?.arm64 && supported.includes('arm64') ? ['amd64', 'arm64'] : ['amd64'];
    return { arches, unsupported: [] };
  }
  const arches = requestedArches.filter((a) => supported.includes(a));
  const unsupported = requestedArches.filter((a) => !supported.includes(a));
  return { arches, unsupported };
}

/**
 * Parse a Software.list text using the exact rules of parse-software-list.sh.
 * Returns [{ url, ref, arm64 }].
 */
export function parseSoftwareList(text) {
  const seen = new Map();
  const entries = [];
  const lines = String(text ?? '').split(/\r?\n/);

  for (const rawLine of lines) {
    const rawTokens = rawLine.split(/[ \t\r]+/);
    const tokens = [];
    for (const tok of rawTokens) {
      if (!tok) continue;
      if (tok.startsWith('#')) break;
      tokens.push(tok);
    }
    if (tokens.length === 0) continue;

    const entryToken = tokens[0];
    const hashIdx = entryToken.indexOf('#');
    const line = hashIdx === -1 ? entryToken : entryToken.slice(0, hashIdx);
    const fragment = hashIdx === -1 ? '' : entryToken.slice(hashIdx + 1);

    const match = REPO_URL_RE.exec(line);
    if (!match) {
      throw new Error(`Invalid entry in Software.list: ${rawLine}`);
    }
    const normalized = `https://github.com/${match[1]}/${match[2].replace(/\.git$/, '')}`;

    let ref = '';
    if (fragment === '' || fragment === 'latest-tag') {
      ref = fragment;
    } else if (fragment.startsWith('tag=')) {
      const name = fragment.slice(4);
      if (!REF_NAME_RE.test(name)) {
        throw new Error(`Invalid tag name in Software.list: ${rawLine}`);
      }
      ref = fragment;
    } else if (fragment.startsWith('branch=')) {
      const name = fragment.slice(7);
      if (!REF_NAME_RE.test(name)) {
        throw new Error(`Invalid branch name in Software.list: ${rawLine}`);
      }
      ref = fragment;
    } else {
      throw new Error(`Unknown ref spec in Software.list: ${rawLine}`);
    }

    let arm64 = false;
    let arm64Set = false;
    for (let i = 1; i < tokens.length; i++) {
      const opt = tokens[i];
      if (opt === 'arm64=true' || opt === 'arm64=false') {
        if (arm64Set) {
          throw new Error(`Duplicate arm64 flag in Software.list: ${rawLine}`);
        }
        arm64 = opt === 'arm64=true';
        arm64Set = true;
      } else {
        throw new Error(`Unknown option '${opt}' in Software.list: ${rawLine}`);
      }
    }

    if (seen.has(normalized)) {
      const prev = seen.get(normalized);
      if (prev.ref !== ref || prev.arm64 !== arm64) {
        throw new Error(`Conflicting duplicate entries for ${normalized} in Software.list`);
      }
      continue;
    }
    seen.set(normalized, { ref, arm64 });
    entries.push({ url: normalized, ref, arm64 });
  }

  return entries;
}

const MANIFEST_CACHE_TTL = 60; // seconds

export async function fetchSourceManifest(sourceId, { fetchImpl = fetch, kv = null, bypassCache = false } = {}) {
  const source = getSource(sourceId);
  if (!source) {
    throw new Error(`Unknown source: ${sourceId}`);
  }
  const cacheKey = `manifest:${sourceId}`;
  if (kv && !bypassCache) {
    const cached = await kv.get(cacheKey);
    if (cached) {
      try {
        return JSON.parse(cached);
      } catch {
        // Ignore corrupted cache entry and refetch.
      }
    }
  }

  const res = await fetchImpl(source.softwareListUrl, {
    headers: { 'User-Agent': 'packages-dash/0.1' },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch Software.list for ${sourceId}: HTTP ${res.status}`);
  }
  const text = await res.text();
  const entries = parseSoftwareList(text);
  if (kv) {
    await kv.put(cacheKey, JSON.stringify(entries), { expirationTtl: MANIFEST_CACHE_TTL });
  }
  return entries;
}
