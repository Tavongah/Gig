# Manual addresses and customs assistance release

## Scope

- Zimbabwean delivery requests and marketplace checkout accept a written address without coordinates.
- When a marketplace distance cannot be measured, DUTS operations set the delivery fee in **Manual Deliveries**. The customer confirms it before paying. Addresses with coordinates keep automatic pricing.
- Customs funds and reimbursement requests are reviewed in **Customs Requests**. All customs payments stay manual.
- Paid international checkout stays off: `BIGIE_INTERNATIONAL_CHECKOUT=disabled` and `BIGIE_INTERNATIONAL_CHECKOUT_LIVE=disarmed`.

## Migrations

1. `20261231010000_bigie_customs_assistance` adds five nullable `BigieTask` columns and four new tables.
2. `20261231020000_customs_retention_manual_delivery` makes marketplace coordinates nullable, adds manual delivery, clearance and retention columns, and installs two triggers.

Neither migration drops a column or table or rewrites existing rows. The second sets `lock_timeout` to 10 seconds. The previous API keeps working on the migrated schema until a marketplace row without coordinates exists.

The triggers stay in the database after an application rollback:

- `bigie_customs_request_guard` refuses to remove a hold without a clearance confirmation.
- `bigie_task_customs_hold_guard` refuses to complete a held delivery.

## Retention

An hourly sweep in the API applies these periods.

| Record | Kept for |
| --- | --- |
| Closed case with a payment or an official receipt | 6 years after closure or payment |
| Other closed cases | 12 months after closure |
| Optional package attachments | 90 days after the delivery ends |

Deleting an account or a delivery detaches the case. An open case stays usable until it is closed. Then free text, messages, package contents, non-financial documents and the erased person's account link are removed. Amounts, dates, references, receipts, verified assessments, payment proof and the action history remain until expiry. Receipts can still show a name printed on them. Database backups age out on their own schedule.

## Before deploying

1. Confirm `BIGIE_INTERNATIONAL_CHECKOUT=disabled` and `BIGIE_INTERNATIONAL_CHECKOUT_LIVE=disarmed`.
2. Confirm `BIGIE_DOCUMENT_ENCRYPTION_KEY` and its version are set and an offline copy exists (`IDENTITY_KEY_RECOVERY.md`). Customs receipts depend on this key for six years, so keep old keys in `BIGIE_DOCUMENT_ENCRYPTION_PREVIOUS_KEYS` after rotation.
3. Confirm `gigflow-clamav-1` is healthy. Uploads fail closed without it.
4. Confirm `OUTBOX_WORKER_ENABLED=true`.
5. Take a backup with `GIGFLOW_BACKUP_REQUIRE_DEDICATED=yes GIGFLOW_BACKUP_REQUIRE_OFFSITE=yes bash deploy/digitalocean/scripts/backup-postgres.sh`.
6. Record `/home/deploy/.gigflow/RELEASE_SHA` and tag the running API and nginx images.

## Deploy

Push the approved commit to `main`. The `Deploy Production (DigitalOcean)` workflow builds, stops traffic, takes and verifies an offsite backup, migrates, checks both triggers, starts the API, and then starts nginx with the admin dashboard and website. A failed gate restores the previous API image.

## After deploying

- `RELEASE_SHA` matches the commit and 94 migrations are applied.
- `/health` and `/ready` pass.
- Anonymous `POST /v1/commerce/cart/manual-delivery`, `GET /v1/admin/bigie/customs` and `GET /v1/admin/manual-deliveries` return 401.
- `POST /v1/location/flexible` accepts a typed address.
- Paid international checkout is still disabled.

## Rollback

Prefer a forward fix. To stop new customs uploads, set `BIGIE_CUSTOMS_UPLOADS=off` and recreate the API container.

```bash
cd /opt/gigflow
bash deploy/digitalocean/scripts/rollback-customs-release.sh <previous-sha>                       # check only
CONFIRM_ROLLBACK=YES bash deploy/digitalocean/scripts/rollback-customs-release.sh <previous-sha>
```

The script refuses a release without customs support while a hold is active, a customs case is open, a marketplace row without coordinates exists, or paid international checkout is on. It never restores the database or drops the triggers.

If the website must also go back, retag the preserved nginx image and run `docker compose -p gigflow --env-file /opt/gigflow/.env.production -f deploy/digitalocean/docker-compose.prod.yml up -d --no-build --no-deps nginx`.

`restore-postgres.sh` refuses to overwrite existing customs records unless `ACK_CUSTOMS_RESTORE=YES` is set with owner approval.

## Device testing

The local test API runs only against the local database and disables outbound providers.

```bash
cd apps/api
npx tsx scripts/local-customs-device-test.ts
adb reverse tcp:4016 tcp:4016
```

Sample accounts and a sample PDF are written to `duts-customs-rc` in the temp folder. Geocoding is offline there, so every typed address takes the manual path.
