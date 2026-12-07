# Buttery

A recipe and meal-planning app on atproto: a TanStack Start web service, a BullMQ pipeline, and shared packages.

## trust levels

- client: browser bundle code under `services/web/src`, everything except the API port
- server: `#/server/**` modules, which pull in `pg` and must never ship to the browser
