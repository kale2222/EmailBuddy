import * as React from "react";
import { cn } from "./cn";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "accent" | "secondary" | "outline" | "ghost" | "success" | "destructive";
  size?: "sm" | "md" | "icon";
}

const VARIANT_CLASSES: Record<NonNullable<ButtonProps["variant"]>, string> = {
  default: "bg-ink text-white hover:bg-ink-secondary",
  accent: "rounded-full bg-accent text-white hover:bg-accent-hover",
  secondary: "bg-sidebar text-ink-secondary hover:bg-hover",
  outline:
    "border border-hairline bg-canvas text-ink-secondary hover:border-ink-faint/50 hover:bg-sidebar",
  ghost: "text-ink-muted hover:bg-hover hover:text-ink",
  success: "bg-success text-white hover:bg-success/90",
  destructive: "text-urgent hover:bg-urgent-soft",
};

const SIZE_CLASSES: Record<NonNullable<ButtonProps["size"]>, string> = {
  sm: "h-7 rounded-[6px] px-2.5 text-xs",
  md: "h-8 rounded-[6px] px-3.5 text-xs",
  icon: "h-7 w-7 rounded-[6px] p-0",
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "default", size = "md", type = "button", ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(
          "inline-flex cursor-pointer items-center justify-center gap-1.5 font-medium transition-[color,background-color,border-color,transform] duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/30 focus-visible:ring-offset-1 focus-visible:ring-offset-canvas disabled:pointer-events-none disabled:opacity-45",
          SIZE_CLASSES[size],
          VARIANT_CLASSES[variant],
          className
        )}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";
