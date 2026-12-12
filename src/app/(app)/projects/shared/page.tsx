import type { Metadata } from "next";
import { Suspense } from "react";
import { SaveSharedFiles } from "@/components/projects/SaveSharedFiles";

export const metadata: Metadata = { title: "Save to project" };

export default function Page() {
  return (
    <Suspense>
      <SaveSharedFiles />
    </Suspense>
  );
}
