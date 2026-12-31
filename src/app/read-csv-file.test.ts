import { describe, expect, it } from 'vitest';
import { readCsvFile } from './read-csv-file';

describe('reading a chosen CSV file', () => {
  it.each([
    ['a workbook', new File([new Uint8Array([0x50, 0x4b, 3, 4, 20])], 'stores.xlsx')],
    ['UTF-16 text', new File([new Uint8Array([0xff, 0xfe, 0x6e, 0, 0x61, 0])], 'stores.csv')],
  ])('refuses %s', async (_, file) => {
    expect(await readCsvFile(file)).toEqual({
      problem: `${file.name} isn’t a CSV file.`,
      recovery: 'In Excel, use Save As → CSV UTF-8.',
    });
  });

  it('says when a file can’t be read, e.g. because it moved', async () => {
    const file = new File(['PK,name'], 'stores.csv');
    file.text = () => Promise.reject(new DOMException('Gone', 'NotReadableError'));
    expect(await readCsvFile(file)).toHaveProperty('problem', 'stores.csv couldn’t be read.');
  });

  it('refuses an empty file, and reads any other text', async () => {
    expect(await readCsvFile(new File([], 'stores.csv'))).toEqual({
      problem: 'stores.csv is empty.',
    });
    expect(await readCsvFile(new File(['PK,name\n1,Café'], 'stores.csv'))).toEqual({
      text: 'PK,name\n1,Café',
    });
  });
});
