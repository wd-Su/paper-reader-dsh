"""Build and verify local GitHub Release assets. No remote or publishing steps."""
from hashlib import file_digest
import json
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parents[1]
READER = ROOT / "plugins" / "paper-reader-dsh"
NPM = shutil.which("npm.cmd" if os.name == "nt" else "npm")
NODE = shutil.which("node")


def run(*args, cwd=ROOT, capture=False):
    return subprocess.run(args, cwd=cwd, text=True, encoding="utf-8", check=True,
                          stdout=subprocess.PIPE if capture else None).stdout


def pack(staging):
    run(NPM, "run", "build", cwd=READER)
    result = run(NPM, "pack", "--json", "--ignore-scripts", "--pack-destination",
                 str(staging), cwd=READER, capture=True)
    artifact, = json.loads(result)
    archive = staging / artifact["filename"]
    names = {f["path"] for f in artifact["files"]}
    required = {"package.json", "cordis.patch.yml", "dist/client.js", "dsh/host.mjs",
                "src/wordbook/service.mjs", "src/fonts/OFL.txt", "ui/index.html",
                "ui/workspace.js", "ui/library.js", "ui/selection.js", "ui/sidebar.js",
                "src/shelf-folders.mjs", "ui/folders.js", "ui/folder-dialogs.js", "ui/folders.css", "ui/folder-dialogs.css",
                "src/storage.mjs", "src/storage-paths.mjs", "src/storage-worker.mjs", "src/storage-markdown.mjs",
                "ui/storage.css", "ui/storage.js", "dsh/lesson-model.mjs", "ui/lesson-dialogs.js",
                "ui/lessons.js", "ui/lessons.css", "src/lessons/service.mjs", "src/lessons/files.mjs",
                "src/lessons/html.mjs", "src/lessons/settings.mjs", "src/lessons/render.mjs",
                "src/lessons/render-model.html", "dsh/lesson-agent.mjs", "dsh/lesson-consent.mjs"}
    if required - names:
        raise RuntimeError(f"Missing plugin files: {required - names}")
    for name in names:
        if (set(name.split("/")) & {"node_modules", "entries", ".dsh", ".env", "wordbook.json",
                                   "reader-location.json", "exports", "backups", "lessons.json",
                                   "lessons-api.key", "explanations", "metadata.json"}
                or name.startswith("src/lessons/templates/")
                or name.endswith((".htm", ".html")) and name not in {"ui/index.html", "src/lessons/render-model.html"}
                or name.endswith((".sqlite3", ".sqlite3-wal", ".sqlite3-shm", ".db", ".log", ".jsonl",
                                  ".reader.json", ".reader.backup", ".pdf", ".tmp"))):
            raise RuntimeError(f"Unexpected data in archive: {name}")
    return archive


def windows_zip(staging, archive):
    with tarfile.open(archive, "r:gz") as bundle:
        bundle.extractall(staging, filter="data")
    plugin = staging / "package"
    shutil.copyfile(READER / "package-lock.json", plugin / "package-lock.json")
    run(NPM, "ci", "--omit=dev", "--prefer-offline", "--ignore-scripts",
        "--no-audit", "--no-fund", cwd=plugin)
    run(NODE, "--input-type=module", "-e",
        "await import('./dsh/host.mjs');"
        "const {createCanvas}=await import('@napi-rs/canvas');createCanvas(1,1);"
        "await import('pdfjs-dist/legacy/build/pdf.mjs');", cwd=plugin)
    filename = staging / (archive.stem + "-win32-x64.zip")
    with ZipFile(filename, mode="w", compression=ZIP_DEFLATED, compresslevel=6) as output:
        for source in sorted(plugin.rglob("*")):
            if source.is_file():
                output.write(source, Path("paper-reader-dsh") / source.relative_to(plugin))
    with ZipFile(filename) as output:
        if output.testzip() is not None:
            raise RuntimeError("Corrupt ZIP archive")
    return filename


def main():
    if not NPM or not NODE:
        raise RuntimeError("Node.js and npm are required")
    version = json.loads((READER / "package.json").read_text("utf-8"))["version"]
    destination = ROOT / "output" / ("v" + version)
    platform = run(NODE, "-p", "process.platform+'-'+process.arch", capture=True).strip()
    with tempfile.TemporaryDirectory(prefix="paper-release-") as folder:
        staging = Path(folder)
        files = [pack(staging)]
        if platform == "win32-x64":
            files.append(windows_zip(staging, files[0]))
        checks = staging / "SHA256SUMS.txt"
        with checks.open("w", encoding="ascii", newline=chr(10)) as manifest:
            for file in files:
                with file.open("rb") as stream:
                    digest = file_digest(stream, "sha256").hexdigest()
                print(digest, file.name, sep="  ", file=manifest)
        destination.mkdir(parents=True, exist_ok=True)
        for file in [*files, checks]:
            shutil.copyfile(file, destination / file.name)
            print(destination / file.name)


if __name__ == "__main__":
    main()
