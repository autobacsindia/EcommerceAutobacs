#!/usr/bin/env node
/**
 * CI gate for `npm audit --omit=dev --json` (see .github/workflows/security.yml).
 *
 * Same rule as `npm audit --audit-level=critical` — any CRITICAL advisory on a
 * production dependency fails the job — plus a short, dated allowlist for an
 * advisory the owner has explicitly accepted for a limited time.
 *
 * FAILS CLOSED. Anything it cannot fully understand is a failure:
 *   - empty / unparseable input, or a report without the expected shape;
 *   - an npm error report (registry down, lockfile unreadable);
 *   - a critical advisory with no GHSA id it can read;
 *   - a package npm rates critical that no critical advisory explains;
 *   - an allowlist entry past its expiry date (the entry simply stops applying).
 *
 * Usage:  npm audit --omit=dev --json > audit.json || true
 *         node scripts/ci/auditGate.mjs audit.json
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/**
 * Accepted advisories. Keep this list EMPTY whenever possible.
 * `expires` is the last day (UTC) the exception applies; from the next day the
 * job goes red again on its own, so an exception can never be forgotten.
 */
export const ACCEPTED_ADVISORIES = Object.freeze([
  Object.freeze({
    id: 'GHSA-qmhq-mh7j-xr7c',
    package: 'mongodb',
    added: '2026-12-09',
    expires: '2026-12-23',
    reason:
      'mongodb driver SRV validation. Only patched in driver 7.8.0; every mongoose 8 ' +
      'release pins driver ~6.20.0, so the fix needs the mongoose 9 major upgrade. ' +
      'Owner approved a temporary exception on 2026-12-09 so releases are not blocked. ' +
      'Exploit needs control of the DNS answers for the Atlas SRV lookup. ' +
      'Remove when mongoose 9 / driver >=7.8.0 lands.',
  }),
]);

const GHSA_RE = /GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4}/i;

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** YYYY-MM-DD in UTC. */
export const utcDay = (date) => date.toISOString().slice(0, 10);

/**
 * @param {string} rawJson  stdout of `npm audit --json`
 * @param {{ today?: string, accepted?: ReadonlyArray<{id:string,package:string,expires:string}> }} [opts]
 * @returns {{ ok: boolean, failures: string[], notes: string[] }}
 */
export function evaluateAudit(rawJson, opts = {}) {
  const today = opts.today ?? utcDay(new Date());
  const accepted = opts.accepted ?? ACCEPTED_ADVISORIES;
  const failures = [];
  const notes = [];
  const fail = (msg) => ({ ok: false, failures: [msg], notes });

  if (typeof rawJson !== 'string' || rawJson.trim() === '') {
    return fail('npm audit produced no output — cannot prove there are no critical advisories.');
  }

  let report;
  try {
    report = JSON.parse(rawJson);
  } catch (err) {
    return fail(`npm audit output is not valid JSON (${err.message}).`);
  }

  if (!isPlainObject(report)) return fail('npm audit report is not an object.');
  if (report.error) {
    return fail(`npm audit reported an error: ${JSON.stringify(report.error).slice(0, 300)}`);
  }
  if (!isPlainObject(report.vulnerabilities)) {
    return fail('npm audit report has no "vulnerabilities" object (unknown report format).');
  }
  const declaredCritical = report?.metadata?.vulnerabilities?.critical;
  if (!Number.isInteger(declaredCritical)) {
    return fail('npm audit report has no metadata.vulnerabilities.critical count.');
  }

  // Only entries that are still inside their window count.
  const live = new Map();
  for (const entry of accepted) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.expires ?? '')) {
      failures.push(`Allowlist entry ${entry.id} has no valid expiry date.`);
    } else if (today > entry.expires) {
      notes.push(`Exception for ${entry.id} expired on ${entry.expires} — it no longer applies.`);
    } else {
      live.set(entry.id.toUpperCase(), entry);
    }
  }

  const vulns = report.vulnerabilities;
  /** package name -> does a critical advisory sit on it directly? */
  const hasOwnCritical = new Map();
  const usedExceptions = new Set();

  for (const [name, vuln] of Object.entries(vulns)) {
    if (!isPlainObject(vuln) || !Array.isArray(vuln.via)) {
      failures.push(`Entry for "${name}" has an unexpected shape.`);
      continue;
    }
    for (const via of vuln.via) {
      if (typeof via === 'string') continue; // points at another package's entry
      if (!isPlainObject(via)) {
        failures.push(`Advisory on "${name}" has an unexpected shape.`);
        continue;
      }
      if (via.severity !== 'critical') continue;
      hasOwnCritical.set(name, true);

      const id = (String(via.url ?? '').match(GHSA_RE)?.[0] ?? '').toUpperCase();
      const entry = id ? live.get(id) : undefined;
      if (entry && entry.package === (via.name ?? name)) {
        usedExceptions.add(id);
        notes.push(
          `ACCEPTED until ${entry.expires}: ${id} on ${name} — ${via.title ?? 'no title'}`,
        );
      } else {
        failures.push(`CRITICAL: ${id || 'unknown advisory'} on ${name} — ${via.title ?? 'no title'} ${via.url ?? ''}`.trim());
      }
    }
  }

  // Every package npm rates critical must be explained by a critical advisory we
  // saw, on itself or on something it depends on. If not, we misread the report.
  const explains = (name, seen = new Set()) => {
    if (seen.has(name)) return false;
    seen.add(name);
    if (hasOwnCritical.get(name)) return true;
    const via = vulns[name]?.via;
    return Array.isArray(via) && via.some((v) => typeof v === 'string' && explains(v, seen));
  };
  let criticalPackages = 0;
  for (const [name, vuln] of Object.entries(vulns)) {
    if (vuln?.severity !== 'critical') continue;
    criticalPackages += 1;
    if (!explains(name)) {
      failures.push(`"${name}" is rated critical but no critical advisory explains it.`);
    }
  }
  if (criticalPackages !== declaredCritical) {
    failures.push(
      `Report says ${declaredCritical} critical package(s) but ${criticalPackages} were found — refusing to guess.`,
    );
  }

  for (const [id, entry] of live) {
    if (!usedExceptions.has(id)) {
      notes.push(`Exception for ${id} (${entry.package}) is no longer needed — delete it from ACCEPTED_ADVISORIES.`);
    }
  }

  return { ok: failures.length === 0, failures, notes };
}

function main(argv) {
  const file = argv[2];
  if (!file) {
    console.error('usage: node scripts/ci/auditGate.mjs <npm-audit.json>');
    return 2;
  }
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (err) {
    console.error(`✗ Could not read ${file}: ${err.message}`);
    return 1;
  }
  const result = evaluateAudit(raw);
  for (const note of result.notes) console.log(`• ${note}`);
  if (!result.ok) {
    for (const failure of result.failures) console.error(`✗ ${failure}`);
    console.error('Dependency audit FAILED.');
    return 1;
  }
  console.log('✓ No unaccepted critical advisories on production dependencies.');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv));
}
