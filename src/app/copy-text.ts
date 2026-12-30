import { toast } from 'sonner';

/** Copies text to the clipboard and returns whether it worked; never throws. */
export async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Copies text to the clipboard and reports the outcome in a toast; never throws. */
export async function copyText(text: string, successTitle: string, description?: string) {
  if (!(await writeClipboard(text))) {
    toast.error('Could not copy to clipboard');
    return;
  }
  toast.success(successTitle, description ? { description } : undefined);
}
