"use client";

import { use } from "react";
import { Link } from "@kanzo-tech/navigation/next";
import { useSession } from "@kanzo-tech/auth";
import {
  Button,
  Clipboard,
  ClipboardTrigger,
  DataList,
  DataListItem,
  DataListItemLabel,
  DataListItemValue,
  SectionActions,
  SectionBody,
  SectionDescription,
  SectionHeader,
  SectionRoot,
  SectionTitle,
  SectionTitleGroup,
} from "@kanzo-tech/ui";
import { FileInput, Upload } from "lucide-react";
import { openUpload } from "@/components/upload/upload-store";
import { Blocked } from "@/components/blocked";
import { Provenance } from "@/components/provenance";
import { ValidationBadge } from "@/components/validation-badge";
import { $api } from "@/lib/api/client";
import { blocked } from "@/lib/permissions";
import { Boundary, Loading } from "@/components/boundary";
import { HeaderSkeleton } from "@/components/skeletons";
import { settled } from "@/lib/api/settled";

export default function ConnectionPage({ params }: { params: Promise<{ name: string }> }) {
  const name = decodeURIComponent(use(params).name);
  return (
    <Boundary
      fallback={
        <Loading>
          <SectionRoot>
            <SectionBody scale="page">
              <HeaderSkeleton />
            </SectionBody>
          </SectionRoot>
        </Loading>
      }
    >
      <ConnectionView name={name} />
    </Boundary>
  );
}

function ConnectionView({ name }: { name: string }) {
  const path = { params: { path: { name } } };
  const editor = useSession().can("editor");
  const connection = settled($api.useSuspenseQuery("get", "/v1/connections/{name}", path));
  const storage = connection.target;
  const source = storage.direction !== "sink";
  const validate = $api.useMutation("post", "/v1/connections/{name}/validate", {
    meta: { failure: "Failed to validate", invalidates: ["/v1/connections"] },
  });

  return (
    <SectionRoot>
      <SectionHeader scale="page">
        <SectionTitleGroup>
          <div className="flex min-w-0 items-center gap-2">
            <SectionTitle className="truncate" level={1} scale="page">
              {connection.name}
            </SectionTitle>
            <ValidationBadge report={connection.validation} />
          </div>
          <SectionDescription asChild>
            <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
              <Provenance of={connection} />
            </div>
          </SectionDescription>
        </SectionTitleGroup>
        <SectionActions>
          {/* Testing operates a connection: any editor's, seeded ones included. */}
          {editor && (
            <Blocked reason={blocked(connection, "operate", "connection")}>
              <Button
                disabled={!connection.can.operate}
                isLoading={validate.isPending}
                onClick={() => validate.mutate(path)}
                size="sm"
                variant="outline"
              >
                Test
              </Button>
            </Blocked>
          )}
          {editor && source && "uploads" in storage && storage.uploads && (
            <Button onClick={() => openUpload({ connection: name })} size="sm" variant="outline">
              <Upload />
              Upload files
            </Button>
          )}
          {editor && source && (
            <Button asChild size="sm">
              <Link href={`/graphs/new/import?connection=${encodeURIComponent(name)}`}>
                <FileInput />
                Import RDF
              </Link>
            </Button>
          )}
        </SectionActions>
      </SectionHeader>
      <SectionBody scale="page">
        <DataList className="grid gap-x-12 gap-y-4 sm:grid-cols-3" orientation="vertical">
          <DataListItem>
            <DataListItemLabel>Location</DataListItemLabel>
            <DataListItemValue className="flex min-w-0 items-center gap-1 font-mono text-xs">
              <span className="break-all">{storage.url}</span>
              <Clipboard className="w-auto" timeout={1200} value={storage.url}>
                <ClipboardTrigger aria-label="Copy the location" />
              </Clipboard>
            </DataListItemValue>
          </DataListItem>
          <DataListItem>
            <DataListItemLabel>Used as</DataListItemLabel>
            <DataListItemValue>{source ? "Source · graphs read from it" : "Destination · graphs land in it"}</DataListItemValue>
          </DataListItem>
          <DataListItem>
            <DataListItemLabel>Programs name it</DataListItemLabel>
            <DataListItemValue className="font-mono text-xs">@{connection.name}/…</DataListItemValue>
          </DataListItem>
        </DataList>
      </SectionBody>
    </SectionRoot>
  );
}
