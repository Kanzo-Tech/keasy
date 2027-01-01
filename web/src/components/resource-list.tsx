"use client";

import type { ReactNode } from "react";
import { type QueryKey, useSuspenseQuery, type UseSuspenseQueryOptions } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import {
  Button,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyIndicator,
  EmptyRoot,
  EmptyTitle,
} from "@kanzo-tech/ui";
import {
  type ColumnDef,
  DataTableContent,
  DataTablePagination,
  DataTableRoot,
  DataTableSearch,
  DataTableToolbar,
  DataTableViewOptions,
  useDataTable,
} from "@kanzo-tech/ui/table";
import { Link, useRouter } from "@kanzo-tech/navigation/next";
import { Boundary, Loading } from "@/components/boundary";
import { settled } from "@/lib/api/settled";
import { PAGE_TABLE } from "@/lib/ui/table-heights";

export interface ResourceListProps<T, D, E, K extends QueryKey> {
  /** The rows' query (`$api.queryOptions`, with a `select` to narrow them), read under the list's own boundary. */
  query: UseSuspenseQueryOptions<D, E, T[], K>;
  columns: ColumnDef<T>[];
  /** What the list says when it has no rows. */
  empty: { icon: ReactNode; title: string; description: ReactNode };
  /** The create action, offered when set: its words, where it goes, and its icon if not *Plus*. */
  create?: { label: string; href: string; icon?: ReactNode };
  /** Other ways to create, each a button of its own beside *Create*: its words, where it goes, its icon. */
  also?: { label: string; href: string; icon: ReactNode }[];
  /** Where a row opens; a row of a list without one opens nothing, and its menu is the way in. */
  href?: (row: T) => string;
  /** What the rows are, plural, for the search box over their `name`. */
  noun: string;
  /** Filters beside the search. */
  filters?: ReactNode;
}

/**
 * A page that lists one kind of resource: loading and failure in its boundary, the empty state, or the
 * table with its toolbar — search, the filters, the columns' options, *Create* — and pagination; a row
 * opens its own page. Each page keeps its query and its columns. A list that needs a bulk action or
 * server pagination composes the table's parts itself and leaves this.
 */
export function ResourceList<T, D, E, K extends QueryKey>(props: ResourceListProps<T, D, E, K>) {
  return (
    <Boundary
      fallback={
        <Loading>
          <ResourceTable {...props} loading rows={[]} />
        </Loading>
      }
    >
      <Rows {...props} />
    </Boundary>
  );
}

function Rows<T, D, E, K extends QueryKey>(props: ResourceListProps<T, D, E, K>) {
  const rows = settled(useSuspenseQuery(props.query));
  return <ResourceTable {...props} rows={rows} />;
}

/** The list with no rows: what it is for, and the ways to add the first. */
function Empty({ empty, create, also = [] }: Pick<ResourceTableProps<unknown>, "empty" | "create" | "also">) {
  return (
    <EmptyRoot>
      <EmptyHeader>
        <EmptyIndicator variant="icon">{empty.icon}</EmptyIndicator>
        <EmptyTitle asChild>
          <h2>{empty.title}</h2>
        </EmptyTitle>
        <EmptyDescription>{empty.description}</EmptyDescription>
      </EmptyHeader>
      {create && (
        <EmptyContent className="flex-row justify-center">
          <Button asChild size="sm" variant="outline">
            <Link href={create.href}>{create.label}</Link>
          </Button>
          {also.map((a) => (
            <Button asChild key={a.href} size="sm" variant="outline">
              <Link href={a.href}>
                {a.icon}
                {a.label}
              </Link>
            </Button>
          ))}
        </EmptyContent>
      )}
    </EmptyRoot>
  );
}

/** What `ResourceTable` reads: the list's props without its query. */
export type ResourceTableProps<T> = Omit<ResourceListProps<T, unknown, unknown, QueryKey>, "query"> & {
  rows: T[];
  loading?: boolean;
};

/**
 * The list's table with its toolbar: the rows, or — while they load — kanzo-ui's loading rows under
 * the same header and toolbar, so nothing moves when they arrive; with none, the empty state, which
 * says what the list is for where an empty table would say nothing. A page whose rows are not one
 * query (Settings' lists, a graph's access) gives them here and keeps the same table and empty state.
 */
export function ResourceTable<T>({
  columns,
  empty,
  create,
  also = [],
  href,
  noun,
  filters,
  rows,
  loading,
}: ResourceTableProps<T>) {
  const router = useRouter();
  // TanStack's page reset is queued as a microtask from inside render, so a reset that lands before
  // this component first commits is a state update React refuses (a facet filter's row model is what
  // reaches it), and every poll that changes a row sent the reader back to page one. The page resets
  // where it should: when the reader filters.
  const table = useDataTable({
    columns,
    data: rows,
    autoResetPageIndex: false,
    onColumnFiltersChange: () => table.setPageIndex(0),
  });

  if (!loading && rows.length === 0) return <Empty also={also} create={create} empty={empty} />;
  return (
    <DataTableRoot className={PAGE_TABLE.root} table={table}>
      <DataTableToolbar>
        <DataTableSearch column="name" placeholder={`Search ${noun}...`} />
        {filters}
        <div className="ms-auto flex items-center gap-2">
          <DataTableViewOptions />
          {create &&
            also.map((a) => (
              <Button asChild key={a.href} size="sm" variant="outline">
                <Link href={a.href}>
                  {a.icon}
                  {a.label}
                </Link>
              </Button>
            ))}
          {create && (
            <Button asChild size="sm">
              <Link href={create.href}>
                {create.icon ?? <Plus />}
                {create.label}
              </Link>
            </Button>
          )}
        </div>
      </DataTableToolbar>
      <DataTableContent<T>
        className={PAGE_TABLE.content}
        empty={`No ${noun} match this filter.`}
        loading={loading}
        maxHeight={PAGE_TABLE.maxHeight}
        onRowClick={href && ((row) => router.push(href(row)))}
        stickyHeader
      />
      <DataTablePagination />
    </DataTableRoot>
  );
}
