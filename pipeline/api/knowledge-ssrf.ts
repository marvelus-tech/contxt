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
    inCidr(n, "100.64.0.0", 10) ||
    inCidr(n, "127.0.0.0", 8) ||
    inCidr(n, "169.254.0.0", 16) ||
    inCidr(n, "172.16.0.0", 12) ||
    inCidr(n, "192.0.0.0", 24) ||
    inCidr(n, "192.0.2.0", 24) ||
    inCidr(n, "192.88.99.0", 24) ||
    inCidr(n, "192.168.0.0", 16) ||
    inCidr(n, "198.18.0.0", 15) ||
    inCidr(n, "198.51.100.0", 24) ||
    inCidr(n, "203.0.113.0", 24) ||
    inCidr(n, "224.0.0.0", 4) ||
    inCidr(n, "240.0.0.0", 4) ||
    n === 0xffffffff
  );
}

function expandIpv6(ip: string): number[] | null {
  let host = ip.replace(/^\[|\]$/g, "").toLowerCase();
  const zone = host.indexOf("%");
  if (zone >= 0) host = host.slice(0, zone);
  if (!host.includes(":")) return null;

  const dotted = host.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (dotted) {
    const v4 = ipv4ToInt(dotted[2]!);
    if (v4 == null) return null;
    host = `${dotted[1]}${((v4 >>> 16) & 0xffff).toString(16)}:${(v4 & 0xffff).toString(16)}`;
  }

  const halves = host.split("::");
  if (halves.length > 2) return null;
  const parse = (part: string): number[] | null => {
    if (!part) return [];
    const out: number[] = [];
    for (const piece of part.split(":")) {
      if (!/^[0-9a-f]{1,4}$/.test(piece)) return null;
      out.push(Number.parseInt(piece, 16));
    }
    return out;
  };
  const left = parse(halves[0] ?? "");
  const right = halves.length === 2 ? parse(halves[1] ?? "") : [];
  if (!left || !right) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const missing = 8 - left.length - right.length;
  if (missing < 0) return null;
  return [...left, ...Array(missing).fill(0), ...right];
}

function ipv4FromHextets(hi: number, lo: number): string {
  return `${(hi >>> 8) & 255}.${hi & 255}.${(lo >>> 8) & 255}.${lo & 255}`;
}

export function isPrivateIpv6(ip: string): boolean {
  const parts = expandIpv6(ip);
  if (!parts) return true;
  const [a, b, c, d, e, f, g, h] = parts;
  if (parts.every((n) => n === 0)) return true;
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0 && g === 0 && h === 1) return true;
  if ((a! & 0xfe00) === 0xfc00) return true;
  if ((a! & 0xffc0) === 0xfe80) return true;
  if ((a! & 0xff00) === 0xff00) return true;
  if (a === 0x2001 && b === 0x0db8) return true;
  if (a === 0x0100 && b === 0 && c === 0 && d === 0) return true;

  const mapped =
    a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && (f === 0xffff || f === 0);
  if (mapped) return isPrivateIpv4(ipv4FromHextets(g!, h!));

  // NAT64 well-known prefix 64:ff9b::/96
  if (a === 0x0064 && b === 0xff9b && c === 0 && d === 0 && e === 0 && f === 0) {
    return isPrivateIpv4(ipv4FromHextets(g!, h!));
  }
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
