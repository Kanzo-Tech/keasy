import { Suspense } from "react";
import { SidebarIntent } from "@kanzo-tech/ui";
import { GraphStudioPage } from "./_parts/graph-studio";

export default function NewGraphPage() {
  return (
    <>
      {/* The editor and its dock want the width, as Discover does: the sidebar collapses while they
          are shown, and the person's own preference returns when they leave. Outside the Suspense, as
          Discover's is outside its boundary: inside it, the intent registered only once the studio's
          data had arrived, and the sidebar folded under a page already drawn, moving what was about
          to be clicked (2026-12-29). */}
      <SidebarIntent collapsed />
      <Suspense>
        <GraphStudioPage />
      </Suspense>
    </>
  );
}
