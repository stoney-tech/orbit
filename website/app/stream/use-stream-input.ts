'use client';

import {useEffect,type RefObject} from 'react';

const selectors = 'button:not([disabled]),a[href],input:not([disabled]):not([type=hidden]),select:not([disabled]),summary,textarea:not([disabled])';
const arrows:Record<string,[number,number]> = {ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
const editing = 'input,textarea,select,[contenteditable]:not([contenteditable="false"])';
const dialogSelector = 'dialog[open],[role="dialog"][aria-modal="true"]';
const playerSelector = '.orbit-browser-video';
const closeDialogButton = 'button[aria-label="Close account"],button[aria-label="Close playback settings"],button[aria-label="Close episode browser"]';
const enabled = (element:HTMLElement) => element.tabIndex >= 0 && element.getClientRects().length &&
 !element.closest('[inert],[hidden],[aria-hidden="true"],[aria-disabled="true"]') && getComputedStyle(element).visibility !== 'hidden';

function visibleDialog() {
 const dialogs = [...document.querySelectorAll<HTMLElement>(dialogSelector)].filter(element =>
  element.getClientRects().length && !element.closest('[inert],[hidden],[aria-hidden="true"]') &&
  getComputedStyle(element).visibility !== 'hidden');
 const active = document.activeElement?.closest<HTMLElement>(dialogSelector);
 return active && dialogs.includes(active) ? active : dialogs.at(-1);
}

function adjustControl(target:HTMLElement, direction:number) {
 if (target instanceof HTMLSelectElement && !target.disabled && !target.multiple) {
  for (let index = target.selectedIndex + direction; index >= 0 && index < target.options.length; index += direction) {
   const option = target.options[index];
   if (option.disabled || option.hidden || option.closest('optgroup[disabled],optgroup[hidden]')) continue;
   target.selectedIndex = index;
   target.dispatchEvent(new Event('change',{bubbles:true}));
   break;
  }
  return true;
 }
 if (target instanceof HTMLInputElement && !target.disabled && target.type === 'range' && target.step !== 'any') {
  const step = Number(target.step);
  const ticks = target.matches('.orbit-video-seek input') && Number.isFinite(step) && step > 0 ? Math.max(1,Math.round(10 / step)) : 1;
  const previous = target.value;
  if (direction < 0) target.stepDown(ticks);
  else target.stepUp(ticks);
  if (previous !== target.value) {
   target.dispatchEvent(new Event('input',{bubbles:true}));
   target.dispatchEvent(new Event('change',{bubbles:true}));
  }
  return true;
 }
 return false;
}

function focusDirection(root:HTMLElement, dx:number, dy:number) {
 const options = [...root.querySelectorAll<HTMLElement>(selectors)].filter(enabled);
 const current = document.activeElement;
 if (!(current instanceof HTMLElement) || !options.includes(current)) {
  options[0]?.focus();
  return options.length > 0;
 }
 const origin = current.getBoundingClientRect();
 let best:HTMLElement | undefined;
 let distance = Infinity;
 for (const option of options) {
  if (option === current) continue;
  const bounds = option.getBoundingClientRect();
  const x = bounds.left + bounds.width / 2 - origin.left - origin.width / 2;
  const y = bounds.top + bounds.height / 2 - origin.top - origin.height / 2;
  const along = x * dx + y * dy;
  const across = Math.abs(x * dy - y * dx);
  const score = along + 3 * across;
  if (along > 2 && score < distance) {best = option;distance = score;}
 }
 best?.focus({preventScroll:true});
 best?.scrollIntoView({block:'nearest',inline:'nearest'});
 return Boolean(best);
}

export function useStreamInput(shell:RefObject<HTMLElement|null>) {
 useEffect(() => {
  const scope = () => visibleDialog() ?? shell.current?.querySelector<HTMLElement>(playerSelector) ?? shell.current;
  const onKey = (event:KeyboardEvent) => {
   if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
       !(event.target instanceof HTMLElement)) return;
   const root = scope();
   if (!root || !root.contains(event.target) && !shell.current?.contains(event.target)) return;
   if (event.key === 'Escape' && root.matches('[role="dialog"][aria-modal="true"]:not(dialog)')) {
    const close = root.querySelector<HTMLElement>(closeDialogButton);
    if (close && enabled(close)) {event.preventDefault();close.click();}
    return;
   }
   const direction = arrows[event.key];
   if (direction && !event.target.closest(editing) && focusDirection(root,...direction)) event.preventDefault();
  };
  window.addEventListener('keydown',onKey);

  let previous:boolean[] = [];
  let heldDirection = '';
  let lastMove = 0;
  let currentPad:number | undefined;
  const timer = typeof navigator.getGamepads === 'function' ? window.setInterval(() => {
   let pad:Gamepad | undefined;
   try {pad = Array.from(navigator.getGamepads()).find((gamepad):gamepad is Gamepad => gamepad?.mapping === 'standard');}
   catch {return;}
   if (!pad) {previous=[];currentPad=undefined;heldDirection='';return;}
   const pressed = pad.buttons.map(button => button.pressed);
   if (pad.index !== currentPad || document.hidden || !document.hasFocus()) {
    currentPad = pad.index;
    previous = pressed;
    heldDirection = '';
    return;
   }
   const root = scope();
   if (!root) return;
   const edge = (index:number) => pressed[index] && !previous[index];
   const x = pressed[14] ? -1 : pressed[15] ? 1 : Math.abs(pad.axes[0] ?? 0) > .6 ? Math.sign(pad.axes[0]) : 0;
   const y = pressed[12] ? -1 : pressed[13] ? 1 : Math.abs(pad.axes[1] ?? 0) > .6 ? Math.sign(pad.axes[1]) : 0;
   const direction = y ? `y${y}` : x ? `x${x}` : '';
   const now = performance.now();
   if (direction && (direction !== heldDirection || now-lastMove >= 250)) {
    const active = document.activeElement;
    const moving = !y && x && active instanceof HTMLElement && root.contains(active) && enabled(active) && adjustControl(active,x);
    if (moving || focusDirection(root,y ? 0 : x,y)) {
     lastMove = now;
     heldDirection = direction;
    } else if (root.matches(playerSelector)) {
     root.dispatchEvent(new PointerEvent('pointermove',{bubbles:true}));
     heldDirection = '';
    }
   } else if (!direction) heldDirection = '';
   const target = document.activeElement;
   if (edge(0)) {
    if (target instanceof HTMLElement && root.contains(target) && target.matches('[data-stream-search-input]')) {
     window.dispatchEvent(new Event('orbit-stream-keyboard'));
    } else if (target === root && root.matches(playerSelector)) {
     root.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true,cancelable:true}));
    } else if (target instanceof HTMLElement && root.contains(target) && target.matches(selectors) && enabled(target)) {
     target.click();
    } else focusDirection(root,0,1);
   }
   if (edge(1)) {
    if (root instanceof HTMLDialogElement) {
     if (root.dispatchEvent(new Event('cancel',{cancelable:true}))) root.close();
    } else if (root.matches('[role="dialog"][aria-modal="true"]')) {
     const close = root.querySelector<HTMLElement>(closeDialogButton);
     if (close && enabled(close)) close.click();
    } else if (root.matches(playerSelector)) {
     if (document.fullscreenElement === root && !root.querySelector('.orbit-video-settings,.orbit-video-episodes')) {
      void document.exitFullscreen().catch(() => {});
     } else {
      const element = root.contains(target) && target instanceof HTMLElement ? target : root;
      element.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
     }
    } else window.dispatchEvent(new Event('orbit-stream-back'));
   }
   if (edge(9) && root === shell.current) window.dispatchEvent(new Event('orbit-stream-search'));
   previous = pressed;
  },80) : undefined;
  return () => {
   window.removeEventListener('keydown',onKey);
   if (timer !== undefined) clearInterval(timer);
  };
 },[shell]);
}
