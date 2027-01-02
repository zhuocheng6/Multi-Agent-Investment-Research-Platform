"""Build, verify, then archive Grove on its target operating system."""
from importlib import metadata
from pathlib import Path
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import tomllib

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
BUILD = ROOT / "build" / "desktop"
OUT = ROOT / "release-files"
VERSION = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"]["version"]


def licenses():
    """Bundle the licenses from installed runtime distributions, including transitive packages."""
    folder = BUILD / "licenses"
    folder.mkdir(parents=True, exist_ok=True)
    shutil.copy2(ROOT / "LICENSE", folder / "Grove.txt")
    pylicense = Path(sys.base_prefix) / "LICENSE.txt"
    if not pylicense.exists():
        pylicense = Path(sys.base_prefix) / "lib" / f"python{sys.version_info.major}.{sys.version_info.minor}" / "LICENSE.txt"
    if pylicense.is_file():
        shutil.copy2(pylicense, folder / "Python.txt")
    for dist in metadata.distributions():
        name = dist.metadata["Name"]
        if name.lower() in {"pip", "pyinstaller", "pyinstaller-hooks-contrib", "grove-planner"}:
            continue
        notices = []
        for entry in dist.files or ():
            if ".dist-info/" in str(entry) and entry.name.upper().startswith(("LICENSE","COPYING","NOTICE","AUTHORS")):
                notices.append(Path(dist.locate_file(entry)).read_text(encoding="utf-8", errors="replace"))
        if not notices:
            notices.append(dist.metadata.get("License") or dist.metadata.get("License-Expression") or "See package homepage")
        (folder / f"{name}.txt").write_text(
            f"{name} {dist.version} · https://pypi.org/project/{name}/\n\n"+"\n\n".join(notices), encoding="utf-8")
    return folder


def build():
    os.environ.setdefault("PYINSTALLER_CONFIG_DIR", str(BUILD / "cache"))
    OUT.mkdir(exist_ok=True)
    system = platform.system()
    arch = platform.machine().lower().replace("amd64","x86_64").replace("aarch64","arm64")
    label = f"Grove-{VERSION}-{system}-{arch}"
    args = [
        sys.executable, "-m", "PyInstaller", "--noconfirm", "--onedir", "--windowed",
        "--name", "Grove", "--paths", str(ROOT), "--workpath", str(BUILD),
        "--distpath", str(DIST), "--specpath", str(BUILD),
        "--add-data", f"{ROOT / 'web'}:web", "--add-data", f"{licenses()}:licenses",
        "--collect-all", "yfinance", "--collect-data", "tzdata",
        "--collect-data", "certifi", "--collect-data", "curl_cffi",
        "--hidden-import", "research.agents", "--exclude-module", "pytest",
        "--exclude-module", "matplotlib", "--exclude-module", "IPython",
        "--exclude-module", "tkinter", str(ROOT / "tools/desktop.py")
    ]
    subprocess.run(args, cwd=ROOT, check=True)
    bundle = DIST / ("Grove.app" if system == "Darwin" else "Grove")
    binary = bundle / {"Windows":"Grove.exe", "Darwin":"Contents/MacOS/Grove"}.get(system, "Grove")
    check = BUILD / "smoke.txt"
    check.unlink(missing_ok=True)
    subprocess.run([str(binary), "--smoke-test", str(check)], cwd=BUILD, timeout=100, check=True)
    print(check.read_text(), flush=True)
    if system == "Windows":
        shutil.make_archive(str(OUT / label), "zip", DIST, bundle.name)
    elif system == "Darwin":
        subprocess.run(["ditto", "-c", "-k", "--keepParent", str(bundle), str(OUT / (label + ".zip"))], check=True)
    else:
        with tarfile.open(OUT / (label + ".tar.gz"), "w:gz") as archive:
            archive.add(bundle, arcname=bundle.name)


if __name__ == "__main__":
    build()
