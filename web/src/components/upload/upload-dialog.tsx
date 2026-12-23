"use client";

import { useMemo, useState } from "react";
import { useSession } from "@kanzo-tech/auth";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Check, CircleAlert, FileText, Upload, X } from "lucide-react";
import {
  Button,
  createListCollection,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  Field,
  FieldDescription,
  FieldLabel,
  FileUpload,
  FileUploadDropzone,
  FileUploadHiddenInput,
  FileUploadTrigger,
  FormatNumber,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  RadioGroup,
  RadioGroupItem,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
} from "@kanzo-tech/ui";
import { useRouter } from "@kanzo-tech/navigation/next";
import { $api, invalidate } from "@/lib/api/client";
import { settled } from "@/lib/api/settled";
import { reference, type StorageConnection, storageConnections } from "@/lib/connections";
import { toastError } from "@/lib/errors";
import { formatOf } from "@/lib/rdf/import";
import { counted } from "@/lib/ui/format";
import { type Destination, folderOf, freeName, myFolder, referenceIn, upload, uploadables } from "@/lib/uploads";
import { lower, WORDS } from "@/lib/vocabulary";
import { Boundary } from "@/components/boundary";
import { closeUpload, type UploadRequest, useUploadRequest } from "./upload-store";

type State = "waiting" | "uploading" | "done";

/** *Upload files*: the one door files come in through from a person's computer. Drawn once, by the shell. */
export function UploadDialog() {
  const request = useUploadRequest();
  return (
    <Dialog onOpenChange={(d) => !d.open && closeUpload()} open={request !== null}>
      <DialogContent size="lg">
        {request && (
          <Boundary
            fallback={
              <div className="grid h-48 place-items-center">
                <Spinner className="text-muted-foreground" />
              </div>
            }
          >
            <Uploader request={request} />
          </Boundary>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Uploader({ request }: { request: UploadRequest }) {
  const all = settled($api.useSuspenseQuery("get", "/v1/connections"));
  const places = useMemo(() => uploadables(storageConnections(all)), [all]);
  if (places.length === 0) {
    return (
      <>
        <DialogHeader title="Upload files" />
        <DialogBody>
          <p className="text-muted-foreground text-sm">
            No connection accepts uploads yet. An admin turns uploads on for a source connection, and files are kept there.
          </p>
        </DialogBody>
      </>
    );
  }
  return <Form places={places} request={request} />;
}

function Form({ request, places }: { request: UploadRequest; places: readonly StorageConnection[] }) {
  const router = useRouter();
  const email = useSession().session?.user.email;

  const [files, setFiles] = useState<File[]>(request.files ?? []);
  const [connection, setConnection] = useState(
    places.some((c) => c.name === request.connection) ? request.connection! : places[0]!.name,
  );
  const [folder, setFolder] = useState(() => myFolder(email));
  const [keep, setKeep] = useState<"replace" | "both">("both");
  const [states, setStates] = useState<State[]>([]);
  const [placed, setPlaced] = useState<string[] | null>(null);
  const busy = states.includes("uploading");

  const to: Destination = { connection, folder: folderOf(folder) };
  const place = places.find((c) => c.name === connection);
  const listing = useSuspenseQuery($api.queryOptions("get", "/v1/connections/{name}/files", { params: { path: { name: connection } } }));
  // The names already in the folder: a file of one of them replaces it, or is kept beside it.
  const taken = useMemo(() => {
    if (!place) return new Set<string>();
    const here = referenceIn(to, "");
    return new Set(
      (listing.data.files ?? [])
        .map((f) => reference(place, f.path))
        .filter((r) => r.startsWith(here) && !r.slice(here.length).includes("/"))
        .map((r) => r.slice(here.length)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listing.data, place, to.folder]);
  const named = useMemo(() => {
    const used = new Set(taken);
    return files.map((file) => {
      const name = keep === "both" ? freeName(file.name, used) : file.name;
      used.add(name);
      return { file, name };
    });
  }, [files, taken, keep]);
  const clashes = files.filter((f) => taken.has(f.name)).length;

  const add = (more: File[]) => setFiles((held) => [...held, ...more.filter((f) => !held.some((h) => h.name === f.name && h.size === f.size))]);
  const remove = (i: number) => setFiles((held) => held.filter((_, at) => at !== i));

  const start = async () => {
    setStates(files.map(() => "waiting"));
    try {
      const references = await upload(to, named, {
        onFile: (i, state) => setStates((now) => now.map((s, at) => (at === i ? state : s))),
      });
      await invalidate("/v1/connections/{name}/files");
      if (request.onUploaded) {
        request.onUploaded(references);
        closeUpload();
        return;
      }
      setPlaced(references);
    } catch (err) {
      setStates([]);
      toastError(err, `Could not upload ${counted(files.length, "file")}`);
    }
  };

  if (placed) {
    const rdf = placed.every((r) => formatOf(r));
    const go = (href: string) => {
      closeUpload();
      router.push(href);
    };
    return (
      <>
        <DialogHeader description={`In @${to.connection}/${to.folder}`} title={`${counted(placed.length, "file")} uploaded`} />
        <DialogBody>
          <ul className="flex flex-col gap-1 font-mono text-xs">
            {placed.map((r) => (
              <li className="flex items-center gap-2" key={r}>
                <Check className="size-3.5 text-primary" />
                <span className="truncate">{r}</span>
              </li>
            ))}
          </ul>
        </DialogBody>
        <DialogFooter>
          <Button onClick={closeUpload} variant="ghost">
            Done
          </Button>
          {rdf ? (
            <Button onClick={() => go(`/graphs/new/import?${new URLSearchParams(placed.map((r) => ["file", r]))}`)}>
              Create a {lower(WORDS.graph)} from {placed.length === 1 ? "it" : "them"}
            </Button>
          ) : (
            <Button onClick={() => go("/graphs/new")}>Map {placed.length === 1 ? "it" : "them"} in Studio</Button>
          )}
        </DialogFooter>
      </>
    );
  }

  const destinations = createListCollection({ items: places.map((c) => ({ label: `@${c.name}`, value: c.name, url: c.url })) });
  return (
    <>
      <DialogHeader description="From your computer to a connection, where programs and imports read them." title="Upload files" />
      <DialogBody className="flex flex-col gap-5">
        <FileUpload maxFiles={Infinity} onFileAccept={(d) => add(d.files)}>
          <FileUploadDropzone className="py-6">
            <Upload className="size-5" />
            <span>Drop files here, or</span>
            <FileUploadTrigger size="sm">Choose files</FileUploadTrigger>
          </FileUploadDropzone>
          <FileUploadHiddenInput />
        </FileUpload>

        {files.length > 0 && (
          <ul className="flex max-h-56 flex-col divide-y overflow-y-auto rounded-lg border">
            {named.map(({ file, name }, i) => (
              <li className="flex items-center gap-2 px-3 py-1.5 text-sm" key={`${file.name}-${i}`}>
                <FileText aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate font-mono text-xs">
                  {name}
                  {name !== file.name && <span className="ms-2 font-sans text-muted-foreground">kept beside {file.name}</span>}
                  {keep === "replace" && taken.has(file.name) && <span className="ms-2 font-sans text-muted-foreground">replaces it</span>}
                </span>
                <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                  <FormatNumber notation="compact" style="unit" unit="byte" unitDisplay="narrow" value={file.size} />
                </span>
                {states[i] === "uploading" ? (
                  <Spinner className="size-4" />
                ) : states[i] === "done" ? (
                  <Check aria-label="Uploaded" className="size-4 text-primary" />
                ) : (
                  <Button aria-label={`Remove ${file.name}`} disabled={busy} onClick={() => remove(i)} size="icon-sm" variant="ghost">
                    <X />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}

        <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Field>
            <FieldLabel>Connection</FieldLabel>
            <Select collection={destinations} disabled={busy} onValueChange={(d) => d.value[0] && setConnection(d.value[0])} value={connection ? [connection] : []}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {destinations.items.map((item) => (
                  <SelectItem item={item} key={item.value}>
                    <span className="font-mono">{item.label}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel>Folder</FieldLabel>
            <InputGroup>
              <InputGroupAddon className="font-mono text-xs">@{connection}/</InputGroupAddon>
              <InputGroupInput className="font-mono text-xs" disabled={busy} onChange={(e) => setFolder(e.target.value)} placeholder="the top" value={folder} />
            </InputGroup>
            <FieldDescription>
              {folderOf(folder) === myFolder(email) ? (
                "My files: yours, apart from everyone else's."
              ) : (
                <button className="underline-offset-2 hover:underline" onClick={() => setFolder(myFolder(email))} type="button">
                  Back to My files
                </button>
              )}
            </FieldDescription>
          </Field>
        </div>

        {clashes > 0 && (
          <div className="flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
            <p className="flex items-center gap-2">
              <CircleAlert className="size-4 text-warning" />
              {clashes === 1 ? "A file of that name is" : `${clashes} files of those names are`} already in @{connection}/{folderOf(folder)}
            </p>
            <RadioGroup className="flex flex-row gap-6" disabled={busy} orientation="horizontal" onValueChange={(d) => d.value && setKeep(d.value as "replace" | "both")} value={keep}>
              <RadioGroupItem value="both">Keep both</RadioGroupItem>
              <RadioGroupItem value="replace">Replace</RadioGroupItem>
            </RadioGroup>
          </div>
        )}
      </DialogBody>
      <DialogFooter>
        <Button disabled={busy} onClick={closeUpload} variant="ghost">
          Cancel
        </Button>
        <Button disabled={files.length === 0 || !place || busy} onClick={() => void start()}>
          {busy ? <Spinner /> : <Upload />}
          {busy ? "Uploading…" : files.length > 0 ? `Upload ${counted(files.length, "file")}` : "Upload"}
        </Button>
      </DialogFooter>
    </>
  );
}
