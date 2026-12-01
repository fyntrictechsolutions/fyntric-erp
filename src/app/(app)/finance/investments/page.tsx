import type { Metadata } from "next";
import { Investments } from "@/components/finance/Investments";

export const metadata: Metadata = { title: "Investments" };

export default function Page() {
  return <Investments />;
}
