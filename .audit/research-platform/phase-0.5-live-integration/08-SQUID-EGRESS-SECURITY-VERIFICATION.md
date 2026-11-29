# 08. Squid Egress Security Verification

- **Live Execution Status**: `BLOCKED` (`127.0.0.1:3128` unreachable; Squid container not running).
- **Static & Mocked Verification**:
  - Audited `infrastructure/security/crawler-egress-policy/squid.conf`: `Safe_ports` (`80`, `443`), `CONNECT !SSL_ports` denied, loopback/RFC1918/CGNAT/link-local/ULA IPv6/multicast/unspecified/cloud-metadata `dst` ACLs denied BEFORE allow rules. Added host loopback `ports: "127.0.0.1:3128:3128"` in `compose.yml` (`NEW-001`) so host-side `egressFetch` matches `.env` configuration.
  - Audited `lib/engine/fetch/url-security.ts`: `validateOutboundUrl` and `egressFetch` (`PASS_MOCKED` in `tests/security.test.ts` and `tests/security-hardening.test.ts`).
- **Required to Unblock**: Live Squid startup via `npm run infra:up` and synthetic blocked-IP verification.
