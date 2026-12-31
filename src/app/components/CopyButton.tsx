import { Check, Copy, X } from 'lucide-react';
import { useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { writeClipboard } from '../copy-text';
import { cn } from '../lib/utils';
import { Button } from './ui/button';
import { TooltipTrigger } from './ui/tooltip';

const outcomeDuration = 1_500;

interface CopyButtonProps extends Omit<ComponentProps<typeof Button>, 'onClick' | 'children'> {
  readonly text: string;
  /** What is copied, as the announcement starts: "Title" in "Title copied". */
  readonly name: string;
  /** What the button does, e.g. "Copy title": its text, or the tooltip of an icon-only button. */
  readonly label: string;
  readonly iconOnly?: boolean;
  /** Shown beside the icon of an icon-only button, e.g. "v3" to tell two of them apart. */
  readonly mark?: ReactNode;
  /** Replaces the label as the tooltip of an icon-only button. */
  readonly tooltip?: string;
}

/** Copies `text` and confirms it in place, so no notice covers what is copied next. */
export function CopyButton({
  text,
  name,
  label,
  iconOnly = false,
  mark,
  tooltip = label,
  className,
  ...props
}: CopyButtonProps) {
  const [outcome, setOutcome] = useState<{ readonly text: string; readonly copied: boolean }>();
  useEffect(() => {
    if (!outcome) return;
    const timer = window.setTimeout(() => setOutcome(undefined), outcomeDuration);
    return () => window.clearTimeout(timer);
  }, [outcome]);
  // Another version's value may take this one's place meanwhile.
  const copied = outcome?.text === text ? outcome.copied : undefined;
  const Icon = copied === undefined ? Copy : copied ? Check : X;
  const button: ComponentProps<typeof Button> = {
    ...props,
    // Keeps a button that appears on hover in sight while it confirms.
    className: cn(className, copied !== undefined && 'opacity-100'),
    onClick: () => void writeClipboard(text).then((ok) => setOutcome({ text, copied: ok })),
  };
  const icon = (
    <Icon
      size={13}
      aria-hidden="true"
      className={copied === undefined ? undefined : copied ? 'text-primary' : 'text-destructive'}
    />
  );
  const announcement =
    copied === undefined ? undefined : copied ? `${name} copied` : `${name} couldn’t be copied`;
  return (
    <>
      {iconOnly ? (
        <TooltipTrigger
          text={announcement ?? tooltip}
          aria-label={label}
          render={<Button {...button} />}
        >
          {icon} {mark}
        </TooltipTrigger>
      ) : (
        <Button {...button}>
          {icon} {label}
        </Button>
      )}
      <span className="sr-only" role="status">
        {announcement}
      </span>
    </>
  );
}
