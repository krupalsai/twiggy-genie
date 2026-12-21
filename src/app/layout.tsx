import type { ReactNode } from "react";
import "./globals.css";

export const metadata = {
  title: "Twiggy Genie",
  description: "Order food from any AI assistant, over MCP.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
