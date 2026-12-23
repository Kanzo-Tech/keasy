import { EmptyDescription, EmptyHeader, EmptyIndicator, EmptyRoot, EmptyTitle } from "@kanzo-tech/ui";
import { ShieldOff } from "lucide-react";

export default function Forbidden() {
  return (
    <EmptyRoot className="min-h-screen">
      <EmptyHeader>
        <EmptyIndicator variant="icon">
          <ShieldOff />
        </EmptyIndicator>
        <EmptyTitle asChild>
          <h1>Access denied</h1>
        </EmptyTitle>
        <EmptyDescription>You have no role in this workspace. Ask an admin of your organization.</EmptyDescription>
      </EmptyHeader>
    </EmptyRoot>
  );
}
