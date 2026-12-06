"""Install the Seatback scanner companion for the current macOS user."""
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
LABEL = "com.seatbacksafety.scanner"
SUPPORT = Path.home() / "Library/Application Support/Seatback Scanner"
AGENT = Path.home() / "Library/LaunchAgents" / (LABEL + ".plist")
DOMAIN = f"gui/{os.getuid()}"


def install():
    if sys.platform != "darwin":
        sys.exit("The scanner helper requires macOS.")
    node = shutil.which("node")
    esbuild = HERE.parents[1] / "node_modules/.bin/esbuild"
    if not node or not esbuild.exists():
        sys.exit("Install Node.js and run npm ci in the repository first.")
    with tempfile.TemporaryDirectory() as tmp:
        stage = Path(tmp)
        subprocess.run(["/usr/bin/xcrun", "clang", "-fobjc-arc", "-framework", "Cocoa",
                        "-framework", "Quartz", "-framework", "ImageCaptureCore", "-framework", "ImageIO",
                        "-framework", "Vision", HERE / "ScanCard.m", HERE / "ScanAreaView.m",
                        "-o", stage / "ScanCard"], check=True)
        subprocess.run([esbuild, HERE / "companion.ts", "--bundle", "--platform=node", "--format=esm",
                        f"--outfile={stage / 'companion.mjs'}"], check=True)
        shutil.copy2(HERE.parents[1] / "public/logo.png", stage / "logo.png")
        for name in ["bridge.html", "bridge.js"]:
            shutil.copy2(HERE / name, stage / name)
        SUPPORT.mkdir(parents=True, exist_ok=True)
        AGENT.parent.mkdir(parents=True, exist_ok=True)
        # Compile first so a failed update leaves the installed helper available.
        if subprocess.run(["launchctl", "print", DOMAIN + "/" + LABEL], capture_output=True).returncode == 0:
            subprocess.run(["launchctl", "bootout", DOMAIN + "/" + LABEL], check=True)
        for artifact in stage.iterdir():
            shutil.copy2(artifact, SUPPORT / artifact.name)
        with AGENT.open("wb") as out:
            plistlib.dump({"Label": LABEL, "ProgramArguments": [node, str(SUPPORT / "companion.mjs")],
                           "RunAtLoad": True, "KeepAlive": True, "LimitLoadToSessionType": "Aqua",
                           "StandardErrorPath": str(SUPPORT / "scanner.log")}, out)
        subprocess.run(["launchctl", "bootstrap", DOMAIN, str(AGENT)], check=True)
    print("Seatback Scanner installed. Open a card in the hosted admin and click Scan from device.")


if __name__ == "__main__":
    install()
