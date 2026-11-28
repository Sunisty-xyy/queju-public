from __future__ import annotations

import argparse
from pathlib import Path

from PIL import Image, ImageDraw


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Normalize one square table surface into the fixed table asset directory.",
    )
    parser.add_argument("source", type=Path)
    parser.add_argument("target", type=Path)
    parser.add_argument("--size", type=int, default=1024)
    args = parser.parse_args()

    with Image.open(args.source) as source:
        surface = source.convert("RGBA")
        for point in (
            (0, 0),
            (surface.width - 1, 0),
            (0, surface.height - 1),
            (surface.width - 1, surface.height - 1),
        ):
            ImageDraw.floodfill(surface, point, (0, 0, 0, 0), thresh=26)
        if surface.width != surface.height:
            raise SystemExit(f"table surface must be square: {surface.width}x{surface.height}")
        surface = surface.resize((args.size, args.size), Image.Resampling.LANCZOS)
        args.target.parent.mkdir(parents=True, exist_ok=True)
        surface.save(args.target, format="PNG", optimize=True)
        print(f"{args.target} {surface.width}x{surface.height}")


if __name__ == "__main__":
    main()
