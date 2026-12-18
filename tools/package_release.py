"""Package a fresh Windows build using the same .venv as build.ps1."""
import ast
import platform
import pyexpat
import ssl
import sys
import zlib
from hashlib import file_digest
from importlib.metadata import distribution, distributions
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


def notices(root: Path) -> str:
    """Read licenses from the actual build environment, excluding test tools."""
    if Path(sys.prefix).resolve() != (root / ".venv").resolve():
        raise RuntimeError(r"Run with .\.venv\Scripts\python.exe after build.ps1")
    modules = set()
    for app in ("SwamHQ", "SwamCapture"):
        toc = root / "build" / app / "PYZ-00.toc"
        entries = ast.literal_eval(toc.read_text(encoding="utf-8"))[1]
        modules.update(row[0] for row in entries)
    sections = ["SwamHQ Windows distribution\nThird-party licenses and notices"]

    def include(title, *paths):
        texts = [p.read_text(encoding="utf-8-sig").strip() for p in paths]
        if not texts or not all(texts):
            raise ValueError(f"Missing license for {title}")
        sections.append("\n\n".join([title, *texts]))

    def add_package(pkg):
        files = [
            pkg.locate_file(f) for f in pkg.files or ()
            if f.parts[0].endswith(".dist-info")
            and f.name.upper().startswith(("LICENSE", "COPYING", "NOTICE", "AUTHORS"))
        ]
        include(f"{pkg.name} {pkg.version}", *files)

    include(f"CPython {platform.python_version()} and bundled libraries, including Microsoft runtime code",
            Path(sys.base_prefix) / "LICENSE.txt")
    extra = root / "tools" / "licenses"
    include(ssl.OPENSSL_VERSION + " (Apache License 2.0)", extra / "openssl.txt")
    include(pyexpat.EXPAT_VERSION, extra / "expat.txt")
    include("zlib " + zlib.ZLIB_RUNTIME_VERSION, extra / "zlib.txt")
    add_package(distribution("pyinstaller"))  # Bootloader and runtime hooks
    for module in ("bottle", "cffi", "clr_loader", "packaging", "pycparser",
                   "pythonnet", "setuptools", "typing_extensions", "webview"):
        if module in modules:
            add_package(distribution("pywebview" if module == "webview" else module))
    if "setuptools" in modules:
        vendor = distribution("setuptools").locate_file("setuptools/_vendor")
        for pkg in sorted(distributions(path=[str(vendor)]), key=lambda p: p.name):
            if "setuptools._vendor." + pkg.name.replace("-", "_") in modules:
                add_package(pkg)
    if "proxy_tools" in modules:
        # The module identifies the BSD license but its wheel omits the text.
        include("proxy_tools " + distribution("proxy_tools").version +
                "\nhttps://github.com/jtushman/proxy_tools/blob/master/LICENSE.txt",
                extra / "proxy_tools.txt")
    if "webview" in modules:
        if distribution("pywebview").version != "6.2.1":
            raise RuntimeError("Recheck WebView2 and domJSON notices for the new pywebview version")
        include("MIT-licensed JavaScript bundled with pywebview\n"
                "Native Promise Only 0.8.1 (c) Kyle Simpson\n"
                "Symbol-ES6 0.1.2 Copyright (c) 2017-2018 Rousan Ali\n"
                "domJSON 0.1.2 Copyright (c) 2013 Alex Zaslavsky\n"
                "https://github.com/azaslavsky/domJSON", extra / "domjson.txt")
        include("Microsoft.Web.WebView2 SDK 1.0.3856.49\n"
                "https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3856.49",
                extra / "webview2-LICENSE.txt", extra / "webview2-NOTICE.txt")
    return ("\n\n" + "=" * 72 + "\n\n").join(sections) + "\n"


def package(root: Path) -> tuple[Path, Path]:
    dist = root / "dist"
    programs = [dist / "SwamHQ.exe", dist / "SwamCapture.exe"]
    files = [root / "Launch SwamHQ.cmd", root / "README.md", root / "LICENSE", *programs]
    if (root / "docs/office.png").is_file():
        files.append(root / "docs/office.png")
    files.extend(sorted((root / "docs").glob("*.md")))
    for path in files:
        if not path.is_file() or path.resolve() != path or path.stat().st_size == 0:
            raise ValueError(f"Expected a regular nonempty file: {path.name}")

    terms = notices(root)
    bundle = dist / "SwamHQ-Windows-x64.zip"
    with ZipFile(bundle, "w", compression=ZIP_DEFLATED) as archive:
        archive.writestr("THIRD_PARTY_NOTICES.txt", terms)
        for path in files:
            archive.write(path, path.relative_to(root).as_posix())
    with ZipFile(bundle) as archive:
        damaged = archive.testzip()
        if damaged is not None:
            raise ValueError(f"Damaged archive entry: {damaged}")

    sums = dist / "SHA256SUMS.txt"
    with bundle.open("rb") as stream:
        checksum = file_digest(stream, "sha256").hexdigest()
    sums.write_text(f"{checksum}  {bundle.name}\n", encoding="ascii", newline="\n")
    return bundle, sums


if __name__ == "__main__":
    for artifact in package(Path(__file__).resolve().parents[1]):
        print(artifact.name)
