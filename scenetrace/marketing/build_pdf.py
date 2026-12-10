#!/usr/bin/env python3
"""Build the SceneTrace 16:9 promotional PDF from the local source assets.

Requires reportlab, Pillow, fonttools[woff] and qrcode. The source fonts are
shared with the Creator Toolkit website and are distributed under their
accompanying licenses. Studio photos are AI-generated illustrative artwork.
"""
from __future__ import annotations

import math
import tempfile
from pathlib import Path

import qrcode
from fontTools.ttLib import TTFont as FontToolsFont
from fontTools.varLib.instancer import instantiateVariableFont
from PIL import Image, ImageDraw, ImageOps
from reportlab.lib import colors
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont as PdfFont
from reportlab.pdfgen import canvas

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
OUT = HERE / "SceneTrace-HeyGen-Advertisement.pdf"
RELEASE = "https://github.com/lifeemotorola/presence-guard/releases/tag/creator-downloads"
DOWNLOAD = "https://github.com/lifeemotorola/presence-guard/releases/download/creator-downloads/scenetrace-windows-x64.zip"
DISPLAY_URL = "github.com/lifeemotorola/presence-guard/releases"
W, H = 960, 540

INK = colors.HexColor("#191C29")
DARK = colors.HexColor("#11121F")
DARKER = colors.HexColor("#090C13")
PAPER = colors.HexColor("#F8F7F3")
MUTED = colors.HexColor("#626577")
WHITE = colors.HexColor("#FFFFFF")
LILAC = colors.HexColor("#AB9AF8")
VIOLET = colors.HexColor("#7151D8")
MINT = colors.HexColor("#9CE8D7")
CORAL = colors.HexColor("#F6BEA1")
PALE = colors.HexColor("#D4D3E2")


def static_font(source: Path, dest: Path, weight: int) -> None:
    font = FontToolsFont(source)
    if "fvar" in font:
        instantiateVariableFont(font, {"wght": weight}, inplace=True)
    font.flavor = None
    font.save(dest)


def setup_fonts(tmp: Path) -> None:
    for name, file, weight in [
        ("Jakarta", "plus-jakarta-sans-latin.woff2", 400),
        ("JakartaBold", "plus-jakarta-sans-latin.woff2", 750),
        ("DM", "dm-sans-latin.woff2", 400),
        ("DMMedium", "dm-sans-latin.woff2", 600),
        ("DMBold", "dm-sans-latin.woff2", 750),
    ]:
        target = tmp / (name + ".ttf")
        static_font(ROOT / "website" / "assets" / "fonts" / file, target, weight)
        pdfmetrics.registerFont(PdfFont(name, str(target)))


def make_images(tmp: Path) -> tuple[Path, Path, Path]:
    # Compose the cover shading into the bitmap: readability does not depend on
    # a PDF importer's support for transparency or blend modes.
    cover = ImageOps.fit(
        Image.open(HERE / "assets" / "stream-studio.png").convert("RGB"),
        (1920, 1080), method=Image.Resampling.LANCZOS,
    ).convert("RGBA")
    shade = Image.new("RGBA", cover.size, (0, 0, 0, 0))
    pencil = ImageDraw.Draw(shade)
    for x in range(1920):
        # A dark left-to-right vignette, with enough light for the real studio.
        t = min(max(x / 1350.0, 0), 1)
        alpha = round(181 * (1 - t) + 42 * t)
        pencil.line([(x, 0), (x, 1079)], fill=(5, 7, 14, alpha))
    cover = Image.alpha_composite(cover, shade).convert("RGB")
    cover_path = tmp / "cover.jpg"
    cover.save(cover_path, quality=91, optimize=True, progressive=False)

    photo = ImageOps.fit(
        Image.open(HERE / "assets" / "production-detail.png").convert("RGB"),
        (1460, 900), method=Image.Resampling.LANCZOS, centering=(0.40, 0.5),
    )
    photo_path = tmp / "production.jpg"
    photo.save(photo_path, quality=91, optimize=True, progressive=False)

    qr = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=12, border=4)
    qr.add_data(RELEASE)
    qr.make(fit=True)
    qr_path = tmp / "release-qr.png"
    qr.make_image(fill_color="#171923", back_color="#FFFFFF").save(qr_path)
    return cover_path, photo_path, qr_path


def fill(c: canvas.Canvas, color: colors.Color, alpha: float = 1) -> None:
    c.setFillColor(color)
    c.setFillAlpha(alpha)


def stroke(c: canvas.Canvas, color: colors.Color, width: float = 1, alpha: float = 1) -> None:
    c.setStrokeColor(color)
    c.setStrokeAlpha(alpha)
    c.setLineWidth(width)


def text(c: canvas.Canvas, x: float, y: float, value: str, font: str, size: float,
         color: colors.Color, max_width: float | None = None) -> None:
    actual = pdfmetrics.stringWidth(value, font, size)
    if max_width is not None and actual > max_width + 0.1:
        raise ValueError(f"Text too wide ({actual:.1f}>{max_width}): {value!r}")
    fill(c, color)
    c.setFont(font, size)
    c.drawString(x, y, value)


def right_text(c: canvas.Canvas, right: float, y: float, value: str, font: str,
               size: float, color: colors.Color) -> None:
    fill(c, color)
    c.setFont(font, size)
    c.drawRightString(right, y, value)


def line(c: canvas.Canvas, x1: float, y1: float, x2: float, y2: float,
         color: colors.Color, width: float = 1, alpha: float = 1) -> None:
    c.saveState()
    stroke(c, color, width, alpha)
    c.line(x1, y1, x2, y2)
    c.restoreState()


def rounded(c: canvas.Canvas, x: float, y: float, w: float, h: float, r: float,
            color: colors.Color, alpha: float = 1, border: colors.Color | None = None,
            border_alpha: float = 1, border_width: float = 1) -> None:
    c.saveState()
    fill(c, color, alpha)
    if border is not None:
        stroke(c, border, border_width, border_alpha)
    c.roundRect(x, y, w, h, r, fill=1, stroke=int(border is not None))
    c.restoreState()


def dot(c: canvas.Canvas, x: float, y: float, radius: float, color: colors.Color) -> None:
    c.saveState()
    fill(c, color)
    c.circle(x, y, radius, fill=1, stroke=0)
    c.restoreState()


def arrow(c: canvas.Canvas, x: float, y: float, color: colors.Color) -> None:
    c.saveState()
    stroke(c, color, 1.8)
    c.setLineCap(1)
    c.setLineJoin(1)
    c.line(x, y, x + 16, y)
    c.line(x + 10, y + 6, x + 16, y)
    c.line(x + 10, y - 6, x + 16, y)
    c.restoreState()


def brand(c: canvas.Canvas, dark: bool, page: int) -> None:
    color = WHITE if dark else INK
    subtle = PALE if dark else MUTED
    # Original vector mark, not an OBS trademark or an imported company logo.
    rounded(c, 54, 478, 30, 30, 9, VIOLET)
    c.saveState()
    stroke(c, WHITE, 1.7)
    c.setLineCap(1)
    c.setLineJoin(1)
    p = c.beginPath()
    p.moveTo(60.5, 493)
    p.lineTo(64, 493)
    p.lineTo(67, 499)
    p.lineTo(70, 487)
    p.lineTo(73, 493)
    p.lineTo(78, 493)
    c.drawPath(p, stroke=1, fill=0)
    c.restoreState()
    text(c, 94, 489, "SceneTrace", "JakartaBold", 14.5, color)
    text(c, 190, 490, "FOR OBS STUDIO", "DMBold", 8.2, subtle)
    right_text(c, 906, 491, f"0{page}  /  05", "DMMedium", 9.5, subtle)


def caption(c: canvas.Canvas, x: float, y: float, s: str, color: colors.Color) -> None:
    dot(c, x + 3, y + 4, 3, color)
    text(c, x + 14, y, s, "DMBold", 9.5, color)


def cover(c: canvas.Canvas, cover_path: Path) -> None:
    c.drawImage(ImageReader(str(cover_path)), 0, 0, W, H)
    brand(c, True, 1)
    caption(c, 56, 421, "YOUR STREAM, IN CONTEXT", MINT)
    text(c, 54, 362, "Find the moment", "JakartaBold", 45, WHITE, 510)
    text(c, 54, 305, "things changed.", "JakartaBold", 45, WHITE, 510)
    text(c, 56, 259, "A read-only OBS performance diary", "DM", 18, colors.HexColor("#E1E1E8"), 465)
    text(c, 56, 233, "with scene-aware context.", "DM", 18, colors.HexColor("#E1E1E8"), 465)
    rounded(c, 55, 163, 287, 33, 16.5, colors.HexColor("#211F32"), 0.92,
            colors.HexColor("#C6B8FF"), 0.28)
    dot(c, 74, 179.5, 3.7, MINT)
    text(c, 86, 175, "A CALMER WAY TO REVIEW", "DMBold", 9.6, WHITE)
    text(c, 56, 44, "READ-ONLY   •   LOCAL   •   FOR OBS STUDIO", "DMBold", 9.5,
         colors.HexColor("#DCDDE7"))
    c.showPage()


def scene_context(c: canvas.Canvas) -> None:
    fill(c, PAPER)
    c.rect(0, 0, W, H, fill=1, stroke=0)
    # Subtle lilac halo anchors the diagram without occupying the avatar area.
    c.saveState()
    fill(c, colors.HexColor("#ECE8FC"))
    c.circle(830, 429, 112, fill=1, stroke=0)
    c.restoreState()
    brand(c, False, 2)
    caption(c, 56, 426, "THE BIGGER PICTURE", VIOLET)
    text(c, 55, 372, "See the scene", "JakartaBold", 39, INK, 430)
    text(c, 55, 322, "behind the stats.", "JakartaBold", 39, INK, 430)
    text(c, 56, 270, "Compare program scenes and review", "DM", 16, MUTED, 420)
    text(c, 56, 247, "recent scene and frame-loss events.", "DM", 16, MUTED, 430)
    line(c, 56, 143, 113, 143, VIOLET, 2)
    text(c, 56, 114, "Context, not a diagnosis.", "DMBold", 13, INK)
    text(c, 56, 93, "Scene association is approximate and", "DM", 12, MUTED)
    text(c, 56, 76, "does not establish the cause of a problem.", "DM", 12, MUTED)

    # A simplified, clearly labeled vector illustration of the actual dock's
    # By scene view. It is not a screenshot and the numbers are sample data.
    rounded(c, 527, 228, 376, 211, 20, colors.HexColor("#1D1D2E"))
    text(c, 547, 414, "SCENETRACE  /  OBSERVATION DESK", "DMBold", 9.2,
         colors.HexColor("#BDB7CE"))
    line(c, 547, 400, 883, 400, colors.HexColor("#494657"), 0.8)
    dot(c, 551, 384, 3.5, MINT)
    text(c, 563, 380, "OBSERVING", "DMBold", 10, MINT)
    right_text(c, 882, 380, "00:05:13", "DMMedium", 11, WHITE)
    text(c, 547, 358, "Program: Gameplay", "DMMedium", 12, WHITE)
    rounded(c, 547, 324, 87, 23, 7, colors.HexColor("#48405E"))
    text(c, 562, 331, "By scene", "DMBold", 10, WHITE)
    text(c, 651, 331, "Timeline", "DM", 10, colors.HexColor("#B8B3C8"))
    text(c, 548, 303, "PROGRAM SCENE", "DMBold", 8, colors.HexColor("#B8B3C8"))
    text(c, 696, 303, "TIME", "DMBold", 8, colors.HexColor("#B8B3C8"))
    right_text(c, 881, 303, "RENDER", "DMBold", 8, colors.HexColor("#B8B3C8"))
    line(c, 547, 294, 883, 294, colors.HexColor("#494657"), 0.8)
    text(c, 548, 274, "Intro", "DM", 11, WHITE)
    text(c, 696, 274, "00:03:00", "DM", 10, colors.HexColor("#D9D6E1"))
    right_text(c, 881, 274, "0 / 10,800", "DM", 10, colors.HexColor("#D9D6E1"))
    text(c, 548, 250, "Gameplay", "DM", 11, WHITE)
    text(c, 696, 250, "00:02:13", "DM", 10, colors.HexColor("#D9D6E1"))
    right_text(c, 881, 250, "3 / 7,980", "DM", 10, colors.HexColor("#D9D6E1"))
    text(c, 530, 210, "Illustrative excerpt with sample data; actual UI may differ.",
         "DM", 10, MUTED, 385)
    c.showPage()


def signal_icon(c: canvas.Canvas, which: int, x: float, y: float, color: colors.Color) -> None:
    c.saveState()
    stroke(c, color, 1.7)
    c.setLineCap(1)
    c.setLineJoin(1)
    if which == 0:
        c.roundRect(x, y, 20, 15, 3, stroke=1, fill=0)
        c.line(x + 4, y + 19, x + 24, y + 19)
        c.line(x + 24, y + 19, x + 24, y + 4)
    elif which == 1:
        c.roundRect(x, y - 1, 21, 20, 5, stroke=1, fill=0)
        for row in range(2):
            for col in range(2):
                c.circle(x + 7 + col * 7, y + 5 + row * 7, 1.2, stroke=0, fill=1)
    else:
        c.line(x + 1, y + 3, x + 22, y + 3)
        c.line(x + 1, y + 9, x + 16, y + 9)
        c.line(x + 1, y + 15, x + 11, y + 15)
        c.line(x + 18, y + 12, x + 23, y + 7)
        c.line(x + 23, y + 7, x + 18, y + 2)
    c.restoreState()


def signals(c: canvas.Canvas) -> None:
    fill(c, DARK)
    c.rect(0, 0, W, H, fill=1, stroke=0)
    # Subtle teal decoration lives safely behind, never over text.
    c.saveState()
    stroke(c, colors.HexColor("#343E52"), 1.0)
    for radius in (95, 133, 171):
        c.circle(930, 437, radius, stroke=1, fill=0)
    c.restoreState()
    brand(c, True, 3)
    caption(c, 56, 426, "THREE WAYS TO LOOK CLOSER", MINT)
    text(c, 55, 370, "One clearer picture.", "JakartaBold", 40, WHITE, 650)
    text(c, 56, 337, "Review the counters OBS reports, in one read-only dock.", "DM", 15.5, PALE, 750)
    cards = [
        (55, "RENDER", "Missed frames", "while OBS renders.", MINT),
        (340, "ENCODE", "Skipped frames", "from OBS video output.", LILAC),
        (625, "MAIN STREAM", "Dropped frames", "reported by the output.", CORAL),
    ]
    for index, (x, title, first, second, accent) in enumerate(cards):
        rounded(c, x, 209, 255, 105, 15, colors.HexColor("#252637"), border=colors.HexColor("#484558"))
        signal_icon(c, index, x + 18, 274, accent)
        text(c, x + 53, 278, title, "DMBold", 10, accent)
        text(c, x + 19, 246, first, "JakartaBold", 16.5, WHITE, 215)
        text(c, x + 19, 225, second, "DM", 12.5, PALE, 220)
    text(c, 56, 116, "Availability depends on OBS and the active output.", "DMMedium", 12, colors.HexColor("#D7D4E1"))
    text(c, 56, 96, "Main-stream drops cover the main OBS output only.", "DM", 12, colors.HexColor("#B9B7C8"))
    text(c, 56, 76, "These counters do not prove viewer-side quality.", "DM", 12, colors.HexColor("#B9B7C8"))
    c.showPage()


def draw_photo(c: canvas.Canvas, path: Path, x: float, y: float, w: float, h: float) -> None:
    c.saveState()
    p = c.beginPath()
    p.roundRect(x, y, w, h, 18)
    c.clipPath(p, stroke=0, fill=0)
    c.drawImage(ImageReader(str(path)), x, y, w, h)
    c.restoreState()


def step(c: canvas.Canvas, y: float, num: str, title: str, body: str, color: colors.Color) -> None:
    rounded(c, 56, y - 4, 35, 35, 12, color)
    text(c, 65, y + 8, num, "DMBold", 10, INK)
    text(c, 105, y + 14, title, "DMBold", 13.5, INK, 370)
    text(c, 105, y - 5, body, "DM", 12.5, MUTED, 385)


def workflow(c: canvas.Canvas, photo_path: Path) -> None:
    fill(c, PAPER)
    c.rect(0, 0, W, H, fill=1, stroke=0)
    brand(c, False, 4)
    caption(c, 56, 427, "MADE FOR YOUR WORKFLOW", VIOLET)
    text(c, 55, 375, "Observe. Review.", "JakartaBold", 37, INK, 435)
    text(c, 55, 328, "Keep the story.", "JakartaBold", 37, INK, 435)
    step(c, 260, "01", "START OBSERVING", "Choose when to begin, offline or live.", colors.HexColor("#E8E2FF"))
    step(c, 195, "02", "REVIEW THE MOMENTS", "See scene changes, losses and gaps.", colors.HexColor("#DDF3EA"))
    step(c, 130, "03", "EXPORT IF YOU WANT", "Save a local text or JSON report.", colors.HexColor("#FBE9DC"))
    text(c, 56, 59, "Observations stay in memory unless you export.", "DMMedium", 11.5, MUTED)
    text(c, 56, 40, "Exports are unencrypted and include scene names and timing.", "DM", 11, MUTED)
    # The right lower corner is intentionally clear for HeyGen's presenter.
    rounded(c, 539, 205, 374, 230, 18, colors.HexColor("#DFDEE4"))
    draw_photo(c, photo_path, 539, 205, 374, 230)
    c.showPage()


def call_to_action(c: canvas.Canvas, qr_path: Path) -> None:
    fill(c, DARK)
    c.rect(0, 0, W, H, fill=1, stroke=0)
    # Decorative signal rings remain free of meaningful content in the
    # bottom-right so a default HeyGen avatar can sit there.
    c.saveState()
    stroke(c, colors.HexColor("#353147"), 1)
    for radius in (80, 115, 150, 185):
        c.circle(833, 322, radius, stroke=1, fill=0)
    c.restoreState()
    dot(c, 833, 322, 8, MINT)
    brand(c, True, 5)
    caption(c, 56, 424, "YOUR NEXT STREAM STARTS HERE", MINT)
    text(c, 55, 370, "Give your stream", "JakartaBold", 39, WHITE, 510)
    text(c, 55, 321, "more context.", "JakartaBold", 39, WHITE, 510)
    text(c, 56, 277, "Get SceneTrace, the free, read-only OBS plugin.", "DM", 16, PALE, 575)
    rounded(c, 55, 204, 262, 48, 11, colors.HexColor("#A98FF7"))
    text(c, 75, 222, "GET SCENETRACE", "DMBold", 12.5, DARK)
    arrow(c, 278, 228, DARK)
    c.linkURL(DOWNLOAD, (55, 204, 317, 252), relative=0, thickness=0)
    text(c, 56, 174, DISPLAY_URL, "DMMedium", 11.5, colors.HexColor("#D4C9FA"), 420)
    c.linkURL(RELEASE, (56, 170, 480, 189), relative=0, thickness=0)

    # QR links to the public release page rather than initiating a download.
    rounded(c, 552, 160, 104, 104, 8, WHITE)
    c.drawImage(ImageReader(str(qr_path)), 555, 163, 98, 98, mask="auto")
    text(c, 553, 142, "SCAN FOR DOWNLOAD", "DMBold", 9.2, colors.HexColor("#D7D2E5"), 180)
    c.linkURL(RELEASE, (552, 160, 656, 264), relative=0, thickness=0)
    line(c, 56, 108, 690, 108, colors.HexColor("#514D61"), 0.8)
    text(c, 56, 80, "Windows 10/11 x64  •  Built and tested with OBS Studio 33.0.1", "DMMedium", 11.2,
         colors.HexColor("#DBD8E5"), 635)
    text(c, 56, 61, "Unsigned. Other versions unverified; test offline before going live.", "DM", 11.2,
         colors.HexColor("#BFBCCD"), 635)
    text(c, 56, 42, "Studio images are AI-generated illustrations.", "DM", 10.2,
         colors.HexColor("#AFAABB"), 635)
    c.showPage()


def main() -> None:
    HERE.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="scenetrace-pdf-") as directory:
        temp = Path(directory)
        setup_fonts(temp)
        cover_path, photo_path, qr_path = make_images(temp)
        c = canvas.Canvas(str(OUT), pagesize=(W, H), pdfVersion=(1, 4), pageCompression=1)
        c.setTitle("SceneTrace — a scene-aware OBS performance diary")
        c.setAuthor("The Creator Toolkit")
        c.setSubject("Five-scene promotional presentation for SceneTrace, a read-only OBS plugin")
        c.setKeywords("SceneTrace, OBS Studio, streaming, advertisement, presentation")
        cover(c, cover_path)
        scene_context(c)
        signals(c)
        workflow(c, photo_path)
        call_to_action(c, qr_path)
        c.save()
    print(f"Created {OUT} ({OUT.stat().st_size:,} bytes)")


if __name__ == "__main__":
    main()
