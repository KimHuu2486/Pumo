// Purpose: Build minimal JPEG, PNG and WebP headers with chosen frame dimensions for avatar tests.
using System.Buffers.Binary;
using System.Text;

namespace Pumo.Api.Tests;

/// <summary>Header-only image samples; they carry just enough structure to declare a type and a frame size.</summary>
internal static class AvatarImageSamples
{
    /// <summary>PNG signature followed by the IHDR chunk header and its dimensions.</summary>
    public static byte[] Png(int width, int height)
    {
        var bytes = new byte[33];
        byte[] signature = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
        signature.CopyTo(bytes, 0);
        BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(8), 13);
        Encoding.ASCII.GetBytes("IHDR").CopyTo(bytes, 12);
        BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(16), (uint)width);
        BinaryPrimitives.WriteUInt32BigEndian(bytes.AsSpan(20), (uint)height);
        return bytes;
    }

    /// <summary>JPEG with a metadata segment before the start-of-frame segment, as browser encoders emit.</summary>
    public static byte[] Jpeg(int width, int height, byte frameMarker = 0xC0)
    {
        byte[] bytes =
        [
            0xFF, 0xD8,
            0xFF, 0xE2, 0x00, 0x06, 0x01, 0x02, 0x03, 0x04,
            0xFF, frameMarker, 0x00, 0x0B, 0x08, 0, 0, 0, 0, 0x01, 0x01, 0x11, 0x00,
            0xFF, 0xD9
        ];
        BinaryPrimitives.WriteUInt16BigEndian(bytes.AsSpan(15), (ushort)height);
        BinaryPrimitives.WriteUInt16BigEndian(bytes.AsSpan(17), (ushort)width);
        return bytes;
    }

    /// <summary>Lossy WebP: a VP8 key frame header.</summary>
    public static byte[] WebpLossy(int width, int height, int totalBytes = 30)
    {
        var bytes = Riff("VP8 ", totalBytes);
        byte[] startCode = [0x9D, 0x01, 0x2A];
        startCode.CopyTo(bytes, 23);
        BinaryPrimitives.WriteUInt16LittleEndian(bytes.AsSpan(26), (ushort)width);
        BinaryPrimitives.WriteUInt16LittleEndian(bytes.AsSpan(28), (ushort)height);
        return bytes;
    }

    /// <summary>Lossless WebP: a VP8L signature followed by the packed 14-bit dimensions.</summary>
    public static byte[] WebpLossless(int width, int height)
    {
        var bytes = Riff("VP8L", 30);
        bytes[20] = 0x2F;
        BinaryPrimitives.WriteUInt32LittleEndian(bytes.AsSpan(21), (uint)(width - 1) | ((uint)(height - 1) << 14));
        return bytes;
    }

    /// <summary>Extended WebP: a valid VP8X chunk followed by a matching VP8L image chunk.</summary>
    public static byte[] WebpExtended(int width, int height) =>
        WebpVp8x(width, height, flags: 0, Vp8lChunk(width, height));

    /// <summary>Builds a RIFF/WEBP container with a VP8X header and caller-supplied sub-chunks.</summary>
    public static byte[] WebpVp8x(
        int canvasW,
        int canvasH,
        byte flags,
        params (string FourCc, byte[] Payload)[] chunks) =>
        WebpVp8xWithHeaderSize(canvasW, canvasH, flags, vp8xChunkSize: 10, chunks);

    /// <summary>Builds a RIFF/WEBP container with a custom VP8X chunk size field for malformed-header tests.</summary>
    public static byte[] WebpVp8xWithHeaderSize(
        int canvasW,
        int canvasH,
        byte flags,
        uint vp8xChunkSize,
        params (string FourCc, byte[] Payload)[] chunks)
    {
        using var stream = new MemoryStream();
        stream.Write(Encoding.ASCII.GetBytes("RIFF"));
        stream.Write(new byte[4]); // placeholder RIFF size
        stream.Write(Encoding.ASCII.GetBytes("WEBP"));
        stream.Write(Encoding.ASCII.GetBytes("VP8X"));
        var sizeBuf = new byte[4];
        BinaryPrimitives.WriteUInt32LittleEndian(sizeBuf, vp8xChunkSize);
        stream.Write(sizeBuf);
        var vp8xPayload = new byte[10];
        vp8xPayload[0] = flags;
        WriteUInt24(vp8xPayload.AsSpan(4), canvasW - 1);
        WriteUInt24(vp8xPayload.AsSpan(7), canvasH - 1);
        stream.Write(vp8xPayload);

        foreach (var (fourCc, payload) in chunks)
        {
            stream.Write(Encoding.ASCII.GetBytes(fourCc));
            BinaryPrimitives.WriteUInt32LittleEndian(sizeBuf, (uint)payload.Length);
            stream.Write(sizeBuf);
            stream.Write(payload);
            if ((payload.Length & 1) == 1)
            {
                stream.WriteByte(0);
            }
        }

        var result = stream.ToArray();
        BinaryPrimitives.WriteUInt32LittleEndian(result.AsSpan(4), (uint)(result.Length - 8));
        return result;
    }

    /// <summary>Builds a minimal VP8 lossy key-frame sub-chunk payload with given dimensions.</summary>
    public static (string FourCc, byte[] Payload) Vp8Chunk(int width, int height)
    {
        var payload = new byte[10];
        payload[0] = 0x00; // key frame (bit 0 clear)
        payload[3] = 0x9D;
        payload[4] = 0x01;
        payload[5] = 0x2A;
        BinaryPrimitives.WriteUInt16LittleEndian(payload.AsSpan(6), (ushort)width);
        BinaryPrimitives.WriteUInt16LittleEndian(payload.AsSpan(8), (ushort)height);
        return ("VP8 ", payload);
    }

    /// <summary>Builds a minimal VP8L lossless sub-chunk payload with given dimensions.</summary>
    public static (string FourCc, byte[] Payload) Vp8lChunk(int width, int height)
    {
        var payload = new byte[5];
        payload[0] = 0x2F;
        BinaryPrimitives.WriteUInt32LittleEndian(
            payload.AsSpan(1),
            (uint)(width - 1) | ((uint)(height - 1) << 14));
        return ("VP8L", payload);
    }

    /// <summary>Builds a minimal odd-sized ALPH sub-chunk to exercise RIFF 2-byte padding.</summary>
    public static (string FourCc, byte[] Payload) AlphChunk() =>
        ("ALPH", [0x00, 0x01, 0x02]);

    private static byte[] Riff(string chunk, int totalBytes)
    {
        var bytes = new byte[totalBytes];
        Encoding.ASCII.GetBytes("RIFF").CopyTo(bytes, 0);
        BinaryPrimitives.WriteUInt32LittleEndian(bytes.AsSpan(4), (uint)(totalBytes - 8));
        Encoding.ASCII.GetBytes("WEBP").CopyTo(bytes, 8);
        Encoding.ASCII.GetBytes(chunk).CopyTo(bytes, 12);
        return bytes;
    }

    private static void WriteUInt24(Span<byte> target, int value)
    {
        target[0] = (byte)value;
        target[1] = (byte)(value >> 8);
        target[2] = (byte)(value >> 16);
    }
}
