"""Submit the verified Companion ZIP to the existing Chrome Web Store item."""
import json
import os
import re
import time
from http.client import HTTPSConnection
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

ITEM = "illaakngjonkbkgaomjmflcpefckfclh"
PUBLISHED = {"PUBLISHED", "PUBLISHED_TO_TESTERS"}


def version_key(version):
    if not re.fullmatch(r"(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){0,3}", version):
        raise ValueError(f"Invalid Chrome version {version!r}")
    parts = [int(n) for n in version.split(".")]
    if not any(parts) or max(parts) > 65535:
        raise ValueError(f"Invalid Chrome version {version!r}")
    return parts + [0] * (4 - len(parts))


def error_codes(response):
    # These logs are public. Keep free-form messages and publisher data private.
    try:
        error = json.loads(response.read(16384))["error"]
        codes = [error.get("status", "")]
        for detail in error.get("details", []):
            codes.append(detail.get("reason", ""))
            codes.extend(w.get("reason", "") for w in detail.get("warnings", []))
        return " ".join(code for code in codes if re.fullmatch(r"[A-Z0-9_]{1,80}", code))
    except (ValueError, KeyError, TypeError, AttributeError):
        return ""


def request(action, body=None):
    publisher = os.environ.get("CWS_PUBLISHER_ID", "")
    if not re.fullmatch(r"[a-zA-Z0-9_-]+", publisher):
        raise ValueError("Set CWS_PUBLISHER_ID in the chrome-web-store environment")
    prefix = "/upload" if action == "upload" else ""
    path = f"{prefix}/v2/publishers/{publisher}/items/{ITEM}:{action}"
    headers = {"Authorization": "Bearer " + os.environ["CWS_ACCESS_TOKEN"]}
    if body is not None:
        headers["Content-Type"] = "application/zip" if action == "upload" else "application/json"

    connection = HTTPSConnection("chromewebstore.googleapis.com", timeout=30)
    try:
        # Never retry writes or send the bearer token through a redirect.
        connection.request("GET" if body is None else "POST", path, body, headers)
        response = connection.getresponse()
        if response.status != 200:
            reason = error_codes(response)
            raise RuntimeError(
                f"{action} returned HTTP {response.status} {reason}. Check the Developer Dashboard before retrying."
            )
        result = json.load(response)
    finally:
        connection.close()
    if result.get("itemId") != ITEM:
        raise RuntimeError(f"{action} did not confirm the Companion item ID")
    return result


def check_status(status, version):
    if status.get("warned") or status.get("takenDown"):
        raise RuntimeError("Resolve the store policy issue in the Developer Dashboard")
    if status.get("lastAsyncUploadState") == "IN_PROGRESS":
        raise RuntimeError("Another upload is in progress")
    submitted = status.get("submittedItemRevisionStatus")
    if submitted and submitted.get("state") not in {"REJECTED", "CANCELLED"}:
        raise RuntimeError("A submission already exists. Check the Developer Dashboard.")

    published = status.get("publishedItemRevisionStatus", {})
    channels = published.get("distributionChannels")
    if published.get("state") not in PUBLISHED or not channels:
        raise RuntimeError("Cannot confirm the published version")
    latest = max((channel["crxVersion"] for channel in channels), key=version_key)
    print(f"Published version {latest}, candidate {version}")
    if version_key(version) <= version_key(latest):
        raise ValueError("Increase the version in extension/version.ts before releasing")


def release(package, submit):
    with ZipFile(BytesIO(package)) as archive:
        version = json.loads(archive.read("manifest.json"))["version"]
    check_status(request("fetchStatus"), version)
    if not submit:
        return f"Companion {version} passed the read-only check. No upload or submission."

    upload = request("upload", package)
    state = upload.get("uploadState")
    if state == "IN_PROGRESS":
        for _ in range(30):
            time.sleep(5)
            status = request("fetchStatus")
            state = status.get("lastAsyncUploadState")
            if state == "SUCCEEDED":
                check_status(status, version)
            if state != "IN_PROGRESS":
                break
    elif upload.get("crxVersion") != version and state == "SUCCEEDED":
        raise RuntimeError("Unexpected uploaded version. Check the Developer Dashboard.")
    if state != "SUCCEEDED":
        raise RuntimeError(f"Upload state {state}. Check the Developer Dashboard before retrying.")

    body = json.dumps({"publishType": "DEFAULT_PUBLISH", "blockOnWarnings": True}).encode()
    state = request("publish", body).get("state")
    if state not in PUBLISHED | {"PENDING_REVIEW"}:
        raise RuntimeError(f"Unexpected submission state {state}. Check the Developer Dashboard.")
    return f"Companion {version} submitted. Chrome Web Store status is {state}."


if __name__ == "__main__":
    result = release(Path("companion.zip").read_bytes(), os.environ.get("SUBMIT") == "true")
    print(result)
    if "GITHUB_STEP_SUMMARY" in os.environ:
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a") as summary:
            print(result, file=summary)
