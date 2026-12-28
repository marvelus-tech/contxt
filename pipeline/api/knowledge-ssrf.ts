/** Block crawler fetches to private, loopback, link-local, and metadata addresses. */

const BLOCKED_HOSTS = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata.google.com",
  "kubernetes",
  "kubernetes.default",
  "kubernetes.default.svc",
]);

export type HostResolver = (hostname: string) => Promise<string[]>;

export function isIpLiteral(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, "");
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return true;
  return host.includes(":");
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".").map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return ((parts[0]! << 24) >>> 0) + (parts[1]! << 16) + (parts[2]! << 8) + parts[3]!;
}

function inCidr(ip: number, base: string, bits: number): boolean {
  const baseInt = ipv4ToInt(base);
  if (baseInt == null) return false;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ip & mask) === (baseInt & mask);
}

export function isPrivateIpv4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  if (n == null) return true;
  return (
    inCidr(n, "0.0.0.0", 8) ||
    inCidr(n, "10.0.0.0", 8) ||
    inCidr(n, "127.0.0.0", 8) ||
    inCidr(n, "169.254.0.0", 16) ||
    inCidr(n, "172.16.0.0", 12) ||
    inCidr(n, "192.168.0.0", 16) ||
    inCidr(n, "192.0.0.0", 24) ||
    inCidr(n, "192.0.2.0", 24) ||
    inCidr(n, "198.51.100.0", 24) ||
    inCidr(n, "203.0.113.0", 24) ||
    inCidr(n, "224.0.0.0", 4) ||
    inCidr(n, "240.0.0.0", 4)
  );
}

export function isPrivateIpv6(ip: string): boolean {
  const host = ip.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "::" || host === "::1") return true;
  if (host.startsWith("fc") || host.startsWith("fd")) return true;
  if (host.startsWith("fe80:")) return true;
  if (host.startsWith("ff")) return true;
  const mapped = host.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped?.[1]) return isPrivateIpv4(mapped[1]);
  return false;
}

export function isPrivateAddress(ip: string): boolean {
  const host = ip.replace(/^\[|\]$/g, "");
  if (host.includes(":")) return isPrivateIpv6(host);
  return isPrivateIpv4(host);
}

export function hostnameLooksInternal(hostname: string): boolean {
  const host = hostname.replace(/\.$/, "").toLowerCase();
  if (!host) return true;
  if (BLOCKED_HOSTS.has(host)) return true;
  if (host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return true;
  }
  if (host.endsWith(".lan") || host.endsWith(".home") || host.endsWith(".corp")) return true;
  if (isIpLiteral(host) && isPrivateAddress(host)) return true;
  return false;
}

export function parsePublicHttpUrl(raw: string): URL | { error: string } {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { error: "Enter a valid http or https address." };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { error: "Only http and https addresses can be imported." };
  }
  if (url.username || url.password) {
    return { error: "Addresses with credentials are not allowed." };
  }
  if (hostnameLooksInternal(url.hostname)) {
    return { error: "That address points at a private or internal network." };
  }
  return url;
}

export async function assertPublicHostname(
  hostname: string,
  resolveHost: HostResolver,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (hostnameLooksInternal(hostname)) {
    return { ok: false, error: "That address points at a private or internal network." };
  }
  if (isIpLiteral(hostname)) {
    return isPrivateAddress(hostname)
      ? { ok: false, error: "That address points at a private or internal network." }
      : { ok: true };
  }
  let addresses: string[] = [];
  try {
    addresses = await resolveHost(hostname);
  } catch {
    return { ok: false, error: "Could not verify the host address." };
  }
  if (!addresses.length) {
    return { ok: false, error: "Could not verify the host address." };
  }
  if (addresses.some((ip) => isPrivateAddress(ip))) {
    return { ok: false, error: "That address resolves to a private or internal network." };
  }
  return { ok: true };
}

/** Resolve A and AAAA records through Cloudflare DNS over HTTPS. */
export async function resolveHostViaDoh(
  hostname: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string[]> {
  const out: string[] = [];
  for (const type of ["A", "AAAA"] as const) {
    const url = new URL("https://cloudflare-dns.com/dns-query");
    url.searchParams.set("name", hostname);
    url.searchParams.set("type", type);
    const response = await fetchImpl(url, {
      headers: { accept: "application/dns-json" },
    }).catch(() => null);
    if (!response) continue;
    if (!response.ok) continue;
    const body = (await response.json()) as { Answer?: { data?: string; type?: number }[] };
    for (const answer of body.Answer ?? []) {
      const data = String(answer.data ?? "").trim();
      if (!data) continue;
      if (type === "A" && answer.type === 1) out.push(data);
      if (type === "AAAA" && answer.type === 28) out.push(data);
    }
  }
  return out;
}
