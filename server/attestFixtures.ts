/**
 * Shared fixtures for the Sign & Attest suites. Test-only: imported by `*.test.ts` files and by nothing
 * in production (the `boardFixtures.ts` convention).
 */

/**
 * A synthetic JPEG: SOI · APP0 (JFIF) · SOF (8-bit, height × width, n components) · SOS · placeholder
 * scan data · EOI. It is exactly what the signed-PDF renderer reads — the frame header — and the renderer
 * embeds the sealed bytes unchanged without decoding a pixel, so a header-valid file exercises everything
 * it does. There is no image encoder in the tree to make a "real" one, and a real one would add nothing.
 */
export function syntheticJpeg(width: number, height: number, components: 1 | 3 = 3, frame = 0xc0): Buffer {
  const app0 = [0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00];
  const comps = Array.from({ length: components }, (_, i) => [i + 1, 0x11, 0x00]).flat();
  const sof = [0xff, frame, 0x00, 8 + 3 * components, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, components, ...comps];
  const sos = [0xff, 0xda, 0x00, 6 + 2 * components, components, ...Array.from({ length: components }, (_, i) => [i + 1, 0x00]).flat(), 0x00, 0x3f, 0x00];
  return Buffer.from([0xff, 0xd8, ...app0, ...sof, ...sos, 0x12, 0x34, 0x56, 0x78, 0x9a, 0xff, 0xd9]);
}
