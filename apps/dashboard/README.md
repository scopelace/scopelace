# apps/dashboard

The Command Center: React, Vite, Tailwind, TanStack Query.

- Production: `pnpm build` at the repo root, then `pnpm api:start`; the API
  serves the dashboard at http://127.0.0.1:8765 with a strict CSP.
- Development: `pnpm api:start` and `pnpm dashboard:dev`, open
  http://127.0.0.1:5173 (Vite forwards `/api` to the API).

Captured traffic is untrusted. It is only ever rendered as text
(`RedactedText`), never as HTML; masked values appear as chips whose
fingerprint links the same secret across requests.
