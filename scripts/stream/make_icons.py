"""The app's icons (public/icons): two pines on the page's dark ground, inside the circle that a masked icon keeps. <python with Pillow> -I scripts/stream/make_icons.py"""
import os
from PIL import Image, ImageDraw
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'public', 'icons'); N = 2048; im = Image.new('RGB', (N, N), '#141c18'); d = ImageDraw.Draw(im)


def pine(x, foot, h, colour, dark):
    w = h * 0.5; d.rectangle([x - h * 0.035, foot - h * 0.16, x + h * 0.035, foot], fill='#8a6a48')
    for i, (top, size) in enumerate(((0.52, 1.0), (0.76, 0.78), (1.0, 0.56))): y = foot - h * top; t = h * 0.42 * (0.8 + 0.2 * size); d.polygon([(x, y), (x - w * size / 2, y + t), (x + w * size / 2, y + t)], fill=colour); d.polygon([(x, y), (x, y + t), (x + w * size / 2, y + t)], fill=dark)


pine(N * 0.63, N * 0.74, N * 0.40, '#1f8f4d', '#187640'); pine(N * 0.43, N * 0.78, N * 0.58, '#3ddc84', '#27b565'); d.line([(N * 0.22, N * 0.78), (N * 0.78, N * 0.78)], fill='#5c6f64', width=N // 64)
os.makedirs(OUT, exist_ok=True); [im.resize((n, n), Image.LANCZOS).save(os.path.join(OUT, f'icon-{n}.png'), optimize=True) for n in (192, 512)]
