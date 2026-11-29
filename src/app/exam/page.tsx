import type { Metadata } from "next";
import { Suspense } from "react";
import { ExamTaker } from "@/components/exam/ExamTaker";

export const metadata: Metadata = { title: "Online test", robots: { index: false, follow: false } };

/** A candidate's online aptitude test, opened from the link HR sends. No sign-in needed. */
export default function Page() {
  return (
    <Suspense>
      <ExamTaker />
    </Suspense>
  );
}
