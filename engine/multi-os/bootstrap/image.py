# SPDX-License-Identifier: MIT
# Makes what the machine boots, from published files only:
#   python3 -I image.py DOWNLOADS SOURCE OUT [JOB]
# SOURCE is the folder of the machine (it holds src/). ../pinned.py downloads what is missing and checks it.
import gzip, hashlib, io, os, struct, subprocess, sys, tarfile
down, source, out = sys.argv[1:4]; job = sys.argv[4] if len(sys.argv) > 4 else "machine"
here = os.path.dirname(os.path.abspath(__file__)); RAM_MB = int(os.environ.get("RAM", "1024"))
os.makedirs(down, exist_ok=True); os.makedirs(out, exist_ok=True)
subprocess.run([sys.executable, "-I", os.path.join(here, "..", "pinned.py"), down, "bootstrap"], check=True) # LATER=1 in the environment: see there
saved = lambda *p: open(os.path.join(down, *p), "rb").read()
def members(name, wanted):
    """The regular files of an archive for which wanted(path) gives a new name."""
    with tarfile.open(os.path.join(down, name)) as t:
        for m in t:
            to = m.isfile() and wanted(m.name.removeprefix("./"))
            if to: yield to, t.extractfile(m).read(), m.mode & 0o755

# the disk: compiler, linker, wasm library, one C library, the source
tree = os.path.join(out, "tree")
if os.path.exists(tree): sys.exit(f"{tree} is there already: give an empty folder")
def rustc(p):
    p = p.split("/rustc/", 1)[-1]
    if p == "bin/rustc" or p.startswith("lib/librustc_driver") or p.endswith("/bin/rust-lld"): return p
def std(p):
    if "/lib/rustlib/" in p: return "lib/rustlib/" + p.split("/lib/rustlib/", 1)[1]
files = [*members("rustc-1.100.1-aarch64-unknown-linux-musl.tar.xz", rustc), *members("rust-std-1.100.1-wasm32-unknown-unknown.tar.xz", std),
         ("lib/libgcc_s.so.1", saved("libgcc_s.so.1"), 0o644), ("build.sh", open(os.path.join(here, "build.sh"), "rb").read(), 0o755)]
for d, _, names in os.walk(os.path.join(source, "src")):
    for n in names: p = os.path.join(d, n); files.append(("machine/" + os.path.relpath(p, source), open(p, "rb").read(), 0o644))
for name, data, mode in files:
    p = os.path.join(tree, name); os.makedirs(os.path.dirname(p), exist_ok=True); open(p, "wb").write(data); os.chmod(p, mode | 0o644)
disk = os.path.join(out, "disk.img")
subprocess.run(["mkfs.erofs", "-T0", "--all-root", "-U", "00000000-0000-0000-0000-000000000000", disk, tree], check=True, stdout=subprocess.DEVNULL)
size = (os.path.getsize(disk) + 4095) // 4096 * 4096 + (4 << 20); os.truncate(disk, size)

# the kernel, taken out of its self-extracting wrapper, and an initramfs
z = saved("kernel", "vmlinuz"); assert z[4:8] == b"zimg"; off, n = struct.unpack("<II", z[8:16])
open(os.path.join(out, "Image"), "wb").write(gzip.decompress(z[off:off + n]))
cpio = io.BytesIO(); ino = 0
def add(name, data=b"", mode=0o100755):
    global ino; ino += 1; b = name.encode() + b"\0"
    cpio.write(b"070701" + b"".join(b"%08X" % v for v in (ino, mode, 0, 0, 1, 0, len(data), 0, 0, 0, 0, len(b), 0)) + b); cpio.write(bytes(-cpio.tell() % 4)); cpio.write(data); cpio.write(bytes(-cpio.tell() % 4))
for d in ("bin", "lib", "modules", "dev"): add(d, mode=0o040755)
for n, d, _ in members("alpine-minirootfs-3.25.1-aarch64.tar.gz", lambda p: p in ("bin/busybox", "lib/ld-musl-aarch64.so.1") and p): add(n, d)
for m in ("virtio_blk", "virtio_mmio", "erofs"): add(f"modules/{m}.ko", saved("kernel", m + ".ko"), 0o100644)
add("init", open(os.path.join(here, "init"), "rb").read()); add("TRAILER!!!", mode=0)
open(os.path.join(out, "initrd"), "wb").write(cpio.getvalue())
INITRD = 0x4000_0000 + ((RAM_MB << 20) - 0x20_0000 - len(cpio.getvalue()) & ~4095)  # just below the device tree, where run.mjs and ../machine's native put it
dts = open(os.path.join(here, "machine.dts")).read().replace("BOOTARGS", f"console=ttyAMA0 panic=-1 quiet rdinit=/init job={job}").replace("RAMSIZE", hex(RAM_MB << 20)).replace("INITRD_START", hex(INITRD)).replace("INITRD_END", hex(INITRD + len(cpio.getvalue())))
subprocess.run(["dtc", "-q", "-I", "dts", "-O", "dtb", "-o", os.path.join(out, "machine.dtb")], input=dts.encode(), check=True)
for f in ("Image", "initrd", "machine.dtb", "disk.img"): print(hashlib.sha256(open(os.path.join(out, f), "rb").read()).hexdigest(), os.path.getsize(os.path.join(out, f)), f)
