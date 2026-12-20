import { Suspense } from "react";
import { ImportPage } from "../_parts/import/import-flow";

/** *Import RDF*: a graph from RDF files, written as GraphAr with no program (`lib/rdf/import.ts`). */
export default function NewGraphImportPage() {
  return (
    <Suspense>
      <ImportPage />
    </Suspense>
  );
}
