import test from 'node:test';
import assert from 'node:assert/strict';

import {
  compareVersionRefname,
  isPrereleaseTag,
  selectLatestTag,
  parseChangelogUrgency,
  parseUrgentUrgencies,
  isUrgentUrgency,
  resolveRefCommit,
  checkPackageUrgency,
} from '../src/ref-resolver.js';
import { parseSoftwareList, normalizeApiPackageUrl } from '../src/sources.js';

test('parseSoftwareList matches parse-software-list.sh rules', () => {
  const manifest = `
# A comment line.
https://github.com/zitzhen/patchsplit
https://github.com/zitzhen/GitTune#tag=v1.6.2
https://github.com/zitzhen/kzhento-installer-prompt#latest-tag
https://github.com/Iamliuxiaozhen/ddm-sync#branch=dev
https://github.com/win12-online/win12-desktop   # a trailing comment stays a comment
`;
  const items = parseSoftwareList(manifest);
  const byUrl = Object.fromEntries(items.map((i) => [i.url, i.ref]));
  assert.deepEqual(byUrl, {
    'https://github.com/zitzhen/patchsplit': '',
    'https://github.com/zitzhen/GitTune': 'tag=v1.6.2',
    'https://github.com/zitzhen/kzhento-installer-prompt': 'latest-tag',
    'https://github.com/Iamliuxiaozhen/ddm-sync': 'branch=dev',
    'https://github.com/win12-online/win12-desktop': '',
  });

  // Malformed refs are rejected
  for (const bad of [
    'https://github.com/zitzhen/GitTune#bogus',
    'https://github.com/zitzhen/GitTune#tag=',
    'https://github.com/zitzhen/GitTune#tag=../etc',
    'https://github.com/zitzhen/GitTune#branch=-rf',
  ]) {
    assert.throws(() => parseSoftwareList(bad), /Invalid|Unknown/);
  }

  // Duplicate with different ref is rejected; identical duplicate collapses
  assert.throws(() => parseSoftwareList(
    'https://github.com/zitzhen/patchsplit#tag=v1.0.0\nhttps://github.com/zitzhen/patchsplit#tag=v1.1.0\n',
  ));
  assert.equal(
    parseSoftwareList(
      'https://github.com/zitzhen/patchsplit#tag=v1.0.0\nhttps://github.com/zitzhen/patchsplit#tag=v1.0.0\n',
    ).length,
    1,
  );
});

test('normalizeApiPackageUrl rejects fragments from callers', () => {
  assert.deepEqual(normalizeApiPackageUrl('https://github.com/zitzhen/patchsplit.git/'), {
    ok: true,
    url: 'https://github.com/zitzhen/patchsplit',
    owner: 'zitzhen',
    repo: 'patchsplit',
  });
  const bad = normalizeApiPackageUrl('https://github.com/zitzhen/patchsplit#branch=evil');
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'ref_not_allowed');
});

test('compareVersionRefname orders numeric versions like git version:refname', () => {
  assert.ok(compareVersionRefname('v1.10.0', 'v1.9.0') > 0);
  assert.ok(compareVersionRefname('v2.0.0', 'v1.99.9') > 0);
  assert.ok(compareVersionRefname('v1.2.0', 'v1.1.0') > 0);
  assert.equal(compareVersionRefname('v1.5.1', 'v1.5.1'), 0);
});

test('selectLatestTag excludes prereleases and falls back if only prereleases exist', () => {
  const tags = [
    { name: 'v0.9.0', sha: 'aaa' },
    { name: 'v1.0.0', sha: 'bbb' },
    { name: 'v1.0.0-rc1', sha: 'ccc' },
    { name: 'v1.1.0', sha: 'ddd' },
    { name: 'v1.1.0-rc2', sha: 'eee' },
    { name: 'v1.2.0', sha: 'fff' },
    { name: 'v2.0.0-beta', sha: 'ggg' },
    { name: 'v1.10.0', sha: 'hhh' },
  ];
  assert.equal(isPrereleaseTag('v2.0.0-beta'), true);
  assert.equal(isPrereleaseTag('v1.1.0-rc2'), true);
  assert.equal(isPrereleaseTag('v1.10.0'), false);

  const picked = selectLatestTag(tags);
  assert.equal(picked.name, 'v1.10.0');

  const onlyPre = [
    { name: 'v1.0.0-alpha1', sha: '111' },
    { name: 'v1.0.0-rc2', sha: '222' },
  ];
  assert.equal(selectLatestTag(onlyPre).name, 'v1.0.0-rc2');
  assert.equal(selectLatestTag([]), null);
});

test('parseChangelogUrgency matches dpkg-parsechangelog behavior', () => {
  assert.equal(
    parseChangelogUrgency('patchsplit (1.5.1-1~ubuntu26.04.1) resolute; urgency=medium\n\n  * Fix.\n'),
    'medium',
  );
  assert.equal(
    parseChangelogUrgency('patchsplit (1.5.2-1) resolute; urgency=HIGH\n'),
    'high',
  );
  assert.equal(
    parseChangelogUrgency('patchsplit (1.5.2-1) resolute; urgency=emergency\n'),
    'emergency',
  );
  assert.equal(
    parseChangelogUrgency('patchsplit (1.5.2-1) resolute; urgency=critical\n'),
    'critical',
  );
  // Spaces around '=' degrade to 'unknown', matching dpkg-parsechangelog.
  assert.equal(
    parseChangelogUrgency('patchsplit (1.5.2-1) resolute; urgency = high\n'),
    'unknown',
  );
  assert.equal(
    parseChangelogUrgency('patchsplit (1.5.2-1) resolute;\n'),
    null,
  );
  assert.equal(parseChangelogUrgency(''), null);

  const urgentSet = parseUrgentUrgencies('emergency,critical,high');
  assert.equal(isUrgentUrgency('emergency', urgentSet), true);
  assert.equal(isUrgentUrgency('critical', urgentSet), true);
  assert.equal(isUrgentUrgency('high', urgentSet), true);
  assert.equal(isUrgentUrgency('medium', urgentSet), false);
  assert.equal(isUrgentUrgency('low', urgentSet), false);
  assert.equal(isUrgentUrgency('unknown', urgentSet), false);
  assert.equal(isUrgentUrgency(null, urgentSet), false);
});

test('resolveRefCommit dereferences annotated tags and checkPackageUrgency fails closed', async () => {
  const routes = new Map([
    [
      'https://api.github.com/repos/zitzhen/patchsplit/git/matching-refs/tags',
      {
        status: 200,
        body: [
          { ref: 'refs/tags/v1.0.0', object: { type: 'commit', sha: '1111111' } },
          { ref: 'refs/tags/v2.0.0-rc1', object: { type: 'commit', sha: '2222222' } },
          { ref: 'refs/tags/v1.5.1', object: { type: 'tag', sha: 'tagobj1' } },
        ],
      },
    ],
    [
      'https://api.github.com/repos/zitzhen/patchsplit/git/tags/tagobj1',
      {
        status: 200,
        body: { object: { type: 'commit', sha: 'peeledcommit151' } },
      },
    ],
    [
      'https://raw.githubusercontent.com/zitzhen/patchsplit/peeledcommit151/debian/changelog',
      {
        status: 200,
        text: 'patchsplit (1.5.1-1) resolute; urgency=emergency\n\n  * CVE fix.\n',
      },
    ],
  ]);

  const fetchImpl = async (url) => {
    const entry = routes.get(url);
    if (!entry) return new Response('Not found', { status: 404 });
    if (entry.text !== undefined) {
      return new Response(entry.text, { status: entry.status });
    }
    return new Response(JSON.stringify(entry.body), {
      status: entry.status,
      headers: { 'content-type': 'application/json' },
    });
  };

  const resolved = await resolveRefCommit('https://github.com/zitzhen/patchsplit', 'latest-tag', { fetchImpl });
  assert.deepEqual(resolved, { ref: 'v1.5.1', sha: 'peeledcommit151' });

  const check = await checkPackageUrgency('https://github.com/zitzhen/patchsplit', 'latest-tag', { fetchImpl });
  assert.equal(check.urgent, true);
  assert.equal(check.urgency, 'emergency');
  assert.equal(check.commit, 'peeledcommit151');

  // Missing changelog fails closed
  const missing = await checkPackageUrgency('https://github.com/zitzhen/unknown', 'latest-tag', { fetchImpl });
  assert.equal(missing.urgent, false);
});
