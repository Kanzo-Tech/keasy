"use client";

import { useEffect } from "react";
import { Card, CardHeader } from "@kanzo-tech/ui";

import { SESSION_CHANNEL } from "@/lib/api/session";

/**
 * Tells every page of this origin that the session is back, and closes the tab, which the page that
 * asked for it opened from a script. A browser that keeps it open shows why it can go.
 */
export function Renewed() {
  useEffect(() => {
    const channel = new BroadcastChannel(SESSION_CHANNEL);
    channel.postMessage("renewed");
    channel.close();
    window.close();
  }, []);
  return (
    <Card className="w-full max-w-sm">
      <CardHeader description="You can close this tab and go back to where you were." title="You are signed in again" />
    </Card>
  );
}
