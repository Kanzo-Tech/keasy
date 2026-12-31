"use client";

import { useSyncExternalStore } from "react";
import { LogIn } from "lucide-react";
import { Alert, AlertAction, AlertDescription, AlertTitle, Button } from "@kanzo-tech/ui";

import { SIGN_IN_AGAIN, sessionEnded, subscribeSession } from "@/lib/api/session";

/**
 * The notice a session that ended draws above the page, in place of the reload that lost what was
 * not saved (`session.ts`). Not a dialog: the page stays where it is and can still be read and
 * edited; only what it asks of the server waits.
 *
 * The sign-in opens in a tab of its own, from a script, so that tab may close itself once it lands
 * on `/auth/renewed`. The edge's `start` always runs a new sign-in and keeps the session it ends
 * with, so a token the forwarder refused is replaced too; while Keycloak still holds the person's
 * session the tab asks nothing and closes at once.
 */
export function SessionEnded() {
  const ended = useSyncExternalStore(subscribeSession, sessionEnded, () => false);
  if (!ended) return null;
  return (
    <Alert className="rounded-none border-x-0 border-t-0" variant="warning">
      <LogIn />
      <AlertTitle>Your session has ended</AlertTitle>
      <AlertDescription>Nothing on this page is lost. Sign in again and what it was saving is sent.</AlertDescription>
      <AlertAction>
        <Button onClick={() => window.open(SIGN_IN_AGAIN, "keasy-sign-in")} size="sm">
          Sign in again
        </Button>
      </AlertAction>
    </Alert>
  );
}
