import type { Metadata } from "next";
import type { ReactNode } from "react";
export const metadata: Metadata = {
  title: "Collection — демонстрационный стенд",
  robots: { index: false, follow: false },
};
export default function DemoLayout({ children }: { children: ReactNode }) {
  return children;
}
