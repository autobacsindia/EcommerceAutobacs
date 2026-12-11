import { describe, it, expect } from '@jest/globals';

import { ACCEPTED_ADVISORIES, evaluateAudit } from '../scripts/ci/auditGate.mjs';

// The CI dependency-audit gate (.github/workflows/security.yml). The contract:
// any CRITICAL advisory fails, except ids on a short dated allowlist, and anything
// the gate cannot fully read fails too.

const SRV = 'GHSA-qmhq-mh7j-xr7c';
const IN_WINDOW = '2026-12-10';

// A fixture allowlist shaped like the real one, so the exception mechanics stay tested
// while the real list (ACCEPTED_ADVISORIES) is empty.
const ACCEPTED_FIXTURE = [{ id: SRV, package: 'mongodb', added: '2026-12-09', expires: '2026-12-23' }];
const evaluate = (raw, opts = {}) => evaluateAudit(raw, { accepted: ACCEPTED_FIXTURE, ...opts });

const advisory = (name, id, severity, title = `${name} issue`) => ({
  source: 1,
  name,
  dependency: name,
  title,
  url: `https://github.com/advisories/${id}`,
  severity,
  range: '<99.0.0',
});

const report = (vulnerabilities) => {
  const counts = { info: 0, low: 0, moderate: 0, high: 0, critical: 0 };
  for (const v of Object.values(vulnerabilities)) counts[v.severity] += 1;
  return JSON.stringify({
    auditReportVersion: 2,
    vulnerabilities,
    metadata: { vulnerabilities: { ...counts, total: Object.keys(vulnerabilities).length } },
  });
};

// The real shape on 2026-12-09: the driver carries the critical, mongoose inherits it.
const driverOnly = () => ({
  mongodb: {
    name: 'mongodb',
    severity: 'critical',
    via: [advisory('mongodb', SRV, 'critical'), advisory('mongodb', 'GHSA-77w5-j825-v4qm', 'high')],
  },
  mongoose: { name: 'mongoose', severity: 'critical', via: ['mongodb'] },
  axios: { name: 'axios', severity: 'high', via: [advisory('axios', 'GHSA-vh66-26gq-q6x8', 'high')] },
});

describe('auditGate', () => {
  it('passes a clean report', () => {
    expect(evaluate(report({}), { today: IN_WINDOW })).toMatchObject({ ok: true, failures: [] });
  });

  it('passes when only high/moderate advisories are present (same as --audit-level=critical)', () => {
    const { axios } = driverOnly();
    expect(evaluate(report({ axios }), { today: IN_WINDOW }).ok).toBe(true);
  });

  it('accepts the one allowlisted advisory while it is inside its window', () => {
    const result = evaluate(report(driverOnly()), { today: IN_WINDOW });
    expect(result.ok).toBe(true);
    expect(result.notes.join('\n')).toMatch(/ACCEPTED until 2026-12-23/);
  });

  it('still accepts it on the expiry day itself, and fails from the next day', () => {
    expect(evaluate(report(driverOnly()), { today: '2026-12-23' }).ok).toBe(true);

    const after = evaluate(report(driverOnly()), { today: '2026-12-24' });
    expect(after.ok).toBe(false);
    expect(after.failures.join('\n')).toMatch(/GHSA-QMHQ-MH7J-XR7C on mongodb/);
  });

  it('fails on a different critical advisory in another package', () => {
    const vulns = driverOnly();
    vulns.axios = {
      name: 'axios',
      severity: 'critical',
      via: [advisory('axios', 'GHSA-vh66-26gq-q6x8', 'critical')],
    };
    const result = evaluate(report(vulns), { today: IN_WINDOW });
    expect(result.ok).toBe(false);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0]).toMatch(/GHSA-VH66-26GQ-Q6X8 on axios/);
  });

  it('fails on a second, different critical advisory in the SAME package', () => {
    const vulns = driverOnly();
    vulns.mongodb.via[1].severity = 'critical';
    const result = evaluate(report(vulns), { today: IN_WINDOW });
    expect(result.ok).toBe(false);
    expect(result.failures[0]).toMatch(/GHSA-77W5-J825-V4QM on mongodb/);
  });

  it('does not accept the allowlisted id when it appears on a different package', () => {
    const vulns = {
      evil: { name: 'evil', severity: 'critical', via: [advisory('evil', SRV, 'critical')] },
    };
    expect(evaluate(report(vulns), { today: IN_WINDOW }).ok).toBe(false);
  });

  it('fails on a critical advisory with no readable GHSA id', () => {
    const vulns = {
      thing: {
        name: 'thing',
        severity: 'critical',
        via: [{ ...advisory('thing', 'x', 'critical'), url: undefined }],
      },
    };
    const result = evaluate(report(vulns), { today: IN_WINDOW });
    expect(result.ok).toBe(false);
    expect(result.failures[0]).toMatch(/unknown advisory on thing/);
  });

  it.each([
    ['empty output', ''],
    ['whitespace', '  \n'],
    ['non-JSON text', 'npm error code ENOTFOUND'],
    ['a JSON array', '[]'],
    ['an npm error report', JSON.stringify({ error: { code: 'ENOLOCK', summary: 'no lockfile' } })],
    ['a report without vulnerabilities', JSON.stringify({ metadata: { vulnerabilities: { critical: 0 } } })],
    ['a report without the critical count', JSON.stringify({ vulnerabilities: {} })],
  ])('fails closed on %s', (_label, raw) => {
    const result = evaluate(raw, { today: IN_WINDOW });
    expect(result.ok).toBe(false);
    expect(result.failures.length).toBeGreaterThan(0);
  });

  it('fails closed on undefined input', () => {
    expect(evaluate(undefined, { today: IN_WINDOW }).ok).toBe(false);
  });

  it('fails when a package is rated critical but no critical advisory explains it', () => {
    const vulns = {
      odd: { name: 'odd', severity: 'critical', via: [advisory('odd', 'GHSA-aaaa-bbbb-cccc', 'high')] },
    };
    const result = evaluate(report(vulns), { today: IN_WINDOW });
    expect(result.ok).toBe(false);
    expect(result.failures.join('\n')).toMatch(/no critical advisory explains it/);
  });

  it('fails when the critical count in the report disagrees with what it found', () => {
    const parsed = JSON.parse(report(driverOnly()));
    parsed.metadata.vulnerabilities.critical = 5;
    const result = evaluate(JSON.stringify(parsed), { today: IN_WINDOW });
    expect(result.ok).toBe(false);
    expect(result.failures.join('\n')).toMatch(/refusing to guess/);
  });

  it('says so when an exception is no longer needed', () => {
    const result = evaluate(report({}), { today: IN_WINDOW });
    expect(result.ok).toBe(true);
    expect(result.notes.join('\n')).toMatch(/no longer needed/);
  });

  it('has no accepted advisories: the mongodb SRV exception ended with the mongoose 9 upgrade', () => {
    expect(ACCEPTED_ADVISORIES).toEqual([]);
  });
});
