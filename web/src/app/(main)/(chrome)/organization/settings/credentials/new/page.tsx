"use client";

import { useState } from "react";
import { Icon, type IconifyIcon } from "@iconify/react";
import amazonwebservices from "@iconify-icons/devicon-plain/amazonwebservices";
import azure from "@iconify-icons/devicon-plain/azure";
import googlecloud from "@iconify-icons/devicon-plain/googlecloud";
import { ShieldCheck } from "lucide-react";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldRequiredIndicator,
  Input,
  RadioGroup,
  RadioGroupCard,
  RadioGroupIndicator,
  RadioGroupText,
} from "@kanzo-tech/ui";
import { Pending } from "@/components/settings-frame";
import { useBranding } from "@/lib/branding-context";
import { type Cloud, CLOUDS } from "@/lib/credentials";
import { STORAGE_IDENTITY } from "@/lib/pending";
import { nameProblem } from "@/lib/resource-name";
import { WORKSPACE_SETTINGS } from "@/lib/settings";
import { MakeScreen } from "@/components/make-screen";

/** The clouds' marks, Devicon's plain set as New connection draws them (its comment says why). */
const LOGO: Record<Cloud, IconifyIcon> = { aws: amazonwebservices, azure, gcp: googlecloud };

/** What each cloud asks for: the field, its placeholder, and what to tell. */
const FIELDS: Record<Cloud, { key: string; label: string; placeholder: string }[]> = {
  aws: [{ key: "role_arn", label: "IAM role ARN", placeholder: "arn:aws:iam::123456789012:role/keasy" }],
  azure: [
    { key: "tenant_id", label: "Tenant ID", placeholder: "8f2c1a7e-…" },
    { key: "client_id", label: "Client ID", placeholder: "7f3c9d20-…" },
  ],
  gcp: [{ key: "service_account", label: "Service account email", placeholder: "keasy@my-project.iam.gserviceaccount.com" }],
};

/** What to do in the cloud to let keasy in, with who keasy is there (`GET /v1/storage-identity`). */
function LetIn({ cloud }: { cloud: Cloud }) {
  const mono = (s: string) => <span className="break-all font-mono">{s}</span>;
  if (cloud === "aws")
    return (
      <>
        Add keasy&apos;s identity {mono(STORAGE_IDENTITY.aws.principal_arn)} to the role&apos;s trust policy, with the external ID keasy
        gives you once the credential is created. Validate assumes the role.
      </>
    );
  if (cloud === "azure")
    return (
      <>
        Add a federated credential to the app with issuer {mono(STORAGE_IDENTITY.azure.issuer)}, subject{" "}
        {mono(STORAGE_IDENTITY.azure.subject)} and audience {mono(STORAGE_IDENTITY.azure.audience)}, then give the app Storage Blob
        Data Reader or Contributor on the account. Validate signs in as it.
      </>
    );
  return (
    <>
      Grant keasy&apos;s principal {mono(STORAGE_IDENTITY.gcp.service_account)} the {mono("Service Account Token Creator")} role on
      that account. Validate impersonates it.
    </>
  );
}

/**
 * Creating a credential, on a screen of its own: the cloud, then what identifies the identity there,
 * and what to do in that cloud to let keasy in. AWS's external ID is keasy's to generate, so it is
 * given back once the credential exists, as Databricks does.
 */
export default function NewCredentialPage() {
  const workspace = useBranding().name;
  const [cloud, setCloud] = useState<Cloud>("aws");
  const [name, setName] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const sentName = name.trim() || `${workspace.toLowerCase()}-${cloud}`;
  const problem = nameProblem(sentName);
  const complete = FIELDS[cloud].every((f) => values[f.key]?.trim());

  return (
    <MakeScreen
      actions={
        <>
          <Pending issue="the storage API" />
          <Button disabled={!complete || !!problem} size="sm" type="submit">
            Create
          </Button>
        </>
      }
      back={{ href: `${WORKSPACE_SETTINGS}/credentials`, label: "Back to credentials" }}
      description={`A cloud identity ${workspace} trusts and keasy assumes. It holds no path, which external locations give, and no key.`}
      name={{ value: name, onValueChange: setName, placeholder: sentName, error: problem }}
      onSubmit={() => {}}
      title="Create a credential"
    >
      <RadioGroup aria-label="Cloud" columns={3} onValueChange={({ value }) => value && setCloud(value as Cloud)} value={cloud}>
        {(Object.keys(CLOUDS) as Cloud[]).map((id) => (
          <RadioGroupCard className="flex-col items-start gap-3 p-4" key={id} value={id}>
            <div className="flex w-full items-start justify-between">
              <Icon aria-hidden className="size-8" icon={LOGO[id]} ssr />
              <RadioGroupIndicator />
            </div>
            <div className="flex flex-col gap-0.5">
              <RadioGroupText className="font-medium">{CLOUDS[id].label}</RadioGroupText>
              <span className="text-muted-foreground text-xs">{CLOUDS[id].detail}</span>
            </div>
          </RadioGroupCard>
        ))}
      </RadioGroup>

      <FieldGroup columns={2} key={cloud}>
        {FIELDS[cloud].map((f) => (
          <Field key={f.key} required>
            <FieldLabel>
              {f.label}
              <FieldRequiredIndicator />
            </FieldLabel>
            <Input
              autoComplete="off"
              className="font-mono"
              onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
              placeholder={f.placeholder}
              value={values[f.key] ?? ""}
            />
          </Field>
        ))}
        {cloud === "aws" && (
          <Field>
            <FieldLabel>External ID</FieldLabel>
            <Input disabled placeholder="Given when the credential is created" />
            <FieldDescription>Generated by keasy. Put it in the role&apos;s trust policy.</FieldDescription>
          </Field>
        )}
      </FieldGroup>

      <Alert variant="info">
        <ShieldCheck />
        <AlertTitle>Let keasy in</AlertTitle>
        <AlertDescription>
          <p>
            <LetIn cloud={cloud} />
          </p>
        </AlertDescription>
      </Alert>
    </MakeScreen>
  );
}
