import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { wrapFocus } from '../focusTrap';

// happy-dom lays nothing out, so every element has no boxes: say which ones are "shown"
const hiddenIds = new Set<string>();

const tab = (shiftKey = false, key = 'Tab'): KeyboardEvent =>
  new KeyboardEvent('keydown', { key, shiftKey, cancelable: true });

let container: HTMLElement;

beforeEach(() => {
  hiddenIds.clear();
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (
    this: HTMLElement
  ) {
    return (hiddenIds.has(this.id) ? [] : [{}]) as unknown as DOMRectList;
  });
  container = document.createElement('div');
  container.tabIndex = -1;
  container.innerHTML = `
    <button id="first">First</button>
    <button id="off" disabled>Disabled</button>
    <a id="middle" href="/x">Link</a>
    <span id="plain">Not focusable</span>
    <div id="box" tabindex="0">Box</div>
    <button id="hidden">Hidden</button>`;
  document.body.append(container);
  hiddenIds.add('hidden');
});

afterEach(() => {
  container.remove();
  vi.restoreAllMocks();
});

const byId = (id: string): HTMLElement => container.querySelector<HTMLElement>(`#${id}`)!;

describe('wrapFocus', () => {
  it('sends Tab from the last shown item to the first', () => {
    byId('box').focus();
    const event = tab();
    wrapFocus(event, container);
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(byId('first'));
  });

  it('sends Shift+Tab from the first item to the last shown one', () => {
    byId('first').focus();
    const event = tab(true);
    wrapFocus(event, container);
    expect(event.defaultPrevented).toBe(true);
    // the hidden button and the disabled one are skipped
    expect(document.activeElement).toBe(byId('box'));
  });

  it('leaves Tab alone between the ends', () => {
    byId('middle').focus();
    const forward = tab();
    wrapFocus(forward, container);
    expect(forward.defaultPrevented).toBe(false);
    const back = tab(true);
    wrapFocus(back, container);
    expect(back.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(byId('middle'));
  });

  it('brings focus back in from the layer itself', () => {
    container.focus();
    wrapFocus(tab(), container);
    expect(document.activeElement).toBe(byId('first'));
    container.focus();
    wrapFocus(tab(true), container);
    expect(document.activeElement).toBe(byId('box'));
  });

  it('ignores other keys', () => {
    byId('box').focus();
    const event = tab(false, 'Escape');
    wrapFocus(event, container);
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(byId('box'));
  });

  it('does nothing when nothing in the layer can take focus', () => {
    container.innerHTML = '<span>Nothing</span>';
    container.focus();
    const event = tab();
    wrapFocus(event, container);
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(container);
  });
});
