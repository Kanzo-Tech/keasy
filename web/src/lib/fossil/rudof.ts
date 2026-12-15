import { queryClient } from "@/lib/api/query-client";

/**
 * rudof's wasm module, instantiated once and only when the rules are read: keasy runs SHACL with
 * it, and nothing else — what a graph means as RDF is graphar's. A failed instantiation is not kept:
 * the next read tries again.
 */
export function rudof() {
  return queryClient.fetchQuery({
    queryKey: ["rudof"],
    queryFn: async () => {
      const rudofWasm = await import("@kanzo-tech/rudof-wasm");
      await rudofWasm.default();
      return rudofWasm;
    },
    staleTime: Infinity,
    gcTime: Infinity,
  });
}
