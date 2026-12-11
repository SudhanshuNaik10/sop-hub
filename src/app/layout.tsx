import "./globals.css";
import type { ReactNode } from "react";

export const metadata = { title: "SOP Hub", description: "Current SOPs and who has read them" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
