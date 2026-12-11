import * as React from "react";
import { cn } from "./cn";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "accent" | "secondary" | "outline" | "ghost" | "success" | "destructive";
  size?: "sm" | "md" | "icon";
}

const VARIANT_CLASSES: Record<NonNullable<ButtonProps["variant"]>, string> = {
  default: "bg-[#1D1D1F] text-white hover:bg-[#323236]",
  accent: "bg-[#0071E3] text-white hover:bg-[#0062C4]",
  secondary: "bg-[#F2F3F6] text-[#1D1D1F] hover:bg-[#E7E9EE]",
  outline:
    "border border-black/[0.10] bg-white text-[#1D1D1F] hover:border-black/[0.18] hover:bg-[#F5F6F8]",
  ghost: "text-[#6E6E73] hover:bg-black/[0.05] hover:text-[#1D1D1F]",
  success: "bg-[#188038] text-white hover:bg-[#136B2E]",
  destructive: "text-[#D93025] hover:bg-[#FFF2F1]",
};

const SIZE_CLASSES: Record<NonNullable<ButtonProps["size"]>, string> = {
  sm: "h-7 rounded-lg px-2.5 text-xs",
  md: "h-8 rounded-lg px-3.5 text-xs",
  icon: "h-7 w-7 rounded-lg p-0",
};

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "default", size = "md", type = "button", ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(
          "inline-flex cursor-pointer items-center justify-center gap-1.5 font-medium transition-[color,background-color,border-color,transform] duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]/35 focus-visible:ring-offset-1 focus-visible:ring-offset-white disabled:pointer-events-none disabled:opacity-45",
          VARIANT_CLASSES[variant],
          SIZE_CLASSES[size],
          className
        )}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";
