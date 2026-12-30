// How item history names a field and shows a value the table shows by name.

/** A field's label as in the table, with the API name developers use when it differs. */
export function FieldName({
  name,
  label = name,
}: {
  readonly name: string;
  readonly label?: string | undefined;
}) {
  if (label === name) return <span className="text-muted-foreground">{name}</span>;
  return (
    <>
      <span className="block font-medium text-foreground">{label}</span>
      <span className="block font-mono text-[11px] leading-4 text-muted-foreground">{name}</span>
    </>
  );
}

/** What the table shows, e.g. a related item's name or Yes, followed by the stored value. */
export function ShownFieldValue({
  shown,
  stored,
}: {
  readonly shown: string;
  readonly stored: unknown;
}) {
  return (
    <>
      {shown} <span className="font-mono text-[11px] text-muted-foreground">{String(stored)}</span>
    </>
  );
}
