import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  // Base — ring-offset on canvas so focus rings look crisp on dark
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg text-sm font-medium ring-offset-canvas transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 active:scale-[0.98]",
  {
    variants: {
      variant: {
        // Blue→cyan gradient — primary CTA
        default:
          "bg-brand-gradient text-white shadow-glow hover:brightness-110",
        // Dark elevated secondary
        secondary:
          "bg-surface-2 text-content border border-hairline hover:bg-white/10",
        // Transparent bordered
        outline:
          "border border-hairline bg-transparent text-content hover:bg-white/5 hover:border-brand-500/50",
        // Ghost — navigation actions
        ghost:
          "text-muted hover:bg-white/5 hover:text-content",
        // Danger
        destructive:
          "bg-red-600 text-white hover:bg-red-500 shadow-sm",
        // Success / approve
        success:
          "bg-green-600 text-white hover:bg-green-500 shadow-glow-green",
        // Gold→amber gradient — Buy / metal CTA
        gold:
          "bg-gold-gradient text-gray-950 font-semibold shadow-glow-gold hover:brightness-110",
        // Member-area action trio (green / indigo / orange), white text
        deposit:
          "bg-deposit-gradient text-white font-semibold shadow-sm hover:brightness-105",
        withdraw:
          "bg-withdraw-gradient text-white font-semibold shadow-sm hover:brightness-105",
        warning:
          "bg-warning-gradient text-white font-semibold shadow-sm hover:brightness-105",
        // Text link
        link:
          "text-brand-400 underline-offset-4 hover:underline p-0 h-auto",
      },
      size: {
        default:  "h-10 px-4 py-2",
        sm:       "h-8 rounded-md px-3 text-xs",
        lg:       "h-11 rounded-xl px-8 text-base",
        icon:     "h-10 w-10",
        "icon-sm":"h-8 w-8 rounded-md",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  loading?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, loading, children, disabled, ...props }, ref) => {
    return (
      <button
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        disabled={disabled || loading}
        {...props}
      >
        {loading && (
          <svg
            className="animate-spin -ml-1 h-4 w-4"
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
            viewBox="0 0 24 24"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
            />
          </svg>
        )}
        {children}
      </button>
    );
  }
);
Button.displayName = "Button";

export { Button, buttonVariants };
