#!/usr/bin/env node
/**
 * Build browser-store deliverables from the shared extension source.
 *
 * Output:
 *   apps/extension/dist/chrome/                         Chrome Web Store upload build
 *   apps/extension/dist/chrome-dev/                     stable-ID Chrome Load-unpacked build
 *   apps/extension/dist/edge/                           Edge Add-ons upload + unpacked inspection
 *   apps/extension/dist/edge-dev/                       stable-ID Edge Load-unpacked build
 *   apps/extension/dist/firefox/                        unpacked Firefox build
 *   apps/extension/dist/talysman-chrome-<version>.zip  Chrome Web Store upload
 *   apps/extension/dist/talysman-edge-<version>.zip    Edge Add-ons upload
 *   apps/extension/dist/talysman-firefox-<version>.zip Firefox AMO upload
 *   apps/extension/dist/talysman-<browser>-source-<version>.zip
 *                                                       Store-review source archives
 *
 * The stores sign, host, and update the published packages. Store update URLs and store-assigned
 * Chromium update URLs therefore do not belong in these manifests. Store packages omit `key`;
 * Chrome and Edge development builds use the Web Store public key from
 * native/common/extension-identities.json for a stable ID. Firefox keeps its authored Gecko ID.
 */

import crypto from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, relative, resolve } from "node:path";
import { deflateRawSync } from "node:zlib";
import { PALETTE_PATH, paletteCssBlock } from "./lib/palette.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const extDir = resolve(root, "apps/extension");
const srcDir = resolve(extDir, "src");
const distDir = resolve(extDir, "dist");
const identitiesPath = resolve(
  root,
  "native/common/extension-identities.json",
);
// The stores render the 128px icon; take it straight from the brand kit rather than reusing the
// desktop app's resource, which is sized for window/tray use.
const iconFiles = {
  "icon-16.png": resolve(root, "assets/brand/generated/linux/16x16.png"),
  "icon-32.png": resolve(root, "assets/brand/generated/linux/32x32.png"),
  "icon-48.png": resolve(root, "assets/brand/generated/linux/48x48.png"),
  "icon.png": resolve(root, "assets/brand/generated/linux/128x128.png"),
};
const blockedLogoPath = resolve(root, "assets/brand/source/talysman-mark.svg");
const manifestIcons = {
  16: "icon-16.png",
  32: "icon-32.png",
  48: "icon-48.png",
  128: "icon.png",
};
const extensionFiles = [
  "blocked.html",
  "blocked.css",
  "blocked.js",
  "confirm.html",
  "confirm.js",
  "popup.html",
  "popup.css",
  "popup.js",
  "popup-view.js",
];
const premadeListsDir = resolve(extDir, "resources/premade-lists");
const premadeListFiles = readdirSync(premadeListsDir)
  .filter((file) => /^premade\.\d+\.json$/.test(file))
  .sort();
const paletteCss = paletteCssBlock();

const identities = JSON.parse(readFileSync(identitiesPath, "utf8"));
const FIREFOX_ID = identities.firefoxId;

function chromiumId(spkiDer) {
  const hash = crypto.createHash("sha256").update(spkiDer).digest();
  let id = "";
  for (let i = 0; i < 16; i++) {
    id += String.fromCharCode(97 + (hash[i] >> 4));
    id += String.fromCharCode(97 + (hash[i] & 0x0f));
  }
  return id;
}

function chromeIdentity() {
  const manifestKey = identities.chromePublicKey;
  const expectedId = identities.chromeStoreId;
  if (typeof manifestKey !== "string" || typeof expectedId !== "string") {
    throw new Error(
      `${relative(root, identitiesPath)} must define chromePublicKey and chromeStoreId`,
    );
  }
  const spkiDer = Buffer.from(manifestKey, "base64");
  crypto.createPublicKey({ key: spkiDer, type: "spki", format: "der" });
  const actualId = chromiumId(spkiDer);
  if (actualId !== expectedId) {
    throw new Error(
      `Chrome Web Store public key derives ${actualId}, but extension-identities.json declares ${expectedId}`,
    );
  }
  return { manifestKey, id: actualId };
}

/**
 * Concatenate extension source modules into one classic script: `export` keywords and relative
 * `import { … } from './x.js'` statements are removed, so every module must use distinct
 * top-level names. No other transformation is applied.
 */
function concatModules(files) {
  return files
    .map((file) =>
      readFileSync(resolve(srcDir, file), "utf8")
        .replace(/^\s*import\s+\{[^}]*\}\s+from\s+['"]\.\/[\w-]+\.js['"];?[ \t]*$/gm, "")
        .replace(/^export\s+/gm, ""),
    )
    .join("\n");
}

/**
 * `firefox`: Firefox for Android reaches the Talysman Android app over a loopback WebSocket
 * (loopback-port.js). Chromium builds get loopback-stub.js and carry no network client.
 */
function bundledBackground(firefox = false) {
  return (
    "// Built by scripts/build-extension.mjs — policy helpers + generated catalogs + background.js bundled.\n\n" +
    concatModules([
      "heartbeat-timing.js",
      "site-catalog.js",
      "domain-pattern.js",
      "site-engine.js",
      "rules.js",
      "content-extract.js",
      "premade-rulesets.js",
      "premade-rules.js",
      "legacy-compat.js",
      firefox ? "loopback-port.js" : "loopback-stub.js",
      "universal-background.js",
      "confirm-gate.js",
      "background.js",
    ])
  );
}

/** The catalog-site content script, guarded so a repeat injection into the same page is a no-op. */
function bundledSiteContent() {
  return (
    "// Built by scripts/build-extension.mjs — site catalog + engine + site-content.js bundled.\n" +
    "(() => {\n" +
    "if (globalThis.__talysmanSiteContentLoaded) return;\n" +
    "globalThis.__talysmanSiteContentLoaded = true;\n\n" +
    concatModules(["site-catalog.js", "domain-pattern.js", "site-engine.js", "site-content.js"]) +
    "\n})();\n"
  );
}

function storeNeutralManifest(base) {
  const manifest = structuredClone(base);
  delete manifest.background;
  delete manifest.browser_specific_settings;
  delete manifest.update_url;
  delete manifest.key;
  manifest.icons = manifestIcons;
  manifest.action = {
    ...manifest.action,
    // Explicit action icons prevent browsers from falling back to a generic toolbar glyph.
    default_icon: {
      16: manifestIcons[16],
      32: manifestIcons[32],
    },
  };
  return manifest;
}

function stageStore(name, manifest, background) {
  const outputDir = resolve(distDir, name);
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(
    resolve(outputDir, "manifest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  writeFileSync(resolve(outputDir, "background.js"), background);
  writeFileSync(resolve(outputDir, "site-content.js"), bundledSiteContent());
  writeFileSync(resolve(outputDir, "universal-content.js"), "(() => {\n" + concatModules(["universal-dom.js", "universal-content.js"]) + "\n})();\n");
  for (const [name, source] of Object.entries(iconFiles)) {
    copyFileSync(source, resolve(outputDir, name));
  }
  copyFileSync(blockedLogoPath, resolve(outputDir, "blocked-logo.svg"));
  const premadeListsOut = resolve(outputDir, "premade-lists");
  mkdirSync(premadeListsOut, { recursive: true });
  for (const file of premadeListFiles) {
    copyFileSync(resolve(premadeListsDir, file), resolve(premadeListsOut, file));
  }
  for (const file of extensionFiles) {
    const source = resolve(srcDir, file);
    const destination = resolve(outputDir, file);
    if (file.endsWith(".css")) {
      writeFileSync(destination, paletteCss + "\n" + readFileSync(source, "utf8"));
    } else {
      copyFileSync(source, destination);
    }
  }
  return outputDir;
}

function listFiles(dir, base = dir) {
  const files = [];
  for (const name of readdirSync(dir).sort()) {
    const path = resolve(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) files.push(...listFiles(path, base));
    if (stat.isFile())
      files.push({ path, name: relative(base, path).replace(/\\/g, "/") });
  }
  return files;
}

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let value = i;
    for (let bit = 0; bit < 8; bit++) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[i] = value >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let value = 0xffffffff;
  for (const byte of buffer)
    value = crcTable[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function uint16(value) {
  const buffer = Buffer.alloc(2);
  buffer.writeUInt16LE(value);
  return buffer;
}

function uint32(value) {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32LE(value >>> 0);
  return buffer;
}

const ZIP_REGULAR_FILE_MODE = (0o100644 << 16) >>> 0;

/** Write a portable, deterministic deflated ZIP without relying on a system `zip` binary. */
function zipDirectory(sourceDir, outputPath) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of listFiles(sourceDir)) {
    const name = Buffer.from(file.name);
    const data = readFileSync(file.path);
    const compressed = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const local = Buffer.concat([
      uint32(0x04034b50),
      uint16(20),
      uint16(0),
      uint16(8),
      uint16(0),
      uint16(0x21),
      uint32(crc),
      uint32(compressed.length),
      uint32(data.length),
      uint16(name.length),
      uint16(0),
      name,
      compressed,
    ]);
    localParts.push(local);
    centralParts.push(
      Buffer.concat([
        uint32(0x02014b50),
        uint16(0x031e),
        uint16(20),
        uint16(0),
        uint16(8),
        uint16(0),
        uint16(0x21),
        uint32(crc),
        uint32(compressed.length),
        uint32(data.length),
        uint16(name.length),
        uint16(0),
        uint16(0),
        uint16(0),
        uint16(0),
        uint32(ZIP_REGULAR_FILE_MODE),
        uint32(offset),
        name,
      ]),
    );
    offset += local.length;
  }

  const central = Buffer.concat(centralParts);
  const end = Buffer.concat([
    uint32(0x06054b50),
    uint16(0),
    uint16(0),
    uint16(centralParts.length),
    uint16(centralParts.length),
    uint32(central.length),
    uint32(offset),
    uint16(0),
  ]);
  writeFileSync(outputPath, Buffer.concat([...localParts, central, end]));
}

const sourceInputPaths = [
  resolve(root, "package.json"),
  resolve(extDir, "package.json"),
  resolve(extDir, "README.md"),
  resolve(extDir, "STORE_SUBMISSION.md"),
  resolve(extDir, "manifest.json"),
  ...listFiles(srcDir).map((file) => file.path),
  ...premadeListFiles.map((file) => resolve(premadeListsDir, file)),
  ...Object.values(iconFiles),
  blockedLogoPath,
  identitiesPath,
  PALETTE_PATH,
  resolve(root, "scripts/lib/palette.mjs"),
  resolve(root, "scripts/build-extension.mjs"),
  resolve(root, "scripts/audit-extension.mjs"),
];

function sourceReadme(browser, version) {
  const title = browser[0].toUpperCase() + browser.slice(1);
  return `# Talysman ${title} extension source

This archive contains the complete source and build inputs for the Talysman ${title} extension
version ${version}.

## Requirements

- Node.js 22.12 or newer
- No package installation or network access is required

## Build

From the root of this extracted directory, run:

\`\`\`sh
node scripts/build-extension.mjs
node scripts/audit-extension.mjs
\`\`\`

The ${title} store package is generated at:

\`\`\`text
apps/extension/dist/talysman-${browser}-${version}.zip
\`\`\`

The build script removes the ES module \`export\` and \`import\` statements from the extension's
source modules, then concatenates them into unminified, unobfuscated \`background.js\` and
\`site-content.js\` bundles. It generates the browser-specific
\`manifest.json\`, copies the remaining JavaScript, HTML, CSS, SVG, and PNG files without code
transformation, and writes a standard compressed ZIP.
`;
}

function buildSourceArchive(browser, version) {
  const stagingDir = resolve(distDir, `${browser}-source`);
  mkdirSync(stagingDir, { recursive: true });
  writeFileSync(resolve(stagingDir, "README.md"), sourceReadme(browser, version));

  for (const sourcePath of sourceInputPaths) {
    const destination = resolve(stagingDir, relative(root, sourcePath));
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(sourcePath, destination);
  }

  const zipPath = resolve(
    distDir,
    `talysman-${browser}-source-${version}.zip`,
  );
  zipDirectory(stagingDir, zipPath);
  rmSync(stagingDir, { recursive: true, force: true });
  return zipPath;
}

const base = JSON.parse(readFileSync(resolve(extDir, "manifest.json"), "utf8"));
const version = base.version;
if (typeof version !== "string" || version.length === 0) {
  throw new Error("apps/extension/manifest.json must contain a version");
}

rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });

const background = bundledBackground();
// Chromium refuses to load an extension's own pages into the main frame of an incognito tab under
// the default "spanning" mode, so the DNR redirect to blocked.html resolved to a chrome-extension://
// URL the browser then blocked outright (ERR_BLOCKED_BY_CLIENT naming the extension ID). "split"
// gives incognito its own worker, which may load extension pages. Firefox does not support "split"
// and keeps the default.
const chromiumManifest = {
  ...storeNeutralManifest(base),
  incognito: "split",
  background: { service_worker: "background.js" },
};
const { manifestKey: chromeSideloadKey, id: chromeSideloadId } =
  chromeIdentity();
const chromiumDevManifest = {
  ...chromiumManifest,
  key: chromeSideloadKey,
};
const firefoxManifest = storeNeutralManifest(base);
delete firefoxManifest.minimum_chrome_version;
firefoxManifest.browser_specific_settings = {
  gecko: {
    id: FIREFOX_ID,
    // 140 is the first desktop release that understands `data_collection_permissions` below; AMO
    // warns on any lower floor. Nothing is lost by raising it — the built-in blocklists need
    // `updateEnabledRulesets` on static rulesets, which Firefox only ships from 128.
    strict_min_version: "140.0",
    // Required for new AMO submissions. Talysman does not collect or transmit data for storage
    // or processing outside the extension and the user's local companion application.
    data_collection_permissions: { required: ["none"] },
  },
  // Firefox for Android picked up `data_collection_permissions` two releases after desktop.
  gecko_android: { strict_min_version: "142.0" },
};
firefoxManifest.background = { scripts: ["background.js"] };

const stores = [
  { name: "chrome", manifest: chromiumManifest },
  { name: "edge", manifest: chromiumManifest },
  { name: "firefox", manifest: firefoxManifest },
];

// A key-free unpacked extension gets a path-derived ID. That ID is unsuitable for native
// messaging because every developer checkout would need a different allowed_origins entry. Chrome
// and Edge accept the manifest key for unpacked development builds. Store uploads remain key-free
// and receive their production identities from their stores.
const chromeDevDir = stageStore("chrome-dev", chromiumDevManifest, background);
const edgeDevDir = stageStore("edge-dev", chromiumDevManifest, background);

const artifacts = [];
for (const store of stores) {
  const unpackedDir = stageStore(store.name, store.manifest, store.name === "firefox" ? bundledBackground(true) : background);
  const zipPath = resolve(distDir, `talysman-${store.name}-${version}.zip`);
  zipDirectory(unpackedDir, zipPath);
  const sourceZipPath = buildSourceArchive(store.name, version);
  artifacts.push({ ...store, unpackedDir, zipPath, sourceZipPath });
}

writeFileSync(
  resolve(distDir, "ids.json"),
  JSON.stringify(
    {
      chrome: chromeSideloadId,
      edgeDev: chromeSideloadId,
      edgeStore: identities.edgeStoreId || null,
      firefox: FIREFOX_ID,
    },
    null,
    2,
  ) + "\n",
);

console.log("\nOK Browser store packages built:");
for (const artifact of artifacts) {
  console.log(
    `  ${artifact.name.padEnd(7)} ${relative(root, artifact.zipPath)}`,
  );
}
console.log("\nStore-review source archives:");
for (const artifact of artifacts) {
  console.log(
    `  ${artifact.name.padEnd(7)} ${relative(root, artifact.sourceZipPath)}`,
  );
}
console.log("\nUnpacked builds for local inspection:");
for (const artifact of artifacts) {
  console.log(
    `  ${artifact.name.padEnd(7)} ${relative(root, artifact.unpackedDir)}`,
  );
}
console.log(
  `  ${"chrome-dev".padEnd(7)} ${relative(root, chromeDevDir)} (Load unpacked; stable native-messaging ID)`,
);
console.log(
  `  ${"edge-dev".padEnd(7)} ${relative(root, edgeDevDir)} (Load unpacked; stable native-messaging ID)`,
);
console.log(`\nChrome development ID: ${chromeSideloadId}`);
console.log(`Edge development ID: ${chromeSideloadId}`);
console.log(`Firefox Gecko ID: ${FIREFOX_ID}`);
console.log(`Chrome Web Store ID: ${identities.chromeStoreId}`);
console.log(
  `Edge Add-ons ID: ${identities.edgeStoreId || "not assigned yet"}`,
);
