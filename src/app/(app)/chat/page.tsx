import type { Metadata } from "next";
import { Suspense } from "react";
import { ChatApp } from "@/components/chat/ChatApp";

export const metadata: Metadata = { title: "Chat" };

export default function Page() {
  return (
    <Suspense>
      <ChatApp />
    </Suspense>
  );
}
