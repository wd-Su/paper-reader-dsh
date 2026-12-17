"""Test exactly the local Windows release ZIP in an isolated desktop profile."""
from hashlib import file_digest
import json
from pathlib import Path
import runpy
import tempfile
from zipfile import ZipFile


plugin = Path(__file__).resolve().parents[1]
version = json.loads((plugin / "package.json").read_text("utf-8"))["version"]
folder = plugin.parents[1] / "output" / ("v" + version)
archive = folder / f"paper-reader-dsh-{version}-win32-x64.zip"
desktop = runpy.run_path(str(plugin / "test" / "native-startup.py"))
reader = runpy.run_path(str(plugin / "test" / "native-reader-layout.py"))
links = runpy.run_path(str(plugin / "test" / "native-note-links.py"))
lessons = runpy.run_path(str(plugin / "test" / "native-lesson-agent.py"))


if __name__ == "__main__":
    for line in (folder / "SHA256SUMS.txt").read_text("ascii").splitlines():
        expected, name = line.split("  ")
        assert Path(name).name == name
        with (folder / name).open("rb") as stream:
            assert file_digest(stream, "sha256").hexdigest() == expected
    with tempfile.TemporaryDirectory(prefix="reader-release-") as tmp:
        path = Path(tmp)
        with ZipFile(archive) as zipped:
            zipped.extractall(path)
        package = path / "paper-reader-dsh"
        assert (package / "node_modules" / "pdfjs-dist").is_dir()
        assert not (package / "node_modules" / "esbuild").exists()
        for name in ("dsh", "src", "dist", "ui"):
            for asset in (plugin / name).rglob("*"):
                if asset.is_file():
                    assert (package / asset.relative_to(plugin)).read_bytes() == asset.read_bytes(), asset
        desktop["run"](path / "qa", reader["exercise"], extra_bundles={"paper-reader-dsh": package})
        desktop["run"](path / "notes", links["exercise"], extra_bundles={"paper-reader-dsh": package})
        lessons["run_with_agent"](lessons["exercise"], bundle=package)
    print("Release checksums, packaged source, native desktop and PDF verified.", archive.name)
