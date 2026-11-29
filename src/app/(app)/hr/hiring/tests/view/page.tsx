import type { Metadata } from "next";
import { ExamPaperDetailPage } from "@/components/hr/ExamPapers";

export const metadata: Metadata = { title: "Test paper" };

export default function Page() {
  return <ExamPaperDetailPage />;
}
