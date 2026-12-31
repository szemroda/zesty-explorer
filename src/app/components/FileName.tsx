const keptLength = 26;

// How much of the end stays: the last segment with its folder, or alone, or as much as fits.
function keptEnd(name: string): number {
  const folder = name.lastIndexOf('/', name.lastIndexOf('/') - 1);
  const starts = [folder, name.lastIndexOf('/')].filter((start) => start >= 0);
  return (
    starts.map((start) => name.length - start).find((length) => length <= keptLength) ??
    Math.min(name.length, keptLength)
  );
}

/** A file name whose end stays readable when it does not fit: folders are cut first. */
export function FileName({ name }: { readonly name: string }) {
  const end = name.length - keptEnd(name);
  return (
    <>
      <span className="flex max-w-full min-w-0 whitespace-pre" aria-hidden="true">
        <span className="truncate" data-cut-part="">
          {name.slice(0, end)}
        </span>
        <span className="shrink-0">{name.slice(end)}</span>
      </span>
      {/* Assistive technology would read a space between the parts. */}
      <span className="sr-only select-none">{name}</span>
    </>
  );
}
