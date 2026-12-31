/**
 * The width that shows a column's header and every value on the table's page, in pixels. `header`
 * is the column's header cell; rows of related tables don't count.
 */
export function fittingColumnWidth(header: HTMLTableCellElement): number {
  const table = header.closest('table');
  const cells = [...(table?.rows ?? [])]
    .filter((row) => row.dataset.gridRow !== undefined)
    .flatMap((row) => row.cells[header.cellIndex] ?? []);
  // Copies of each cell's content, free to take the width they want, in the cell's own style.
  const copies = cells.map((cell) => {
    const copy = document.createElement('div');
    copy.style.cssText = 'position:absolute;visibility:hidden;width:max-content';
    copy.append(...[...cell.childNodes].map((node) => node.cloneNode(true)));
    cell.append(copy);
    return copy;
  });
  const widths = copies.map((copy, index) => {
    const { paddingLeft, paddingRight } = getComputedStyle(cells[index]!);
    return copy.offsetWidth + Number.parseFloat(paddingLeft) + Number.parseFloat(paddingRight);
  });
  copies.forEach((copy) => copy.remove());
  // Text is measured in fractions of a pixel, and a column a hair too narrow cuts it off.
  return Math.ceil(Math.max(0, ...widths)) + 1;
}
