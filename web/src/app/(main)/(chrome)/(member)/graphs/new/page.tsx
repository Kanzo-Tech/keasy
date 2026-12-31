import { Suspense } from "react";
import { GraphStudioPage } from "./_parts/graph-studio";

/** The studio. It wants the width: its route is `immersive` (`route-config.ts`), so the sidebar is collapsed from the server's HTML on. */
export default function NewGraphPage() {
  return (
    <Suspense>
      <GraphStudioPage />
    </Suspense>
  );
}
