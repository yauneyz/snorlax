#!/usr/bin/env node
/**
 * electron-builder win.signtoolOptions.sign hook for Linux-hosted cross-builds: signs the app
 * exe and NSIS installer through jsign + Azure Trusted Signing (see lib/windows-release.mjs).
 * build.mjs only wires this in when cross-building Windows from Linux with full credentials.
 */
import { signWithJsign } from "./lib/windows-release.mjs";

export default async function sign(configuration) {
  // electron-builder calls the hook once per hash (sha1 then sha256 by default). Trusted Signing
  // is SHA-256 only, and jsign --replace would just overwrite the first pass anyway.
  if (configuration.hash !== "sha256") return;
  await signWithJsign([configuration.path]);
}
