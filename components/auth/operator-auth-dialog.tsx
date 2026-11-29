"use client";

import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface OperatorAuthDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAuthenticated: () => void;
}

export function OperatorAuthDialog({
  open,
  onOpenChange,
  onAuthenticated,
}: OperatorAuthDialogProps) {
  const [operatorSecret, setOperatorSecret] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border border-border bg-popover sm:max-w-md rounded-2xl">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold text-foreground">
            Operator Authentication
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Enter your operator access secret to start an authenticated session.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!operatorSecret.trim() || authSubmitting) return;
            setAuthSubmitting(true);
            setAuthError(null);
            try {
              const res = await fetch("/api/auth/session", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ secret: operatorSecret.trim() }),
              });
              const data = await res.json().catch(() => ({}));
              if (!res.ok || !data?.success) {
                setAuthError(data?.error || "Invalid credentials");
                return;
              }
              setOperatorSecret("");
              onOpenChange(false);
              onAuthenticated();
            } catch {
              setAuthError("Failed to verify credentials");
            } finally {
              setAuthSubmitting(false);
            }
          }}
          className="space-y-3"
        >
          <input
            type="password"
            value={operatorSecret}
            onChange={(e) => setOperatorSecret(e.target.value)}
            placeholder="Operator access secret"
            aria-label="Operator access secret"
            className="w-full rounded-xl border border-border bg-[#212121] px-3.5 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-white/30"
          />
          {authError && (
            <p role="alert" className="text-xs text-destructive">
              {authError}
            </p>
          )}
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={authSubmitting || !operatorSecret.trim()}
              className="inline-flex h-9 items-center rounded-full bg-white px-4 text-xs font-semibold text-[#171717] transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {authSubmitting ? "Verifying..." : "Unlock session"}
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
