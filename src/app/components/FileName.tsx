// Up to this length the last segment stays whole; a longer one keeps only its end.
const wholeSegment = 26;
const keptEnd = 18;

/** A file name whose end stays readable when it does not fit: folders are cut first. */
export function FileName({ name }: { readonly name: string }) {
  const segment = name.length - (name.lastIndexOf('/') + 1);
  const end = name.length - (segment <= wholeSegment ? segment : keptEnd);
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
