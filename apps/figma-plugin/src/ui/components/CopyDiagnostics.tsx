import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../primitives";
import { copyText, diagnosticsJson } from "../diagnostics";
import { useStore } from "../store";

/**
 * Copies the local diagnostics record. It holds counts and timings only, and
 * is never sent anywhere: the user decides where to paste it.
 */
export function CopyDiagnostics({ className }: { className?: string }) {
  const diagnostics = useStore((s) => s.diagnostics);
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const id = setTimeout(() => setState("idle"), 2500);
    return () => clearTimeout(id);
  }, [state]);
  if (!diagnostics) return null;
  return (
    <Button
      variant="ghost"
      className={className}
      onClick={async () =>
        setState(
          (await copyText(diagnosticsJson(diagnostics))) ? "copied" : "failed",
        )
      }
    >
      {state === "copied" ? (
        <Check size={13} aria-hidden="true" />
      ) : (
        <Copy size={13} aria-hidden="true" />
      )}
      {state === "copied"
        ? "Copied"
        : state === "failed"
          ? "Copy failed"
          : "Copy diagnostics"}
    </Button>
  );
}
