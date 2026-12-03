import { cn } from "@/lib/utils";

/** Base shimmer block — pair with sizing/shape classes. */
export function Sk({ className }: { className?: string }) {
  return <div className={cn("skeleton", className)} />;
}

// Deterministic width cycle so columns look naturally varied
const W = ["w-20", "w-28", "w-24", "w-16", "w-32", "w-20", "w-12", "w-24"];

/** Drop-in <tbody> replacement while a table query is loading. */
export function TableBodySkeleton({ rows = 6, cols }: { rows?: number; cols: number }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, i) => (
        <tr key={i}>
          {Array.from({ length: cols }).map((_, j) => (
            <td key={j} className="px-4 py-3.5">
              <div className={cn("skeleton h-3.5 rounded", W[(i * 3 + j) % W.length])} />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}
