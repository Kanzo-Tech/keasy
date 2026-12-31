/**
 * Each workspace is its own subdomain, named for its organization: `<current>.<base>` → `<slug>.<base>`,
 * at `path`. Read in the browser, from the address it is on.
 */
export function workspaceUrl(slug: string, current: string, path = "/"): string {
  const { protocol, host } = window.location;
  const [hostname, port] = host.split(":");
  const prefix = current ? `${current}.` : "";
  const base = prefix && hostname.startsWith(prefix) ? hostname.slice(prefix.length) : hostname;
  return `${protocol}//${slug}.${base}${port ? `:${port}` : ""}${path}`;
}
