// Keeps Tab inside an open layer (a full-screen web, a slide-in menu): from the last item Tab goes
// to the first, and from the first Shift+Tab goes to the last. Shared by Define Your Path's full
// screen web (PathWeb.vue) and the account menu's phone panel (openspec account-navigation).

/** What can take focus inside a layer. */
export const FOCUSABLE_SELECTOR = 'button:not([disabled]), a[href], [tabindex="0"]';

/**
 * Handle one keydown in `container`. Only Tab does anything. Hidden items are skipped (the phone's
 * Down/Across buttons are hidden on a desktop), and focus sitting outside the list (on the layer
 * itself after a click on its background) goes back into it.
 */
export const wrapFocus = (event: KeyboardEvent, container: HTMLElement): void => {
  if (event.key !== 'Tab') {
    return;
  }
  const items = [...container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(
    (el) => el.getClientRects().length > 0
  );
  const first = items[0];
  const last = items.at(-1);
  if (!first || !last) {
    return;
  }
  const active = document.activeElement;
  if (!items.includes(active as HTMLElement)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  } else if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
};
