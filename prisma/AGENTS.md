# Prisma Rules

## Structure
Schema: `schema.prisma`. Migrations: `migrations/`. Seeds: `seed/`.

## Commands
Migration: `npx prisma migrate dev`. Seed: `npx prisma db seed`.

## Money
Persist POS money as cents in DB. `*Cents` fields already cents. Seed data writing POS money must store cents, not whole units.

## Safety
Review generated migrations before merge. Seeds must be safe outside prod; no secrets, no prod-only assumptions.
