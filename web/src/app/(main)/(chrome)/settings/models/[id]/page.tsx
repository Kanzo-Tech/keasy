"use client";

import { use } from "react";
import { notFound } from "next/navigation";
import { Spinner } from "@kanzo-tech/ui";
import { Boundary, Loading } from "@/components/boundary";
import { ModelForm } from "@/components/model-form";
import { $api } from "@/lib/api/client";
import { settled } from "@/lib/api/settled";

/** A model of your own, on the screen that adds one. */
export default function EditPersonalModelPage({ params }: { params: Promise<{ id: string }> }) {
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
  const connection = settled($api.useSuspenseQuery("get", "/v1/me/ai/connections")).connections.find((c) => c.id === id);
  if (!connection) notFound();
  return <ModelForm connection={connection} personal />;
}
