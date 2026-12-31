"use client";

import { use } from "react";
import { notFound } from "next/navigation";
import { Spinner } from "@kanzo-tech/ui";
import { Boundary, Loading } from "@/components/boundary";
import { useAiSettings } from "@/lib/ai";
import { ModelForm } from "@/components/model-form";

/** A stored model, on the screen that adds one. */
export default function EditModelPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return (
    <Boundary
      fallback={
        <Loading>
          <Spinner className="m-auto" />
        </Loading>
      }
    >
      <Edit id={id} />
    </Boundary>
  );
}

function Edit({ id }: { id: string }) {
  const connection = useAiSettings().connections.find((c) => c.id === id);
  if (!connection) notFound();
  return <ModelForm connection={connection} />;
}
