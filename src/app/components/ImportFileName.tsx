import { TooltipTrigger } from './ui/tooltip';

// Shorter names fit wherever a file name is shown.
const cutLength = 24;

/** The checked file's name on one line; a long one is cut off and shown whole in a tooltip. */
export function ImportFileName({ name }: { readonly name: string }) {
  return (
    <TooltipTrigger
      text={name.length > cutLength ? name : undefined}
      render={<span className="max-w-[36ch] truncate" />}
    >
      {name}
    </TooltipTrigger>
  );
}
