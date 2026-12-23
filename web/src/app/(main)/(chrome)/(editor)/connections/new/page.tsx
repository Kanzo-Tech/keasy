"use client";

import { type ComponentType, useMemo, useRef, useState } from "react";
import {
  Button,
  DataList,
  DataListItem,
  DataListItemLabel,
  DataListItemValue,
  Editable,
  EditableArea,
  EditableInput,
  EditablePreview,
  Field,
  FieldGroup,
  FieldLabel,
  FieldRequiredIndicator,
  Input,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
  RadioGroup,
  RadioGroupCard,
  RadioGroupIndicator,
  RadioGroupText,
  SectionDescription,
  SectionHeader,
  SectionIcon,
  SectionTitle,
  SectionTitleGroup,
  ShellHeader,
  Spinner,
} from "@kanzo-tech/ui";
import { ArrowLeft, CircleCheck, FileInput, FolderOpen, Plus } from "lucide-react";
import { FaAws } from "react-icons/fa";
import { SiGooglecloud } from "react-icons/si";
import { VscAzure } from "react-icons/vsc";
import { Link, useRouter } from "@kanzo-tech/navigation/next";
import { useSuspenseQuery } from "@tanstack/react-query";
import { UnsavedChangesGuard } from "@/lib/ui/unsaved-changes-guard";
import { $api, connectionsQuery, type Schemas } from "@/lib/api/client";
import { nameProblem } from "@/lib/resource-name";
import { lower, WORDS } from "@/lib/vocabulary";
import { ProblemView } from "@/components/problem-view";
import { Boundary, Loading } from "@/components/boundary";
import { settled } from "@/lib/api/settled";
import { type Place, type Provider, parsePlace, placeName, placeUrl } from "./place";

const PROVIDERS: { id: Provider; name: string; scheme: string; console: string; detail: string; Logo: ComponentType<{ className?: string }>; tint: string }[] = [
  { id: "s3", name: "Amazon S3", scheme: "s3://", console: "AWS console", detail: "Or any S3-compatible store", Logo: FaAws, tint: "text-[#FF9900]" },
  { id: "azure", name: "Azure Storage", scheme: "abfss://", console: "Azure portal", detail: "Blob Storage and Data Lake Gen2", Logo: VscAzure, tint: "text-[#0078D4]" },
  { id: "gcs", name: "Google Cloud Storage", scheme: "gs://", console: "Google Cloud console", detail: "Buckets in any project", Logo: SiGooglecloud, tint: "text-[#4285F4]" },
];

const EMPTY = { account: "", bucket: "", prefix: "" };

/** A source connection: pick the store, say where in it, test it if you like, and it is tested again as it is created. */
export default function NewConnectionPage() {
  return (
    <Boundary
      fallback={
        <Loading>
          <Spinner className="m-auto" />
        </Loading>
      }
    >
      <NewConnection />
    </Boundary>
  );
}

function NewConnection() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [place, setPlace] = useState<Place | null>(null);
  const folder = useRef<HTMLInputElement>(null);
  const create = $api.useMutation("post", "/v1/connections", { meta: { invalidates: ["/v1/connections"] } });
  // The create as a dry run: the same checks and probe, nothing stored.
  const test = $api.useMutation("post", "/v1/connections");
  const reset = () => {
    create.reset();
    test.reset();
  };

  // Where this workspace's other connections live: picking their store fills in their bucket.
  const known = settled(useSuspenseQuery(connectionsQuery));
  const usual = useMemo(() => {
    const found: Partial<Record<Provider, Omit<Place, "provider" | "prefix">>> = {};
    for (const c of known) {
      const at = parsePlace(c.target.url);
      if (at && !found[at.provider]) found[at.provider] = { account: at.account, bucket: at.bucket };
    }
    return found;
  }, [known]);

  const edit = (next: Place) => {
    reset();
    setPlace(next);
  };
  const pick = (provider: Provider) => edit({ ...EMPTY, ...usual[provider], provider });

  const suggested = place ? placeName(place) : "";
  const sentName = name.trim() || suggested;
  const problem = nameProblem(sentName);
  const complete = !!place && !!place.bucket.trim() && (place.provider !== "azure" || !!place.account.trim());
  const url = place && complete ? placeUrl(place) : null;
  const provider = PROVIDERS.find((p) => p.id === place?.provider);
  const body = url && sentName && !problem ? { name: sentName, target: { direction: "source" as const, url } } : null;
  const pending = create.isPending || test.isPending;

  if (create.data) return <Connected connection={create.data} />;

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (body) create.mutate({ body });
      }}
    >
      <ShellHeader className="h-14 min-w-0 flex-row items-center gap-2 px-3">
        <Button aria-label="Back" onClick={() => router.push("/connections")} size="icon-sm" type="button" variant="ghost">
          <ArrowLeft />
        </Button>
        <Editable
          className="w-auto min-w-0 max-w-md"
          invalid={!!problem}
          onValueChange={({ value }) => {
            reset();
            setName(value);
          }}
          placeholder={suggested || "New connection"}
          translations={{ input: "Name", edit: "Rename" }}
          value={name}
        >
          <EditableArea className="w-auto">
            <EditableInput asChild>
              <Input autoComplete="off" className="font-semibold sm:text-base" size="sm" spellCheck={false} />
            </EditableInput>
            {/* The placeholder is the name it will be given, not a prompt: it reads as the name. */}
            <EditablePreview className="font-semibold sm:text-base data-placeholder-shown:text-foreground" size="sm" variant="ghost" />
          </EditableArea>
        </Editable>
        <Button
          className="ms-auto"
          disabled={!body || pending}
          isLoading={test.isPending}
          onClick={() => body && test.mutate({ body, params: { query: { dry_run: true } } })}
          size="sm"
          type="button"
          variant="outline"
        >
          Test
        </Button>
        <Button disabled={!body || pending} isLoading={create.isPending} size="sm" type="submit">
          {create.isPending ? "Connecting…" : "Connect"}
        </Button>
      </ShellHeader>

      <main className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 p-6">
          <SectionHeader>
            <SectionTitleGroup>
              <SectionTitle level={1}>Connect a storage location</SectionTitle>
              <SectionDescription>
                Graphs read RDF, CSV and JSON files from it. keasy reaches it with your organization&apos;s access, so
                there are no keys to enter.
              </SectionDescription>
            </SectionTitleGroup>
          </SectionHeader>

          <RadioGroup
            aria-label="Provider"
            columns={3}
            onValueChange={({ value }) => value && pick(value as Provider)}
            value={place?.provider ?? null}
          >
            {PROVIDERS.map(({ id, name: label, detail, Logo, tint }) => (
              <RadioGroupCard className="flex-col items-start gap-3 p-4" key={id} value={id}>
                <div className="flex w-full items-start justify-between">
                  <Logo className={`size-8 ${tint}`} />
                  <RadioGroupIndicator />
                </div>
                <div className="flex flex-col gap-0.5">
                  <RadioGroupText className="font-medium">{label}</RadioGroupText>
                  <span className="text-muted-foreground text-xs">{detail}</span>
                </div>
              </RadioGroupCard>
            ))}
          </RadioGroup>

          {place && provider && (
            <div className="flex flex-col gap-4">
              <FieldGroup columns={2}>
                {place.provider === "azure" && (
                  <Field required>
                    <FieldLabel>
                      Storage account
                      <FieldRequiredIndicator />
                    </FieldLabel>
                    <Input
                      autoComplete="off"
                      autoFocus={!place.account}
                      className="font-mono"
                      onChange={(event) => edit({ ...place, account: event.target.value })}
                      placeholder="mycompanydata"
                      value={place.account}
                    />
                  </Field>
                )}
                <Field required>
                  <FieldLabel>
                    {place.provider === "azure" ? "Container" : "Bucket"}
                    <FieldRequiredIndicator />
                  </FieldLabel>
                  <Input
                    autoComplete="off"
                    autoFocus={!place.bucket && place.provider !== "azure"}
                    className="font-mono"
                    onChange={(event) => {
                      const [bucket = "", ...rest] = event.target.value.split("/");
                      if (!rest.length) return edit({ ...place, bucket });
                      edit({ ...place, bucket, prefix: rest.join("/") });
                      folder.current?.focus();
                    }}
                    onPaste={(event) => {
                      const pasted = parsePlace(event.clipboardData.getData("text"));
                      if (!pasted) return;
                      event.preventDefault();
                      edit(pasted);
                    }}
                    placeholder={place.provider === "azure" ? "raw" : "my-bucket"}
                    value={place.bucket}
                  />
                </Field>
                <Field className={place.provider === "azure" ? "col-span-full" : undefined}>
                  <FieldLabel>Folder</FieldLabel>
                  <Input
                    autoComplete="off"
                    autoFocus={!!place.bucket}
                    ref={folder}
                    className="font-mono"
                    onChange={(event) => edit({ ...place, prefix: event.target.value })}
                    placeholder="datasets/people/"
                    value={place.prefix}
                  />
                </Field>
              </FieldGroup>
              <p className="text-muted-foreground text-xs">
                Paste a URL into {place.provider === "azure" ? "Container" : "Bucket"} to fill in the rest, such as{" "}
                <code className="font-mono">{provider.scheme}…</code> or a link from the {provider.console}. Leave Folder
                empty to connect it all.
              </p>

              {url && (
                <DataList className="rounded-lg border bg-muted/40 px-4 py-1">
                  <DataListItem>
                    <DataListItemLabel>Location</DataListItemLabel>
                    <DataListItemValue className="break-all font-mono">{url}</DataListItemValue>
                  </DataListItem>
                  <DataListItem>
                    <DataListItemLabel>Programs read</DataListItemLabel>
                    <DataListItemValue className="break-all font-mono">@{sentName}/…</DataListItemValue>
                  </DataListItem>
                </DataList>
              )}
            </div>
          )}

          {problem && <p className="text-destructive text-sm">{problem}</p>}
          {test.data && (
            <p className="flex items-center gap-2 text-sm">
              <CircleCheck className="size-4 shrink-0 text-success" />
              keasy reached {test.data.target.url} with your access. Connect to keep it.
            </p>
          )}
          {(create.error ?? test.error) && <ProblemView error={create.error ?? test.error} />}
        </div>
      </main>
      <UnsavedChangesGuard dirty={!!place && !create.isPending} />
    </form>
  );
}

/** What to do with a connection that works: make a graph from its files. */
function Connected({ connection }: { connection: Schemas["ConnectionView"] }) {
  const href = `/connections/${encodeURIComponent(connection.name)}`;
  const query = new URLSearchParams({ connection: connection.name }).toString();
  const next = [
    {
      icon: FileInput,
      title: "Import RDF",
      description: `A ${lower(WORDS.graph)} from RDF files as they are, no ${lower(WORDS.recipe)} needed.`,
      href: `/graphs/new/import?${query}`,
      label: "Import",
      primary: true,
    },
    {
      icon: Plus,
      title: `New ${lower(WORDS.graph)}`,
      description: `CSV or JSON files, mapped to a ${lower(WORDS.graph)} by a ${lower(WORDS.recipe)}.`,
      href: `/graphs/new?${query}`,
      label: "Create",
      primary: false,
    },
  ];
  return (
    <main className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 p-6">
        <SectionHeader>
          <SectionIcon className="text-success">
            <CircleCheck />
          </SectionIcon>
          <SectionTitleGroup>
            <SectionTitle level={1}>{connection.name} is connected</SectionTitle>
            <SectionDescription className="break-all font-mono">{connection.target.url}</SectionDescription>
          </SectionTitleGroup>
        </SectionHeader>

        <ItemGroup className="grid gap-3 sm:grid-cols-2">
          {next.map(({ icon: Icon, title, description, href: to, label, primary }) => (
            <Item key={title} variant="outline">
              <ItemMedia variant="icon">
                <Icon />
              </ItemMedia>
              <ItemContent>
                <ItemTitle>{title}</ItemTitle>
                <ItemDescription>{description}</ItemDescription>
              </ItemContent>
              <ItemActions>
                <Button asChild size="sm" variant={primary ? "default" : "outline"}>
                  <Link href={to}>{label}</Link>
                </Button>
              </ItemActions>
            </Item>
          ))}
        </ItemGroup>

        <div className="flex gap-2">
          <Button asChild size="sm" variant="ghost">
            <Link href={href}>
              <FolderOpen />
              Browse its files
            </Link>
          </Button>
          <Button asChild size="sm" variant="ghost">
            <Link href="/connections">All connections</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
