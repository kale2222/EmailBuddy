import * as React from "react";
import { cn } from "./cn";

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: "default" | "secondary" | "outline" | "amber" | "danger" | "warning" | "success";
}

const VARIANT_MAP: Record<NonNullable<BadgeProps["variant"]>, string> = {
  default: "bg-[#1D1D1F] text-white",
  secondary: "bg-[#F2F3F6] text-[#424245]",
  outline: "bg-white text-[#6E6E73] ring-1 ring-inset ring-black/[0.09]",
  amber: "bg-[#FFF7EB] text-[#9A560A] ring-1 ring-inset ring-[#F3D7AC]/80",
  danger: "bg-[#FFF2F1] text-[#C5221F] ring-1 ring-inset ring-[#F8C8C4]/90",
  warning: "bg-[#FFF5EB] text-[#B54708] ring-1 ring-inset ring-[#F6D0A7]/90",
  success: "bg-[#EEF8F1] text-[#188038] ring-1 ring-inset ring-[#BDE3C8]/90",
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
