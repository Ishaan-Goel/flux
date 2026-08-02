import * as React from "react";
import { cn } from "@/lib/utils";

// Pill chip — inline labels, category markers, status indicators.
export function Tag({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-[60px] border border-mint-glow px-3.5 py-1.5 text-xs font-normal text-mint-glow",
        className
      )}
      {...props}
    />
  );
}
