"""Build store packages without touching extension/dist."""
from argparse import ArgumentParser
from hashlib import sha256
from json import loads
from pathlib import Path
import re
from struct import unpack
from subprocess import run
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

STORE = Path(__file__).resolve().parent
ROOT = STORE.parents[1]
DOCS = ROOT / "docs/karabast-integration"
ORIGIN = "https://swubase.com"
FILES = (
    "manifest.json", "guide.html", "popup.html", "popup.css", "skyline.svg",
    "main.js", "worker.js", "launch.js", "game.html", "game.js", "game.css", "bridge.js", "picker.js", "popup.js",
    "icon-16.png", "icon-32.png", "icon-48.png", "icon-128.png",
)
SHOTS = ("01-companion", "02-karabast", "03-decks", "04-replay")


def write_archive(path, files):
    with ZipFile(path, "w") as archive:
        for name, data in files.items():
            # Stable timestamps give reviewers reproducible archives.
            archive.writestr(ZipInfo(name), data, compress_type=ZIP_DEFLATED)
    with ZipFile(path) as archive:
        if archive.testzip() or set(archive.namelist()) != files.keys():
            raise ValueError(f"Invalid archive {path.name}")


def build(folder, build_bun, firefox):
    command = [build_bun, "extension/build.ts", ORIGIN, str(folder)]
    if firefox:
        command.append("firefox")
    run(command, cwd=ROOT, check=True)
    files = {name: (folder / name).read_bytes() for name in FILES}
    manifest = loads(files["manifest.json"])
    scripts = manifest["content_scripts"]
    hosts = {"https://karabast.net/*", "https://www.karabast.net/*"}
    if (manifest["manifest_version"] != 3 or manifest["permissions"] != ["storage", "alarms"]
            or manifest["background"] != ({"scripts": ["worker.js"]} if firefox else {"service_worker": "worker.js"})
            or ("browser_specific_settings" in manifest) != firefox
            or manifest["host_permissions"] != [ORIGIN + "/*"]
            or {js for rule in scripts for js in rule["js"]} != {"main.js", "bridge.js", "picker.js", "launch.js"}
            or any(set(rule["matches"]) != ({ORIGIN + "/*"} if rule["js"] == ["launch.js"] else hosts) for rule in scripts)
            or len(manifest["web_accessible_resources"]) != 1
            or set(manifest["web_accessible_resources"][0]["matches"]) != hosts
            or manifest["web_accessible_resources"][0]["resources"] != ["game.html"]
            or manifest.get("optional_permissions") or manifest.get("optional_host_permissions")):
        raise ValueError("Check manifest and update the store disclosures before packaging")
    for name, data in files.items():
        if name.endswith(".png"):
            continue
        if any(s in data for s in (b"127.0.0.1", b"localhost", b".ts.net", b"/home/")):
            raise ValueError(f"Development reference in {name}")
        if name in ("worker.js", "popup.js") and ORIGIN.encode() not in data:
            raise ValueError(f"Wrong origin in {name}")
    return manifest, files


def render(markdown):
    return run(
        ["bun", "-e", "process.stdout.write(Bun.markdown.html(await Bun.stdin.text()))"],
        cwd=ROOT, input=markdown, text=True, capture_output=True, check=True,
    ).stdout


def guide(manifest, upload, icon):
    files = {
        upload.name: upload.read_bytes(),
        "chrome-store.md": (DOCS / "chrome-store.md").read_bytes(),
    }

    def tile(name, title, size):
        data = icon if name == "artwork/icon-128.png" else (STORE / name).read_bytes()
        width, height, depth, color = unpack(">IIBB", data[16:26])
        if (width, height) != size or depth != 8 or color != (6 if data is icon else 2):
            raise ValueError(f"Wrong dimensions or PNG format for {name}")
        files[name] = data
        return f'<a href="{name}"><img alt="" src="{name}">{title}</a>'

    screenshots = "".join(
        tile(f"screenshots/{shot}.png", shot.replace("-", " · ").title(), (1280, 800))
        for shot in SHOTS
    )
    artwork = (
        tile("artwork/icon-128.png", "Store icon", (128, 128))
        + tile("artwork/small-440x280.png", "Small tile", (440, 280))
        + tile("artwork/marquee-1400x560.png", "Marquee", (1400, 560))
    )
    copy = files["chrome-store.md"].decode()
    if manifest["description"] not in copy or manifest["name"] not in copy:
        raise ValueError("Update the store listing to match the manifest")
    for index, value in enumerate(re.findall(r"^~~~text\n(.*?)\n~~~", copy, re.M | re.S), 1):
        files[f"fields/{index:02}.txt"] = value.encode()
    instructions = render(copy[copy.index("**Release candidate."):])
    anchors = {
        "Prepare the listing": "listing", "Privacy practices": "privacy",
        "Reviewer access": "access", "Launch checks": "checks",
    }
    for title, anchor in anchors.items():
        instructions = instructions.replace(f"<h2>{title}", f'<h2 id="{anchor}">{title}')
    instructions = re.sub(r'browser-extension\.md#[a-z0-9-]+', '#operations', instructions)
    development = (DOCS / "browser-extension.md").read_text()
    notes = "\n".join(
        section.split("\n## ", 1)[0] for section in re.split(r"(?=^## )", development, flags=re.M)
        if section.startswith(("## Deck picker", "## Private R2 rollout"))
    )
    files["browser-extension.md"] = notes.encode()
    html = (STORE / "guide.html").read_text()
    for key, value in {
        "version": manifest["version"], "upload": upload.name,
        "screenshots": screenshots, "artwork": artwork,
        "instructions": instructions, "operations": render(notes),
    }.items():
        html = html.replace("{{" + key + "}}", value)
    files["index.html"] = html.encode()
    files["SHA256SUMS"] = "".join(
        f"{sha256(data).hexdigest()}  {name}\n" for name, data in files.items()
    ).encode()
    return files


def firefox_sources():
    # Allowlist build inputs. Never send local profiles, credentials, or test data.
    paths = [
        "package.json", "bun.lock", "tsconfig.json", "frontend/package.json", "frontend/bun.lock",
        "extension/build.ts", "extension/version.ts", "extension/store/package.py",
        "extension/game.html", "extension/game.css", "extension/popup.html",
        "extension/popup.css", "extension/skyline.svg",
        "frontend/scripts/renderCompanionGuide.tsx",
        "frontend/src/components/app/companion/CompanionGuide.tsx",
        "frontend/src/components/app/companion/links.ts",
        "frontend/src/assets/logo_icon.svg", "frontend/src/assets/logo-dark-theme.svg",
        "server/db/lists.ts", "server/db/json/card-list.json", "server/db/json/country-list.ts",
        "server/db/json/currency-list.ts", "server/lib/cards/selectDefaultVariant.ts",
        "lib/swu-resources/types.ts", "shared/lib/deckFolders.ts", "shared/lib/tournamentBracket.ts",
        "types/DeckFolder.ts", "shared/types/cardMetrics.ts",
    ]
    tracked = run(["git", "ls-files", "-z", "extension/src", "shared/karabast"],
                  cwd=ROOT, check=True, capture_output=True, text=True).stdout.split("\0")
    paths.extend(path for path in tracked if path.endswith((".ts", ".css")))
    return {"README.md": (STORE / "firefox-source.md").read_bytes(),
            **{name: (ROOT / name).read_bytes() for name in paths}}


def package():
    parser = ArgumentParser()
    parser.add_argument("--firefox", action="store_true", help="Build a Firefox Add-ons submission")
    parser.add_argument("--download-only", action="store_true", help="Skip the offline store kit or Firefox review sources")
    parser.add_argument("--build-bun", default="bun", help="Bun executable for the extension build, matching the API image")
    args = parser.parse_args()
    output = ROOT / ".swubase" / ("firefox-store" if args.firefox else "chrome-store")
    output.mkdir(exist_ok=True, parents=True)
    with TemporaryDirectory(dir=output) as temp:
        folder = Path(temp)
        manifest, files = build(folder, args.build_bun, args.firefox)
        upload = folder / f"swubase-companion-{manifest['version']}.zip"
        if args.firefox:
            upload = folder / f"{upload.stem}-firefox.zip"
        kit = folder / f"{upload.stem}-store-kit.zip"
        write_archive(upload, files)
        if args.firefox:
            if not args.download_only:
                source = folder / f"{upload.stem}-source.zip"
                write_archive(source, firefox_sources())
                print(f"Firefox review sources: {source.replace(output / source.name)}")
            print(f"Firefox submission: {upload.replace(output / upload.name)}")
            return
        if args.download_only:
            print(f"Companion download: {upload.replace(output / upload.name)}")
            return
        write_archive(kit, guide(manifest, upload, files["icon-128.png"]))
        for archive in (upload, kit):
            archive.replace(output / archive.name)
        print(f"Chrome Web Store upload: {output / upload.name}")
        print(f"Offline guide and assets: {output / kit.name}")


if __name__ == "__main__":
    package()
