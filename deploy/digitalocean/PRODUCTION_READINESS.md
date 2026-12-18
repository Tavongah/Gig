# Production Readiness Checklist

Complete before accepting real customer payments in Connecticut.

## Infrastructure

- [ ] Droplet 4GB+ in NYC3 (or nearest to users)
- [ ] DNS A records for `api` and `admin` subdomains
- [ ] SSL certificates issued and auto-renewal running
- [ ] `deploy.sh` succeeds; `/health` and `/ready` return OK
- [ ] Daily Postgres backups verified (test restore on staging)
- [ ] `RUN_SEED=false` after initial seed

## Application config

- [ ] `.env.production` complete (see `.env.production.example`)
- [ ] `CORS_ORIGINS` includes admin + mobile web origins
- [ ] `API_PUBLIC_URL` matches public API URL
- [ ] Admin loads and login works (`info@duts.tech`)

## Stripe

- [ ] Test mode end-to-end payment flow passes
- [ ] Webhook receives events at `/v1/payments/webhook`
- [ ] Switch to live keys when ready for real money
- [ ] Worker Connect onboarding tested

## Firebase

- [ ] Service account on API
- [ ] Authorized domains include production URLs
- [ ] Google sign-in tested on web
- [ ] FCM configured when push notifications ship

## Spaces

- [ ] Public marketplace bucket created, keys in env
- [ ] Signed upload/download tested (`apps/api/src/lib/spaces.ts`)
- [ ] Mobile/web wired to upload flow (post-MVP)

## Private identity storage

Do not enable `BIGIE_DOCUMENT_UPLOADS_ENABLED` or `BIGIE_PRIVATE_STORAGE_DRIVER=spaces` until this section is signed off. The API refuses to start in production if either is set. The operational retention recorded on each document is 365 days. That period is not a legal determination.

- [ ] Dedicated private bucket, separate from `gigflow-uploads` and marketplace images
- [ ] File listing disabled, no CDN, no public ACL
- [ ] HTTPS endpoint only, encryption at rest confirmed with DigitalOcean
- [ ] Restricted key scoped to the private bucket, stored only in the production env file
- [ ] Separate backup of the private bucket confirmed with a restore test
- [ ] Counsel confirms retention, deletion, and any cross-border transfer basis
- [ ] Owner explicitly approves production document collection

## Migrations since production `5a9e039`

Production migration head is `20261218210000_reviewer_demonstration`. The candidate checkout contains 85 migrations, ending at `20261218350000_bigie_manual_settlement`. Apply these thirteen additive migrations on the production database during the approved deploy. Do not apply them before that approval. Rollback of the application image does not reverse them. See `RELEASE_CANDIDATE.md`.

- [ ] `20261218220000_bigie_trip_privacy_notes`
- [ ] `20261218230000_bigie_offer_route`
- [ ] `20261218240000_bigie_delivery_guidance`
- [ ] `20261218250000_marketplace_bigie_task`
- [ ] `20261218260000_bigie_request_arrangement`
- [ ] `20261218270000_bigie_offer_arrangements`
- [ ] `20261218280000_bigie_manual_reimbursement`
- [ ] `20261218300000_bigie_international_acknowledgement`
- [ ] `20261218310000_bigie_international_checkout`
- [ ] `20261218320000_bigie_identity_verification`
- [ ] `20261218330000_bigie_identity_draft_default`
- [ ] `20261218340000_bigie_local_electronic_payment`
- [ ] `20261218350000_bigie_manual_settlement`

## Mobile

- [ ] `EXPO_PUBLIC_API_URL=https://api.YOURDOMAIN.com/v1`
- [ ] EAS production profile updated
- [ ] TestFlight / internal testing build

## Legal & ops

- [ ] Terms of Service and Privacy Policy linked in app
- [ ] Support contact email configured
- [ ] On-call / incident runbook (see DISASTER_RECOVERY.md)

## Performance smoke test

- [ ] Post gig → match workers → pay → complete → approve
- [ ] Worker online + Socket.IO realtime events
- [ ] Admin dashboard shows active gigs

## Sign-off

| Role | Name | Date |
|------|------|------|
| Engineering | | |
| Security review | | |
| Business | | |
