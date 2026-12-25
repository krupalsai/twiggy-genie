import type { ReactNode } from "react";
import "@fontsource-variable/plus-jakarta-sans";
import "./globals.css";

export const metadata = {
  title: "Twiggy Genie",
  description: "Twiggy Genie — MCP, Agent, Commerce, Guardrails. Order food from any AI assistant, over MCP.",
};

export const viewport = {
  themeColor: "#ea580c",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
