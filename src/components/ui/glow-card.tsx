import * as React from "react";
import { cn } from "@/lib/utils";

// "Glow Card" (featured surface, reserved for 1-2 priority cards per screen)
// vs. "Standard Card" (default surface, no shadow — tonal contrast + border only).
export function GlowCard({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "rounded-xl bg-shadow-teal border border-midnight-tide shadow-glow",
        className
      )}
      {...props}
    />
  );
}

export function Card({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "rounded-xl bg-shadow-teal border border-charcoal-hairline",
        className
      )}
      {...props}
    />
  );
}
