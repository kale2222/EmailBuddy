import * as React from "react";
import { cn } from "./cn";

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: "default" | "secondary" | "outline" | "amber" | "danger" | "warning" | "success";
}

const VARIANT_MAP: Record<NonNullable<BadgeProps["variant"]>, string> = {
  default: "bg-zinc-900 text-white",
  secondary: "bg-zinc-100 text-zinc-700",
  outline: "bg-zinc-50 text-zinc-500 ring-1 ring-inset ring-zinc-200/80",
  amber: "bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200/70",
  danger: "bg-red-50 text-red-700 ring-1 ring-inset ring-red-200/80",
  warning: "bg-orange-50 text-orange-700 ring-1 ring-inset ring-orange-200/80",
  success: "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200/80",
};

export function Badge({ className, variant = "secondary", ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium",
        VARIANT_MAP[variant],
        className
      )}
      {...props}
    />
  );
}
