# Crawler Egress Security Policy

1. **Network Topology**:
   - `research_internal` (`internal: true`): Connects `app`, `searxng`, `crawl4ai`, and `egress-proxy`. Containers on `research_internal` have NO default route to the internet or host LAN.
   - `research_egress`: Connects ONLY `egress-proxy` and `searxng` to external DNS/internet.
2. **Enforced Rules in `egress-proxy` (`squid.conf`)**:
   - Denies all non-80/443 ports and `CONNECT` to non-443 ports.
   - Denies IPv4 loopback (`127.0.0.0/8`), RFC1918 (`10/8`, `172.16/12`, `192.168/16`), CGNAT (`100.64/10`), link-local / AWS/GCP/Azure metadata (`169.254.0.0/16`), multicast (`224.0.0.0/4`), and unspecified (`0.0.0.0/8`).
   - Denies IPv6 loopback (`::1/128`), link-local (`fe80::/10`), ULA (`fc00::/7`), and multicast (`ff00::/8`).
   - Caps response body at `15 MB` and timeouts at `25s`.
3. **Application-Layer SSRF Defense (`lib/engine/fetch/url-security.ts`)**:
   - Parses and normalizes URLs, rejects credentials/non-HTTP(S)/unsafe ports, resolves DNS (`dns.lookup(..., { all: true })`) before dispatch, validates every resolved IPv4/IPv6 (including IPv4-mapped IPv6 `::ffff:...`), and checks redirects.
   - **Fail-closed**: When `RESEARCH_CRAWL_REQUIRE_EGRESS_PROXY=true` and neither an isolated egress proxy nor local container network enforcement is configured, arbitrary external crawling fails closed rather than issuing raw unguarded browser fetches.
