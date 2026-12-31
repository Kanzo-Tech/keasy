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
  SectionDescription,
  SectionHeader,
  SectionTitle,
  SectionTitleGroup,
  Spinner,
} from "@kanzo-tech/ui";
import { Link } from "@kanzo-tech/navigation/next";
import { Boundary, Loading } from "@/components/boundary";
import { ProblemView } from "@/components/problem-view";
import { Summary, SummaryCopy } from "@/components/summary";
import { ValidationBadge } from "@/components/validation-badge";
import { $api, type Schemas } from "@/lib/api/client";
import { settled } from "@/lib/api/settled";
import { useBranding } from "@/lib/branding-context";
import { type Cloud, CLOUDS, type Credential, credentialIdentity, externalId } from "@/lib/credentials";
import { nameProblem } from "@/lib/resource-name";
import { WORKSPACE_SETTINGS } from "@/lib/settings";
import { MakeScreen } from "@/components/make-screen";

/** The clouds' marks, Devicon's plain set as New external location draws them (its comment says why). */
const LOGO: Record<Cloud, IconifyIcon> = {
  aws: amazonwebservices,
  azure,
  gcp: googlecloud,
};

/** What each cloud asks for: the field, its placeholder, and what to tell. */
const FIELDS: Record<Cloud, { key: string; label: string; placeholder: string }[]> = {
  aws: [
    {
      key: "role_arn",
      label: "IAM role ARN",
      placeholder: "arn:aws:iam::123456789012:role/keasy",
    },
  ],
  azure: [
    { key: "tenant_id", label: "Tenant ID", placeholder: "8f2c1a7e-…" },
    { key: "client_id", label: "Client ID", placeholder: "7f3c9d20-…" },
  ],
  gcp: [
    {
      key: "service_account",
      label: "Service account email",
      placeholder: "keasy@my-project.iam.gserviceaccount.com",
    },
  ],
};

/** What to do in the cloud to let keasy in, with who keasy is there (`GET /v1/storage-identity`). */
function LetIn({ cloud }: { cloud: Cloud }) {
  const identity = settled($api.useSuspenseQuery("get", "/v1/storage-identity"));
  const mono = (s: string) => <span className="break-all font-mono">{s}</span>;
  const missing = <>This deployment has no identity in {CLOUDS[cloud].label}, so keasy cannot be let in there yet.</>;
  if (cloud === "aws")
    return identity.aws ? (
      <>
        Add keasy&apos;s identity {mono(identity.aws.principal_arn)} to the role&apos;s trust policy, with the external
        ID keasy gives you once the credential is created. Validate assumes the role.
      </>
    ) : (
      missing
    );
  if (cloud === "azure")
    return identity.azure ? (
      <>
        Add a federated credential to the app with issuer {mono(identity.azure.issuer)}, subject{" "}
        {mono(identity.azure.subject)} and audience {mono(identity.azure.audience)}, then give the app Storage Blob Data
        Reader or Contributor on the account. Validate signs in as it.
      </>
    ) : (
      missing
    );
  return identity.gcp ? (
    <>
      Grant keasy&apos;s principal {mono(identity.gcp.service_account)} the {mono("Service Account Token Creator")} role
      on that account. Validate impersonates it.
    </>
  ) : (
    missing
  );
}

/** The identity a cloud's fields make, as the server takes it. */
function identityOf(cloud: Cloud, v: Record<string, string>) {
  const t = (k: string) => v[k]?.trim() ?? "";
  if (cloud === "aws") return { aws: { role_arn: t("role_arn") } };
  if (cloud === "azure") return { azure: { tenant_id: t("tenant_id"), client_id: t("client_id") } };
  return { gcp: { service_account: t("service_account") } };
}

/**
 * Creating a credential, on a screen of its own: the cloud, then what identifies the identity there,
 * and what to do in that cloud to let keasy in. Unity Catalog's order: it is stored untested, since
 * the cloud cannot trust keasy before AWS's external ID exists — keasy's to generate, so it is given
 * back once the credential is made, as Databricks does — and Validate comes next.
 */
export default function NewCredentialPage() {
  const workspace = useBranding().name;
  const [cloud, setCloud] = useState<Cloud>("aws");
  const [name, setName] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const create = $api.useMutation("post", "/v1/credentials", {
    meta: { invalidates: ["/v1/credentials"] },
  });
  const sentName = name.trim() || `${workspace.toLowerCase()}-${cloud}`;
  const problem = nameProblem(sentName);
  const complete = FIELDS[cloud].every((f) => values[f.key]?.trim());

  if (create.data) return <Created credential={create.data} />;

  return (
    <MakeScreen
      actions={
        <Button disabled={!complete || !!problem} isLoading={create.isPending} size="sm" type="submit">
          Create
        </Button>
      }
      back={{
        href: `${WORKSPACE_SETTINGS}/credentials`,
        label: "Back to credentials",
      }}
      description={`A cloud identity ${workspace} trusts and keasy assumes. It holds no path, which external locations give, and no key.`}
      name={{
        value: name,
        onValueChange: setName,
        placeholder: sentName,
        error: problem,
      }}
      onSubmit={() =>
        complete &&
        !problem &&
        create.mutate({
          body: { name: sentName, ...identityOf(cloud, values) },
        })
      }
      title="Create a credential"
    >
      <RadioGroup
        aria-label="Cloud"
        columns={3}
        onValueChange={({ value }) => value && setCloud(value as Cloud)}
        value={cloud}
      >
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
          <Boundary
            fallback={
              <Loading>
                <Spinner />
              </Loading>
            }
          >
            <p>
              <LetIn cloud={cloud} />
            </p>
          </Boundary>
        </AlertDescription>
      </Alert>
      {create.error ? <ProblemView error={create.error} /> : null}
    </MakeScreen>
  );
}

/** A credential just made: its external ID for the trust policy, then Validate. */
function Created({ credential }: { credential: Credential }) {
  const validate = $api.useMutation("post", "/v1/credentials/{name}/validate", {
    meta: { invalidates: ["/v1/credentials"] },
  });
  const external = externalId(credential);
  const report = validate.data;
  return (
    <main className="min-h-0 flex-1 overflow-y-auto">
      <div className="flex w-full flex-col gap-8 p-6">
        <SectionHeader>
          <SectionTitleGroup>
            <SectionTitle level={1}>{credential.name} is created</SectionTitle>
            <SectionDescription className="break-all font-mono">{credentialIdentity(credential)}</SectionDescription>
          </SectionTitleGroup>
        </SectionHeader>
        <Summary>
          {external && <SummaryCopy copy="Copy the external ID" label="External ID" value={external} />}
        </Summary>
        <Alert variant="info">
          <ShieldCheck />
          <AlertTitle>Let keasy in, then validate</AlertTitle>
          <AlertDescription>
            <Boundary
              fallback={
                <Loading>
                  <Spinner />
                </Loading>
              }
            >
              <p>
                <LetIn cloud={credential.cloud} />
              </p>
            </Boundary>
          </AlertDescription>
        </Alert>
        {report && <ValidationBadge report={report} />}
        {validate.error ? <ProblemView error={validate.error} /> : null}
        <div className="flex gap-2">
          <Button
            isLoading={validate.isPending}
            onClick={() => validate.mutate({ params: { path: { name: credential.name } } })}
            size="sm"
          >
            Validate
          </Button>
          <Button asChild size="sm" variant="ghost">
            <Link href={`${WORKSPACE_SETTINGS}/credentials`}>All credentials</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
