import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, MoreVertical } from 'lucide-react'

export default function ActionMenu({ label, items, icon, disabled = false, anchorRef }) {
  const Icon = icon || MoreVertical
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState({ left: 0, top: 0 })
  const trigger = useRef(null), menu = useRef(null), id = useId()
  useLayoutEffect(() => {
    if (!open) return
    const anchor = trigger.current.getBoundingClientRect(), box = menu.current.getBoundingClientRect()
    setPosition({
      left: Math.max(8, Math.min(anchor.left, window.innerWidth - box.width - 8)),
      top: Math.max(8, Math.min(anchor.bottom + box.height + 8 < window.innerHeight ? anchor.bottom + 6 : anchor.top - box.height - 6, window.innerHeight - box.height - 8)),
    })
    menu.current.querySelector('button:not(:disabled)')?.focus()
  }, [open])
  useEffect(() => {
    if (!open) return
    const outside = (event) => { if (!menu.current?.contains(event.target) && !trigger.current?.contains(event.target)) setOpen(false) }
    const moved = (event) => { if (!menu.current?.contains(event.target)) setOpen(false) }
    document.addEventListener('pointerdown', outside)
    window.addEventListener('resize', moved)
    window.addEventListener('scroll', moved, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', moved)
      window.removeEventListener('scroll', moved, true)
    }
  }, [open])
  function keys(event) {
    const buttons = [...menu.current.querySelectorAll('button:not(:disabled)')]
    const index = buttons.indexOf(document.activeElement)
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus() }
    else if (event.key === 'Tab') setOpen(false)
    else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length
      buttons[next]?.focus()
    }
  }
  return <>
    <button ref={(node) => { trigger.current = node; if (anchorRef) anchorRef.current = node }} type="button" className="icon-button action-menu-trigger" title={label} aria-label={label} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} disabled={disabled} onClick={() => setOpen(!open)} onKeyDown={(event) => { if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); setOpen(true) } }}><Icon size={20} /></button>
    {open && createPortal(<div id={id} ref={menu} className="action-menu" role="menu" aria-label={label} style={position} onKeyDown={keys}>
      {items.filter(Boolean).map(({ label: text, icon: ItemIcon, onSelect, checked, danger, disabled: unavailable }) => <button key={text} type="button" role={checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={checked} className={danger ? 'danger' : ''} disabled={unavailable} onClick={() => { setOpen(false); trigger.current?.focus(); onSelect?.() }}>
        {ItemIcon && <ItemIcon size={17} />}<span>{text}</span>{checked && <Check size={15} />}
      </button>)}
    </div>, document.body)}
  </>
}
