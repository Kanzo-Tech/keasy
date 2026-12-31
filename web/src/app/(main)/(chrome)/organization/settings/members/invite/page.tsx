"use client";

import { useState } from "react";
import { Button, Field, FieldDescription, FieldGroup, FieldLabel, FieldRequiredIndicator, Input, NativeSelect, NativeSelectOption } from "@kanzo-tech/ui";
import { Pending } from "@/components/settings-frame";
import { useBranding } from "@/lib/branding-context";
import { WORKSPACE_SETTINGS } from "@/lib/settings";
import { MakeScreen } from "@/components/make-screen";

/**
 * Inviting people to the workspace, on a screen of its own (#223): their emails and the role they
 * join with. They hold every graph's default access once they accept. The members API sends the
 * invitation; keasy's server is not in it.
 */
export default function InvitePage() {
  const workspace = useBranding().name;
  const [emails, setEmails] = useState("");
  const [role, setRole] = useState("member");
  return (
    <MakeScreen
      actions={
        <>
          <Pending issue="#223" />
          <Button disabled={!emails.trim()} size="sm" type="submit">
            Send invitations
          </Button>
        </>
      }
      back={{ href: `${WORKSPACE_SETTINGS}/members`, label: "Back to members" }}
      description="They join when they accept, with every graph's default access. Owners administer the workspace; Members use it."
      name={`Invite to ${workspace}`}
      onSubmit={() => {}}
      title={`Invite people to ${workspace}`}
    >
      <FieldGroup columns={2}>
        <Field required>
          <FieldLabel>
            Emails
            <FieldRequiredIndicator />
          </FieldLabel>
          <Input onChange={(e) => setEmails(e.target.value)} placeholder="elena@example.com, marta@example.com" value={emails} />
          <FieldDescription>Separated by commas.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel>Role</FieldLabel>
          <NativeSelect onChange={(e) => setRole(e.target.value)} value={role}>
            <NativeSelectOption value="member">Member</NativeSelectOption>
            <NativeSelectOption value="owner">Owner</NativeSelectOption>
          </NativeSelect>
        </Field>
      </FieldGroup>
    </MakeScreen>
  );
}
