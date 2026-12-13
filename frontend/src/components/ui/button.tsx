import * as React from "react";
import { cn } from "./cn";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "default" | "accent" | "secondary" | "outline" | "ghost" | "success" | "destructive";
  size?: "sm" | "md" | "icon";
}

const VARIANT_CLASSES: Record<NonNullable<ButtonProps["variant"]>, string> = {
  default: "bg-black text-white hover:bg-[#31302E]",
  accent: "rounded-full bg-[#0075DE] text-white hover:bg-[#005BAB]",
  secondary: "bg-[#F6F5F4] text-[#31302E] hover:bg-[#F0EFEE]",
  outline:
    "border border-[#E6E6E6] bg-white text-[#31302E] hover:border-[#D4D2CE] hover:bg-[#F6F5F4]",
  ghost: "text-[#615D59] hover:bg-[#F0EFEE] hover:text-black",
  success: "bg-[#1AAE39] text-white hover:bg-[#15932F]",
  destructive: "text-[#C8332B] hover:bg-[#FDEBEC]",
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
          "inline-flex cursor-pointer items-center justify-center gap-1.5 font-medium transition-[color,background-color,border-color,transform] duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0075DE]/30 focus-visible:ring-offset-1 focus-visible:ring-offset-white disabled:pointer-events-none disabled:opacity-45",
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
