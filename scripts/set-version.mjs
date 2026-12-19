#!/usr/bin/env node
/** Set the desktop application and all privileged service packages to one SemVer. */

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const requestedVersion = process.argv.slice(2).find((arg) => arg !== "--");
const releaseTypes = new Set(["major", "minor", "patch"]);
const usage =
  "Usage: pnpm release:bump -- <major|minor|patch>\n   or: pnpm release:version -- <semver>";

const jsonPackages = ["package.json", "apps/desktop/package.json"];
const nativeRoot = resolve(root, "native");
const cargoManifests = readdirSync(nativeRoot, { withFileTypes: true })
  .filter(
    (entry) =>
      entry.isDirectory() && existsSync(resolve(nativeRoot, entry.name, "Cargo.toml")),
  )
  .map((entry) => `native/${entry.name}/Cargo.toml`)
  .sort();

function cargoPackage(source, relative) {
  const packageBlock = source.match(
    /^\[package\][ \t]*\r?\n([\s\S]*?)(?=^\[[^\r\n]+\][ \t]*\r?$|(?![\s\S]))/m,
  )?.[1];
  const name = packageBlock?.match(/^name\s*=\s*"([^"]+)"\s*$/m)?.[1];
  const version = packageBlock?.match(/^version\s*=\s*"([^"]+)"\s*$/m)?.[1];
  if (!name || !version) {
    throw new Error(`Could not read [package] name/version from ${relative}`);
  }
  return { name, version };
}

function currentVersion() {
  return JSON.parse(readFileSync(resolve(root, "package.json"), "utf8")).version;
}

function incrementVersion(version, releaseType) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) {
    throw new Error(
      `Cannot ${releaseType}-bump non-stable version ${version}; set the next version explicitly instead.`,
    );
  }

  let [, major, minor, patch] = match.map(Number);
  if (releaseType === "major") [major, minor, patch] = [major + 1, 0, 0];
  if (releaseType === "minor") [minor, patch] = [minor + 1, 0];
  if (releaseType === "patch") patch += 1;
  return `${major}.${minor}.${patch}`;
}

if (!requestedVersion) {
  console.error(usage);
  process.exit(2);
}

const version = releaseTypes.has(requestedVersion)
  ? incrementVersion(currentVersion(), requestedVersion)
  : requestedVersion;

if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error(usage);
  process.exit(2);
}

// Prepare every edit before writing. A missing or invalid lockfile must not leave
// the root version bumped and cause a retry to skip a release.
const edits = new Map();
function plan(relative, source, next) {
  if (source !== next) edits.set(relative, next);
}

for (const relative of jsonPackages) {
  const source = readFileSync(resolve(root, relative), "utf8");
  const value = JSON.parse(source);
  value.version = version;
  const newline = source.includes("\r\n") ? "\r\n" : "\n";
  const next = (JSON.stringify(value, null, 2) + "\n").replaceAll("\n", newline);
  plan(relative, source, next);
}

const packages = cargoManifests.map((relative) => {
  const source = readFileSync(resolve(root, relative), "utf8");
  const { name } = cargoPackage(source, relative);
  const next = source.replace(
    /(\[package\][\s\S]*?^version\s*=\s*)"[^"]+"/m,
    `$1"${version}"`,
  );
  if (cargoPackage(next, relative).version !== version)
    throw new Error(`Could not update [package].version in ${relative}`);
  plan(relative, source, next);
  return { name, lock: relative.replace("Cargo.toml", "Cargo.lock") };
});

// A release changes only path package versions. Running Cargo's resolver here
// would require every platform's cache and can change unrelated dependencies.
const localNames = new Set(packages.map(({ name }) => name));
for (const { name: ownName, lock } of packages) {
  const source = readFileSync(resolve(root, lock), "utf8");
  const seen = new Set();
  const next = source
    .split(/(?=^\[\[package\]\][ \t]*\r?$)/m)
    .map((block) => {
      if (!block.startsWith("[[package]]") || /^source\s*=/m.test(block))
        return block;
      const name = block.match(/^name\s*=\s*"([^"]+)"/m)?.[1];
      if (!localNames.has(name)) return block;
      if (seen.has(name)) throw new Error(`Duplicate local ${name} in ${lock}`);
      seen.add(name);
      const field = /^(version[ \t]*=[ \t]*)"[^"]+"/m;
      if (!field.test(block))
        throw new Error(`Missing version for ${name} in ${lock}`);
      return block.replace(field, `$1"${version}"`);
    })
    .join("");
  if (!seen.has(ownName))
    throw new Error(`${lock} does not contain local package ${ownName}`);
  plan(lock, source, next);
}

// Write the root last so a failed filesystem write can be retried with the same bump.
for (const [relative, next] of [...edits].reverse()) {
  writeFileSync(resolve(root, relative), next);
  console.log(`updated ${relative}`);
}
console.log(`Talysman desktop release version is now ${version}.`);
