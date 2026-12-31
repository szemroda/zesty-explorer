/** A chosen file's text, or why it can't be checked. */
type CsvFileText =
  { readonly text: string } | { readonly problem: string; readonly recovery?: string };

const zipSignature = [0x50, 0x4b, 0x03, 0x04]; // .xlsx, .ods and .zip

/** Reads a file as UTF-8, like Zesty's importer, unless it is empty or not text. */
export async function readCsvFile(file: File): Promise<CsvFileText> {
  if (file.size === 0) return { problem: `${file.name} is empty.` };
  const text = await file.text().catch(() => undefined);
  if (text === undefined) {
    return {
      problem: `${file.name} couldn’t be read.`,
      recovery: 'It may have changed or moved. Choose it again.',
    };
  }
  const start = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  if (start.includes(0) || zipSignature.every((byte, index) => start[index] === byte)) {
    return {
      problem: `${file.name} isn’t a CSV file.`,
      recovery: 'In Excel, use Save As → CSV UTF-8.',
    };
  }
  return { text };
}
