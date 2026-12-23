import { queryClient } from "@/lib/api/query-client";

/**
 * shacl-sql's wasm module, instantiated once and only when the rules are read: keasy runs SHACL with
 * it, and nothing else — what a graph means as RDF is graphar's. A failed instantiation is not kept:
 * the next read tries again.
 */
export function shacl() {
  return queryClient.fetchQuery({
    queryKey: ["shacl-sql"],
    queryFn: async () => {
      const shaclSql = await import("@kanzo-tech/shacl-sql");
      await shaclSql.default();
      return shaclSql;
    },
    staleTime: Infinity,
    gcTime: Infinity,
  });
}
