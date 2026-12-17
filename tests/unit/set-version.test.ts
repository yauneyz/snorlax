import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

let root: string;
const local = '[[package]]\r\nname = "sample"\r\nversion = "1.2.3"\r\n';
const external = local + 'source = "registry+https://example.invalid/index"\r\n';
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const bump = (version: string) =>
  execFileSync(process.execPath, [join(root, 'scripts/set-version.mjs'), '--', version], {
    encoding: 'utf8',
    stdio: 'pipe',
    env: { ...process.env, PATH: '' },
  });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'release-version-'));
  for (const dir of ['scripts', 'apps/desktop', 'native/sample']) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  copyFileSync(resolve('scripts/set-version.mjs'), join(root, 'scripts/set-version.mjs'));
  for (const path of ['package.json', 'apps/desktop/package.json']) {
    writeFileSync(join(root, path), '{"version":"1.2.3"}\n');
  }
  writeFileSync(join(root, 'native/sample/Cargo.toml'), local.replace('[[package]]', '[package]'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('bumps local packages offline and preserves registry entries and line endings', () => {
  writeFileSync(join(root, 'native/sample/Cargo.lock'), local + external);
  bump('minor');
  expect(JSON.parse(read('package.json')).version).toBe('1.3.0');
  expect(JSON.parse(read('apps/desktop/package.json')).version).toBe('1.3.0');
  expect(read('native/sample/Cargo.toml')).toContain('version = "1.3.0"');
  expect(read('native/sample/Cargo.lock')).toBe(local.replace('1.2.3', '1.3.0') + external);
  expect(bump('1.3.0')).not.toContain('updated ');
});

it('rejects a missing local lock entry before changing any manifest', () => {
  writeFileSync(join(root, 'native/sample/Cargo.lock'), external);
  expect(() => bump('minor')).toThrow(/does not contain local package/);
  expect(JSON.parse(read('package.json')).version).toBe('1.2.3');
  expect(JSON.parse(read('apps/desktop/package.json')).version).toBe('1.2.3');
  expect(read('native/sample/Cargo.toml')).toContain('version = "1.2.3"');
});
