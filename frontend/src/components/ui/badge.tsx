import * as React from "react";
import { cn } from "./cn";

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: "default" | "secondary" | "outline" | "amber" | "danger" | "warning" | "success";
}

const VARIANT_MAP: Record<NonNullable<BadgeProps["variant"]>, string> = {
  default: "bg-black text-white",
  secondary: "bg-[#F6F5F4] text-[#615D59]",
  outline: "bg-white text-[#615D59] ring-1 ring-inset ring-[#E6E6E6]",
  amber: "bg-[#FFF3E8] text-[#DD5B00] ring-1 ring-inset ring-[#F6D7BC]/80",
  danger: "bg-[#FDEBEC] text-[#C8332B] ring-1 ring-inset ring-[#F6C8CB]/90",
  warning: "bg-[#FFF3E8] text-[#DD5B00] ring-1 ring-inset ring-[#F6D7BC]/90",
  success: "bg-[#EAF8ED] text-[#1AAE39] ring-1 ring-inset ring-[#BEE7C7]/90",
};

export function Badge({ className, variant = "secondary", ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
        VARIANT_MAP[variant],
        className
      )}
      {...props}
    />
  );
}
