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
} from "@kanzo-tech/ui";
import { MakeScreen } from "@/components/make-screen";
import { Pending } from "@/components/settings-frame";
import { useBranding } from "@/lib/branding-context";
import { $api } from "@/lib/api/client";
import { settled } from "@/lib/api/settled";
import { MEMBERS } from "@/lib/pending";

/**
 * Sharing a graph, on a screen of its own (#226, #227): people inside the workspace as Writers or
 * Readers, and — when the workspace allows it — people outside it, who can only read this graph. An
 * address the members API does not know as a member is outside, and the screen says so before
 * anything is shared; the server refuses a Writer grant to them on its own. A grant names a person by
 * their Keycloak `sub`, which only the members API gives for an address: until keasy reads it, Share
 * is drawn and sends nothing (`PUT /v1/graphs/{id}/grants/{sub}` is ready for it).
 */
export default function ShareGraphPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const workspace = useBranding().name;
  const [people, setPeople] = useState("");
  const [role, setRole] = useState<"writer" | "reader">("reader");
  const members = new Set(MEMBERS.filter((m) => m.roles.length > 0).map((m) => m.email));
  const outside = people
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p.includes("@") && !members.has(p));
  // Whether this caller may share outside: a Writer's, while the Owner allows outside collaborators.
  const allowed = settled($api.useSuspenseQuery("get", "/v1/graphs/{id}/access", { params: { path: { id } } })).can.share_outside;

  return (
    <MakeScreen
      actions={
        <>
          <Pending issue="the members API" />
          <Button disabled={!people.trim() || (!allowed && outside.length > 0)} size="sm" type="submit">
            Share
          </Button>
        </>
      }
      back={{ href: `/graphs/${id}/access`, label: "Back to access" }}
      description={
        allowed
          ? `Members of ${workspace} can be Writers or Readers. Anyone outside ${workspace} can only read this graph, and nothing else in the workspace.`
          : `Members of ${workspace} can be Writers or Readers. ${workspace} does not let a graph be shared outside it.`
      }
      name="Add people"
      onSubmit={() => {}}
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
    </MakeScreen>
  );
}
