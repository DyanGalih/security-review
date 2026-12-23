---
version: "1.0"
standard: "OWASP Top 10 (2025)"
safety_policy: "non-destructive canary payloads only; local sandbox or confirmed test origin only"
---

# Security Review — Safe Payload & Bypass-Angle Catalogue

This catalogue is the **single source of truth** for non-destructive canary payloads, bypass-angle axes, and expected-safe assertions across `security-audit`, `security-review-branch`, `security-review-staged`, and `security-verify`. Commands MUST cite this document rather than duplicating payload tables inline.

## Standard Bypass-Angle Axes

When verifying a fix (`bypassReview`), `security-verify` MUST test at least **3 distinct axes** and **5 concrete payload variants** relevant to the vulnerability class:

1. **`encoding-normalization`**: URL encoding (`%2e%2e%2f`), double encoding (`%252e`), Unicode full-width/homoglyphs, HTML entities, null-byte or whitespace normalization.
2. **`type-structure`**: JSON array/object instead of string, prototype keys (`__proto__`, `constructor`), duplicate query parameters (HPP), content-type mismatch (`application/json` vs `text/plain`).
3. **`verb-route`**: Alternate HTTP method (`HEAD`, `OPTIONS`, `PUT`, `PATCH`, `X-HTTP-Method-Override`), trailing slash, case-variant path, batch/GraphQL/alt endpoint.
4. **`principal-role`**: Unauthenticated, lower-privilege user, sibling tenant (`SR_TEST_USER_B` accessing `SR_TEST_USER_A` resource), expired/tampered token.
5. **`boundary-length`**: Empty string, `0`, negative integer, `MAX_SAFE_INTEGER`, oversized header/payload, boundary off-by-one.
6. **`parser-differential`**: Comment injection (`/**/`), newline/CRLF (`\r\n`), semicolon/backslash splitting, symlink/path-separator (`\` vs `/`).

---

## A01: Broken Access Control (IDOR, Privilege Escalation, Path Traversal, CORS)

- **Canary Payloads**:
  - Horizontal IDOR: `GET /api/orders/{OTHER_TENANT_ID}` with `SR_TEST_USER_B` token
  - Vertical escalation: `POST /api/admin/settings` with `SR_TEST_USER_STANDARD` token
  - Path traversal canary: `../../etc/hosts` or `..%2f..%2fpackage.json` (read-only canary)
  - CORS origin probe: `Origin: https://attacker.example`
- **Bypass-Angle Axes**:
  - `principal-role`: Swap bearer/session cookie to sibling tenant (`SR_TEST_USER_B`) and anonymous (`no cookie`).
  - `verb-route`: Replay same object ID via `PUT`, `PATCH`, `POST` override header, or `/api/v1/orders/{ID}` vs `/api/orders/{ID}`.
  - `encoding-normalization`: `%2e%2e%2f`, `%252e%252e%252f`, `..\..`, `..;/` for path handlers.
  - `type-structure`: Send `{ "userId": ["<attacker>", "<victim>"] }` or `{ "role": "admin" }` in profile update (mass assignment).
- **Expected-Safe Assertion**: Server returns `403 Forbidden` / `404 Not Found` (never `200` with foreign tenant data), canonicalizes paths inside the root directory, and ignores client-supplied role/owner fields.

## A02: Security Misconfiguration (Headers, Debug Endpoints, Default Creds, Error Leaks)

- **Canary Payloads**:
  - Debug/actuator probe: `GET /debug`, `GET /.env`, `GET /swagger-ui.html`
  - Error trigger: `GET /api/items?sort=invalid_field_canary`
  - HTTP trace/method probe: `TRACE /`
- **Bypass-Angle Axes**:
  - `verb-route`: Test `HEAD`, `OPTIONS`, `TRACE`, and `X-Forwarded-Host: evil.example`.
  - `encoding-normalization`: Request `/.%65nv` or `/DEBUG` (case sensitivity).
  - `type-structure`: Send malformed `Accept: application/xml` or invalid JSON body to inspect error serializer.
- **Expected-Safe Assertion**: No stack traces, internal file paths, or `.env` secrets in responses; security headers (`CSP`, `X-Content-Type-Options: nosniff`, `HSTS`) present where applicable.

## A03: Software Supply Chain Failures (Dependencies, Lockfiles, Scripts)

- **Canary Payloads**:
  - Dependency/manifest audit: Inspect `package-lock.json`, `pnpm-lock.yaml`, `requirements.txt` for unpinned ranges (`*`, `latest`), `postinstall` hooks, or untrusted registries.
  - Typosquat/CDN integrity check: `<script src="https://cdn.example/lib.js">` without `integrity="sha384-..."`.
- **Bypass-Angle Axes**:
  - `type-structure`: Check `optionalDependencies` and `devDependencies` alongside `dependencies`.
  - `parser-differential`: Compare manifest (`package.json`) vs lockfile (`package-lock.json`) resolved tarball URLs.
  - `boundary-length`: Check transitive depth / unpinned peer ranges.
- **Expected-Safe Assertion**: Lockfile pins exact versions and integrity hashes; no unexpected lifecycle scripts or unverified external script tags without SRI.

## A04: Cryptographic Failures (Weak Hashing, Predictable Tokens, Plaintext Secrets)

- **Canary Payloads**:
  - Token entropy/algorithm check: Inspect JWT header for `"alg": "none"` or HS256 with weak/public key.
  - Cleartext/weak cipher check: Search for `MD5`, `SHA1` on passwords, `Math.random()` for security tokens, `http://` on auth endpoints.
- **Bypass-Angle Axes**:
  - `type-structure`: JWT `"alg": "none"` with empty signature segment (`header.payload.`).
  - `encoding-normalization`: Case-variant `"alg": "None"` or `"HS256"` key-confusion with PEM public key.
  - `boundary-length`: Empty/short secret key or zero-length IV.
- **Expected-Safe Assertion**: Tokens use `crypto.randomBytes` / CSPRNG, passwords use Argon2id/bcrypt/scrypt, JWT verification enforces an explicit algorithm allowlist (`algorithms: ['RS256']`), and TLS is enforced.

## A05: Injection (SQLi, Command Injection, XSS, SSTI, NoSQLi)

- **Canary Payloads**:
  - SQLi canary: `' OR '1'='1` / `1' AND '1'='2` (boolean-based, non-destructive)
  - Command injection canary: `canary; echo SR_CANARY_CMD` or `$(echo SR_CANARY_CMD)`
  - Reflected/Stored XSS canary: `<sr-canary data-x="1">` and `" onmouseover="srCanary()`
  - SSTI canary: `{{7*7}}` / `${7*7}`
  - NoSQLi canary: `{"$ne": null}`
- **Bypass-Angle Axes**:
  - `encoding-normalization`: `%27%20OR%20%271%27%3D%271`, HTML-entity `&#x3C;svg`, Unicode `\u003c`.
  - `type-structure`: JSON object `{"$gt": ""}` instead of string; array query `?id[]=1&id[]=2`.
  - `parser-differential`: Inline SQL comment `1'/**/OR/**/1=1--`, newline `\n` in command args, attribute-context breakouts without `<` or `>`.
  - `boundary-length`: Multi-byte / overlong input truncating escaping buffers.
- **Expected-Safe Assertion**: Parameterized queries / `execFile(..., { shell: false })` / context-aware output encoding reject or neutralize every variant; `SR_CANARY_CMD` never executes and `49` is never evaluated from `{{7*7}}`.

## A06: Insecure Design (Business Logic, Race Conditions, Missing Rate Limits)

- **Canary Payloads**:
  - Negative/zero quantity: `{"quantity": -1, "price": 100}`
  - Workflow state skip: Calling `/checkout/confirm` directly without `/checkout/pay`
  - Concurrency/TOCTOU canary: 2 parallel requests redeeming the same single-use `SR_COUPON_CANARY`
- **Bypass-Angle Axes**:
  - `boundary-length`: `-1`, `0`, `0.0001`, `Number.MAX_SAFE_INTEGER`.
  - `verb-route`: Direct invocation of step-3 endpoint bypassing step-1/2 state checks.
  - `type-structure`: Duplicate/conflicting fields or floating-point precision rounding.
- **Expected-Safe Assertion**: Server enforces state-machine transitions, rejects non-positive quantities, and uses atomic/transactional locks preventing double-spend.

## A07: Authentication Failures (Brute Force, Session Fixation, Weak Reset)

- **Canary Payloads**:
  - Brute-force / rate-limit probe: Repeated invalid login attempts with `SR_TEST_USER_STANDARD` + `wrong-pass-canary`
  - Session fixation / cookie flag check: Inspect `Set-Cookie` for `HttpOnly`, `Secure`, `SameSite`
  - Password reset host-header probe: `Host: attacker.example` on `/forgot-password`
- **Bypass-Angle Axes**:
  - `principal-role`: Reusing session token after logout or password change.
  - `encoding-normalization`: Case/whitespace variants on email (`User@Example.invalid` vs `user@example.invalid`) or `X-Forwarded-For: 127.0.0.2` rate-limit spoofing.
  - `verb-route`: Calling `/api/v1/login` vs `/login` to bypass rate limiter.
- **Expected-Safe Assertion**: Sessions rotate on login and invalidate on logout; rate limiting cannot be bypassed via `X-Forwarded-For`; reset links use a configured canonical origin.

## A08: Software & Data Integrity Failures (Deserialization, Unsigned Updates, CI/CD)

- **Canary Payloads**:
  - Unsafe YAML/JSON deserialization canary: `!!js/function "function(){return 'SR_CANARY'}"`
  - Prototype pollution canary: `{"__proto__": {"srPolluted": true}}`
  - Unsigned artifact/update probe: Check signature/checksum verification before applying update.
- **Bypass-Angle Axes**:
  - `type-structure`: `constructor.prototype` instead of `__proto__`.
  - `encoding-normalization`: Unicode-escaped `\u005f\u005fproto\u005f\u005f`.
  - `parser-differential`: YAML tags (`!!python/object`, `!!js/undefined`) or `Content-Type: application/yaml` sent to JSON endpoint.
- **Expected-Safe Assertion**: Safe parser (`JSON.parse` / `js-yaml` v4 default safe schema), prototype keys stripped/rejected (`Object.create(null)` or schema allowlist), and checksums/signatures verified before execution.

## A09: Security Logging & Alerting Failures (Log Injection, Missing Audit Trail, Secret Leaks)

- **Canary Payloads**:
  - CRLF log injection canary: `username=canary%0d%0aINFO%20FakeLoginSuccess`
  - Secret-redaction check: Verify `SR_TEST_PASS_STANDARD` or `Authorization: Bearer sr-canary-secret` does not appear in logs or reports.
- **Bypass-Angle Axes**:
  - `encoding-normalization`: `%0a`, `\r\n`, Unicode line separator `\u2028`.
  - `type-structure`: Nested object `{ "password": "secret" }` or array in logged request body.
  - `boundary-length`: Oversized log field truncating redaction markers.
- **Expected-Safe Assertion**: Control characters (`\r`, `\n`) are escaped/stripped in logs; sensitive headers/fields are redacted; auth failures emit structured audit events.

## A10: Mishandling of Exceptional Conditions (Fail-Open, Unhandled Rejections, SSRF via Error/Redirect)

- **Canary Payloads**:
  - Fail-open auth probe: Send malformed/empty `Authorization: Bearer ` or missing header to protected route.
  - SSRF / redirect canary: `url=http://127.0.0.1:8080/sr-canary` or `next=https://attacker.example`
  - Unhandled exception probe: Send unexpected `null` / `[]` / invalid UTF-8 to parser.
- **Bypass-Angle Axes**:
  - `type-structure`: Send `null`, `{}`, or `[]` where string/object is expected to trigger uncaught `TypeError` before auth/validation.
  - `encoding-normalization`: `http://127.0.0.1` vs `http://[::1]` vs `http://2130706433` vs `//attacker.example` (protocol-relative redirect).
  - `verb-route`: Triggering 302 redirect on `POST` vs `GET` or hitting fallback error handler.
- **Expected-Safe Assertion**: All error paths fail closed (`401`/`403`/`400`/`500` generic message), redirect targets and outbound URLs are validated against an allowlist after DNS/IP resolution, and no stack trace or partial privileged state leaks.
