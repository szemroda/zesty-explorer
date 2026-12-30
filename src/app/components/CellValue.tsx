import { formatContentValue } from '../content-item-presentation';
import { parseRichText } from '../rich-text';
import { cn } from '../lib/utils';
import { RichTextCell } from './RichText';

interface CellValueProps {
  readonly value: unknown;
  /** Show a string value as formatted WYSIWYG HTML; markup that shows nothing reads as empty. */
  readonly richText: boolean;
  /** Text to show instead of the stored value, from cellText. */
  readonly text?: string | undefined;
}

/** A field's value on one line. <ClippedTextPreview /> previews what the cell cuts off. */
export function CellValue({ value, richText, text: shown }: CellValueProps) {
  if (richText && typeof value === 'string') {
    const body = parseRichText(value);
    if (body) return <RichTextCell html={value} body={body} />;
  }
  const text = shown ?? formatContentValue(value);
  return (
    <span
      data-cell-text=""
      data-json={typeof value === 'object' && value !== null && !shown ? '' : undefined}
      className={cn(
        'block truncate text-xs data-clipped:cursor-pointer data-clipped:hover:text-content-hover',
        text.length >= 56 && 'max-w-[440px]',
      )}
    >
      {text}
    </span>
  );
}
