import { Skeleton } from "@kanzo-tech/ui";

/**
 * Loading shapes drawn like what they stand in for, so nothing jumps when the content arrives. Each is
 * a page part keasy draws the same way everywhere: a page's header, a list's table, a row of figures,
 * a form.
 */

/** A page's title over its description. */
export function HeaderSkeleton() {
  return (
    <div className="flex flex-col gap-2 py-1">
      <Skeleton className="h-7 w-56" />
      <Skeleton className="h-4 w-80 max-w-full" />
    </div>
  );
}

/** A list's table: its toolbar, when it has one, then a header row over `rows` rows in the bordered box. */
export function TableSkeleton({ rows = 6, toolbar = true }: { rows?: number; toolbar?: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      {toolbar && (
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-64 max-w-full" />
          <Skeleton className="h-8 w-20" />
          <Skeleton className="ms-auto h-8 w-28" />
        </div>
      )}
      <div className="overflow-hidden rounded-lg border border-border">
        <div className="flex h-10 items-center gap-6 border-b border-border px-3">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-3 w-28" />
        </div>
        {Array.from({ length: rows }, (_, i) => (
          <div className="flex h-11 items-center gap-6 border-b border-border px-3 last:border-b-0" key={i}>
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-5 w-20 rounded-full" />
            <Skeleton className="h-4 w-48" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** A row of `count` figure cards, each the height a `Stat` is. */
export function StatsSkeleton({ count, className = "sm:grid-cols-3" }: { count: number; className?: string }) {
  return (
    <div className={`grid gap-3 ${className}`}>
      {Array.from({ length: count }, (_, i) => (
        <Skeleton className="h-28.5 w-full rounded-xl" key={i} />
      ))}
    </div>
  );
}

/** A form: `fields` labels, each over its input. */
export function FormSkeleton({ fields = 3 }: { fields?: number }) {
  return (
    <div className="flex max-w-xl flex-col gap-5">
      {Array.from({ length: fields }, (_, i) => (
        <div className="flex flex-col gap-2" key={i}>
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-9 w-full" />
        </div>
      ))}
    </div>
  );
}
