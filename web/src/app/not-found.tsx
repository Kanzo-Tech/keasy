import { EmptyDescription, EmptyHeader, EmptyIndicator, EmptyRoot, EmptyTitle } from "@kanzo-tech/ui";
import { FileQuestion } from "lucide-react";

export default function NotFound() {
  return (
    <EmptyRoot className="min-h-screen">
      <EmptyHeader>
        <EmptyIndicator variant="icon">
          <FileQuestion />
        </EmptyIndicator>
        <EmptyTitle asChild>
          <h1>Page not found</h1>
        </EmptyTitle>
        <EmptyDescription>The page you&apos;re looking for doesn&apos;t exist or has been moved.</EmptyDescription>
      </EmptyHeader>
    </EmptyRoot>
  );
}
