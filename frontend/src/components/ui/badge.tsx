import * as React from "react";
import { cn } from "./cn";

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: "default" | "secondary" | "outline" | "amber" | "danger" | "warning" | "success";
}

const VARIANT_MAP: Record<NonNullable<BadgeProps["variant"]>, string> = {
  default: "bg-ink text-white",
  secondary: "bg-sidebar text-ink-muted",
  outline: "bg-canvas text-ink-muted ring-1 ring-inset ring-hairline",
  amber: "bg-event-soft text-event ring-1 ring-inset ring-event/20",
  danger: "bg-urgent-soft text-urgent ring-1 ring-inset ring-urgent/20",
  warning: "bg-event-soft text-event ring-1 ring-inset ring-event/20",
  success: "bg-success/10 text-success ring-1 ring-inset ring-success/20",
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
