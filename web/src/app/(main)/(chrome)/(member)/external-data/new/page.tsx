"use client";

import { useMemo, useRef, useState } from "react";
import {
  Button,
  DataList,
  DataListItem,
  DataListItemLabel,
  DataListItemValue,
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
  SectionBody,
  SectionRoot,
  Spinner,
  Switch,
} from "@kanzo-tech/ui";
import { CircleCheck, FileInput, FolderOpen, Plus } from "lucide-react";
import { Icon, type IconifyIcon } from "@iconify/react";
import amazonwebservices from "@iconify-icons/devicon-plain/amazonwebservices";
import azure from "@iconify-icons/devicon-plain/azure";
import googlecloud from "@iconify-icons/devicon-plain/googlecloud";
import { Link } from "@kanzo-tech/navigation/next";
import { useSuspenseQuery } from "@tanstack/react-query";
import { UnsavedChangesGuard } from "@/lib/ui/unsaved-changes-guard";
import { $api, locationsQuery, type Schemas } from "@/lib/api/client";
import { type Cloud, credentialIdentity } from "@/lib/credentials";
import { locationHref } from "@/lib/uploads";
import { nameProblem } from "@/lib/resource-name";
import { lower, WORDS } from "@/lib/vocabulary";
import { PageTitle } from "@/components/page-title";
import { ProblemView } from "@/components/problem-view";
import { Boundary, Loading } from "@/components/boundary";
import { settled } from "@/lib/api/settled";
import { type Place, type Provider, parsePlace, placeName, placeUrl } from "./place";
import { WORKSPACE_SETTINGS } from "@/lib/settings";
import { EditorHeader } from "@/app/(main)/(chrome)/(member)/_parts/editor-header";

/**
 * The three clouds' logos are Devicon's plain set (MIT, devicon.dev), one family drawn in one colour,
 * `currentColor`, so each follows the text and the theme as lucide's glyphs do. Simple Icons, the
 * usual source, no longer ships AWS or Azure (16.42 has Google Cloud alone), and lucide ships no
 * brands by policy. The marks stay their owners'; here they only name the provider, as a picker does.
 * *What would reverse it:* a set lucide or kanzo-ui adopts with all three, or a brand owner's rule
 * against a one-colour mark in this use.
 */
const PROVIDERS: Record<Cloud, { id: Provider; scheme: string; console: string; logo: IconifyIcon }> = {
  aws: {
    id: "s3",
    scheme: "s3://",
    console: "AWS console",
    logo: amazonwebservices,
  },
  azure: {
    id: "azure",
    scheme: "abfss://",
    console: "Azure portal",
    logo: azure,
  },
  gcp: {
    id: "gcs",
    scheme: "gs://",
    console: "Google Cloud console",
    logo: googlecloud,
  },
};

const EMPTY = { account: "", bucket: "", prefix: "" };

/**
 * Unity Catalog's Create external location, an Owner's: pick the storage credential that reaches it
 * — its cloud is the store's —, say where in that store, test it if you like, and it is tested again
 * as it is created. A new location gives READ FILES to the workspace's Members (Ángel, 2026-12-31);
 * its Permissions tab changes that.
 */
export default function NewLocationPage() {
  return (
    <Boundary
      fallback={
        <Loading>
          <Spinner className="m-auto" />
        </Loading>
      }
    >
      <NewLocation />
    </Boundary>
  );
}

function NewLocation() {
  const [name, setName] = useState("");
  const [credential, setCredential] = useState<Schemas["CredentialView"] | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const [readOnly, setReadOnly] = useState(false);
  const folder = useRef<HTMLInputElement>(null);
  const create = $api.useMutation("post", "/v1/external-locations", {
    meta: { invalidates: ["/v1/external-locations"] },
  });
  // The create as a dry run: the same checks and probe, nothing stored.
  const test = $api.useMutation("post", "/v1/external-locations");
  const reset = () => {
    create.reset();
    test.reset();
  };

  const credentials = settled($api.useSuspenseQuery("get", "/v1/credentials"));
  // Where the credential's other locations live: picking it fills in their bucket.
  const known = settled(useSuspenseQuery(locationsQuery));
  const usual = useMemo(() => {
    const found: Record<string, Omit<Place, "provider" | "prefix">> = {};
    for (const l of known) {
      const at = parsePlace(l.url);
      if (at && !found[l.credential]) found[l.credential] = { account: at.account, bucket: at.bucket };
    }
    return found;
  }, [known]);

  const edit = (next: Place) => {
    reset();
    setPlace(next);
  };
  const pick = (picked: Schemas["CredentialView"]) => {
    setCredential(picked);
    edit({
      ...EMPTY,
      ...usual[picked.name],
      provider: PROVIDERS[picked.cloud].id,
    });
  };

  const suggested = place ? placeName(place) : "";
  const sentName = name.trim() || suggested;
  const problem = nameProblem(sentName);
  const complete = !!place && !!place.bucket.trim() && (place.provider !== "azure" || !!place.account.trim());
  const url = place && complete ? placeUrl(place) : null;
  const provider = credential ? PROVIDERS[credential.cloud] : undefined;
  const body =
    url && credential && sentName && !problem
      ? {
          name: sentName,
          url,
          credential: credential.name,
          read_only: readOnly,
        }
      : null;
  const pending = create.isPending || test.isPending;

  if (create.data) return <Created location={create.data} />;

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (body) create.mutate({ body });
      }}
    >
      <EditorHeader
        back={{ href: "/external-data", label: "Back to external data" }}
        name={{
          value: name,
          onValueChange: (value) => {
            reset();
            setName(value);
          },
          placeholder: suggested || "New external location",
          error: problem,
        }}
      >
        <Button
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
          {create.isPending ? "Creating…" : "Create"}
        </Button>
      </EditorHeader>

      <main className="min-h-0 flex-1 overflow-y-auto">
        <SectionRoot fill={false}>
          <PageTitle
            description="A path in your organization's storage that graphs read RDF, CSV and JSON files from. keasy reaches it through a storage credential, so there are no keys to enter. Workspace members can read its files once it is created."
            title="Create an external location"
          />
          <SectionBody className="gap-8" scale="page">
            {credentials.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                There is no storage credential yet. <Link href={`${WORKSPACE_SETTINGS}/credentials/new`}>Add one</Link>{" "}
                in Settings › Credentials first.
              </p>
            ) : (
              <RadioGroup
                aria-label="Storage credential"
                columns={3}
                onValueChange={({ value }) => {
                  const picked = credentials.find((c) => c.name === value);
                  if (picked) pick(picked);
                }}
                value={credential?.name ?? null}
              >
                {credentials.map((c) => (
                  <RadioGroupCard className="flex-col items-start gap-3 p-4" key={c.name} value={c.name}>
                    <div className="flex w-full items-start justify-between">
                      <Icon aria-hidden className="size-8" icon={PROVIDERS[c.cloud].logo} ssr />
                      <RadioGroupIndicator />
                    </div>
                    <div className="flex min-w-0 max-w-full flex-col gap-0.5">
                      <RadioGroupText className="font-medium">{c.name}</RadioGroupText>
                      <span className="truncate font-mono text-muted-foreground text-xs">{credentialIdentity(c)}</span>
                    </div>
                  </RadioGroupCard>
                ))}
              </RadioGroup>
            )}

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
                  <code className="font-mono">{provider.scheme}…</code> or a link from the {provider.console}. Leave
                  Folder empty for the whole {place.provider === "azure" ? "container" : "bucket"}.
                </p>

                <Item variant="outline">
                  <ItemContent>
                    <ItemTitle>Read only</ItemTitle>
                    <ItemDescription>
                      Nobody writes files under it: no uploads, and it cannot be the managed storage.
                    </ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Switch
                      aria-label="Read only"
                      checked={readOnly}
                      onCheckedChange={({ checked }) => {
                        reset();
                        setReadOnly(checked);
                      }}
                    />
                  </ItemActions>
                </Item>

                {url && (
                  <DataList variant="muted">
                    <DataListItem>
                      <DataListItemLabel>URL</DataListItemLabel>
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
                keasy reached {test.data.url} through {test.data.credential}. Create it to keep it.
              </p>
            )}
            {(create.error ?? test.error) && <ProblemView error={create.error ?? test.error} />}
          </SectionBody>
        </SectionRoot>
      </main>
      <UnsavedChangesGuard dirty={!!place && !create.isPending} />
    </form>
  );
}

/** What to do with a location that works: make a graph from its files. */
function Created({ location }: { location: Schemas["ExternalLocationView"] }) {
  const href = locationHref(location.name);
  const query = new URLSearchParams({ connection: location.name }).toString();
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
      <SectionRoot fill={false}>
        <PageTitle
          description={<span className="break-all font-mono">{location.url}</span>}
          icon={<CircleCheck className="text-success" />}
          title={`${location.name} is created`}
        />
        <SectionBody className="gap-8" scale="page">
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
              <Link href="/external-data">All external data</Link>
            </Button>
          </div>
        </SectionBody>
      </SectionRoot>
    </main>
  );
}
