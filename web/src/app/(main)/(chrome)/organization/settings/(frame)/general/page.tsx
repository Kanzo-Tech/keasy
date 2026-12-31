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
  SectionFooter,
  SectionRoot,
} from "@kanzo-tech/ui";
import { Boundary, Loading } from "@/components/boundary";
import { FormSkeleton } from "@/components/skeletons";
import { ValidationBadge } from "@/components/validation-badge";
import { $api, connectionsQuery } from "@/lib/api/client";
import { settled } from "@/lib/api/settled";
import type { Connection } from "@/lib/connections";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Pending, SettingsBlock, SettingsTitle } from "@/components/settings-frame";
import { useBranding } from "@/lib/branding-context";

/**
 * **Settings › General** — how the workspace is named and reached, where its graphs are written, and
 * its look. Managed storage is Unity Catalog's managed location with the workspace as the catalog: a
 * path inside a read-and-write external location (the design's *Storage: el modelo de Databricks*).
 * The look is a block here rather than a section of its own: two fields do not make a page.
 * What would reverse it: branding that grows past them.
 */
export default function GeneralPage() {
  const branding = useBranding();
  const name = branding.name;
  return (
    <SectionRoot>
      <SettingsTitle actions={<Pending issue="#229" />} description={`How ${name} is named and reached, and where its graphs are written.`} title="General" />
      <SectionBody className="gap-8 overflow-auto" scale="page">
        <SettingsBlock description={`How ${name} is named and reached.`} title="Workspace">
          <FieldGroup columns={2}>
            <Field>
              <FieldLabel>Name</FieldLabel>
              <Input defaultValue={name} />
            </Field>
            <Field>
              <FieldLabel>Alias</FieldLabel>
              <Input className="font-mono" defaultValue={branding.organization} readOnly />
              <FieldDescription>Its identifier in Keycloak and the start of its address, so it does not change.</FieldDescription>
            </Field>
          </FieldGroup>
        </SettingsBlock>

        <Boundary
          fallback={
            <Loading>
              <FormSkeleton fields={1} />
            </Loading>
          }
        >
          <ManagedStorage workspace={name} />
        </Boundary>

        <SettingsBlock description={`${name}'s look for everyone in it: the mark, and the themes members may pick from.`} title="Branding">
          <FieldGroup columns={2}>
            <Field>
              <FieldLabel>Logo URL</FieldLabel>
              <Input defaultValue={branding.logo ?? ""} placeholder="https://example.com/mark.svg" />
            </Field>
            <Field>
              <FieldLabel>Themes</FieldLabel>
              <NativeSelect defaultValue={branding.lock ? "lock" : "every"}>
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

/** Where graph outputs land: the sink, the one connection graphs are written to. */
function ManagedStorage({ workspace }: { workspace: string }) {
  const sink = settled(useSuspenseQuery(connectionsQuery)).find((c) => c.target.direction === "sink");
  return <SinkForm key={sink?.name ?? "new"} sink={sink} workspace={workspace} />;
}

function SinkForm({ sink, workspace }: { sink?: Connection; workspace: string }) {
  const [url, setUrl] = useState(sink?.target.url ?? "");
  const meta = { success: "Managed storage validated and saved", failure: "Managed storage was not saved", invalidates: ["/v1/connections"] } as const;
  const create = $api.useMutation("post", "/v1/connections", { meta });
  const update = $api.useMutation("patch", "/v1/connections/{name}", { meta });
  const target = { url: url.trim(), direction: "sink" as const };
  const save = () =>
    sink ? update.mutate({ params: { path: { name: sink.name } }, body: { target } }) : create.mutate({ body: { name: "Sinks", target } });

  return (
    <SettingsBlock
      description={`Where ${workspace}'s graphs are written, one folder per graph, in your organization's storage. Saving writes a test object there, .keasy-validate.`}
      title="Managed storage"
    >
      <div className="flex flex-col gap-4">
        <FieldGroup columns={2}>
          <Field required>
            <FieldLabel>Base URL</FieldLabel>
            <Input className="font-mono" onChange={(e) => setUrl(e.target.value)} placeholder="s3://my-bucket/outputs" value={url} />
            {sink && (
              <FieldDescription className="flex items-center gap-2">
                Last check <ValidationBadge report={sink.validation} />
              </FieldDescription>
            )}
          </Field>
        </FieldGroup>
        <SectionFooter className="justify-end px-0">
          <Button disabled={!url.trim() || url.trim() === sink?.target.url} isLoading={create.isPending || update.isPending} onClick={save} size="sm">
            Validate and save
          </Button>
        </SectionFooter>
      </div>
    </SettingsBlock>
  );
}
