#!/usr/bin/env node
/**
 * Build and stage the native backend for one desktop platform.
 *
 * Every target stages its artifacts in resources/bin/<target>/.
 * Electron Builder packages that target-specific directory. In particular, release builds must
 * never rewrite resources/bin/current: developers may be running a console service from there,
 * and Windows does not allow a running executable to be deleted or replaced.
 */

import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { delimiter, dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const targetIdx = args.indexOf("--target");
const target =
  targetIdx !== -1 ? args[targetIdx + 1] : platformTarget(process.platform);
const cross = args.includes("--cross");
const WINDOWS_CROSS_TARGET = "x86_64-pc-windows-msvc";
// The public dmg is universal, so every Mach-O staged into Contents/Resources/bin must carry
// both slices. electron-builder.yml's mac.x64ArchFiles lets @electron/universal accept these
// already-fat binaries as-is instead of failing on identical files in both per-arch builds.
const MAC_UNIVERSAL_TARGETS = ["aarch64-apple-darwin", "x86_64-apple-darwin"];

const TARGETS = {
  win: {
    hostPlatform: "win32",
    crate: "native/windows",
    outName: "win",
    cargoEnv(crate) {
      return {
        ...process.env,
        WINDIVERT_PATH: resolve(crate, "vendor/windivert"),
      };
    },
    artifacts: [
      "talysman-svc.exe",
      "talysman-svcctl.exe",
      "talysman-natmsg.exe",
    ],
    extraFiles(crate) {
      return [
        resolve(crate, "vendor/windivert/WinDivert.dll"),
        resolve(crate, "vendor/windivert/WinDivert64.sys"),
      ];
    },
  },
  linux: {
    hostPlatform: "linux",
    crate: "native/linux",
    outName: "linux",
    cargoEnv() {
      return process.env;
    },
    artifacts: [
      "talysman-svc",
      "talysman-svcctl",
      "talysman-natmsg",
    ],
    extraFiles(crate) {
      return [
        resolve(crate, "installer/after-install.sh"),
        resolve(crate, "installer/before-remove.sh"),
        resolve(crate, "installer/after-remove.sh"),
      ];
    },
  },
  mac: {
    hostPlatform: "darwin",
    crate: "native/macos",
    outName: "mac",
    cargoEnv() {
      return process.env;
    },
    artifacts: [
      "talysman-svc",
      "talysman-svcctl",
      "talysman-natmsg",
    ],
    extraFiles() {
      return [];
    },
  },
};

function platformTarget(platform) {
  if (platform === "win32") return "win";
  if (platform === "linux") return "linux";
  if (platform === "darwin") return "mac";
  return platform;
}

function run(cmd, cmdArgs, cwd = root, env = process.env) {
  console.log(`\n> ${cmd} ${cmdArgs.join(" ")}`);
  execFileSync(cmd, cmdArgs, {
    cwd,
    stdio: "inherit",
    env,
    shell: process.platform === "win32",
  });
}

function onPath(tool, env) {
  return (env.PATH ?? "")
    .split(delimiter)
    .some((dir) => dir && existsSync(resolve(dir, tool)));
}

function nixOutPath(installable) {
  return execFileSync(
    "nix",
    ["build", "--no-link", "--print-out-paths", installable],
    { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  )
    .trim()
    .split("\n")[0];
}

/**
 * cargo-xwin drives clang-cl / lld-link / llvm-lib for any C in the dependency tree (ring, via
 * native/common's rustls-backed ureq). A host with a normal LLVM install already has them. On
 * NixOS they're not installed globally, and nixpkgs' unwrapped clang-cl can't find its own
 * builtin headers (stdalign.h lives in the separate `lib` output), so fetch LLVM from nixpkgs
 * and put a clang-cl shim that passes -resource-dir first on PATH.
 */
function windowsCrossLlvmEnv(env, crate) {
  if (["clang-cl", "lld-link", "llvm-lib"].every((tool) => onPath(tool, env))) return env;
  if (!onPath("nix", env)) {
    console.error(
      "Cross-building Windows needs clang-cl, lld-link and llvm-lib on PATH (install LLVM).",
    );
    process.exit(1);
  }
  const llvmPackages = "nixpkgs#llvmPackages_20";
  console.log(`Fetching LLVM toolchain from ${llvmPackages} for cargo-xwin`);
  const clang = nixOutPath(`${llvmPackages}.clang-unwrapped`);
  const clangLib = nixOutPath(`${llvmPackages}.clang-unwrapped.lib`);
  const lld = nixOutPath(`${llvmPackages}.lld`);
  const llvm = nixOutPath(`${llvmPackages}.llvm`);
  const resourceDir = readdirSync(resolve(clangLib, "lib/clang"))
    .map((version) => resolve(clangLib, "lib/clang", version))
    .find((dir) => existsSync(resolve(dir, "include/stdalign.h")));
  if (!resourceDir) {
    console.error(`No clang resource dir with builtin headers under ${clangLib}/lib/clang`);
    process.exit(1);
  }
  const shimDir = resolve(crate, "target/xwin-llvm-bin");
  mkdirSync(shimDir, { recursive: true });
  writeFileSync(
    resolve(shimDir, "clang-cl"),
    `#!/bin/sh\nexec "${clang}/bin/clang-cl" -resource-dir "${resourceDir}" "$@"\n`,
    { mode: 0o755 },
  );
  return {
    ...env,
    PATH: [shimDir, resolve(lld, "bin"), resolve(llvm, "bin"), env.PATH].join(delimiter),
  };
}

function assertExists(path, label) {
  if (!existsSync(path)) {
    console.error(`Expected ${label} missing: ${path}`);
    process.exit(1);
  }
}

function copyIntoDirs(src, dirs) {
  const name = src.split(/[\\/]/).pop();
  for (const dir of dirs) {
    copyFileSync(src, resolve(dir, name));
  }
  console.log(`  copied ${name}`);
}

const cfg = TARGETS[target];
if (!cfg) {
  console.error(
    `Unsupported native target "${target}". Expected one of: ${Object.keys(TARGETS).join(", ")}`,
  );
  process.exit(1);
}

const crossWindowsFromLinux =
  cross && target === "win" && process.platform === "linux";
if (process.platform !== cfg.hostPlatform && !crossWindowsFromLinux) {
  console.error(
    `build-native --target ${target} must run on ${cfg.hostPlatform} (current host is ${process.platform}).`,
  );
  process.exit(1);
}

const crate = resolve(root, cfg.crate);
assertExists(crate, "native crate");

console.log(`Building native ${target} backend`);
if (crossWindowsFromLinux) {
  run(
    "cargo",
    ["xwin", "build", "--release", "--target", WINDOWS_CROSS_TARGET],
    crate,
    windowsCrossLlvmEnv(cfg.cargoEnv(crate), crate),
  );
} else if (target === "mac") {
  for (const triple of MAC_UNIVERSAL_TARGETS) {
    run("cargo", ["build", "--release", "--target", triple], crate, cfg.cargoEnv(crate));
  }
  const universalDir = resolve(crate, "target/universal-apple-darwin/release");
  mkdirSync(universalDir, { recursive: true });
  for (const artifact of cfg.artifacts) {
    run("lipo", [
      "-create",
      ...MAC_UNIVERSAL_TARGETS.map((triple) =>
        resolve(crate, `target/${triple}/release/${artifact}`),
      ),
      "-output",
      resolve(universalDir, artifact),
    ]);
  }
} else {
  run("cargo", ["build", "--release"], crate, cfg.cargoEnv(crate));
}

const targetDir = resolve(
  crate,
  crossWindowsFromLinux
    ? `target/${WINDOWS_CROSS_TARGET}/release`
    : target === "mac"
      ? "target/universal-apple-darwin/release"
      : "target/release",
);
const platformOutDir = resolve(root, "apps/desktop/resources/bin", cfg.outName);
mkdirSync(platformOutDir, { recursive: true });

for (const artifact of cfg.artifacts) {
  const src = resolve(targetDir, artifact);
  assertExists(src, "native artifact");
  copyIntoDirs(src, [platformOutDir]);
}

for (const extra of cfg.extraFiles(crate)) {
  assertExists(extra, "native support file");
  copyIntoDirs(extra, [platformOutDir]);
}

const staged = readdirSync(platformOutDir);
console.log(`\nOK native ${target} artifacts staged in resources/bin/${cfg.outName}:`);
for (const name of staged) console.log(`  - ${name}`);
