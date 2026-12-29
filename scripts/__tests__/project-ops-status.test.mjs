import assert from 'node:assert/strict';
import test from 'node:test';
import { inspect } from 'node:util';

import {
  compareCanonicalManifest,
  parseCurrentState,
  parseR2AbsenceReport,
  parseRemoteCanonicalManifest,
  safeDiagnostic,
  validateAuthProxyResponse,
  validateCanonicalReleasePin,
  validateMigrationLedgerResponse,
  validateTopikTrackStatusResponse,
  validateWorkflowPolicy,
} from '../project-ops-status.mjs';

test('safeDiagnostic redacts nested Cloudflare APIError identifiers in serialized stderr', () => {
  const account = '0123456789abcdef0123456789abcdef';
  const database = '12345678-1234-1234-1234-123456789abc';
  const payload = JSON.stringify({
    error: {
      text: `Cloudflare API (/accounts/${account}/d1/database/${database}/query) failed.`,
      name: 'APIError',
      code: 7403,
      accountTag: account,
      account_id: account,
      accountId: account,
    },
  }, null, 2);

  for (const input of [payload, inspect({ stdout: payload }), JSON.stringify(payload)]) {
    const result = safeDiagnostic(input);
    assert.equal(result.includes(account), false, 'account identifiers must not survive serialization');
    assert.equal(result.includes(database), false, 'D1 API path identifiers must be redacted');
    assert.match(result, /APIError/u);
    assert.match(result, /7403/u);
    assert.match(result, /\[redacted\]/u);
  }
});

test('safeDiagnostic retains bounded useful diagnostics without ANSI formatting', () => {
  const result = safeDiagnostic(`${'x'.repeat(1000)}\u001b[31mCloudflare APIError: code 7403\u001b[0m`);
  assert.equal(result.length, 800);
  assert.equal(result.includes('\u001b'), false);
  assert.match(result, /Cloudflare APIError: code 7403$/u);
});

test('parseCurrentState extracts the immutable production identifiers', () => {
  const state = parseCurrentState(`
| D1 migration | \`0000–0027\` |
| Worker | \`worker-version\` |
| Pages | \`https://9cc58a1f.nihongo-n3.pages.dev\` (canonical) |
| web source SHA | \`2bd657e96d8a43c6d28efe414acd468c1abd0861\` |
- 최종 Preview는 \`preview-id\`, Production은 \`9cc58a1f-4772-4129-b90d-c819ca20d700\`, source는 current입니다.
`);
  assert.deepEqual(state, {
    migration: '0000–0027',
    workerVersion: 'worker-version',
    pagesUrl: 'https://9cc58a1f.nihongo-n3.pages.dev',
    pagesSourceSha: '2bd657e96d8a43c6d28efe414acd468c1abd0861',
    contentSourceSha: null,
    contentVersion: null,
    productionDeployment: '9cc58a1f-4772-4129-b90d-c819ca20d700',
  });
});

const release = {
  sourceSha: 'a'.repeat(40),
  contentVersion: 'content-v3-aaaaaaaaaaaaaaaaaaaa',
  manifestSha256: 'a'.repeat(64),
  parserVersion: 'content-parser-v3',
  seedRunId: 'seed-00000000-0000-4000-8000-000000000000',
  generatedAt: '2026-01-01T00:00:00.000Z',
};

const candidate = {
  contentVersion: 'content-v3-bbbbbbbbbbbbbbbbbbbb',
  manifestSha256: 'b'.repeat(64),
  parserVersion: 'content-parser-v3',
};

test('release pin must identify the immutable source and manifest in CURRENT_STATE', () => {
  const current = parseCurrentState([
    '| content source SHA | `' + release.sourceSha + '` |',
    '| manifest | `' + release.contentVersion + '` |',
  ].join('\n'));
  assert.equal(validateCanonicalReleasePin(release, current), null);
  assert.match(validateCanonicalReleasePin({ ...release, sourceSha: 'main' }, current), /invalid/u);
  assert.match(validateCanonicalReleasePin({ ...release, manifestSha256: 'b'.repeat(64) }, current), /invalid/u);
  assert.match(validateCanonicalReleasePin({ ...release, sourceSha: 'b'.repeat(40) }, current), /disagrees/u);
  assert.match(validateCanonicalReleasePin(release, { ...current, contentVersion: candidate.contentVersion }), /disagrees/u);
});

test('manifest comparison detects a genuine local match, candidate difference, and missing evidence', () => {
  assert.equal(compareCanonicalManifest(release, release).status, 'pass');
  assert.equal(compareCanonicalManifest(release, candidate).outcome, 'expected-version-difference');
  assert.equal(compareCanonicalManifest(release, candidate).status, 'warn');
  assert.equal(compareCanonicalManifest(release, undefined).outcome, 'comparison-unavailable');
  assert.equal(compareCanonicalManifest(release, undefined).status, 'warn');
  assert.equal(compareCanonicalManifest(release, { ...release, manifestSha256: `${'a'.repeat(20)}${'b'.repeat(44)}` }).outcome, 'mismatch');
  assert.equal(compareCanonicalManifest(release, { ...release, parserVersion: 'content-parser-v4' }).outcome, 'mismatch');
});

test('remote manifest comparison checks full digest, parser, and exact seed run, not just a version prefix', () => {
  const compareRemote = (observation) => compareCanonicalManifest(release, observation, { remote: true });
  assert.equal(compareRemote(release).status, 'pass');
  assert.equal(compareRemote({ ...release, ...candidate }).status, 'fail');
  assert.equal(compareRemote({ ...release, manifestSha256: `${'a'.repeat(20)}${'b'.repeat(44)}` }).outcome, 'mismatch');
  assert.equal(compareRemote({ ...release, seedRunId: 'seed-11111111-1111-4111-8111-111111111111' }).outcome, 'mismatch');
  assert.equal(compareRemote({ ...release, generatedAt: '2026-01-02T00:00:00.000Z' }).outcome, 'mismatch');
  assert.equal(compareRemote({ ...release, parserVersion: 'content-parser-v4' }).outcome, 'mismatch');
  assert.equal(compareRemote(null).outcome, 'mismatch', 'an empty queried ledger is a mismatch');
  assert.equal(compareRemote(undefined).outcome, 'comparison-unavailable', 'an unavailable query is not a mismatch');
  assert.equal(compareRemote(undefined).status, 'fail');
  assert.equal(compareCanonicalManifest(null, release, { remote: true }).outcome, 'comparison-unavailable');
});

test('remote canonical manifest parser distinguishes empty query results from invalid response data', () => {
  const queryRow = {
    content_version: release.contentVersion,
    manifest_sha256: release.manifestSha256,
    parser_version: release.parserVersion,
    run_id: release.seedRunId,
    generated_at: release.generatedAt,
  };
  const { sourceSha, ...expected } = release;
  assert.deepEqual(parseRemoteCanonicalManifest([{ success: true, results: [queryRow] }]), expected);
  assert.equal(parseRemoteCanonicalManifest([{ success: true, results: [] }]), null);
  for (const output of [null, [], [{ results: [] }], [{ success: false, results: [] }], [{ success: true, results: [{}] }], [{ success: true, results: [queryRow, queryRow] }]]) {
    assert.throws(() => parseRemoteCanonicalManifest(output), /invalid canonical manifest/u);
  }
});

test('migration ledger accepts the parsed Production baseline after the 0028 upgrade', () => {
  const current = parseCurrentState('| D1 migration | `0000–0028` |');
  assert.deepEqual(validateMigrationLedgerResponse({
    migration_count: 29,
    latest_name: '0028_learning_experience.sql',
  }, current.migration), []);
  assert.deepEqual(validateMigrationLedgerResponse({
    migration_count: 28,
    latest_name: '0027_google_speech_contract.sql',
  }, '0000–0027'), []);
});

test('migration ledger rejects older, newer, malformed, or incomplete remote ledgers', () => {
  for (const row of [
    { migration_count: 28, latest_name: '0027_google_speech_contract.sql' },
    { migration_count: 30, latest_name: '0029_unapproved.sql' },
    { migration_count: 28, latest_name: '0028_learning_experience.sql' },
    { migration_count: '29', latest_name: '0028_learning_experience.sql' },
    { migration_count: 29, latest_name: '0028_' },
    null,
  ]) {
    assert.notDeepEqual(validateMigrationLedgerResponse(row, '0000–0028'), []);
  }
});

test('migration ledger fails closed without an unambiguous documented range', () => {
  const row = { migration_count: 28, latest_name: '0027_google_speech_contract.sql' };
  for (const migration of [null, undefined, '', '0027', '0000–0027 pending 0028', '0028–0027']) {
    assert.notDeepEqual(validateMigrationLedgerResponse(row, migration), []);
  }
});

test('validateWorkflowPolicy accepts the disabled manual placeholder', () => {
  const errors = validateWorkflowPolicy(`
on:
  workflow_dispatch:
jobs:
  disabled:
    if: false
`);
  assert.deepEqual(errors, []);
});

test('validateWorkflowPolicy rejects automatic CI triggers', () => {
  const errors = validateWorkflowPolicy(`
on:
  push:
jobs:
  test:
    runs-on: ubuntu-latest
`);
  assert.equal(errors.length, 3);
});

test('parseR2AbsenceReport requires structured zero-reference evidence', () => {
  assert.deepEqual(parseR2AbsenceReport(JSON.stringify({
    policy: 'google-preferred-same-language-browser-pronunciation-no-r2',
    references: [],
    total: 0,
  })), {
    policy: 'google-preferred-same-language-browser-pronunciation-no-r2',
    references: [],
    total: 0,
  });
  assert.throws(() => parseR2AbsenceReport('{"total":"0"}'), /invalid R2 absence report/u);
});

test('validateAuthProxyResponse verifies JSON and the production auth contract', () => {
  assert.deepEqual(validateAuthProxyResponse(200, 'application/json; charset=UTF-8', {
    data: { google_enabled: true, auth_mode: 'app-session' },
  }), []);
  assert.deepEqual(validateAuthProxyResponse(200, 'text/html', null), [
    'content-type text/html, expected application/json',
    'data.google_enabled must be true',
    'data.auth_mode must be app-session',
  ]);
});

test('validateTopikTrackStatusResponse requires the complete published v2 surface', () => {
  assert.deepEqual(validateTopikTrackStatusResponse(200, 'application/json', {
    data: {
      content_release: 'topik-i-ii',
      write_enabled: true,
      available_levels: ['TOPIK-I', 'TOPIK-II'],
      available_sections: ['listening', 'writing', 'reading'],
    },
  }), []);
  assert.deepEqual(validateTopikTrackStatusResponse(200, 'application/json', {
    data: {
      content_release: 'placement-v2',
      write_enabled: false,
      available_levels: ['TOPIK-I'],
      available_sections: ['listening', 'reading'],
    },
  }), [
    'data.content_release must be topik-i-ii',
    'data.write_enabled must be true',
    'data.available_levels must include TOPIK-I and TOPIK-II',
    'data.available_sections must include listening, writing, and reading',
  ]);
});
