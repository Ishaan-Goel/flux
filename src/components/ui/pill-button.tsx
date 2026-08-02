import * as React from "react";
import { cn } from "@/lib/utils";

type Variant = "primary" | "ghost" | "nav";
type Size = "default" | "sm";

const VARIANT_CLASSES: Record<Variant, string> = {
  // Mint fill, midnight text — the single most luminous element on screen.
  primary: "bg-mint-glow text-midnight-tide hover:brightness-95",
  // Mint border, transparent fill, mint text — pairs beside primary.
  ghost: "border border-mint-glow text-mint-glow bg-transparent hover:bg-mint-glow/10",
  // Compact mint-filled pill sized for a nav bar.
  nav: "bg-mint-glow text-midnight-tide hover:brightness-95",
};

const SIZE_CLASSES: Record<Size, string> = {
  default: "text-base py-3.5 px-7",
  sm: "text-sm py-2.5 px-5",
};

export function PillButton({
  variant = "primary",
  size = "default",
  className,
  disabled,
  ...props
}: React.ComponentProps<"button"> & { variant?: Variant; size?: Size }) {
  return (
    <button
      className={cn(
        "rounded-[60px] font-medium transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap",
        "disabled:opacity-40 disabled:pointer-events-none",
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        className
      )}
      disabled={disabled}
      {...props}
    />
  );
}
