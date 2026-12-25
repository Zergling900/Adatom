"""Create a Linux RAM disk containing only BusyBox, the loader and test executables."""
import gzip
import hashlib
import json
from pathlib import Path
import stat
import struct
import subprocess
import tarfile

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

release = Path("target/aarch64-unknown-linux-musl/release").resolve()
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
if not {"archive","offline","folder","adatom_store","adatom_core","adatom_station"}.issubset(cases):
    raise ValueError("Missing test executables")
script=b"""#!/bin/sh
export PATH=/bin
export HOME=/root
export TMPDIR=/tmp
export ADATOM_TEST_STATION=/bin/adatom-station
busybox mount -t proc proc /proc
busybox mount -t sysfs sysfs /sys
busybox mount -t devtmpfs devtmpfs /dev
busybox uname -a
bad=0
for test in /tests/*; do
  echo "Testing $test"
  "$test" --test-threads=2 || bad=1
done
if [ "$bad" -eq 0 ]; then echo ADATOM_LINUX_OK; else echo ADATOM_LINUX_FAILED; fi
busybox poweroff -f
"""
add("init",script)
add("TRAILER!!!",mode=0)
archive.extend(b"\0" * (-len(archive) % 512))
(root/"initrd").write_bytes(archive)
print(f"RAM boot image includes {len(cases)} test executables")
