import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SafeShield | Феҳристи нармафзор",
  description: "Феҳристи нармафзори SafeShield ва маълумоти муфид оид ба амнияти рақамӣ.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="tg">
      <body>{children}</body>
    </html>
  );
}
