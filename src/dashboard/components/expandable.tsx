"use client";

import { useState } from "react";

/** Direct port of the prototype's `expandable(text, limit)` - a CSS
 * `-webkit-line-clamp` show/hide, not a re-render of anything else on the
 * page. Local state instead of the prototype's global delegated-listener +
 * `data-open` attribute toggle; same visible behavior. */
export function Expandable({ text, limit = 200 }: { text?: string | null; limit?: number }) {
  const [open, setOpen] = useState(false);
  const t = text ?? "";
  if (t.length <= limit) {
    return <p className="txt">{t}</p>;
  }
  return (
    <>
      <p className="txt clip" data-open={open ? "1" : "0"}>
        {t}
      </p>
      <button className="more" data-more onClick={() => setOpen((o) => !o)}>
        {open ? "− collapse" : "+ full text"}
      </button>
    </>
  );
}
