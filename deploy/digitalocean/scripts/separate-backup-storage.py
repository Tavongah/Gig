#!/usr/bin/env python3
"""Keep database-backup Spaces credentials out of the application environment.

The running API process is the source of the application storage settings.
The current env file is the source of the backup settings until they have
been moved into the dedicated backup file. Application code reads SPACES_*
only. The backup file is not loaded into the API container.
"""

from __future__ import annotations

import argparse
import os
import stat
import tempfile
from urllib.parse import urlparse

APP_KEYS = (
    "SPACES_ENDPOINT",
    "SPACES_REGION",
    "SPACES_BUCKET",
    "SPACES_ACCESS_KEY_ID",
    "SPACES_SECRET_ACCESS_KEY",
    "SPACES_CDN_URL",
    "S3_BUCKET",
    "S3_ENDPOINT",
    "AWS_REGION",
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
)

BACKUP_FROM_APP = {
    "BACKUP_SPACES_BUCKET": "SPACES_BUCKET",
    "BACKUP_SPACES_REGION": "SPACES_REGION",
    "BACKUP_SPACES_ENDPOINT": "SPACES_ENDPOINT",
    "BACKUP_SPACES_ACCESS_KEY_ID": "SPACES_ACCESS_KEY_ID",
    "BACKUP_SPACES_SECRET_ACCESS_KEY": "SPACES_SECRET_ACCESS_KEY",
}


def fail(message: str) -> None:
    raise SystemExit(message)


def unquote(value: str) -> str:
    if len(value) >= 2 and value[0] == value[-1] and value[0] in {"'", '"'}:
        return value[1:-1]
    return value


def parse_env(path: str) -> dict[str, str]:
    values: dict[str, str] = {}
    with open(path, encoding="utf-8", errors="replace") as handle:
        for raw in handle:
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            if line.startswith("export "):
                line = line[len("export ") :]
            name, value = line.split("=", 1)
            values[name.strip()] = unquote(value.strip())
    return values


def quote(value: str) -> str:
    return "'" + value.replace("'", "'\"'\"'") + "'"


def write_private(path: str, text: str) -> None:
    directory = os.path.dirname(path) or "."
    os.makedirs(directory, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(dir=directory)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8", newline="\n") as handle:
            handle.write(text)
        os.chmod(temporary, stat.S_IRUSR | stat.S_IWUSR)
        os.replace(temporary, path)
    except Exception:
        try:
            os.unlink(temporary)
        except OSError:
            pass
        raise
    os.chmod(path, stat.S_IRUSR | stat.S_IWUSR)


def host_of(url: str) -> str:
    if not url:
        return "unset"
    parsed = urlparse(url if "://" in url else f"https://{url}")
    return parsed.netloc or parsed.path.split("/")[0] or "unset"


def backup_is_complete(values: dict[str, str]) -> bool:
    return all(values.get(key, "").strip() for key in BACKUP_FROM_APP)


def rewrite_application_env(path: str, container: dict[str, str]) -> None:
    with open(path, encoding="utf-8", errors="replace") as handle:
        lines = handle.read().splitlines()
    seen: set[str] = set()
    rewritten: list[str] = []
    for line in lines:
        stripped = line.strip()
        name = ""
        if stripped and not stripped.startswith("#") and "=" in stripped:
            candidate = stripped[7:] if stripped.startswith("export ") else stripped
            name = candidate.split("=", 1)[0].strip()
        if name in APP_KEYS:
            if name in seen:
                continue
            seen.add(name)
            if name not in container:
                continue
            rewritten.append(f"{name}={quote(container[name])}")
            continue
        rewritten.append(line)
    for name in APP_KEYS:
        if name in container and name not in seen:
            rewritten.append(f"{name}={quote(container[name])}")
    text = "\n".join(rewritten)
    if text and not text.endswith("\n"):
        text += "\n"
    write_private(path, text)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--env-file", required=True)
    parser.add_argument("--container-env", required=True)
    parser.add_argument("--backup-env", required=True)
    args = parser.parse_args()

    application_file = parse_env(args.env_file)
    container = parse_env(args.container_env)
    app_bucket = container.get("SPACES_BUCKET", "").strip()
    app_endpoint = container.get("SPACES_ENDPOINT", "").strip()
    if not app_bucket or not app_endpoint:
        fail("running API has no application Spaces bucket")

    existing = parse_env(args.backup_env) if os.path.isfile(args.backup_env) else {}
    if backup_is_complete(existing):
        backup_bucket = existing["BACKUP_SPACES_BUCKET"].strip()
        backup_endpoint = existing["BACKUP_SPACES_ENDPOINT"].strip()
        if backup_bucket == app_bucket:
            fail("backup bucket matches the running application bucket")
    else:
        file_bucket = application_file.get("SPACES_BUCKET", "").strip()
        file_endpoint = application_file.get("SPACES_ENDPOINT", "").strip()
        file_key = application_file.get("SPACES_ACCESS_KEY_ID", "").strip()
        file_secret = application_file.get("SPACES_SECRET_ACCESS_KEY", "").strip()
        file_region = application_file.get("SPACES_REGION", "").strip()
        if not (file_bucket and file_endpoint and file_key and file_secret and file_region):
            fail("env file has no complete backup Spaces credentials to separate")
        if file_bucket == app_bucket:
            fail("application and backup buckets are the same")
        backup_lines = [
            f"{backup_name}={quote(application_file.get(source, '').strip())}"
            for backup_name, source in BACKUP_FROM_APP.items()
        ]
        write_private(args.backup_env, "\n".join(backup_lines) + "\n")
        backup_bucket = file_bucket
        backup_endpoint = file_endpoint

    rewrite_application_env(args.env_file, container)
    print(f"application_bucket={app_bucket}")
    print(f"backup_bucket={backup_bucket}")
    print(f"application_endpoint_host={host_of(app_endpoint)}")
    print(f"backup_endpoint_host={host_of(backup_endpoint)}")


if __name__ == "__main__":
    main()
