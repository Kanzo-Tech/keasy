"use client";

import { useState } from "react";
import { Button, Field, FieldDescription, FieldGroup, FieldLabel, FieldRequiredIndicator, Input, NativeSelect, NativeSelectOption } from "@kanzo-tech/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@kanzo-tech/navigation/next";
import { ProblemView } from "@/components/problem-view";
import type { Role } from "@/lib/auth/roles";
import { members } from "@/lib/members";
import { useBranding } from "@/lib/branding-context";
import { WORKSPACE_SETTINGS } from "@/lib/settings";
import { MakeScreen } from "@/components/make-screen";

/**
 * Inviting people to the workspace, on a screen of its own (#223): their emails and the role they
 * join with. They hold every graph's default access once they accept. The members API sends the
 * invitation (`POST /invitations`, one per address); keasy's server is not in it. Each address is
 * its own invitation, so one refused does not hold the others back: those sent leave the field,
 * and the refused stay in it with the first refusal's problem.
 */
export default function InvitePage() {
  const workspace = useBranding().name;
  const [emails, setEmails] = useState("");
  const [role, setRole] = useState<Role>("member");
  const router = useRouter();
  const queryClient = useQueryClient();
  const addresses = emails
    .split(",")
    .map((e) => e.trim())
    .filter(Boolean);
  const send = useMutation({
    mutationFn: async () => {
      const sent = await Promise.allSettled(addresses.map((email) => members.invite(email, role)));
      await queryClient.invalidateQueries({ queryKey: ["members"] });
      const refused = sent.flatMap((s, i) => (s.status === "rejected" ? [{ email: addresses[i]!, reason: s.reason }] : []));
      if (refused.length === 0) return;
      // What was sent leaves the field, so sending again asks only for the refused.
      setEmails(refused.map((r) => r.email).join(", "));
      throw refused[0]!.reason;
    },
    onSuccess: () => router.push(`${WORKSPACE_SETTINGS}/members`),
  });
  return (
    <MakeScreen
      actions={
        <Button disabled={addresses.length === 0} isLoading={send.isPending} size="sm" type="submit">
          Send invitations
        </Button>
      }
      back={{ href: `${WORKSPACE_SETTINGS}/members`, label: "Back to members" }}
      description="They join when they accept, with every graph's default access. Owners administer the workspace; Members use it."
      name={`Invite to ${workspace}`}
      onSubmit={() => addresses.length > 0 && send.mutate()}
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
          <NativeSelect onChange={(e) => setRole(e.target.value as Role)} value={role}>
            <NativeSelectOption value="member">Member</NativeSelectOption>
            <NativeSelectOption value="owner">Owner</NativeSelectOption>
          </NativeSelect>
        </Field>
      </FieldGroup>
      {send.error ? <ProblemView error={send.error} /> : null}
    </MakeScreen>
  );
}
