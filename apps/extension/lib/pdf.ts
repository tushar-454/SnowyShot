/**
 * A minimal single-page PDF writer. The page is sized to the image and the
 * image is embedded as a DCT (JPEG) stream, so no PDF library is needed and
 * nothing leaves the extension.
 */

const encoder = new TextEncoder();
const points = (pixels: number) => Math.min(14_400, Math.max(1, pixels * 0.75));
const number = (value: number) => String(Math.round(value * 100) / 100);

function assertJpeg(jpeg: Uint8Array) {
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8)
    throw new Error("The image is not a JPEG.");
}

export function pdfFromJpeg(jpeg: Uint8Array, width: number, height: number) {
  assertJpeg(jpeg);
  if (!Number.isInteger(width) || !Number.isInteger(height))
    throw new Error("The image dimensions are invalid.");
  if (width < 1 || height < 1)
    throw new Error("The image dimensions are invalid.");
  const pageWidth = number(points(width));
  const pageHeight = number(points(height));
  const content = `q ${pageWidth} 0 0 ${pageHeight} 0 0 cm /Im0 Do Q`;
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (chunk: Uint8Array | string) => {
    const bytes = typeof chunk === "string" ? encoder.encode(chunk) : chunk;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (id: number, body: Uint8Array | string, stream?: string) => {
    offsets[id] = length;
    push(`${id} 0 obj\n`);
    if (stream === undefined) {
      push(body);
      push("\nendobj\n");
      return;
    }
    push(
      `<< ${stream} /Length ${typeof body === "string" ? encoder.encode(body).length : body.length} >>\nstream\n`,
    );
    push(body);
    push("\nendstream\nendobj\n");
  };
  push("%PDF-1.4\n%âãÏÓ\n");
  object(1, "<< /Type /Catalog /Pages 2 0 R >>");
  object(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  object(
    3,
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`,
  );
  object(
    4,
    jpeg,
    `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`,
  );
  object(5, content, "");
  object(6, "<< /Producer (SnowyShot) /Title (SnowyShot Screenshot) >>");
  const xref = length;
  push(`xref\n0 7\n0000000000 65535 f \n`);
  for (let id = 1; id <= 6; id++)
    push(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  push(
    `trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`,
  );
  const output = new Uint8Array(length);
  let position = 0;
  for (const chunk of chunks) {
    output.set(chunk, position);
    position += chunk.length;
  }
  return output;
}

/** Flattens an image onto white and returns it as a one-page PDF. */
export async function pdfFromImage(image: Blob, quality = 0.92) {
  const bitmap = await createImageBitmap(image);
  try {
    if (bitmap.width * bitmap.height > 60_000_000)
      throw new Error("The screenshot is too large for a PDF.");
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("The PDF canvas is unavailable.");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, bitmap.width, bitmap.height);
    context.drawImage(bitmap, 0, 0);
    const jpeg = new Uint8Array(
      await (
        await canvas.convertToBlob({ type: "image/jpeg", quality })
      ).arrayBuffer(),
    );
    return new Blob(
      [pdfFromJpeg(jpeg, bitmap.width, bitmap.height).buffer as ArrayBuffer],
      { type: "application/pdf" },
    );
  } finally {
    bitmap.close();
  }
}
