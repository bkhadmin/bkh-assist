"use client";

import { useId, useState } from "react";
import { field } from "@/components/ui/ui";

/** Most rows the list shows at once; typing more narrows it. */
const MAX_SHOWN = 50;

/**
 * Text box with its own suggestion list right under it (a datalist's popup is placed by the browser, sometimes beside
 * the box). Submits the text as `name`: the page accepts a listed label or a typed loginname.
 */
export function OfficerPicker({ name, label, options, initial }: { name: string; label: string; options: string[]; initial: string }) {
  const id = useId();
  const [text, setText] = useState(initial);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = options.filter((o) => words.every((w) => o.toLowerCase().includes(w))).slice(0, MAX_SHOWN);
  const show = open && hits.length > 0;

  const choose = (o: string) => {
    setText(o);
    setOpen(false);
    setActive(-1);
  };

  return (
    <label className="grid w-80 gap-1 text-sm">
      <span className="text-muted">{label}</span>
      <div className="relative">
        <input
          name={name}
          value={text}
          required
          autoComplete="off"
          placeholder="พิมพ์ชื่อหรือ loginname…"
          className={field}
          role="combobox"
          aria-expanded={show}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={show && active >= 0 ? `${id}-${active}` : undefined}
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setOpen(true);
              const step = e.key === "ArrowDown" ? 1 : -1;
              setActive((a) => (hits.length ? (a + step + hits.length) % hits.length : -1));
            } else if (e.key === "Enter" && show && active >= 0) {
              e.preventDefault(); // pick, do not submit yet
              choose(hits[active]);
            } else if (e.key === "Escape") {
              setOpen(false);
            }
          }}
        />
        {show && (
          <ul
            id={`${id}-list`}
            role="listbox"
            className="absolute top-full right-0 left-0 z-20 mt-1 max-h-72 overflow-auto rounded-md border border-line bg-surface py-1 shadow-lg"
          >
            {hits.map((o, i) => (
              <li
                key={o}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === active}
                className={`cursor-pointer px-2.5 py-1.5 ${i === active ? "bg-hover" : "hover:bg-hover"}`}
                // mousedown: pick before the box loses focus and closes the list
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(o);
                }}
              >
                {o}
              </li>
            ))}
          </ul>
        )}
      </div>
    </label>
  );
}
