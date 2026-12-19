// @vitest-environment node
// Server component: render in node so config exposes the server-only store URLs.
import { beforeAll, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import DownloadPage from "@/app/(marketing)/download/page";
import { config } from "@/lib/config";

function render() {
  return renderToStaticMarkup(DownloadPage());
}

describe("download page", () => {
  let html = "";
  beforeAll(() => {
    html = render();
  });

  it("links every desktop platform to the post-download page", () => {
    for (const platform of ["win", "mac"]) {
      expect(html).toContain(`href="/download/start?platform=${platform}"`);
    }
    expect(html).toContain(`href="/download/start?platform=linux&amp;format=deb"`);
    expect(html).not.toMatch(/AppImage/i);
  });

  it("prerenders without attribution; `from` is added in the browser", () => {
    // The page is static. useDownloadFrom reads ?from= after hydration, and
    // /api/desktop/download validates it against live search pages.
    expect(html).not.toContain("from=");
  });

  it("links browser extensions to their configured store URLs", () => {
    // setup.ts provides non-empty store URLs, so no card should fall back to coming soon.
    for (const url of [
      config.extensionStores.chromeUrl,
      config.extensionStores.firefoxUrl,
    ]) {
      expect(url).not.toBe("");
      expect(html).toContain(`href="${url}"`);
    }
    expect(html).not.toContain(config.extensionStores.edgeUrl);
    expect(html).not.toContain("Coming soon");
  });

  it("sets expectations for Windows SmartScreen reputation warnings", () => {
    expect(html).toContain("Windows might ask for confirmation");
    expect(html).toContain("That is a reputation warning, not a malware finding");
    expect(html).toContain("installer came from talysman.app before continuing");
    expect(html).toContain(
      'href="https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation"',
    );
  });

  it("explains why macOS asks for administrator access", () => {
    expect(html).toContain("need administrator access on macOS?");
    expect(html).toContain("Installing the persistent blocking service");
    expect(html).toContain("Keeping focus sessions active after restarts");
    expect(html).toContain("Your website blocklist stays on your Mac.");
    expect(html).toContain('href="/privacy"');
  });
});
