import { parseGitHubOwnerRepo } from './sources.js';

const PRERELEASE_RE = /(^|[-._])(alpha|beta|rc|pre|preview|dev|devel|snapshot|canary|nightly)([0-9]|[-._]|$)/i;
const REF_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._/@+-]*$/;

function isDigit(code) {
  return code >= 48 && code <= 57;
}

/**
 * Compare two strings using git's version:refname ordering (numeric runs
 * compared as integers, e.g. v1.10.0 > v1.9.0; non-digits by ASCII code).
 */
export function compareVersionRefname(a, b) {
  if (a === b) return 0;
  let i = 0;
  let j = 0;
  const lenA = a.length;
  const lenB = b.length;

  while (i < lenA && j < lenB) {
    const ca = a.charCodeAt(i);
    const cb = b.charCodeAt(j);

    if (isDigit(ca) && isDigit(cb)) {
      const startA = i;
      const startB = j;
      while (i < lenA && a.charCodeAt(i) === 48) i++;
      while (j < lenB && b.charCodeAt(j) === 48) j++;
      const numStartA = i;
      const numStartB = j;
      while (i < lenA && isDigit(a.charCodeAt(i))) i++;
      while (j < lenB && isDigit(b.charCodeAt(j))) j++;

      const sigLenA = i - numStartA;
      const sigLenB = j - numStartB;
      if (sigLenA !== sigLenB) {
        return sigLenA - sigLenB;
      }
      for (let k = 0; k < sigLenA; k++) {
        const diff = a.charCodeAt(numStartA + k) - b.charCodeAt(numStartB + k);
        if (diff !== 0) return diff;
      }
      // Equal numeric value: more leading zeros sorts smaller in git versioncmp.
      const totalLenA = i - startA;
      const totalLenB = j - startB;
      if (totalLenA !== totalLenB) {
        return totalLenB - totalLenA;
      }
      continue;
    }

    if (ca !== cb) {
      return ca - cb;
    }
    i++;
    j++;
  }

  return (lenA - i) - (lenB - j);
}

export function isPrereleaseTag(tagName) {
  return PRERELEASE_RE.test(String(tagName ?? ''));
}

/**
 * Pick the newest stable tag from [{ name, sha, ... }], matching
 * resolve-upstream-ref.sh's resolve_latest_tag behavior.
 */
export function selectLatestTag(tags) {
  if (!Array.isArray(tags) || tags.length === 0) {
    return null;
  }
  const sorted = [...tags].sort((a, b) => compareVersionRefname(b.name, a.name));
  const stable = sorted.find((t) => !isPrereleaseTag(t.name));
  return stable ?? sorted[0];
}

/**
 * Parse urgency from the first stanza header of debian/changelog.
 * Mirrors `dpkg-parsechangelog -S urgency`:
 * - `urgency=high` / `urgency=HIGH` -> 'high'
 * - `urgency = high` (spaces around '=') -> 'unknown'
 * - missing urgency key -> null
 */
export function parseChangelogUrgency(text) {
  if (typeof text !== 'string' || !text.trim()) {
    return null;
  }
  const lines = text.split(/\r?\n/);
  const header = lines.find((l) => l.trim().length > 0 && !l.startsWith(' ') && !l.startsWith('\t'));
  if (!header) return null;

  const semiIdx = header.indexOf(';');
  if (semiIdx === -1) return null;

  const meta = header.slice(semiIdx + 1);
  // Look for key=value pairs separated by commas or whitespace.
  // First check malformed `urgency = ...` (whitespace around '=') -> 'unknown'.
  if (/(?:^|[,\s])urgency\s+=\s*\S/i.test(meta) || /(?:^|[,\s])urgency=\s+\S/i.test(meta)) {
    return 'unknown';
  }
  const match = /(?:^|[,\s])urgency=([^\s,;]+)/i.exec(meta);
  if (!match) return null;
  return match[1].toLowerCase();
}

export function parseUrgentUrgencies(csv = 'emergency,critical,high') {
  return new Set(
    String(csv)
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

export function isUrgentUrgency(urgency, urgentSet = parseUrgentUrgencies()) {
  if (typeof urgency !== 'string' || !urgency) return false;
  return urgentSet.has(urgency.toLowerCase());
}

function githubHeaders(token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'packages-dash/0.1',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function dereferenceTagObject(owner, repo, refObj, { fetchImpl, githubToken }) {
  let current = refObj;
  let hops = 0;
  while (current && current.type === 'tag' && hops < 5) {
    const res = await fetchImpl(
      `https://api.github.com/repos/${owner}/${repo}/git/tags/${current.sha}`,
      { headers: githubHeaders(githubToken) },
    );
    if (!res.ok) {
      throw new Error(`Failed to dereference annotated tag ${current.sha}: HTTP ${res.status}`);
    }
    const tagData = await res.json();
    current = tagData.object;
    hops++;
  }
  if (!current?.sha) {
    throw new Error('Could not resolve tag to a commit SHA');
  }
  return current.sha;
}

/**
 * Resolve a Software.list refSpec ('', 'latest-tag', 'tag=<name>', 'branch=<name>')
 * to { ref, sha } via the GitHub REST API.
 */
export async function resolveRefCommit(repoUrl, refSpec = '', { fetchImpl = fetch, githubToken = null } = {}) {
  const parsed = parseGitHubOwnerRepo(repoUrl);
  if (!parsed) {
    throw new Error(`Invalid GitHub repository URL: ${repoUrl}`);
  }
  const { owner, repo } = parsed;
  const headers = githubHeaders(githubToken);

  if (!refSpec) {
    const repoRes = await fetchImpl(`https://api.github.com/repos/${owner}/${repo}`, { headers });
    if (!repoRes.ok) {
      throw new Error(`Failed to fetch repo metadata for ${owner}/${repo}: HTTP ${repoRes.status}`);
    }
    const repoData = await repoRes.json();
    const defaultBranch = repoData.default_branch || 'main';
    const refRes = await fetchImpl(
      `https://api.github.com/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(defaultBranch)}`,
      { headers },
    );
    if (!refRes.ok) {
      throw new Error(`Failed to resolve default branch ${defaultBranch}: HTTP ${refRes.status}`);
    }
    const refData = await refRes.json();
    return { ref: defaultBranch, sha: refData.object.sha };
  }

  if (refSpec === 'latest-tag') {
    const tagsRes = await fetchImpl(
      `https://api.github.com/repos/${owner}/${repo}/git/matching-refs/tags`,
      { headers },
    );
    if (!tagsRes.ok) {
      throw new Error(`Failed to list tags for ${owner}/${repo}: HTTP ${tagsRes.status}`);
    }
    const refs = await tagsRes.json();
    const candidates = (Array.isArray(refs) ? refs : [])
      .filter((r) => typeof r.ref === 'string' && r.ref.startsWith('refs/tags/'))
      .map((r) => ({
        name: r.ref.slice('refs/tags/'.length),
        object: r.object,
        sha: r.object?.sha,
      }));
    const picked = selectLatestTag(candidates);
    if (!picked) {
      throw new Error(`${owner}/${repo} has no tags for latest-tag`);
    }
    const sha = await dereferenceTagObject(owner, repo, picked.object, { fetchImpl, githubToken });
    return { ref: picked.name, sha };
  }

  if (refSpec.startsWith('tag=')) {
    const name = refSpec.slice(4);
    if (!REF_NAME_RE.test(name)) {
      throw new Error(`Invalid tag name: ${name}`);
    }
    const refRes = await fetchImpl(
      `https://api.github.com/repos/${owner}/${repo}/git/ref/tags/${encodeURIComponent(name)}`,
      { headers },
    );
    if (!refRes.ok) {
      throw new Error(`Tag ${name} not found in ${owner}/${repo}: HTTP ${refRes.status}`);
    }
    const refData = await refRes.json();
    const sha = await dereferenceTagObject(owner, repo, refData.object, { fetchImpl, githubToken });
    return { ref: name, sha };
  }

  if (refSpec.startsWith('branch=')) {
    const name = refSpec.slice(7);
    if (!REF_NAME_RE.test(name)) {
      throw new Error(`Invalid branch name: ${name}`);
    }
    const refRes = await fetchImpl(
      `https://api.github.com/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(name)}`,
      { headers },
    );
    if (!refRes.ok) {
      throw new Error(`Branch ${name} not found in ${owner}/${repo}: HTTP ${refRes.status}`);
    }
    const refData = await refRes.json();
    return { ref: name, sha: refData.object.sha };
  }

  throw new Error(`Unknown refSpec: ${refSpec}`);
}

/**
 * Resolve ref to exact commit SHA, fetch raw debian/changelog at that SHA,
 * and determine whether urgency qualifies as urgent. Always fails closed.
 */
export async function checkPackageUrgency(
  repoUrl,
  refSpec = '',
  { fetchImpl = fetch, githubToken = null, urgentSet = parseUrgentUrgencies() } = {},
) {
  const parsed = parseGitHubOwnerRepo(repoUrl);
  if (!parsed) {
    return { urgent: false, urgency: null, commit: null, ref: null, error: 'invalid_repo_url' };
  }
  let resolved;
  try {
    resolved = await resolveRefCommit(repoUrl, refSpec, { fetchImpl, githubToken });
  } catch (err) {
    return { urgent: false, urgency: null, commit: null, ref: null, error: String(err.message || err) };
  }

  const rawUrl = `https://raw.githubusercontent.com/${parsed.owner}/${parsed.repo}/${resolved.sha}/debian/changelog`;
  try {
    const res = await fetchImpl(rawUrl, { headers: { 'User-Agent': 'packages-dash/0.1' } });
    if (!res.ok) {
      return {
        urgent: false,
        urgency: null,
        commit: resolved.sha,
        ref: resolved.ref,
        error: `changelog_http_${res.status}`,
      };
    }
    const text = await res.text();
    const urgency = parseChangelogUrgency(text);
    const urgent = isUrgentUrgency(urgency, urgentSet);
    return {
      urgent,
      urgency,
      commit: resolved.sha,
      ref: resolved.ref,
      error: null,
    };
  } catch (err) {
    return {
      urgent: false,
      urgency: null,
      commit: resolved.sha,
      ref: resolved.ref,
      error: String(err.message || err),
    };
  }
}
