import type { Metadata } from "next";
import { ExamPapersPage } from "@/components/hr/ExamPapers";

export const metadata: Metadata = { title: "Aptitude tests" };

export default function Page() {
  return <ExamPapersPage />;
}
