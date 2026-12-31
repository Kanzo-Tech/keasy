"use client";

import { useState } from "react";
import {
  Button,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  Input,
  NativeSelect,
  NativeSelectOption,
  SectionBody,
  SectionRoot,
} from "@kanzo-tech/ui";
import { Boundary, Loading } from "@/components/boundary";
import { FormSkeleton } from "@/components/skeletons";
import { ValidationBadge } from "@/components/validation-badge";
import { $api, locationsQuery, managedStorageQuery, type Schemas } from "@/lib/api/client";
import { settled } from "@/lib/api/settled";
import type { ExternalLocation } from "@/lib/connections";
import { ProblemView } from "@/components/problem-view";
import { useSuspenseQuery } from "@tanstack/react-query";
import { SettingsBlock, SettingsTitle } from "@/components/settings-frame";
import { useBranding } from "@/lib/branding-context";

/**
 * **Settings › General** — how the workspace is named and reached, where its graphs are written, and
 * its look. Managed storage is Unity Catalog's managed location with the workspace as the catalog: a
 * path inside a read-and-write external location (the design's *Storage: el modelo de Databricks*),
 * picked from External data rather than typed, as a URL no location covers reaches nothing.
 * The name and the look are shown, not edited: the name is the Keycloak organization's and the look
 * the deployment's branding file (KEASY_BRANDING_FILE), and keasy's server stores neither. The look
 * is a block here rather than a section of its own: two fields do not make a page.
 * What would reverse it: a workspace that renames itself or sets its own look through keasy (#229).
 */
export default function GeneralPage() {
  const branding = useBranding();
  const name = branding.name;
  return (
    <SectionRoot>
      <SettingsTitle
        description={`How ${name} is named and reached, and where its graphs are written.`}
        title="General"
      />
      <SectionBody className="gap-8 overflow-auto" scale="page">
        <SettingsBlock description={`How ${name} is named and reached.`} title="Workspace">
          <FieldGroup columns={2}>
            <Field>
              <FieldLabel>Name</FieldLabel>
              <Input defaultValue={name} readOnly />
              <FieldDescription>The organization&apos;s name in Keycloak, where it is changed.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel>Alias</FieldLabel>
              <Input className="font-mono" defaultValue={branding.organization} readOnly />
              <FieldDescription>
                Its identifier in Keycloak and the start of its address, so it does not change.
              </FieldDescription>
            </Field>
          </FieldGroup>
        </SettingsBlock>

        <Boundary
          fallback={
            <Loading>
              <FormSkeleton fields={2} />
            </Loading>
          }
        >
          <ManagedStorage workspace={name} />
        </Boundary>

        <SettingsBlock
          description={`${name}'s look for everyone in it: the mark, and whether members pick a theme. The deployment's branding file sets it.`}
          title="Branding"
        >
          <FieldGroup columns={2}>
            <Field>
              <FieldLabel>Logo URL</FieldLabel>
              <Input defaultValue={branding.logo ?? ""} placeholder="The default mark" readOnly />
            </Field>
            <Field>
              <FieldLabel>Themes</FieldLabel>
              <NativeSelect defaultValue={branding.lock ? "lock" : "every"} disabled>
                <NativeSelectOption value="every">Members pick any theme</NativeSelectOption>
                <NativeSelectOption value="lock">Everyone wears the default</NativeSelectOption>
              </NativeSelect>
            </Field>
          </FieldGroup>
        </SettingsBlock>
      </SectionBody>
    </SectionRoot>
  );
}

/**
 * Where graph outputs land: Unity Catalog's managed location, a read-write external location and a
 * path inside it. Graphs made from now on land under it; those made before keep where they landed.
 */
function ManagedStorage({ workspace }: { workspace: string }) {
  const managed = settled(useSuspenseQuery(managedStorageQuery));
  const writable = settled(
    useSuspenseQuery({
      ...locationsQuery,
      select: (all) => all.filter((l) => !l.read_only),
    }),
  );
  return <ManagedForm key={JSON.stringify(managed)} locations={writable} managed={managed} workspace={workspace} />;
}

function ManagedForm({
  managed,
  locations,
  workspace,
}: {
  managed: Schemas["ManagedStorage"] | null;
  locations: ExternalLocation[];
  workspace: string;
}) {
  const [location, setLocation] = useState(managed?.external_location ?? "");
  const [path, setPath] = useState(managed?.path ?? "");
  const put = $api.useMutation("put", "/v1/managed-storage", {
    meta: {
      success: "Managed storage saved",
      failure: "Managed storage was not saved",
      invalidates: ["/v1/managed-storage", "/v1/external-locations"],
    },
  });
  const chosen = locations.find((l) => l.name === location);
  const trimmed = path.trim().replace(/^\/+|\/+$/g, "");
  const changed = location !== (managed?.external_location ?? "") || trimmed !== (managed?.path ?? "");

  return (
    <SettingsBlock
      description={`Where ${workspace}'s graphs are written, one folder per graph: a path in a read-and-write external location. Graphs made before a change stay where they are.`}
      title="Managed storage"
    >
      <div className="flex flex-col gap-4">
        <FieldGroup columns={2}>
          <Field required>
            <FieldLabel>External location</FieldLabel>
            <NativeSelect onChange={(e) => setLocation(e.target.value)} value={location}>
              <NativeSelectOption disabled value="">
                {locations.length ? "Pick a location" : "No read-and-write location yet"}
              </NativeSelectOption>
              {locations.map((l) => (
                <NativeSelectOption key={l.name} value={l.name}>
                  {l.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            {chosen && (
              <FieldDescription className="flex items-center gap-2">
                <span className="truncate font-mono">{chosen.url}</span> <ValidationBadge report={chosen.validation} />
              </FieldDescription>
            )}
          </Field>
          <Field>
            <FieldLabel>Path</FieldLabel>
            <Input className="font-mono" onChange={(e) => setPath(e.target.value)} placeholder="graphs" value={path} />
            <FieldDescription>A folder inside the location; empty for its root.</FieldDescription>
          </Field>
        </FieldGroup>
        {put.error ? <ProblemView error={put.error} /> : null}
        <div className="flex justify-end">
          <Button
            disabled={!location || !changed}
            isLoading={put.isPending}
            onClick={() =>
              put.mutate({
                body: { external_location: location, path: trimmed },
              })
            }
            size="sm"
          >
            Save
          </Button>
        </div>
      </div>
    </SettingsBlock>
  );
}
