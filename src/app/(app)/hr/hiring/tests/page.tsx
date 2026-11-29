import type { Metadata } from "next";
import { ExamPapersPage } from "@/components/hr/ExamPapers";

export const metadata: Metadata = { title: "Test papers" };

export default function Page() {
  return <ExamPapersPage />;
}
