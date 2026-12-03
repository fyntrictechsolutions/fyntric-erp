import type { Metadata } from "next";
import { Suspense } from "react";
import { PublicAssetView } from "@/components/projects/PublicAssetView";

export const metadata: Metadata = { title: "Shared file", robots: { index: false, follow: false } };

/** A project file or note an admin made public. No sign-in needed. */
export default function Page() {
  return (
    <Suspense>
      <PublicAssetView />
    </Suspense>
  );
}
