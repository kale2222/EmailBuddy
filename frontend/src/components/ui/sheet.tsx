import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { cn } from "./cn";

export const Sheet = DialogPrimitive.Root;
export const SheetTitle = DialogPrimitive.Title;
export const SheetDescription = DialogPrimitive.Description;

export const SheetContent = React.forwardRef<
  React.ComponentRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content>
>(({ className, children, ...props }, ref) => (
  <DialogPrimitive.Portal>
    <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-[#1C1917]/20 backdrop-blur-[1.5px] transition-opacity duration-200" />
    <DialogPrimitive.Content
      ref={ref}
      className={cn(
        "fixed top-0 right-0 bottom-0 z-50 flex w-full max-w-[680px] flex-col overscroll-contain border-l border-stone-200/90 bg-[#FCFBF9] shadow-[0_24px_64px_rgba(28,25,23,0.14)] focus:outline-none",
        className
      )}
      {...props}
    >
      {children}
    </DialogPrimitive.Content>
  </DialogPrimitive.Portal>
));
SheetContent.displayName = "SheetContent";
