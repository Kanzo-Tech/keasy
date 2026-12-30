"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { FileText, Folder, Plus, Upload } from "lucide-react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  FileUpload,
  FileUploadDropzone,
  FileUploadHiddenInput,
  FileUploadTrigger,
  FormatByte,
  toast,
} from "@kanzo-tech/ui";
import {
  type ColumnDef,
  DataTableContent,
  DataTablePagination,
  DataTableRoot,
  DataTableSearch,
  DataTableToolbar,
  sortableHeader,
  useDataTable,
} from "@kanzo-tech/ui/table";
import { Link, useRouter } from "@kanzo-tech/navigation/next";
import { useSession } from "@kanzo-tech/auth";
import { Boundary, Loading } from "@/components/boundary";
import { $api, invalidate } from "@/lib/api/client";
import { settled } from "@/lib/api/settled";
import type { Connection } from "@/lib/connections";
import { toastError } from "@/lib/errors";
import { counted } from "@/lib/ui/format";
import { filesHref, folderOf, type Listed, listedIn, MAX_UPLOAD, upload } from "@/lib/uploads";

/** A drop is answered with only what it dropped: the root never holds files of its own. */
const NONE: File[] = [];
const FRESH_MS = 4000;

/**
 * A connection's files, a folder at a time. An editor uploads to one that accepts uploads — the one
 * place files from a computer come in: *Upload*, or files dropped on the table, into the folder open.
 */
export function FilesTab({ connection }: { connection: Connection }) {
  const folder = folderOf(useSearchParams().get("folder"));
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {folder && <Trail folder={folder} name={connection.name} />}
      <Boundary
        fallback={
          <Loading>
            <FilesLoading />
          </Loading>
        }
        key={folder}
      >
        <Files connection={connection} folder={folder} />
      </Boundary>
    </div>
  );
}

function Trail({ name, folder }: { name: string; folder: string }) {
  const parts = folder.split("/").filter(Boolean);
  return (
    <Breadcrumb>
      <BreadcrumbList>
        <BreadcrumbItem>
          <BreadcrumbLink asChild>
            <Link href={filesHref(name)}>All files</Link>
          </BreadcrumbLink>
        </BreadcrumbItem>
        {/* The separator is a sibling of the item, never a child: both render `li`. */}
        {parts.map((part, i) => (
          <Fragment key={i}>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              {i === parts.length - 1 ? (
                <BreadcrumbPage>{part}</BreadcrumbPage>
              ) : (
                <BreadcrumbLink asChild>
                  <Link href={filesHref(name, `${parts.slice(0, i + 1).join("/")}/`)}>{part}</Link>
                </BreadcrumbLink>
              )}
            </BreadcrumbItem>
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}

/** A file or a folder: its name, and its size. */
const COLUMNS: ColumnDef<Listed>[] = [
  {
    accessorKey: "name",
    header: sortableHeader("Name"),
    cell: ({ row }) => {
      const { name: shown, folder: isFolder } = row.original;
      const Icon = isFolder ? Folder : FileText;
      return (
        <span className="inline-flex items-center gap-2 font-mono text-xs">
          <Icon aria-hidden className="size-4 text-muted-foreground" />
          {shown}
        </span>
      );
    },
  },
  {
    accessorKey: "size",
    header: sortableHeader("Size"),
    cell: ({ getValue }) => (
      <span className="text-muted-foreground tabular-nums">
        <FormatByte value={getValue<number>()} />
      </span>
    ),
  },
];

/** The folder's table while it loads: the same header and search, over kanzo-ui's loading rows. */
function FilesLoading() {
  const table = useDataTable({ columns: COLUMNS, data: [] as Listed[] });
  return (
    <DataTableRoot className="flex min-h-0 flex-1 flex-col" table={table}>
      <DataTableToolbar>
        <DataTableSearch column="name" placeholder="Search files..." />
      </DataTableToolbar>
      <DataTableContent<Listed> className="flex min-h-0 flex-col" loading maxHeight="100%" stickyHeader />
    </DataTableRoot>
  );
}

function Files({ connection, folder }: { connection: Connection; folder: string }) {
  const router = useRouter();
  const { name } = connection;
  const accepts = useSession().can("editor") && connection.target.uploads === true;
  const listing = settled(
    $api.useSuspenseQuery("get", "/v1/connections/{name}/files", {
      params: { path: { name }, query: folder ? { prefix: folder.slice(0, -1) } : {} },
    }),
  );
  const rows = useMemo(() => listedIn(connection, listing.files, folder), [connection, listing, folder]);
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    if (fresh.size === 0) return;
    const fade = setTimeout(() => setFresh(new Set()), FRESH_MS);
    return () => clearTimeout(fade);
  }, [fresh]);

  const send = async (files: File[]) => {
    const all = counted(files.length, "file");
    const id = toast.create({ type: "loading", title: `Uploading ${all}…`, duration: Infinity });
    try {
      const results = await upload(name, folder, files);
      const failed = files.filter((_, i) => results[i]?.status === "rejected");
      const landed = files.filter((f) => !failed.includes(f));
      await invalidate("/v1/connections/{name}/files");
      setFresh(new Set(landed.map((f) => `${folder}${f.name}`)));
      if (failed.length === 0) {
        toast.update(id, { type: "success", title: files.length === 1 ? `${files[0]!.name} uploaded` : `${all} uploaded`, duration: 5000 });
        return;
      }
      const reason = results.find((s) => s.status === "rejected") as PromiseRejectedResult;
      toast.update(id, {
        type: "error",
        title: `${landed.length} of ${all} uploaded`,
        description: `${failed.map((f) => f.name).join(", ")}: ${reason.reason instanceof Error ? reason.reason.message : String(reason.reason)}`,
        duration: Infinity,
        action: { label: "Retry", onClick: () => void send(failed) },
      });
    } catch (err) {
      toast.remove(id);
      toastError(err, `Could not upload ${all}`);
    }
  };

  const table = useDataTable({ columns: COLUMNS, data: rows, autoResetPageIndex: false });

  const list = (
    <DataTableRoot className="flex min-h-0 flex-1 flex-col" table={table}>
      <DataTableToolbar>
        <DataTableSearch column="name" placeholder="Search files..." />
        {accepts && (
          <FileUploadTrigger className="ms-auto" size="sm" variant="default">
            <Plus />
            Upload
          </FileUploadTrigger>
        )}
      </DataTableToolbar>
      <DataTableContent<Listed>
        className="flex min-h-0 flex-col"
        empty={folder ? "This folder is empty." : "No files yet."}
        isRowFresh={(row) => fresh.has(row.path)}
        maxHeight="100%"
        onRowClick={(row) => row.folder && router.push(filesHref(name, row.path))}
        stickyHeader
      />
      {listing.truncated && <p className="text-muted-foreground text-xs">Showing the first {counted(listing.files.length, "file")}.</p>}
      <DataTablePagination />
    </DataTableRoot>
  );
  if (!accepts) return list;

  return (
    <FileUpload
      acceptedFiles={NONE}
      className="min-h-0 flex-1"
      maxFileSize={MAX_UPLOAD}
      maxFiles={1000}
      onFileAccept={({ files }) => files.length > 0 && void send(files)}
      onFileReject={({ files }) =>
        files.length > 0 &&
        toast.create({ type: "error", title: `Not uploaded: ${files.map((f) => f.file.name).join(", ")}`, description: "Up to 5 GB each." })
      }
    >
      <FileUploadDropzone className="min-h-0 flex-1 gap-3" disableClick variant="region">
        {list}
        <p className="flex items-center justify-center gap-1.5 text-muted-foreground text-xs">
          <Upload aria-hidden className="size-3.5" />
          Drop files here, or
          <FileUploadTrigger className="h-auto p-0 text-xs" size="sm" variant="link">
            browse
          </FileUploadTrigger>
          · up to 5 GB each
        </p>
      </FileUploadDropzone>
      <FileUploadHiddenInput />
    </FileUpload>
  );
}
