import { cn } from "@/lib/utils";

const sizes = {
  sm: { img: "h-7 w-7",  text: "text-sm",  sub: "text-xs" },
  md: { img: "h-9 w-9",  text: "text-sm",  sub: "text-xs" },
  lg: { img: "h-14 w-14", text: "text-xl", sub: "text-sm" },
};

interface LogoProps {
  /** Controls the image size. Defaults to "md". */
  size?: "sm" | "md" | "lg";
  /** Show the product wordmark beside the logo. Defaults to true. */
  showWordmark?: boolean;
  /** Override the primary wordmark text. */
  wordmark?: string;
  /** Override the secondary tagline text. */
  tagline?: string;
  className?: string;
}

export function Logo({
  size = "md",
  showWordmark = true,
  wordmark = "Skygolds",
  tagline = "Gold & Silver Platform",
  className,
}: LogoProps) {
  const s = sizes[size];
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <div
        className={cn(
          s.img,
          "rounded-xl flex-shrink-0 overflow-hidden",
          "ring-1 ring-white/10 shadow-glow bg-black",
          "flex items-center justify-center",
        )}
      >
        <img
          src="/SkygoldsLogo.jpeg"
          alt="Skygolds Logo"
          className="h-full w-full object-contain"
        />
      </div>
      {showWordmark && (
        <div className="leading-none min-w-0">
          <p className={cn(s.text, "font-semibold text-content truncate")}>{wordmark}</p>
          <p className={cn(s.sub, "text-muted mt-0.5 truncate")}>{tagline}</p>
        </div>
      )}
    </div>
  );
}
