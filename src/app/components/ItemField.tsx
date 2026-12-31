// How item history names a field, shows a value the table shows by name, and copies a value.
import { cn } from '../lib/utils';
import { CopyButton } from './CopyButton';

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

/** Copies a stored value: text as it is, anything else as JSON. */
export function CopyFieldValue({
  copyName,
  value,
  version,
  className,
}: {
  /** What is copied, from ItemFieldPresentation.copyName. */
  readonly copyName: string;
  readonly value: unknown;
  /** Set where values of several versions can be copied. */
  readonly version?: number;
  readonly className?: string;
}) {
  return (
    <CopyButton
      iconOnly
      variant="ghost"
      size={version === undefined ? 'icon-xs' : 'sm'}
      className={cn(version !== undefined && 'h-6 px-2 text-[11px]', className)}
      mark={version === undefined ? undefined : `v${version}`}
      text={typeof value === 'string' ? value : (JSON.stringify(value, null, 2) ?? '')}
      name={copyName}
      label={`Copy ${copyName}${version === undefined ? '' : ` from v${version}`}`}
    />
  );
}
