import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Globe, Mail, Code2, ArrowUpRight, Layers, Zap, ShieldCheck } from "lucide-react";
import { BrandMark } from "@/components/brand-mark";

export const metadata: Metadata = {
  title: "About",
  description:
    "Learn about ResAgent, a single step-by-step AI research assistant built with Next.js.",
  openGraph: {
    title: "About ResAgent",
    description: "Learn about ResAgent and its step-by-step research pipeline.",
    url: "/about-us",
  },
};

const socialLinks = [
  { name: "Website", url: "https://ladestack.in", icon: Globe },
  { name: "CodePen", url: "https://codepen.io/Girish-Lade-the-looper", icon: Code2 },
  { name: "Email", url: "mailto:admin@ladestack.in", icon: Mail },
];

export default function AboutUs() {
  return (
    <div className="min-h-screen bg-background text-foreground py-12 px-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-3xl space-y-12">
        <div className="space-y-6 border-b border-border pb-8">
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to chat</span>
          </Link>

          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-[#171717]">
              <BrandMark className="h-6 w-6 text-foreground" />
            </div>
            <div>
              <h1 className="text-3xl font-semibold tracking-tight">About ResAgent</h1>
              <p className="text-sm text-muted-foreground mt-1">
                Single step-by-step AI research assistant
              </p>
            </div>
          </div>
        </div>

        <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-2xl border border-border bg-[#1a1a1a] p-5 space-y-2">
            <Layers className="h-5 w-5 text-foreground" />
            <h2 className="text-sm font-semibold">Step-by-Step Pipeline</h2>
            <p className="text-xs leading-relaxed text-muted-foreground">
              One unified agent understands your query, searches sources, analyzes context, and streams the final answer.
            </p>
          </div>
          <div className="rounded-2xl border border-border bg-[#1a1a1a] p-5 space-y-2">
            <Zap className="h-5 w-5 text-foreground" />
            <h2 className="text-sm font-semibold">Live Streaming</h2>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Real-time token streaming with automatic fallback across NVIDIA NIM and OpenRouter models.
            </p>
          </div>
          <div className="rounded-2xl border border-border bg-[#1a1a1a] p-5 space-y-2">
            <ShieldCheck className="h-5 w-5 text-foreground" />
            <h2 className="text-sm font-semibold">Verified Citations</h2>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Retrieves live sources from public knowledge bases and attached user documents without fabricating links.
            </p>
          </div>
        </section>

        <section className="rounded-2xl border border-border bg-[#1a1a1a] p-6 space-y-4">
          <h2 className="text-base font-semibold">Built by Girish Lade</h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            ResAgent is built with Next.js 16, Tailwind CSS, and an open model routing layer designed for clarity, speed, and reliable research workflows.
          </p>
          <div className="flex flex-wrap gap-2 pt-2">
            {socialLinks.map((link) => (
              <a
                key={link.name}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-full border border-border bg-[#262626] px-3.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-[#2f2f2f]"
              >
                <link.icon className="h-3.5 w-3.5" />
                <span>{link.name}</span>
                <ArrowUpRight className="h-3 w-3 text-muted-foreground" />
              </a>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
