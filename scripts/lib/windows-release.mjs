import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

// Fixed once the Trusted Signing account/profile exist — not secrets, safe to hardcode.
// See az cli output from provisioning: resource group talysman-signing-rg, region eastus.
export const TRUSTED_SIGNING_ENDPOINT = "https://eus.codesigning.azure.net/";
export const TRUSTED_SIGNING_ACCOUNT = "talysman";
export const TRUSTED_SIGNING_CERTIFICATE_PROFILE = "Talysman";

function configured(value) {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Resolve the Windows Authenticode credentials for electron-builder's native Azure Trusted
 * Signing support (win.azureSignOptions, applied via --config overrides in build.mjs so the
 * static electron-builder.yml never declares azureSignOptions itself — unlike the traditional
 * signtool/CSC_LINK path, a configured-but-unauthenticated Azure signer throws instead of
 * gracefully producing an unsigned installer).
 *
 * Environment variables win so CI keeps using its existing secret contract; the ignored
 * `.credentials` file is the ergonomic local fallback. Mirrors apple-release.mjs.
 */
export function windowsReleaseEnvironment({ credentials = null, env = process.env } = {}) {
  const azure = credentials?.azure_trusted_signing ?? {};
  const tenantId = env.AZURE_TENANT_ID || azure.tenant_id || "";
  const clientId = env.AZURE_CLIENT_ID || azure.client_id || "";
  const clientSecret = env.AZURE_CLIENT_SECRET || azure.client_secret || "";
  const publisherName = env.AZURE_SIGNING_PUBLISHER_NAME || azure.publisher_name || "";

  const missing = [];
  if (!configured(tenantId)) missing.push("AZURE_TENANT_ID");
  if (!configured(clientId)) missing.push("AZURE_CLIENT_ID");
  if (!configured(clientSecret)) missing.push("AZURE_CLIENT_SECRET");
  if (!configured(publisherName)) {
    missing.push(
      "AZURE_SIGNING_PUBLISHER_NAME (the certificate's exact subject name — only known once " +
        "the Trusted Signing certificate profile finishes identity validation)",
    );
  }
  if (missing.length > 0) {
    throw new Error(
      `Windows release credentials are incomplete:\n- ${missing.join("\n- ")}\n` +
        "Set the standard environment variables or add an [azure_trusted_signing] section to the ignored .credentials file.",
    );
  }

  return {
    ...env,
    AZURE_TENANT_ID: tenantId,
    AZURE_CLIENT_ID: clientId,
    AZURE_CLIENT_SECRET: clientSecret,
    AZURE_SIGNING_PUBLISHER_NAME: publisherName,
  };
}

/** Non-throwing check used by build.mjs to decide whether to request Azure signing at all. */
export function windowsSigningAvailable(env = process.env) {
  return (
    configured(env.AZURE_TENANT_ID) &&
    configured(env.AZURE_CLIENT_ID) &&
    configured(env.AZURE_CLIENT_SECRET) &&
    configured(env.AZURE_SIGNING_PUBLISHER_NAME)
  );
}

// ---------------------------------------------------------------------------------------------
// Linux-hosted signing. electron-builder's azureSignOptions signer drives the TrustedSigning pwsh
// module, which shells out to signtool.exe plus Azure's .NET signing dlib: Windows-only. jsign speaks the Trusted Signing REST API
// directly (--storetype TRUSTEDSIGNING), so cross-builds sign with it instead: the NSIS
// installer/app exe via electron-builder's win.signtoolOptions.sign hook
// (scripts/sign-windows-jsign.mjs, wired in build.mjs), which electron-builder also calls for
// every .exe in extraResources (resources/bin).

export const JSIGN_SIGN_HOOK = new URL("../sign-windows-jsign.mjs", import.meta.url).pathname;

const TIMESTAMP_URL = "http://timestamp.acs.microsoft.com";
let cachedToken = null;

async function trustedSigningAccessToken(env) {
  if (cachedToken && cachedToken.expiresAt - Date.now() > 5 * 60_000) return cachedToken.value;
  const response = await fetch(
    `https://login.microsoftonline.com/${encodeURIComponent(env.AZURE_TENANT_ID)}/oauth2/v2.0/token`,
    {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: env.AZURE_CLIENT_ID,
        client_secret: env.AZURE_CLIENT_SECRET,
        scope: "https://codesigning.azure.net/.default",
      }),
    },
  );
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token) {
    throw new Error(
      `Azure token request for Trusted Signing failed (${response.status}): ` +
        `${body.error_description || body.error || "no access_token in response"}`,
    );
  }
  cachedToken = { value: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 };
  return cachedToken.value;
}

let cachedJsign = null;

function jsignBinary(env) {
  if (cachedJsign) return cachedJsign;
  const onPath = (env.PATH ?? "")
    .split(delimiter)
    .map((dir) => join(dir, "jsign"))
    .find((candidate) => existsSync(candidate));
  if (onPath) return (cachedJsign = onPath);
  try {
    const out = execFileSync("nix", ["build", "--no-link", "--print-out-paths", "nixpkgs#jsign"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    })
      .trim()
      .split("\n")[0];
    return (cachedJsign = join(out, "bin", "jsign"));
  } catch {
    throw new Error("Signing Windows binaries off Windows needs jsign (https://ebourg.github.io/jsign/) on PATH.");
  }
}

/** Authenticode-sign (SHA-256, RFC 3161 timestamped) via jsign + Azure Trusted Signing. */
export async function signWithJsign(filePaths, env = process.env) {
  if (filePaths.length === 0) return;
  if (!windowsSigningAvailable(env)) {
    throw new Error("Azure Trusted Signing credentials are incomplete; refusing to sign.");
  }
  const token = await trustedSigningAccessToken(env);
  const jsign = jsignBinary(env);
  execFileSync(
    jsign,
    [
      "--storetype",
      "TRUSTEDSIGNING",
      "--keystore",
      new URL(TRUSTED_SIGNING_ENDPOINT).host,
      "--storepass",
      "env:TALYSMAN_TRUSTED_SIGNING_TOKEN",
      "--alias",
      `${TRUSTED_SIGNING_ACCOUNT}/${TRUSTED_SIGNING_CERTIFICATE_PROFILE}`,
      "--alg",
      "SHA-256",
      "--tsaurl",
      TIMESTAMP_URL,
      "--tsmode",
      "RFC3161",
      "--replace",
      ...filePaths,
    ],
    { stdio: "inherit", env: { ...env, TALYSMAN_TRUSTED_SIGNING_TOKEN: token } },
  );
  for (const filePath of filePaths) console.log(`  signed ${filePath}`);
}
