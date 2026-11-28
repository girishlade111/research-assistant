import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Shield } from "lucide-react";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "ResAgent privacy policy and data handling practices.",
  openGraph: {
    title: "Privacy Policy | ResAgent",
    description: "ResAgent privacy policy and data handling practices.",
    url: "/privacy-policy",
  },
};

export default function PrivacyPolicy() {
  return (
    <div className="min-h-screen bg-background text-foreground py-12 px-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-3xl space-y-10">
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
              <Shield className="h-5 w-5 text-foreground" />
            </div>
            <div>
              <h1 className="text-3xl font-semibold tracking-tight">Privacy Policy</h1>
              <p className="text-sm text-muted-foreground mt-1">Last updated: November 2026</p>
            </div>
          </div>
        </div>

        <div className="space-y-8 text-sm leading-relaxed text-muted-foreground">
          <section className="rounded-2xl border border-border bg-[#1a1a1a] p-6 space-y-2">
            <h2 className="text-base font-semibold text-foreground">1. Local Storage & History</h2>
            <p>
              ResAgent stores your recent chat queries and cached responses locally in your browser using localStorage. You can delete individual items or clear all history at any time from the sidebar.
            </p>
          </section>

          <section className="rounded-2xl border border-border bg-[#1a1a1a] p-6 space-y-2">
            <h2 className="text-base font-semibold text-foreground">2. Query Processing</h2>
            <p>
              Submitted queries and attached file excerpts are sent transiently to the server API route solely to retrieve sources and stream responses from configured inference providers (NVIDIA NIM and OpenRouter).
            </p>
          </section>

          <section className="rounded-2xl border border-border bg-[#1a1a1a] p-6 space-y-2">
            <h2 className="text-base font-semibold text-foreground">3. Contact</h2>
            <p>
              For privacy questions, contact{" "}
              <a
                href="mailto:privacy@ladestack.in"
                className="text-foreground underline underline-offset-4"
              >
                privacy@ladestack.in
              </a>
              .
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
