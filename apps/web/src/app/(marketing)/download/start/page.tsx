import type { Metadata } from "next";
import { DownloadStart } from "@/components/marketing/DownloadStart";

export const metadata: Metadata = {
  title: "Downloading",
  robots: { index: false, follow: false },
};

/** Static shell; the requested installer comes from the query string, read in the browser. */
export default function DownloadStartPage() {
  return <DownloadStart />;
}
