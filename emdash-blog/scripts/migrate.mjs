// Applies EmDash's core migrations to the database the build targets, before
// the new deployment receives traffic. `astro build` writes the migration
// manifest this reads (.emdash/migrations.json).
//
// `emdash migrate` refuses to apply without the fingerprint of the target it
// reviewed, so this reads the fingerprint from a status report first. The
// target is whichever database GIGADRIVE_DATABASE_MAIN_URL names in this build.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const run = (args) =>
  execFileSync('emdash', ['migrate', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

if (!process.env.GIGADRIVE_DATABASE_MAIN_URL) mkdirSync('data', { recursive: true });

const status = JSON.parse(run(['--status', '--json']));
if (status.unknownApplied.length > 0) {
  throw new Error(`The database has migrations this build does not know: ${status.unknownApplied.join(', ')}`);
}
if (status.pending.length === 0) {
  console.log('[migrate] The database is up to date.');
} else {
  const result = JSON.parse(run(['--json', '--expected-target-fingerprint', status.target.fingerprint]));
  console.log(`[migrate] Applied ${result.executed.length} migrations to ${status.target.label}.`);
}
