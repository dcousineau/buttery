# API port

The one door between client code and `#/server/**` — plain async functions in, `queryOptions` / `mutationOptions` factories out.

## invariants

- client reaches server only via port: No client module imports `#/server/**` except the two port modules in this folder.
  over: every module in the client tree under services/web/src
  via: has no `#/server/**` import outside the two port modules
  because: a component that reaches past the port loses offline support (persister, refetch-on-reconnect, prefix invalidation), and can drag a server module into the client bundle
  crossing: client -> server
  kinds: none

- transport wraps every server function: Every server function reaches client code through a named wrapper in `transport.ts`, never a bare re-export.
  over: every server function the port exposes
  via: routes every server function through the transport, by name
  because: the wrappers keep the `{ data }` envelope away from call sites, so replacing `transport.ts` with `fetch()` is the whole API-service extraction
  crossing: client -> server
  kinds: none
