// Purpose: Read the declared frame size of JPEG, PNG and WebP avatars from their headers without decoding pixels.
using System.Buffers.Binary;

namespace Pumo.Identity;

/// <summary>Header-only frame size reader for the image types accepted as avatars.</summary>
public static class AvatarImageInspector
{
    /// <summary>Reads the frame size declared by an image header.</summary>
    /// <param name="bytes">Raw image bytes.</param>
    /// <param name="contentType">Type detected from the file signature.</param>
    /// <param name="width">Frame width in pixels when the method returns true.</param>
    /// <param name="height">Frame height in pixels when the method returns true.</param>
    /// <returns>True when the header declares a non-zero width and height.</returns>
    public static bool TryReadDimensions(ReadOnlySpan<byte> bytes, string contentType, out int width, out int height)
    {
        (width, height) = contentType switch
        {
            "image/png" => ReadPng(bytes),
            "image/jpeg" => ReadJpeg(bytes),
            "image/webp" => ReadWebp(bytes),
            _ => default
        };

        return width > 0 && height > 0;
    }

    private static (int Width, int Height) ReadPng(ReadOnlySpan<byte> bytes)
    {
        // IHDR is required to be the first chunk, right after the 8-byte signature.
        if (bytes.Length < 24 || !bytes.Slice(12, 4).SequenceEqual("IHDR"u8))
        {
            return default;
        }

        return (BinaryPrimitives.ReadInt32BigEndian(bytes[16..]), BinaryPrimitives.ReadInt32BigEndian(bytes[20..]));
    }

    private static (int Width, int Height) ReadJpeg(ReadOnlySpan<byte> bytes)
    {
        var offset = 2;
        while (offset + 1 < bytes.Length && bytes[offset] == 0xFF)
        {
            var marker = bytes[offset + 1];
            if (marker == 0xFF)
            {
                offset++; // Fill byte before a marker.
                continue;
            }

            offset += 2;
            if (marker == 0x01 || marker is >= 0xD0 and <= 0xD8)
            {
                continue; // Markers without a payload.
            }

            // End of image or start of scan: no frame header can follow in a readable position.
            if (marker is 0xD9 or 0xDA || offset + 2 > bytes.Length)
            {
                return default;
            }

            var length = BinaryPrimitives.ReadUInt16BigEndian(bytes[offset..]);

            // SOF0-SOF15, excluding DHT (C4), JPG (C8) and DAC (CC).
            if (marker is >= 0xC0 and <= 0xCF and not (0xC4 or 0xC8 or 0xCC))
            {
                return length < 7 || offset + 7 > bytes.Length
                    ? default
                    : (BinaryPrimitives.ReadUInt16BigEndian(bytes[(offset + 5)..]), BinaryPrimitives.ReadUInt16BigEndian(bytes[(offset + 3)..]));
            }

            if (length < 2)
            {
                return default;
            }

            offset += length;
        }

        return default;
    }

    private static (int Width, int Height) ReadWebp(ReadOnlySpan<byte> bytes)
    {
        if (bytes.Length < 25)
        {
            return default;
        }

        var chunk = bytes.Slice(12, 4);
        if (chunk.SequenceEqual("VP8L"u8))
        {
            if (bytes[20] != 0x2F)
            {
                return default;
            }

            var packed = BinaryPrimitives.ReadUInt32LittleEndian(bytes[21..]);
            return ((int)(packed & 0x3FFF) + 1, (int)((packed >> 14) & 0x3FFF) + 1);
        }

        if (bytes.Length < 30)
        {
            return default;
        }

        if (chunk.SequenceEqual("VP8X"u8))
        {
            return (ReadUInt24(bytes[24..]) + 1, ReadUInt24(bytes[27..]) + 1);
        }

        // A still VP8 image is a key frame (low bit clear) that carries the start code before its size.
        if (!chunk.SequenceEqual("VP8 "u8) || (bytes[20] & 0x01) != 0 || bytes[23] != 0x9D || bytes[24] != 0x01 || bytes[25] != 0x2A)
        {
            return default;
        }

        return (
            BinaryPrimitives.ReadUInt16LittleEndian(bytes[26..]) & 0x3FFF,
            BinaryPrimitives.ReadUInt16LittleEndian(bytes[28..]) & 0x3FFF);
    }

    private static int ReadUInt24(ReadOnlySpan<byte> bytes) => bytes[0] | (bytes[1] << 8) | (bytes[2] << 16);
}
