import * as React from "react";
import { cn } from "./cn";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "accent" | "secondary" | "outline" | "ghost" | "success" | "destructive";
  size?: "sm" | "md" | "icon";
}

const VARIANT_CLASSES: Record<NonNullable<ButtonProps["variant"]>, string> = {
  default: "bg-[#1C1917] text-[#FCFBF9] hover:bg-[#292524]",
  accent: "bg-[#1E5643] text-white hover:bg-[#174435]",
  secondary: "bg-[#EFECE4] text-[#1C1917] hover:bg-[#E5E0D5]",
  outline:
    "border border-stone-200/90 bg-white text-stone-700 hover:border-stone-300 hover:bg-[#F7F5F0] hover:text-stone-900",
  ghost: "text-stone-600 hover:bg-stone-200/55 hover:text-stone-900",
  success: "bg-[#1E5643] text-white hover:bg-[#174435]",
  destructive: "text-[#B42318] hover:bg-[#FEF2F0]",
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
          "inline-flex cursor-pointer items-center justify-center gap-1.5 font-medium transition-[color,background-color,border-color,transform] duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E5643]/35 focus-visible:ring-offset-1 focus-visible:ring-offset-[#FCFBF9] disabled:pointer-events-none disabled:opacity-45",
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
