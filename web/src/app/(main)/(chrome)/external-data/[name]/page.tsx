"use client";

import { use } from "react";
import { useSearchParams } from "next/navigation";
import { Link, useRouter } from "@kanzo-tech/navigation/next";
import {
  Button,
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
import { Summary, SummaryCopy } from "@/components/summary";
import { Provenance } from "@/components/provenance";
import { ValidationBadge } from "@/components/validation-badge";
import { $api } from "@/lib/api/client";
import { manageBlocked } from "@/lib/connections";
import { LocationBadges } from "@/components/location-badges";
import { Boundary, Loading } from "@/components/boundary";
import { HeaderSkeleton } from "@/components/skeletons";
import { settled } from "@/lib/api/settled";
import { filesHref, locationHref } from "@/lib/uploads";
import { FilesTab } from "./_parts/files";
import { PermissionsTab } from "./_parts/permissions";

export default function LocationPage({ params }: { params: Promise<{ name: string }> }) {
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
      <LocationView name={name} />
    </Boundary>
  );
}

function LocationView({ name }: { name: string }) {
  const path = { params: { path: { name } } };
  const router = useRouter();
  const tab = useSearchParams().get("tab");
  const location = settled($api.useSuspenseQuery("get", "/v1/external-locations/{name}", path));
  const test = $api.useMutation("post", "/v1/external-locations/{name}/test", {
    meta: {
      failure: "Failed to test",
      invalidates: ["/v1/external-locations", "/v1/external-locations/{name}"],
    },
  });
  // What lies under a location is listed for whoever holds READ FILES on it, who may be vended a
  // credential to read it; who holds what is the business of whoever manages it.
  const tabs = [
    { value: "overview", label: "Overview" },
    ...(location.can.read_files ? [{ value: "files", label: "Files" }] : []),
    ...(location.can.manage ? [{ value: "permissions", label: "Permissions" }] : []),
  ];
  const open = tabs.some((t) => t.value === tab) ? tab! : "overview";
  const go = (value: string) => {
    if (value === "files") return router.replace(filesHref(name));
    router.replace(value === "overview" ? locationHref(name) : `${locationHref(name)}?tab=${value}`);
  };

  return (
    <SectionRoot>
      <SectionHeader scale="page">
        <SectionTitleGroup>
          <div className="flex min-w-0 items-center gap-2">
            <SectionTitle className="truncate" level={1} scale="page">
              {location.name}
            </SectionTitle>
            <ValidationBadge report={location.validation} />
            <LocationBadges location={location} />
          </div>
          <SectionDescription asChild>
            <div className="flex flex-wrap items-center gap-x-1 gap-y-1">
              <Provenance of={location} />
            </div>
          </SectionDescription>
        </SectionTitleGroup>
        <SectionActions>
          <Blocked reason={manageBlocked(location)}>
            <Button
              disabled={!location.can.manage}
              isLoading={test.isPending}
              onClick={() => test.mutate(path)}
              size="sm"
              variant="outline"
            >
              Test
            </Button>
          </Blocked>
          {location.can.read_files && !location.managed && (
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
        <Tabs className="flex min-h-0 flex-1 flex-col" onValueChange={(d) => go(d.value)} value={open}>
          <TabsList>
            {tabs.map((t) => (
              <TabsTrigger key={t.value} value={t.value}>
                {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value="overview">
            <Summary>
              <SummaryCopy copy="Copy the URL" label="URL" value={location.url} />
              <SummaryCopy copy="Copy how programs name it" label="Programs name it" value={`@${location.name}/`} />
              <SummaryCopy copy="Copy the credential's name" label="Credential" value={location.credential} />
              {location.comment && <SummaryCopy copy="Copy the comment" label="Comment" value={location.comment} />}
            </Summary>
          </TabsContent>
          {location.can.read_files && (
            <TabsContent className="flex min-h-0 flex-1 flex-col" value="files">
              <FilesTab connection={location} />
            </TabsContent>
          )}
          {location.can.manage && (
            <TabsContent className="flex min-h-0 flex-1 flex-col" value="permissions">
              <Boundary
                fallback={
                  <Loading>
                    <HeaderSkeleton />
                  </Loading>
                }
              >
                <PermissionsTab location={location} />
              </Boundary>
            </TabsContent>
          )}
        </Tabs>
      </SectionBody>
    </SectionRoot>
  );
}
