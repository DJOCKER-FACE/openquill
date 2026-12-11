export async function copyPlainText(
  document: Document,
  text: string,
): Promise<boolean> {
  try {
    const clipboard = document.defaultView?.navigator.clipboard;
    if (clipboard) {
      await clipboard.writeText(text);
      return true;
    }
  } catch {
    // Clipboard API access depends on site and browser permission.
  }
  let copied = false;
  function write(event: ClipboardEvent) {
    if (!event.clipboardData) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    event.clipboardData.setData('text/plain', text);
    copied = true;
  }
  document.addEventListener('copy', write, true);
  try {
    document.execCommand('copy');
  } catch {
    copied = false;
  } finally {
    document.removeEventListener('copy', write, true);
  }
  return copied;
}
