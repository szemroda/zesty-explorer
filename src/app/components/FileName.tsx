const keptLength = 26;

/**
 * A file name whose end stays readable when it does not fit: folders are cut first. It needs a
 * `@container` around it, whose width it cuts to whole letters, so no gap follows the ellipsis.
 */
export function FileName({ name }: { readonly name: string }) {
  return (
    <>
      <span className="flex max-w-full min-w-0 whitespace-pre" aria-hidden="true">
        <span className="max-w-[calc(round(down,100cqw-26ch,1ch)+1px)] truncate" data-cut-part="">
          {name.slice(0, -keptLength)}
        </span>
        <span className="shrink-0">{name.slice(-keptLength)}</span>
      </span>
      {/* Assistive technology would read a space between the parts. */}
      <span className="sr-only select-none">{name}</span>
    </>
  );
}
