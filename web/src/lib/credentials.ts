import type { Credential } from "@/lib/pending";

/**
 * The three clouds a credential is an identity in, Unity Catalog's storage credential kinds: an IAM
 * role keasy assumes, an app registration that trusts keasy's issuer, a service account keasy
 * impersonates. None holds a key.
 */
export type Cloud = Credential["cloud"];

export const CLOUDS: Record<Cloud, { label: string; detail: string }> = {
  aws: { label: "AWS", detail: "An IAM role keasy assumes" },
  azure: { label: "Azure", detail: "An app registration that trusts keasy" },
  gcp: { label: "Google Cloud", detail: "A service account keasy impersonates" },
};

/** The identity a credential names, in one line. */
export function credentialIdentity(c: Credential): string {
  if (c.aws) return c.aws.role_arn;
  if (c.azure) return `app ${c.azure.client_id} · tenant ${c.azure.tenant_id}`;
  return c.gcp?.service_account ?? "";
}
