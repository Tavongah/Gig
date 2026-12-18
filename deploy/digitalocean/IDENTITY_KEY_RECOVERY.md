# Identity document encryption key recovery

This note does not contain the encryption key, Spaces credentials, or any customer document.

Production identity document collection stays closed until the owner authorizes `BIGIE_DOCUMENT_COLLECTION=authorized` and every safeguard below is present.

## What the key is

- `BIGIE_DOCUMENT_ENCRYPTION_KEY` is a 32-byte AES-256-GCM key, stored as standard base64.
- `BIGIE_DOCUMENT_ENCRYPTION_KEY_VERSION` names the current key. The current local version is `1`.
- The key must stay different from the private Spaces access key and secret.
- The key is never stored beside ciphertext, never committed, and never written into application logs.

## Where the working copies live

- Local operator copy: gitignored `apps/api/.env.identity-encryption.local`.
- Production copy: `/opt/gigflow/.env.production` on the droplet, readable only by the deploy user.
- Keep one offline recovery copy in the owner's password manager or another offline store that is not the application server and not the Spaces bucket.

## Recovery steps

1. Confirm production document collection is still closed.
2. Restore the offline recovery copy into `/opt/gigflow/.env.production` as `BIGIE_DOCUMENT_ENCRYPTION_KEY` and `BIGIE_DOCUMENT_ENCRYPTION_KEY_VERSION`.
3. Recreate only the API container so the process reads the restored key. Do not restore the database.
4. Confirm `/health` and `/ready`.
5. If a key was rotated, keep the previous key in `BIGIE_DOCUMENT_ENCRYPTION_PREVIOUS_KEYS` as `version:base64` until every document encrypted with that version has been rewritten or deleted.

## What not to do

- Do not print, email, or commit the key.
- Do not reuse Spaces credentials as the encryption key.
- Do not create another identity bucket for recovery. The existing private bucket is `duts-identity-private` in `sfo3`.
- Independent backup-bucket copies remain deferred.
- 365 days is an operational retention proposal, not a statute. Legal review must confirm the period before collection is enabled.
