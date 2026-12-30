import {
  base64UrlDecode,
  base64UrlEncode,
  hmacSha256Hex,
  timingSafeEqualString,
} from './auth.js';
import { parseGitHubOwnerRepo } from './sources.js';

const GITHUB_API = 'https://api.github.com';
const OIDC_ISSUER = 'https://token.actions.githubusercontent.com';
const OIDC_JWKS_URL = `${OIDC_ISSUER}/.well-known/jwks`;

function ghHeaders(token) {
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

function pemToArrayBuffer(pem) {
  const b64 = String(pem)
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, '')
    .replace(/-----END [A-Z0-9 ]+-----/g, '')
    .replace(/\s+/g, '');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

export async function signAppJwt(appId, privateKeyPem, nowSec = Math.floor(Date.now() / 1000)) {
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(JSON.stringify({
    iat: nowSec - 60,
    exp: nowSec + 540,
    iss: String(appId),
  }));
  const signingInput = `${header}.${payload}`;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(privateKeyPem),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${base64UrlEncode(new Uint8Array(sig))}`;
}

export async function getInstallationToken(env, { fetchImpl = fetch, nowSec = Math.floor(Date.now() / 1000) } = {}) {
  const cacheKey = `gh:inst_token:${env.GITHUB_APP_INSTALLATION_ID}`;
  if (env.KV) {
    const cached = await env.KV.get(cacheKey);
    if (cached) return cached;
  }

  if (!env.GITHUB_APP_ID || !env.GITHUB_APP_INSTALLATION_ID || !env.GITHUB_APP_PRIVATE_KEY) {
    throw new Error('GitHub App credentials are not configured');
  }

  const jwt = await signAppJwt(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY, nowSec);
  const res = await fetchImpl(
    `${GITHUB_API}/app/installations/${env.GITHUB_APP_INSTALLATION_ID}/access_tokens`,
    {
      method: 'POST',
      headers: ghHeaders(jwt),
    },
  );
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Failed to obtain installation token: HTTP ${res.status} ${body}`);
  }
  const data = await res.json();
  if (!data?.token) {
    throw new Error('GitHub installation token response missing token');
  }
  if (env.KV) {
    // GitHub installation tokens last 60 minutes; cache for 50 minutes.
    await env.KV.put(cacheKey, data.token, { expirationTtl: 3000 });
  }
  return data.token;
}

export async function dispatchWorkflow(
  env,
  { source, repositories, archOverrides = null, batchId, fetchImpl = fetch, nowSec = Math.floor(Date.now() / 1000) },
) {
  const token = await getInstallationToken(env, { fetchImpl, nowSec });
  const repo = env.DASH_REPO || 'zitzhen/packages-dash';
  const workflowFile = env.DASH_WORKFLOW_FILE || 'publish-source.yml';
  const ref = env.DASH_WORKFLOW_REF || 'main';
  const inputs = {
    source,
    repositories: repositories.join(','),
    batch_id: batchId,
  };
  if (archOverrides && Object.keys(archOverrides).length > 0) {
    inputs.arch_overrides = JSON.stringify(archOverrides);
  }

  const res = await fetchImpl(
    `${GITHUB_API}/repos/${repo}/actions/workflows/${encodeURIComponent(workflowFile)}/dispatches`,
    {
      method: 'POST',
      headers: {
        ...ghHeaders(token),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ref,
        return_run_details: true,
        inputs,
      }),
    },
  );

  if (res.status === 200) {
    const data = await res.json().catch(() => ({}));
    return {
      runId: data.workflow_run_id ?? null,
      runUrl: data.html_url ?? null,
    };
  }
  if (res.status === 204) {
    return { runId: null, runUrl: null };
  }
  const text = await res.text().catch(() => '');
  throw new Error(`workflow_dispatch failed: HTTP ${res.status} ${text}`);
}

export async function listWorkflowRuns(env, { status = null, perPage = 20, fetchImpl = fetch, nowSec = Math.floor(Date.now() / 1000) } = {}) {
  const token = await getInstallationToken(env, { fetchImpl, nowSec });
  const repo = env.DASH_REPO || 'zitzhen/packages-dash';
  const workflowFile = env.DASH_WORKFLOW_FILE || 'publish-source.yml';
  const params = new URLSearchParams({ per_page: String(perPage) });
  if (status) params.set('status', status);

  const res = await fetchImpl(
    `${GITHUB_API}/repos/${repo}/actions/workflows/${encodeURIComponent(workflowFile)}/runs?${params}`,
    { headers: ghHeaders(token) },
  );
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Failed to list workflow runs: HTTP ${res.status} ${body}`.trim());
  }
  const data = await res.json();
  return Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];
}

export async function listRunJobs(env, runId, { fetchImpl = fetch, nowSec = Math.floor(Date.now() / 1000) } = {}) {
  const token = await getInstallationToken(env, { fetchImpl, nowSec });
  const repo = env.DASH_REPO || 'zitzhen/packages-dash';
  const res = await fetchImpl(
    `${GITHUB_API}/repos/${repo}/actions/runs/${runId}/jobs?per_page=100`,
    { headers: ghHeaders(token) },
  );
  if (!res.ok) {
    throw new Error(`Failed to list run jobs for ${runId}: HTTP ${res.status}`);
  }
  const data = await res.json();
  return Array.isArray(data?.jobs) ? data.jobs : [];
}

export async function verifyWebhookSignature(rawBody, signatureHeader, secret) {
  if (!secret || typeof signatureHeader !== 'string' || !signatureHeader.startsWith('sha256=')) {
    return false;
  }
  const provided = signatureHeader.slice('sha256='.length).toLowerCase();
  const expected = await hmacSha256Hex(secret, rawBody);
  return timingSafeEqualString(provided, expected);
}

async function fetchOidcJwks(env, { fetchImpl = fetch, forceRefresh = false } = {}) {
  const cacheKey = 'gh:oidc_jwks';
  if (env.KV && !forceRefresh) {
    const cached = await env.KV.get(cacheKey);
    if (cached) {
      try {
        return JSON.parse(cached);
      } catch {
        // fall through
      }
    }
  }
  const res = await fetchImpl(OIDC_JWKS_URL, { headers: { 'User-Agent': 'packages-dash/0.1' } });
  if (!res.ok) {
    throw new Error(`Failed to fetch GitHub OIDC JWKS: HTTP ${res.status}`);
  }
  const jwks = await res.json();
  if (env.KV) {
    await env.KV.put(cacheKey, JSON.stringify(jwks), { expirationTtl: 3600 });
  }
  return jwks;
}

/**
 * Verify a GitHub Actions OIDC JWT presented by publish / publish-log-repo jobs.
 * Enforces RS256 signature against GitHub's JWKS, issuer, audience, expiry,
 * and repository === env.DASH_REPO.
 */
export async function verifyGitHubOidcToken(
  token,
  env,
  { fetchImpl = fetch, nowSec = Math.floor(Date.now() / 1000) } = {},
) {
  if (typeof token !== 'string') {
    throw new Error('Missing OIDC token');
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed OIDC JWT');
  }
  const [rawHeader, rawPayload, rawSig] = parts;
  let header;
  let claims;
  try {
    header = JSON.parse(new TextDecoder().decode(base64UrlDecode(rawHeader)));
    claims = JSON.parse(new TextDecoder().decode(base64UrlDecode(rawPayload)));
  } catch {
    throw new Error('Invalid OIDC JWT encoding');
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported OIDC JWT algorithm or missing kid');
  }

  let jwks = await fetchOidcJwks(env, { fetchImpl, forceRefresh: false });
  let jwk = (jwks?.keys ?? []).find((k) => k.kid === header.kid);
  if (!jwk) {
    jwks = await fetchOidcJwks(env, { fetchImpl, forceRefresh: true });
    jwk = (jwks?.keys ?? []).find((k) => k.kid === header.kid);
  }
  if (!jwk) {
    throw new Error(`Unknown OIDC signing key: ${header.kid}`);
  }

  const key = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  const valid = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    key,
    base64UrlDecode(rawSig),
    new TextEncoder().encode(`${rawHeader}.${rawPayload}`),
  );
  if (!valid) {
    throw new Error('Invalid OIDC JWT signature');
  }

  if (claims.iss !== OIDC_ISSUER) {
    throw new Error(`Unexpected OIDC issuer: ${claims.iss}`);
  }
  const expectedAud = env.DASH_ORIGIN || 'https://dash.zitzhen.cn';
  const audOk = Array.isArray(claims.aud) ? claims.aud.includes(expectedAud) : claims.aud === expectedAud;
  if (!audOk) {
    throw new Error(`Unexpected OIDC audience: ${claims.aud}`);
  }
  if (typeof claims.exp !== 'number' || claims.exp <= nowSec) {
    throw new Error('Expired OIDC JWT');
  }
  if (typeof claims.nbf === 'number' && claims.nbf > nowSec + 60) {
    throw new Error('OIDC JWT not yet valid');
  }
  const expectedRepo = env.DASH_REPO || 'zitzhen/packages-dash';
  if (claims.repository !== expectedRepo) {
    throw new Error(`OIDC repository mismatch: ${claims.repository}`);
  }
  return claims;
}

export async function exchangeOAuthCode(env, code, { fetchImpl = fetch } = {}) {
  const res = await fetchImpl('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': 'packages-dash/0.1',
    },
    body: JSON.stringify({
      client_id: env.GITHUB_OAUTH_CLIENT_ID,
      client_secret: env.GITHUB_OAUTH_CLIENT_SECRET,
      code,
    }),
  });
  if (!res.ok) {
    throw new Error(`OAuth token exchange failed: HTTP ${res.status}`);
  }
  const data = await res.json();
  if (!data?.access_token) {
    throw new Error(data?.error_description || data?.error || 'OAuth access_token missing');
  }
  return data.access_token;
}

export async function fetchOAuthUser(accessToken, { fetchImpl = fetch } = {}) {
  const res = await fetchImpl(`${GITHUB_API}/user`, {
    headers: ghHeaders(accessToken),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch GitHub user: HTTP ${res.status}`);
  }
  return res.json();
}

/**
 * Verify that the authenticated GitHub user has admin or maintain permission
 * on the upstream repository using GET /repos/{owner}/{repo}.
 */
export async function checkRepoMaintainPermission(repoUrl, accessToken, { fetchImpl = fetch } = {}) {
  const parsed = parseGitHubOwnerRepo(repoUrl);
  if (!parsed) return false;
  const res = await fetchImpl(`${GITHUB_API}/repos/${parsed.owner}/${parsed.repo}`, {
    headers: ghHeaders(accessToken),
  });
  if (!res.ok) return false;
  const data = await res.json().catch(() => null);
  const perms = data?.permissions;
  return Boolean(perms && (perms.admin === true || perms.maintain === true));
}
