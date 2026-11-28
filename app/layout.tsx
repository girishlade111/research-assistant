import type { Metadata, Viewport } from "next";
import { Inter, Geist_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  themeColor: "#212121",
};

export const metadata: Metadata = {
  title: {
    default: "ResAgent: AI Research Assistant",
    template: "%s | ResAgent",
  },
  description:
    "ResAgent is a clean, step-by-step AI research assistant that retrieves sources, analyzes context, and streams structured answers.",
  keywords: [
    "AI research assistant",
    "step-by-step AI agent",
    "AI research engine",
    "document analysis AI",
    "NVIDIA NIM",
    "OpenRouter",
    "Next.js AI app",
    "ResAgent",
  ],
  authors: [{ name: "Girish Lade", url: "https://ladestack.in" }],
  creator: "Girish Lade",
  publisher: "Lade Stack",
  applicationName: "ResAgent",
  generator: "Next.js",
  referrer: "origin-when-cross-origin",
  metadataBase: new URL("https://research-agent.vercel.app"),
  alternates: {
    canonical: "/",
  },
  robots: {
    index: true,
    follow: true,
  },
  icons: {
    icon: "/icon.svg",
    shortcut: "/icon.svg",
    apple: "/icon.svg",
  },
  category: "technology",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex h-full min-h-dvh flex-col bg-background font-sans text-foreground">
        {children}
      </body>
    </html>
  );
}
