"use client";

import { Cloud, HardDrive } from "lucide-react";
import { Badge } from "@kanzo-tech/ui";
import type { AiConnection } from "@/lib/ai";

/**
 * Where a question to a connection goes, as the server found it: *Local* when its host resolves to
 * the server's own network, else that host. Open WebUI has its admin declare it, which can be wrong.
 */
export function Where({ connection }: { connection: Pick<AiConnection, "local" | "to"> }) {
  return connection.local ? (
    <Badge variant="secondary">
      <HardDrive aria-hidden />
      Local
    </Badge>
  ) : (
    <Badge variant="outline">
      <Cloud aria-hidden />
      {connection.to}
    </Badge>
  );
}
