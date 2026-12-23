#!/usr/bin/env python3
"""Create or verify Layaider's permanent Android release key on a private computer."""
import argparse
import base64
import csv
import hashlib
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys

ALIAS = "layaider"
P12 = "layaider.p12"
PASSWORD = "LAYAIDER_KEYSTORE_PASSWORD.txt"
ENCODED = "LAYAIDER_KEYSTORE_BASE64.txt"
FINGERPRINT = "LAYAIDER_SIGNER_SHA256.txt"


def find_keytool():
    name = "keytool.exe" if os.name == "nt" else "keytool"
    if os.environ.get("JAVA_HOME"):
        binary = Path(os.environ["JAVA_HOME"]) / "bin" / name
        if binary.is_file():
            return str(binary.resolve())
    found = shutil.which(name)
    if not found:
        raise ValueError("Install a JDK and set JAVA_HOME or put keytool on PATH.")
    return found


def invoke(tool, key, password, operation, *options):
    # Pass the password through the child environment. Never echo it or put it
    # in the command line, even when keytool fails.
    result = subprocess.run(
        [tool, "-J-Duser.language=en", "-J-Duser.country=US", operation,
         "-storetype", "PKCS12", "-keystore", str(key), "-alias", ALIAS,
         "-storepass:env", "LAYAIDER_LOCAL_PASS", *options],
        env={**os.environ, "LAYAIDER_LOCAL_PASS": password},
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        timeout=120, cwd=str(key.parent))
    if result.returncode:
        raise ValueError("keytool could not complete " + operation +
                         ". Check the JDK, key file and matching password.")
    return result.stdout


def certificate_id(tool, path, password):
    listing = invoke(tool, path, password, "-list", "-v")
    if b"PrivateKeyEntry" not in listing:
        raise ValueError("This keystore lacks the Layaider private key.")
    der = invoke(tool, path, password, "-exportcert")
    if not der:
        raise ValueError("Could not export the public certificate.")
    return hashlib.sha256(der).hexdigest()


def create_directory(folder):
    if folder.exists():
        raise ValueError("The signing folder already exists. Use --verify to check it.")
    folder.mkdir(mode=0o700)
    if os.name == "nt":
        # Older Windows Python versions ignore mkdir's privacy mode. Limit the
        # new, still empty folder to this account before generating anything.
        system = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32"
        identity = subprocess.check_output(
            [str(system / "whoami.exe"), "/user", "/fo", "csv", "/nh"])
        sid = next(csv.reader(identity.decode("ascii", errors="replace").splitlines()), [""])[-1]
        if not re.fullmatch(r"S-1-\d+(?:-\d+)+", sid):
            raise ValueError("Could not identify the local Windows account.")
        subprocess.run([str(system / "icacls.exe"), str(folder), "/inheritance:r",
                        "/grant:r", "*" + sid + ":(OI)(CI)F"],
                       check=True, stdout=subprocess.DEVNULL)


def create(tool, folder):
    create_directory(folder)
    password = secrets.token_hex(32)
    key = folder / P12
    # Keep a local recovery password even if a later write is interrupted.
    with (folder / PASSWORD).open("x", encoding="ascii") as handle:
        handle.write(password)
    invoke(tool, key, password, "-genkeypair", "-keypass:env", "LAYAIDER_LOCAL_PASS",
           "-keyalg", "RSA", "-keysize", "3072", "-validity", "12000",
           "-dname", "CN=Layaider Android")
    with (folder / ENCODED).open("xb") as handle:
        handle.write(base64.b64encode(key.read_bytes()))
    with (folder / FINGERPRINT).open("x", encoding="ascii") as handle:
        handle.write(certificate_id(tool, key, password))


def verify(tool, folder):
    for filename in (P12, PASSWORD, ENCODED, FINGERPRINT):
        path = folder / filename
        if not path.is_file() or path.is_symlink():
            raise ValueError("Missing or linked signing file " + filename)
    password = (folder / PASSWORD).read_text(encoding="ascii")
    if not re.fullmatch(r"[0-9a-f]{64}", password):
        raise ValueError("The password file is incomplete or has extra characters.")
    key = folder / P12
    if (folder / ENCODED).read_bytes() != base64.b64encode(key.read_bytes()):
        raise ValueError("The Base64 secret file does not match the keystore.")
    fingerprint = certificate_id(tool, key, password)
    if fingerprint != (folder / FINGERPRINT).read_text(encoding="ascii"):
        raise ValueError("The public fingerprint does not match the signing certificate.")
    return fingerprint


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true", help="Check existing files without changing them")
    parser.add_argument("--directory", type=Path, default=Path.home() / "Layaider-signing",
                        help="Private signing folder outside your repository")
    args = parser.parse_args()
    folder = args.directory.expanduser().resolve()
    project = Path(__file__).resolve().parents[2]
    if any(p == project or (p / ".git").exists() for p in (folder, *folder.parents)):
        raise ValueError("Keep signing files outside all Git checkouts and the Layaider project.")
    tool = find_keytool()
    if not args.verify:
        create(tool, folder)
    fingerprint = verify(tool, folder)
    print("Signing files verified in", folder)
    print("Public certificate SHA-256", fingerprint)
    print("Back up the folder securely. Keep the keystore and both secret files private.")


if __name__ == "__main__":
    os.umask(0o077)
    try:
        main()
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        print("Signing setup stopped.", error, file=sys.stderr)
        sys.exit(1)
