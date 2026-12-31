import { AlertCircle, CheckCircle2, Info, Loader2, TriangleAlert } from 'lucide-react';
import { useRef } from 'react';
import { Toaster as Sonner, type ToasterProps } from 'sonner';

/** Sonner keeps notices open while the pointer is over them; this makes focus count the same. */
function pointAt(notice: EventTarget, type: 'mousemove' | 'mouseout') {
  notice.dispatchEvent(new MouseEvent(type, { bubbles: true }));
}

/**
 * The app's notices. Tab passes through them, and pressing a notice's button returns focus to
 * where it was, before the button's action may move it.
 */
function Toaster(props: ToasterProps) {
  const cameFrom = useRef<EventTarget>(null);
  return (
    <div
      className="contents"
      onFocusCapture={(event) => {
        // Sonner would send focus back whenever it leaves, so Tab could never go past a notice.
        event.stopPropagation();
        if (event.currentTarget.contains(event.relatedTarget)) return;
        cameFrom.current = event.relatedTarget;
        pointAt(event.target, 'mousemove');
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) pointAt(event.target, 'mouseout');
      }}
      onClickCapture={(event) => {
        const { current } = cameFrom;
        if (current instanceof HTMLElement && current.isConnected) {
          current.focus({ preventScroll: true });
        } else if (event.target instanceof HTMLElement) event.target.blur();
      }}
    >
      <Sonner
        theme="dark"
        position="bottom-right"
        icons={{
          success: <CheckCircle2 className="size-4" />,
          info: <Info className="size-4" />,
          warning: <TriangleAlert className="size-4" />,
          error: <AlertCircle className="size-4" />,
          loading: <Loader2 className="size-4 animate-spin" />,
        }}
        toastOptions={{
          classNames: {
            toast: '!border-border !bg-popover !text-popover-foreground',
            description: '!text-muted-foreground',
            actionButton: '!bg-primary !text-primary-foreground',
          },
        }}
        {...props}
      />
    </div>
  );
}

export { Toaster };
