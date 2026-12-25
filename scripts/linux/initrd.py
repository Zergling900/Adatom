"""Create a Linux RAM disk containing only BusyBox, the loader and test executables."""
import gzip
import hashlib
import json
from pathlib import Path
import stat
import struct
import subprocess
import tarfile
import sys

root = Path(".tools/guest")
iso = root / "alpine-virt-3.25.1-aarch64.iso"
mini = root / "alpine-minirootfs-3.25.1-aarch64.tar.gz"
for file, expected in [
    (iso, "cf1d3e11b10a910f56c09f5c72209f895ad568cc1bf05518958c3d1675bd4ebd"),
    (mini, "ec3045bc27d4fdb0a6f4405f7f8a71058477832225c03f853f062e949d442964"),
]:
    if hashlib.sha256(file.read_bytes()).hexdigest() != expected:
        raise ValueError("unexpected Alpine image")
stub = subprocess.check_output(["tar", "-xOf", iso, "boot/vmlinuz-virt"])
if stub[4:8] != b"zimg" or stub[24:28] != b"gzip":
    raise ValueError("expected EFI zboot gzip image")
offset, size = struct.unpack_from("<II", stub, 8)
image = gzip.decompress(stub[offset:offset+size])
if image[56:60] != b"ARM\x64":
    raise ValueError("expected arm64 Image")
(root / "Image").write_bytes(image)

# Build newc directly so no host privileges are needed for /dev/console.
archive = bytearray()
inode = 0
def add(name, data=b"", mode=stat.S_IFREG | 0o755, rdev=(0, 0)):
    global inode
    inode += 1
    path = name.encode() + b"\0"
    header = (inode, mode, 0, 0, 1, 0, len(data), 0, 0, *rdev, len(path), 0)
    archive.extend(b"070701" + "".join(f"{v:08x}" for v in header).encode() + path)
    archive.extend(b"\0" * (-len(archive) % 4))
    archive.extend(data)
    archive.extend(b"\0" * (-len(archive) % 4))

for folder in ["lib","bin","dev","proc","sys","etc","tmp","tests","root"]:
    add(folder, mode=stat.S_IFDIR | 0o755)
add("dev/console", mode=stat.S_IFCHR | 0o600, rdev=(5,1))
with tarfile.open(mini) as tar:
    for entry in ["bin/busybox", "lib/ld-musl-aarch64.so.1"]:
        add(entry,tar.extractfile("./"+entry).read())
add("bin/sh",b"busybox",mode=stat.S_IFLNK | 0o777)

arch = sys.argv[1] if len(sys.argv) > 1 else "aarch64"
if arch not in ("aarch64", "x86_64"):
    raise ValueError("unsupported machine type")
if arch == "x86_64":
    deb = root / "qemu-user.deb"
    if hashlib.sha256(deb.read_bytes()).hexdigest() != "c73711af02b97cd5e2667e735d9c06890c57165517110ca4e646c95a7083158d":
        raise ValueError("unexpected QEMU distribution")
    with subprocess.Popen(["tar", "-xOf", deb, "data.tar.xz"],stdout=subprocess.PIPE) as ar:
        with tarfile.open(fileobj=ar.stdout, mode="r|xz") as tar:
            for member in tar:
                if member.name=="./usr/bin/qemu-x86_64":
                    add("bin/qemu-x86_64",tar.extractfile(member).read())
        ar.stdout.read()
        if ar.wait()!=0: raise ValueError("QEMU extraction failed")
    add("bin/station-wrapper",b'#!/bin/sh\nexec /bin/qemu-x86_64 /bin/adatom-station "$@"\n')
release = Path("target/"+arch+"-unknown-linux-musl/release").resolve()
for tool in ["adatom-station","adatom-library"]:
    add("bin/"+tool,(release/tool).read_bytes())
cases = []
for line in (root/"tests.jsonl").read_text().splitlines():
    record=json.loads(line)
    if not record.get("executable") or not record["profile"]["test"]:
        continue
    path=Path(record["executable"]).resolve()
    path.relative_to(release)
    name="tests/"+path.name
    add(name,path.read_bytes())
    cases.append(record["target"]["name"])
if not {"archive","offline","folder","research","ocr","zotero","adatom_store","adatom_core","adatom_station"}.issubset(cases):
    raise ValueError("Missing test executables")
script=b"""#!/bin/sh
export PATH=/bin
export HOME=/root
export TMPDIR=/tmp
export ADATOM_TEST_STATION=/bin/adatom-station
busybox mount -t proc proc /proc
busybox mount -t sysfs sysfs /sys
busybox mount -t devtmpfs devtmpfs /dev
busybox mount -t tmpfs -o size=192m tmpfs /tmp
busybox uname -a
bad=0
for test in /tests/*; do
  echo "Testing $test"
  "$test" --test-threads=2 || bad=1
  case "$test" in
    /tests/adatom_store-*)
      "$test" --test-threads=1 --ignored --exact backup::portable::tests::portable_password_backup_workflow || bad=1
      ;;
  esac
done
if [ "$bad" -eq 0 ]; then echo ADATOM_LINUX_OK; else echo ADATOM_LINUX_FAILED; fi
busybox poweroff -f
"""
if arch=="x86_64":
    script=script.replace(b"STATION=/bin/adatom-station",b"STATION=/bin/station-wrapper")
    script=script.replace(b'  "$test" --test-',b'  /bin/qemu-x86_64 "$test" --test-')
    script=script.replace(b"busybox uname -a",b"busybox uname -a\n/bin/qemu-x86_64 --version")
add("init",script)
add("TRAILER!!!",mode=0)
archive.extend(b"\0" * (-len(archive) % 512))
(root/"initrd").write_bytes(archive)
print(f"RAM boot image includes {len(cases)} test executables")
