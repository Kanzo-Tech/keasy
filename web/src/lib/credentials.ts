import type { Schemas } from "@/lib/api/client";

/** Unity Catalog's storage credential: an identity in the organization's cloud, holding no key. */
export type Credential = Schemas["CredentialView"];

/**
 * The three clouds a credential is an identity in, Unity Catalog's storage credential kinds: an IAM
 * role keasy assumes, an app registration that trusts keasy's issuer, a service account keasy
 * impersonates. None holds a key.
 */
export type Cloud = Schemas["Cloud"];

export const CLOUDS: Record<Cloud, { label: string; detail: string }> = {
  aws: { label: "AWS", detail: "An IAM role keasy assumes" },
  azure: { label: "Azure", detail: "An app registration that trusts keasy" },
  gcp: { label: "Google Cloud", detail: "A service account keasy impersonates" },
};

/** The identity a credential names, in one line. */
export function credentialIdentity(c: Schemas["Identity"]): string {
  if ("aws" in c) return c.aws.role_arn;
  if ("azure" in c) return `app ${c.azure.client_id} · tenant ${c.azure.tenant_id}`;
  return c.gcp.service_account;
}

/** An AWS role's external ID, which keasy generated when the credential was made and the role's trust policy must name. */
export function externalId(c: Schemas["Identity"]): string | undefined {
  return "aws" in c ? c.aws.external_id : undefined;
}
