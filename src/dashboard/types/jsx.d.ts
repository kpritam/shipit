import type { DetailedHTMLProps, HTMLAttributes } from "react";

/**
 * The ported CSS targets a handful of custom tags the prototype used as
 * semantic-free style hooks (`<d>` for a labeled stat cell, `<v>` for its
 * value) rather than styling classes - e.g. `.reg-facts d v`, `.cyc-sc d v`.
 * Declared here so JSX can render them without rewriting any selector in
 * `app/globals.css`. React 19's types resolve `JSX.IntrinsicElements` from
 * the `JSX` namespace re-exported by the "react" module itself, not a bare
 * global namespace - augment that.
 */
type CustomTagProps = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement>;

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      d: CustomTagProps;
      v: CustomTagProps;
    }
  }
}
