"use client";

import { use, useState } from "react";
import { Users } from "lucide-react";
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
  NativeSelect,
  NativeSelectOption,
  Spinner,
} from "@kanzo-tech/ui";
import { Boundary, Loading } from "@/components/boundary";
import { MakeScreen } from "@/components/make-screen";
import { useBranding } from "@/lib/branding-context";
import { $api, http, invalidate } from "@/lib/api/client";
import { settled } from "@/lib/api/settled";
import { members, membersQuery } from "@/lib/members";
import { useMutation, useSuspenseQuery } from "@tanstack/react-query";
import { useRouter } from "@kanzo-tech/navigation/next";
import { ProblemView } from "@/components/problem-view";

/**
 * Sharing a graph, on a screen of its own (#226, #227): people inside the workspace as Writers or
 * Readers, and — when the workspace allows it — people outside it, who can only read this graph. An
 * address the members API does not know as a member is outside, and the screen says so before
 * anything is shared; the server refuses a Writer grant to them on its own. A grant names a person by
 * their Keycloak `sub`: a member's is the members list's; an outsider's is what the members API's
 * `POST /people` answers for the address — their account, or a new one emailed Keycloak's link to
 * finish it. Each address is its own grant (`PUT /v1/graphs/{id}/grants/{sub}`), so the ones that
 * went through leave the field and the refused stay with the first refusal's problem.
 */
export default function ShareGraphPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  // Its reads are under the boundary: a suspense query above it runs in the server's render, where
  // its relative URL has no origin, and the page answers 500.
  return (
    <Boundary
      fallback={
        <Loading>
          <Spinner className="m-auto" />
        </Loading>
      }
    >
      <Share id={id} />
    </Boundary>
  );
}

function Share({ id }: { id: string }) {
  const workspace = useBranding().name;
  const [people, setPeople] = useState("");
  const [role, setRole] = useState<"writer" | "reader">("reader");
  const inside = settled(useSuspenseQuery(membersQuery));
  const byEmail = new Map(inside.map((m) => [m.email.toLowerCase(), m]));
  const addresses = people
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p.includes("@"));
  const outside = addresses.filter((p) => !byEmail.has(p.toLowerCase()));
  // Whether this caller may share outside: a Writer's, while the Owner allows outside collaborators.
  const allowed = settled($api.useSuspenseQuery("get", "/v1/graphs/{id}/access", { params: { path: { id } } })).can.share_outside;

  const router = useRouter();
  const share = useMutation({
    mutationFn: async () => {
      const done = await Promise.allSettled(
        addresses.map(async (email) => {
          const member = byEmail.get(email.toLowerCase());
          const person = member ?? (await members.person(email));
          await http.PUT("/v1/graphs/{id}/grants/{sub}", {
            params: { path: { id, sub: person.id } },
            // Writer is for members; someone outside reads this graph and nothing else.
            body: { role: member ? role : "reader", name: person.name || email },
          });
        }),
      );
      await invalidate("/v1/graphs/{id}/access", "/v1/grants");
      const refused = done.flatMap((d, i) => (d.status === "rejected" ? [{ email: addresses[i]!, reason: d.reason }] : []));
      if (refused.length === 0) return;
      setPeople(refused.map((r) => r.email).join(", "));
      throw refused[0]!.reason;
    },
    onSuccess: () => router.push(`/graphs/${id}/access`),
  });

  return (
    <MakeScreen
      actions={
        <Button
          disabled={addresses.length === 0 || (!allowed && outside.length > 0)}
          isLoading={share.isPending}
          size="sm"
          type="submit"
        >
          Share
        </Button>
      }
      back={{ href: `/graphs/${id}/access`, label: "Back to access" }}
      description={
        allowed
          ? `Members of ${workspace} can be Writers or Readers. Anyone outside ${workspace} can only read this graph, and nothing else in the workspace.`
          : `Members of ${workspace} can be Writers or Readers. ${workspace} does not let a graph be shared outside it.`
      }
      name="Add people"
      onSubmit={() => addresses.length > 0 && (allowed || outside.length === 0) && share.mutate()}
      title="Share this graph"
    >
      <FieldGroup columns={2}>
        <Field required>
          <FieldLabel>
            People
            <FieldRequiredIndicator />
          </FieldLabel>
          <Input onChange={(e) => setPeople(e.target.value)} placeholder="david@acme.com, laura@partner.org" value={people} />
          <FieldDescription>Emails, inside or outside {workspace}, separated by commas.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel>Access</FieldLabel>
          <NativeSelect onChange={(e) => setRole(e.target.value as "writer" | "reader")} value={role}>
            <NativeSelectOption value="writer">Writer: edit, run and share</NativeSelectOption>
            <NativeSelectOption value="reader">Reader: browse and ask</NativeSelectOption>
          </NativeSelect>
        </Field>
      </FieldGroup>
      {outside.length > 0 && (
        <Alert variant={allowed ? "warning" : "destructive"}>
          <Users />
          <AlertTitle>
            {outside.join(", ")} {outside.length === 1 ? "is" : "are"} outside {workspace}
          </AlertTitle>
          <AlertDescription>
            {allowed
              ? "Added as Readers of this graph only. Writer is for members, and the workspace's roles and defaults do not reach them."
              : `An Owner of ${workspace} has turned off sharing outside it, in Settings › Permissions.`}
          </AlertDescription>
        </Alert>
      )}
      {share.error ? <ProblemView error={share.error} /> : null}
    </MakeScreen>
  );
}
