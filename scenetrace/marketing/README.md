# SceneTrace promotional deck

- `SceneTrace-HeyGen-Advertisement.pdf` is a five-scene, 16:9 PDF for upload to HeyGen.
- `SceneTrace-HeyGen-Narration.txt` contains optional narration for the five slides.
- `assets/` contains the AI-generated illustrative studio images. The dock preview in the PDF is a vector illustration with sample data, not a screenshot.

The final slide links to the public SceneTrace Windows download and includes a QR code for the Creator Toolkit releases page. If the release URL or compatibility changes, update `build_pdf.py` and rebuild the PDF.

## Rebuild

With Python 3, install `reportlab`, `pillow`, `fonttools`, `brotli`, and `qrcode`, then run:

```sh
python3 scenetrace/marketing/build_pdf.py
```

The script uses the fonts and their licenses in `website/assets/fonts/` and writes the PDF beside itself.
