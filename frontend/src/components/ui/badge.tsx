import * as React from "react";
import { cn } from "./cn";

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: "default" | "secondary" | "outline" | "amber" | "danger" | "warning" | "success";
}

const VARIANT_MAP: Record<NonNullable<BadgeProps["variant"]>, string> = {
  default: "bg-[#1C1917] text-[#FCFBF9]",
  secondary: "bg-[#EFECE4] text-stone-700",
  outline: "bg-white text-stone-600 ring-1 ring-inset ring-stone-200/90",
  amber: "bg-[#FDF6EC] text-[#9A560A] ring-1 ring-inset ring-[#E9CFA8]/80",
  danger: "bg-[#FEF2F0] text-[#B42318] ring-1 ring-inset ring-[#F5C6BE]/90",
  warning: "bg-[#FFF4E8] text-[#B54708] ring-1 ring-inset ring-[#F6D0A7]/90",
  success: "bg-[#ECF5F1] text-[#1E5643] ring-1 ring-inset ring-[#BFE0D2]/90",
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
