"use client";

import { use } from "react";
import { useSearchParams } from "next/navigation";
import { Link, useRouter } from "@kanzo-tech/navigation/next";
import { useSession } from "@kanzo-tech/auth";
import {
  Badge,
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
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@kanzo-tech/ui";
import { FileInput } from "lucide-react";
import { Blocked } from "@/components/blocked";
import { Provenance } from "@/components/provenance";
import { ValidationBadge } from "@/components/validation-badge";
import { $api } from "@/lib/api/client";
import { blocked } from "@/lib/permissions";
import { Boundary, Loading } from "@/components/boundary";
import { HeaderSkeleton } from "@/components/skeletons";
import { settled } from "@/lib/api/settled";
import { filesHref } from "@/lib/uploads";
import { FilesTab } from "./_parts/files";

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
  const router = useRouter();
  const editor = useSession().can("editor");
  const tab = useSearchParams().get("tab") === "files" ? "files" : "overview";
  const connection = settled($api.useSuspenseQuery("get", "/v1/connections/{name}", path));
  const storage = connection.target;
  const source = storage.direction !== "sink";
  const validate = $api.useMutation("post", "/v1/connections/{name}/validate", {
    meta: { failure: "Failed to validate", invalidates: ["/v1/connections"] },
  });

  const details = (
    <DataList className="grid gap-x-12 gap-y-4 sm:grid-flow-col sm:auto-cols-max" orientation="vertical">
      <DataListItem>
        <DataListItemLabel>Used as</DataListItemLabel>
        <DataListItemValue>
          {source ? <Badge variant="outline">Reads data</Badge> : <Badge variant="secondary">Writes graphs</Badge>}
        </DataListItemValue>
      </DataListItem>
      {source && (
        <DataListItem>
          <DataListItemLabel>Uploads</DataListItemLabel>
          <DataListItemValue>
            <Badge variant="outline">{storage.uploads ? "Accepts uploads" : "Not accepted"}</Badge>
          </DataListItemValue>
        </DataListItem>
      )}
      <DataListItem>
        <DataListItemLabel>Location</DataListItemLabel>
        <DataListItemValue>
          <Copyable label="Copy the location" value={storage.url} />
        </DataListItemValue>
      </DataListItem>
      <DataListItem>
        <DataListItemLabel>Programs name it</DataListItemLabel>
        <DataListItemValue>
          <Copyable label="Copy how programs name it" value={`@${connection.name}/`} />
        </DataListItemValue>
      </DataListItem>
    </DataList>
  );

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
      <SectionBody className="flex min-h-0 flex-col" scale="page">
        {/* What lies under a source is listed for an editor, who may be vended a credential to read it. */}
        {editor && source ? (
          <Tabs
            className="flex min-h-0 flex-1 flex-col"
            onValueChange={(d) => router.replace(d.value === "files" ? filesHref(name) : `/connections/${encodeURIComponent(name)}`)}
            value={tab}
          >
            <TabsList>
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="files">Files</TabsTrigger>
            </TabsList>
            <TabsContent value="overview">{details}</TabsContent>
            <TabsContent className="flex min-h-0 flex-1 flex-col" value="files">
              <FilesTab connection={connection} />
            </TabsContent>
          </Tabs>
        ) : (
          details
        )}
      </SectionBody>
    </SectionRoot>
  );
}

/** A value to paste elsewhere, as a badge with its copy button. */
function Copyable({ value, label }: { value: string; label: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1">
      <Badge className="min-w-0 max-w-full font-mono" variant="outline">
        <span className="truncate">{value}</span>
      </Badge>
      <Clipboard className="w-auto" timeout={1200} value={value}>
        <ClipboardTrigger aria-label={label} />
      </Clipboard>
    </span>
  );
}
