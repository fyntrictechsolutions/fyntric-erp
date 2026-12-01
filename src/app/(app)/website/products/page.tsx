import type { Metadata } from "next";
import { WebsiteProducts } from "@/components/website/WebsiteProducts";

export const metadata: Metadata = { title: "Website products" };

export default function Page() {
  return <WebsiteProducts />;
}
