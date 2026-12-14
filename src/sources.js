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
    if (byId.has(src.id)) {
      throw new Error(`Duplicate source id: ${src.id}`);
    }
    byId.set(src.id, Object.freeze({ ...src }));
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
 * Parse a Software.list text using the exact rules of parse-software-list.sh.
 * Returns [{ url, ref }].
 */
export function parseSoftwareList(text) {
  const seen = new Map();
  const entries = [];
  const lines = String(text ?? '').split(/\r?\n/);

  for (const rawLine of lines) {
    const hashIdx = rawLine.indexOf('#');
    let line = hashIdx === -1 ? rawLine : rawLine.slice(0, hashIdx);
    let fragment = '';
    if (hashIdx !== -1) {
      if (/\s$/.test(line)) {
        fragment = '';
      } else {
        const rest = rawLine.slice(hashIdx + 1);
        const commentIdx = rest.indexOf('#');
        const rawFrag = commentIdx === -1 ? rest : rest.slice(0, commentIdx);
        fragment = rawFrag.replace(/\s+/g, '');
      }
    }

    line = line.trim();
    if (!line) continue;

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

    if (seen.has(normalized)) {
      if (seen.get(normalized) !== ref) {
        throw new Error(`Conflicting duplicate entries for ${normalized} in Software.list`);
      }
      continue;
    }
    seen.set(normalized, ref);
    entries.push({ url: normalized, ref });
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
