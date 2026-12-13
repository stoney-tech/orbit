'use client';

import {ChevronLeft, ChevronRight, Maximize2, X} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';
import type {Screenshot} from '@/lib/project/screenshots';

const directory = '/project/shots/';

export default function Gallery({items, highlight = false}: {items: Screenshot[]; highlight?: boolean}) {
  const [active, setActive] = useState<number | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const photo = active === null ? undefined : items[active];

  useEffect(() => {
    if (photo && !dialog.current?.open) dialog.current?.showModal();
  }, [photo]);

  function move(direction: number) {
    setActive(index => index === null ? index : (index + direction + items.length) % items.length);
  }

  return <>
    <div className={'project-gallery' + (highlight ? ' project-gallery-featured' : '')}>
      {items.map((item, index) => <figure id={`capture-${item.id}`} className="project-shot" key={item.id}>
        <button type="button" aria-label={`Expand ${item.title} screenshot`} onClick={event => {
          trigger.current = event.currentTarget;
          setActive(index);
        }}>
          <img src={`${directory}${item.id}-small.webp`} width={item.width} height={item.height} alt={item.alt}
            loading="lazy" decoding="async" />
          <span className="project-shot-expand" aria-hidden="true"><Maximize2 size={18}/></span>
        </button>
        <figcaption><strong>{item.title}</strong><span>{item.platform}</span></figcaption>
      </figure>)}
    </div>
    <dialog ref={dialog} aria-labelledby="project-gallery-title" className="project-lightbox" onClose={() => {
      setActive(null);
      trigger.current?.focus();
    }} onClick={event => {
      if (event.target === event.currentTarget) dialog.current?.close();
    }} onKeyDown={event => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        move(event.key === 'ArrowLeft' ? -1 : 1);
      }
    }}>
      {photo && <div className="project-lightbox-content">
        <header>
          <div><h2 id="project-gallery-title">{photo.title}</h2><p>{photo.platform}</p></div>
          <button type="button" autoFocus aria-label="Close screenshot" onClick={() => dialog.current?.close()}><X size={22}/></button>
        </header>
        <img src={`${directory}${photo.id}.webp`} width={photo.width} height={photo.height} alt={photo.alt}/>
        {items.length > 1 && <div className="project-lightbox-controls">
          <button type="button" aria-label="Previous screenshot" onClick={() => move(-1)}><ChevronLeft size={22}/></button>
          <button type="button" aria-label="Next screenshot" onClick={() => move(1)}><ChevronRight size={22}/></button>
        </div>}
      </div>}
    </dialog>
  </>;
}
