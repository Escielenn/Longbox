#!/usr/bin/env python3
"""Build test comics (CBZ and CBR in several RAR flavours, and CB7, CBT and PDF) for unit and browser tests.

Requires Pillow, py7zr and the `rar` command. Output goes to e2e/fixtures/out/ (git-ignored).

    python3 e2e/fixtures/make_fixtures.py
"""
import os
import random
import shutil
import struct
import subprocess
import sys
import tarfile
import tempfile
import time
import zipfile

import py7zr

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")
LIB = os.path.join(OUT, "library")
ARC = os.path.join(OUT, "archives")

PALETTE = [(229, 0, 126), (0, 160, 221), (255, 230, 0), (40, 40, 40), (120, 190, 90), (240, 120, 40)]


def font(size):
    return ImageFont.load_default(size=size)


def page(label, sub, idx, w=900, h=1350):
    bg = PALETTE[idx % len(PALETTE)]
    img = Image.new("RGB", (w, h), bg)
    d = ImageDraw.Draw(img)
    d.rectangle([40, 40, w - 40, h - 40], outline=(255, 255, 255), width=12)
    fg = (0, 0, 0) if sum(bg) > 400 else (255, 255, 255)
    d.text((80, 120), label, fill=fg, font=font(96))
    d.text((80, 260), sub, fill=fg, font=font(64))
    d.text((80, h - 220), f"page {idx + 1}", fill=fg, font=font(80))
    # Grain makes the JPEGs comic-sized (a few hundred KB) so partial reads are measurable.
    noise = Image.effect_noise((w, h), 60).convert("RGB")
    return Image.blend(img, noise, 0.12)


def write_pages(tmp, title, n, names=None, spread_at=None):
    files = []
    for i in range(n):
        name = names[i] if names else f"{title.replace(' ', '_')}_{i:03d}.jpg"
        w = 1800 if spread_at is not None and i == spread_at else 900
        img = page(title, "spread" if w > 900 else "", i, w=w)
        path = os.path.join(tmp, name)
        img.save(path, "JPEG", quality=70)
        files.append(name)
    return files


def comic_info(series, number, volume=None, year=None, writer=None, penciller=None, publisher=None, count=None, manga=None, title=None, characters=None, teams=None, story_arc=None, story_arc_number=None, summary=None):
    parts = ['<?xml version="1.0" encoding="utf-8"?>', "<ComicInfo>"]
    if summary:
        parts.append(f"  <Summary>{summary}</Summary>")
    if characters:
        parts.append(f"  <Characters>{characters}</Characters>")
    if teams:
        parts.append(f"  <Teams>{teams}</Teams>")
    if story_arc:
        parts.append(f"  <StoryArc>{story_arc}</StoryArc>")
    if story_arc_number:
        parts.append(f"  <StoryArcNumber>{story_arc_number}</StoryArcNumber>")
    if title:
        parts.append(f"  <Title>{title}</Title>")
    parts.append(f"  <Series>{series}</Series>")
    parts.append(f"  <Number>{number}</Number>")
    if count:
        parts.append(f"  <Count>{count}</Count>")
    if volume:
        parts.append(f"  <Volume>{volume}</Volume>")
    if year:
        parts.append(f"  <Year>{year}</Year>")
    if writer:
        parts.append(f"  <Writer>{writer}</Writer>")
    if penciller:
        parts.append(f"  <Penciller>{penciller}</Penciller>")
    if publisher:
        parts.append(f"  <Publisher>{publisher}</Publisher>")
    if manga:
        parts.append(f"  <Manga>{manga}</Manga>")
    parts.append("</ComicInfo>")
    return "\n".join(parts).encode("utf-8")


def make_cbz(dest, title, n, info=None, compression=zipfile.ZIP_DEFLATED, info_first=False, zip64=False, spread_at=None, subdir=""):
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        files = write_pages(tmp, title, n, spread_at=spread_at)
        with zipfile.ZipFile(dest, "w", compression=compression) as zf:
            if info and info_first:
                zf.writestr("ComicInfo.xml", info)
            for f in files:
                arcname = f"{subdir}{f}"
                if zip64:
                    with open(os.path.join(tmp, f), "rb") as src, zf.open(arcname, "w", force_zip64=True) as dst:
                        dst.write(src.read())
                else:
                    zf.write(os.path.join(tmp, f), arcname)
            if info and not info_first:
                zf.writestr("ComicInfo.xml", info)


def _dos_time(t=None):
    lt = time.localtime(t or time.time())
    return ((lt.tm_year - 1980) << 25) | (lt.tm_mon << 21) | (lt.tm_mday << 16) | (lt.tm_hour << 11) | (lt.tm_min << 5) | (lt.tm_sec // 2)


def _rar4_block(htype, flags, body):
    head = struct.pack("<BHH", htype, flags, 7 + len(body)) + body
    return struct.pack("<H", zlib_crc(head) & 0xFFFF) + head


def zlib_crc(data):
    import zlib

    return zlib.crc32(data) & 0xFFFFFFFF


def write_rar4_stored(dest, files):
    """Write a RAR 4.x archive with stored (uncompressed) entries.

    RAR 7 can no longer create RAR4 archives, but plenty of comics in the wild
    are RAR4, so the tests build them by hand. Non-ASCII names use the UTF-8
    form that RAR 5 tools write into RAR4 headers.
    """
    out = bytearray(b"Rar!\x1a\x07\x00")
    out += _rar4_block(0x73, 0, struct.pack("<HI", 0, 0))
    for name, data in files:
        try:
            nb = name.encode("ascii")
            flags = 0x8000
        except UnicodeEncodeError:
            nb = name.encode("utf-8")
            flags = 0x8000 | 0x200
        body = struct.pack(
            "<IIBIIBBHI",
            len(data),
            len(data),
            3,
            zlib_crc(data),
            _dos_time(),
            29,
            0x30,
            len(nb),
            0o100644,
        ) + nb
        out += _rar4_block(0x74, flags, body)
        out += data
    out += _rar4_block(0x7B, 0x4000, b"")
    with open(dest, "wb") as fh:
        fh.write(out)


def make_cbr(dest, title, n, info=None, rar4=False, solid=False, info_first=False, names=None, spread_at=None, extras_first=None):
    """extras_first: [(name, bytes)] stored ahead of the pages, the way scans
    sometimes carry notes or scanner tags in front of the first page."""
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    if os.path.exists(dest):
        os.remove(dest)
    with tempfile.TemporaryDirectory() as tmp:
        files = write_pages(tmp, title, n, names=names, spread_at=spread_at)
        order = list(files)
        if extras_first:
            for name, data in extras_first:
                with open(os.path.join(tmp, name), "wb") as fh:
                    fh.write(data)
            order = [name for name, _ in extras_first] + order
        if info:
            with open(os.path.join(tmp, "ComicInfo.xml"), "wb") as fh:
                fh.write(info)
            order = (["ComicInfo.xml"] + order) if info_first else (order + ["ComicInfo.xml"])
        if rar4:
            if solid:
                raise ValueError("hand-built RAR4 fixtures are stored, not solid")
            entries = []
            for name in order:
                with open(os.path.join(tmp, name), "rb") as fh:
                    entries.append((name, fh.read()))
            write_rar4_stored(dest, entries)
            subprocess.run(["unrar", "t", "-idq", dest], check=True)
            return
        args = ["rar", "a", "-idq", "-ep", "-m3", "-ma5"]
        if solid:
            args.append("-s")
        subprocess.run(args + [dest] + order, cwd=tmp, check=True)


def make_cb7(dest, title, n, info=None):
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        files = write_pages(tmp, title, n)
        if info:
            with open(os.path.join(tmp, "ComicInfo.xml"), "wb") as fh:
                fh.write(info if isinstance(info, bytes) else info.encode("utf-8"))
            files.append("ComicInfo.xml")
        with py7zr.SevenZipFile(dest, "w") as z:
            for name in files:
                z.write(os.path.join(tmp, name), name)


def make_cbt(dest, title, n, info=None):
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        files = write_pages(tmp, title, n)
        with tarfile.open(dest, "w", format=tarfile.USTAR_FORMAT) as t:
            for name in files:
                t.add(os.path.join(tmp, name), arcname=name)
            if info:
                data = info if isinstance(info, bytes) else info.encode("utf-8")
                ti = tarfile.TarInfo("ComicInfo.xml")
                ti.size = len(data)
                import io

                t.addfile(ti, io.BytesIO(data))


def make_pdf(dest, title, n):
    os.makedirs(os.path.dirname(dest), exist_ok=True)
    pages = [page(title, "a PDF", i) for i in range(n)]
    pages[0].save(dest, "PDF", save_all=True, append_images=pages[1:], resolution=100.0)


def notes(count, size=80 * 1024):
    """Incompressible extras, each bigger than one 64 KB header read, so the
    quick cover reader runs out of header reads before the first page."""
    rng = random.Random(7)
    return [(f"Notes {i:02d}.txt", bytes(rng.getrandbits(8) for _ in range(size))) for i in range(count)]


def main():
    if shutil.which("rar") is None:
        print("The `rar` command is required (apt-get install rar).", file=sys.stderr)
        sys.exit(1)
    shutil.rmtree(OUT, ignore_errors=True)
    os.makedirs(LIB)
    os.makedirs(ARC)

    # --- Unit-test archives -------------------------------------------------
    info = comic_info("Test Series", "7", volume=2001, year=2002, writer="Ann Writer, Bob Writer", penciller="Cat Artist", publisher="Test Press")
    make_cbz(os.path.join(ARC, "zip_deflate.cbz"), "Zip Deflate", 5, info=info)
    make_cbz(os.path.join(ARC, "zip_store.cbz"), "Zip Store", 4, compression=zipfile.ZIP_STORED, info=info, info_first=True)
    make_cbz(os.path.join(ARC, "zip64.cbz"), "Zip64", 3, zip64=True)
    make_cbz(os.path.join(ARC, "zip_subdir.cbz"), "Zip Subdir", 3, subdir="Some Comic 001/")
    make_cbr(os.path.join(ARC, "rar4.cbr"), "Rar Four", 5, rar4=True)
    make_cbr(os.path.join(ARC, "rar4_info.cbr"), "Rar Four Info", 4, rar4=True, info=info, info_first=True)
    make_cbr(os.path.join(ARC, "rar5.cbr"), "Rar Five", 5, info=info)
    make_cbr(os.path.join(ARC, "rar5_solid.cbr"), "Rar Five Solid", 5, solid=True)
    make_cbr(os.path.join(ARC, "rar5_info_first.cbr"), "Rar Five Info First", 4, info=info, info_first=True)
    make_cbr(os.path.join(ARC, "rar5_solid_info_first.cbr"), "Rar Five Solid Info First", 4, info=info, info_first=True, solid=True)
    make_cbr(os.path.join(ARC, "rar5_notes_first.cbr"), "Rar Five Notes First", 4, extras_first=notes(17))
    make_cbr(
        os.path.join(ARC, "rar4_unicode.cbr"),
        "Unicode",
        3,
        rar4=True,
        names=["Página 01.jpg", "Página 02 ñ.jpg", "ページ 03.jpg"],
    )
    make_cbz(os.path.join(ARC, "misnamed_zip.cbr"), "Misnamed", 3)

    # --- A small library, laid out the way collections usually are ---------
    saga = lambda n: comic_info("Saga", n, volume=2012, year=2012, writer="Brian K. Vaughan", penciller="Fiona Staples", publisher="Image")
    make_cbz(os.path.join(LIB, "Image/Saga (2012)/Saga 001 (2012) (Digital).cbz"), "Saga 1", 6, info=saga(1))
    make_cbz(os.path.join(LIB, "Image/Saga (2012)/Saga 002 (2012) (Digital).cbz"), "Saga 2", 6, info=saga(2), spread_at=3)
    make_cbz(os.path.join(LIB, "Image/Saga (2012)/Saga 004 (2012) (Digital).cbz"), "Saga 4", 6, info=saga(4))
    xm = comic_info("Uncanny X-Men", 144, volume=1963, year=1981, writer="Chris Claremont", penciller="John Byrne", publisher="Marvel")
    make_cbr(os.path.join(LIB, "Marvel/Uncanny X-Men (1963)/Uncanny X-Men 141 (1981).cbr"), "X-Men 141", 6, rar4=True)
    # 142's first page sits behind a pile of other files (its cover needs the whole file);
    # 144 is solid with ComicInfo ahead of the first page (the start of the file is enough).
    make_cbr(os.path.join(LIB, "Marvel/Uncanny X-Men (1963)/Uncanny X-Men 142 (1981).cbr"), "X-Men 142", 6, extras_first=notes(17))
    make_cbr(os.path.join(LIB, "Marvel/Uncanny X-Men (1963)/Uncanny X-Men 144 (1981).cbr"), "X-Men 144", 6, info=xm, info_first=True, solid=True)
    # Tagged with a story arc, characters and a summary, the way ComicTagger writes them.
    hellboy = lambda n: comic_info(
        "Hellboy - Seed of Destruction",
        n,
        characters="Hellboy, Abe Sapien, Liz Sherman",
        teams="B.P.R.D.",
        story_arc="Seed of Destruction",
        story_arc_number=str(n),
        summary=f"Part {n} of the first Hellboy story.\nThe B.P.R.D. investigates Cavendish Hall.",
    )
    make_cbz(os.path.join(LIB, "Hellboy - Seed of Destruction 01 (of 04) (1994).cbr"), "Hellboy 1", 5, info=hellboy(1))
    # A cover date in front of the name, the way some collections sort their files.
    make_cbz(os.path.join(LIB, "1994-04 Hellboy - Seed of Destruction 02 (of 04).cbz"), "Hellboy 2", 5, info=hellboy(2))
    akira = comic_info("Akira", 1, year=1988, writer="Katsuhiro Otomo", penciller="Katsuhiro Otomo", publisher="Kodansha", manga="YesAndRightToLeft")
    make_cbz(os.path.join(LIB, "Manga/Akira v01 (TPB).cbz"), "Akira 1", 6, info=akira)

    # CB7, CBT and PDF, kept apart from the library: the browser test puts them in Dropbox for one step.
    fmt = os.path.join(OUT, "formats")
    lumen = lambda n: comic_info("Lumen", n, volume=2024, year=2024, writer="Ada Inkwell", publisher="Longbox Press")
    make_cb7(os.path.join(fmt, "Lumen (2024)/Lumen 001 (2024).cb7"), "Lumen 1", 4, info=lumen(1))
    make_cbt(os.path.join(fmt, "Lumen (2024)/Lumen 002 (2024).cbt"), "Lumen 2", 4, info=lumen(2))
    make_pdf(os.path.join(fmt, "Lumen (2024)/Lumen 003 (2024).pdf"), "Lumen 3", 3)
    make_cb7(os.path.join(ARC, "seven.cb7"), "Seven", 3, info=info)
    make_cbt(os.path.join(ARC, "tape.cbt"), "Tape", 3, info=info)
    make_pdf(os.path.join(ARC, "doc.pdf"), "Doc", 2)

    # An image to try "Change cover" with.
    page("My Cover", "", 3).save(os.path.join(OUT, "upload-cover.jpg"), "JPEG", quality=80)

    # What the fake ComicVine serves as Saga's covers (see e2e/fake_comicvine.py).
    cv = os.path.join(OUT, "comicvine")
    os.makedirs(cv, exist_ok=True)
    for n in (1, 3, 4):
        page(f"Saga {n}", "from ComicVine", n + 1).resize((320, 480)).save(os.path.join(cv, f"saga-{n}.jpg"), "JPEG", quality=80)
    page("Saga", "from ComicVine", 5).resize((200, 300)).save(os.path.join(cv, "saga-volume.jpg"), "JPEG", quality=80)
    page("Excalibur 52", "from ComicVine", 4).resize((320, 480)).save(os.path.join(cv, "excalibur-52.jpg"), "JPEG", quality=80)
    page("Days of Future Past", "from ComicVine", 3).resize((200, 300)).save(os.path.join(cv, "dofp.jpg"), "JPEG", quality=80)

    total = 0
    for root, _dirs, files in os.walk(OUT):
        total += len(files)
    print(f"Wrote {total} fixture files to {OUT}")


if __name__ == "__main__":
    main()
