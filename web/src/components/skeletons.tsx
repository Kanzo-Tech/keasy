import { Skeleton } from "@kanzo-tech/ui";

/**
 * Loading shapes drawn like what they stand in for, so nothing jumps when the content arrives. Each is
 * a page part keasy draws the same way everywhere: a page's header, a form. A list's table loads as kanzo-ui's `DataTableContent loading`.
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
