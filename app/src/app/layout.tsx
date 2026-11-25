import type { Metadata } from "next";
import { WalletProvider } from "@/components/wallet/WalletContext";
import "./globals.css";
import "@/components/wallet/wallet.css";

export const metadata: Metadata = {
  title: "Agentic Trading · True Markets",
  description: "Chat-driven stock & ETF trading through the True Markets Gateway, powered by NEAR AI.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <WalletProvider>{children}</WalletProvider>
      </body>
    </html>
  );
}
