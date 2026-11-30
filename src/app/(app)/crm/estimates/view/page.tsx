import type { Metadata } from "next";
import { EstimateDetailPage } from "@/components/crm/EstimateDetail";

export const metadata: Metadata = { title: "Quick estimate" };

export default function Page() {
  return <EstimateDetailPage />;
}
