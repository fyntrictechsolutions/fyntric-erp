import type { Metadata } from "next";
import { TestPapersLink } from "@/components/hr/ExamPapers";
import { ModulePage } from "@/components/resource/ModulePage";

export const metadata: Metadata = { title: "Hiring" };

export default function Page() {
  return <ModulePage module="candidates" headerActions={<TestPapersLink />} />;
}
