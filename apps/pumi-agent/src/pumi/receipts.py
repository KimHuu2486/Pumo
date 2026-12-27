"""Reduce outbound receipt bytes without changing the uploaded image or its identity."""

import asyncio
import struct
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO

from PIL import Image

from pumi.schemas import ReceiptRequest

# A cancelled HTTP request cannot interrupt native image decoding. Keep the worker
# bound even during cancellation, and never block the FastAPI event loop.
_WORKER = ThreadPoolExecutor(max_workers=1, thread_name_prefix="receipt")
_THRESHOLD = 256 * 1024
_LONG_EDGE = 2048


async def optimize_receipt(payload: ReceiptRequest) -> ReceiptRequest:
    """Prepare a large payload for OCR off the event loop.

    Returns: The smaller image or the original receipt.
    """
    if len(payload.image) < _THRESHOLD:
        return payload
    return await asyncio.get_running_loop().run_in_executor(_WORKER, _resize, payload)


def _resize(payload: ReceiptRequest) -> ReceiptRequest:
    """Bound decoded pixels and preserve the original payload for unsupported images.

    Returns: A smaller receipt with the same MIME type when available.
    """
    fmt = "JPEG" if payload.mime == "image/jpeg" else "PNG"
    try:
        with BytesIO(payload.image) as source, Image.open(source, formats=[fmt]) as image:
            if image.mode not in ("RGB", "L", "RGBA") or getattr(image, "is_animated", False):
                return payload
            if image.getexif().get(274, 1) != 1 or "transparency" in image.info:
                return payload
            if max(image.size) > _LONG_EDGE:
                # Avoid shrinking narrow thermal receipts until the text is illegible.
                if min(image.size) * _LONG_EDGE < 960 * max(image.size):
                    return payload
            elif fmt == "JPEG":
                return payload
            if fmt == "JPEG" and image.width * image.height > 5_000_000:
                # Ask libjpeg to subsample camera photos before allocating the raster.
                scale = 2
                while scale < 8 and max(image.size) >= 3840 * scale:
                    scale *= 2
                if min(image.size) < 960 * scale or max(image.size) < 1920 * scale:
                    return payload
                image.draft(image.mode, (image.width // scale, image.height // scale))
            if image.width * image.height > 5_000_000:
                return payload
            image.thumbnail((_LONG_EDGE, _LONG_EDGE), Image.Resampling.LANCZOS)
            with BytesIO() as result:
                image.save(result, format=fmt, quality=90, compress_level=2)
                if result.tell() < len(payload.image):
                    return ReceiptRequest(mime=payload.mime, image=bytearray(result.getbuffer()))
    except (
        OSError,
        ValueError,
        SyntaxError,
        OverflowError,
        struct.error,
        Image.DecompressionBombError,
    ):
        # Optimization must not turn a provider-readable receipt into a failed upload.
        pass
    return payload
