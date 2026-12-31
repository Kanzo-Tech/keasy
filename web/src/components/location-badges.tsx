import { Badge } from "@kanzo-tech/ui";
import type { ExternalLocation } from "@/lib/connections";

/** What the caller may do with a location's files, and what the location is: its row's badges. */
export function LocationBadges({ location }: { location: ExternalLocation }) {
  return (
    <span className="flex flex-wrap gap-1">
      {location.managed && <Badge variant="secondary">Managed storage</Badge>}
      {location.read_only && <Badge variant="outline">Read only</Badge>}
      {!location.managed && location.can.write_files && !location.read_only ? (
        <Badge variant="outline">Read and write files</Badge>
      ) : location.can.read_files ? (
        <Badge variant="outline">Read files</Badge>
      ) : null}
    </span>
  );
}
