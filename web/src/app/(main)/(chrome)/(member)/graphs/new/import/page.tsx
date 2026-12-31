import { Spinner } from "@kanzo-tech/ui";
import { Boundary, Loading } from "@/components/boundary";
import { ImportPage } from "../_parts/import/import-flow";

/** *Import RDF*: a graph from RDF files, written as GraphAr with no program (`lib/rdf/import.ts`). */
export default function NewGraphImportPage() {
  return (
    <Boundary
      fallback={
        <Loading>
          <Spinner className="m-auto" />
        </Loading>
      }
    >
      <ImportPage />
    </Boundary>
  );
}
