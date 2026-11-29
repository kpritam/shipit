"use client";

import { useRouter, usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

/** Global motion kill-switch, ported from the prototype's `motion` flag +
 * `html[data-motion]` attribute. Every canvas (`fps meter`, trajectory chart,
 * pipeline graph) and every CSS animation reads this same flag. */
interface MotionState {
  motion: boolean;
  toggle: () => void;
}
const MotionContext = createContext<MotionState | null>(null);

function subscribeToMotionPreference(callback: () => void) {
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  mq.addEventListener("change", callback);
  return () => mq.removeEventListener("change", callback);
}

function getMotionPreference() {
  return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function getServerMotionPreference() {
  return true;
}

export function MotionProvider({ children }: { children: React.ReactNode }) {
  // matchMedia doesn't exist during SSR, so getServerSnapshot's `true` is what
  // hydration matches; useSyncExternalStore then reconciles to the real OS
  // preference before paint, without the flash a post-paint effect would cause.
  const preferredMotion = useSyncExternalStore(
    subscribeToMotionPreference,
    getMotionPreference,
    getServerMotionPreference,
  );
  const [override, setOverride] = useState<boolean | null>(null);
  const motion = override ?? preferredMotion;

  useEffect(() => {
    document.documentElement.dataset.motion = motion ? "on" : "off";
  }, [motion]);

  const toggle = useCallback(
    () => setOverride((prev) => !(prev ?? preferredMotion)),
    [preferredMotion],
  );
  const value = useMemo(() => ({ motion, toggle }), [motion, toggle]);
  return <MotionContext.Provider value={value}>{children}</MotionContext.Provider>;
}

export function useMotion(): MotionState {
  const ctx = useContext(MotionContext);
  if (!ctx) {
    throw new Error("useMotion must be used inside <MotionProvider>");
  }
  return ctx;
}

/** Breadcrumb slot: the header rail is shared layout chrome, but its crumb
 * content ("run registry / 20260903-x · PR #9 / Judge — cycle 0") is
 * page-specific. Each page registers its own crumbs on mount instead of the
 * prototype's single in-memory `state`, since navigation here is real routing. */
export interface Crumb {
  label: string;
  href?: string;
}
interface NavState {
  crumbs: Crumb[];
  railRepo: string;
  hintVisible: boolean;
  setNav: (next: { crumbs: Crumb[]; railRepo: string; hintVisible?: boolean }) => void;
}
const NavContext = createContext<NavState | null>(null);

export function NavProvider({ children }: { children: React.ReactNode }) {
  const [crumbs, setCrumbs] = useState<Crumb[]>([{ label: "run registry", href: "/" }]);
  const [railRepo, setRailRepo] = useState("");
  const [hintVisible, setHintVisible] = useState(false);

  const setNav = useCallback(
    (next: { crumbs: Crumb[]; railRepo: string; hintVisible?: boolean }) => {
      setCrumbs(next.crumbs);
      setRailRepo(next.railRepo);
      setHintVisible(next.hintVisible ?? false);
    },
    [],
  );

  const value = useMemo(
    () => ({ crumbs, railRepo, hintVisible, setNav }),
    [crumbs, railRepo, hintVisible, setNav],
  );
  return <NavContext.Provider value={value}>{children}</NavContext.Provider>;
}

export function useNav(): NavState {
  const ctx = useContext(NavContext);
  if (!ctx) {
    throw new Error("useNav must be used inside <NavProvider>");
  }
  return ctx;
}

/** Call from a page's client component to set the header's breadcrumb +
 * "repo" readout for as long as that page is mounted. */
export function usePageNav(crumbs: Crumb[], railRepo: string, hintVisible = false) {
  const { setNav } = useNav();
  const key = JSON.stringify({ crumbs, railRepo, hintVisible });
  useEffect(() => {
    setNav({ crumbs, railRepo, hintVisible });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

/** Progressive-enhancement wrapper around `router.push` that runs the
 * navigation inside a native View Transition when the browser supports it -
 * see registry.tsx / verdict.tsx for the named elements it morphs between.
 * `document.startViewTransition`'s callback can return a promise the
 * transition waits on before capturing the "after" frame; `router.push`
 * itself gives no completion signal, so this resolves that promise once
 * `usePathname()` reflects the new route.
 *
 * Must live here, mounted once at the root layout, rather than in the
 * component that triggers the navigation (e.g. a registry row) - that
 * component unmounts as part of the very route change it would be waiting
 * on, so its own "pathname changed" effect would never get a chance to fire
 * and the transition would hang.
 *
 * Callers gate this on `useMotion()` themselves and fall back to a plain
 * `router.push` when motion is off - there is no transition to skip here,
 * this hook only ever runs one when explicitly asked to. */
interface TransitionRouterState {
  transitionPush: (href: string) => void;
}
const TransitionRouterContext = createContext<TransitionRouterState | null>(null);

export function TransitionRouterProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const resolveRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    resolveRef.current?.();
    resolveRef.current = null;
    // pathname isn't read below - it's the deliberate re-run trigger so this
    // fires exactly when the route change it's waiting on lands.
    // oxlint-disable-next-line react/exhaustive-effect-dependencies
  }, [pathname]);

  const transitionPush = useCallback(
    (href: string) => {
      if (typeof document === "undefined" || !document.startViewTransition) {
        router.push(href);
        return;
      }
      const transition = document.startViewTransition(() => {
        router.push(href);
        return new Promise<void>((resolve) => {
          resolveRef.current = resolve;
        });
      });
      // The View Transition API can legitimately reject `ready`/`finished`
      // (another transition starts, the tab backgrounds mid-flight) - MDN's
      // own examples catch these; uncaught, they'd surface as a console
      // error on every such case even though nothing is actually broken.
      transition.ready.catch(() => {});
      transition.finished.catch(() => {});
    },
    [router],
  );

  const value = useMemo(() => ({ transitionPush }), [transitionPush]);
  return (
    <TransitionRouterContext.Provider value={value}>{children}</TransitionRouterContext.Provider>
  );
}

export function useTransitionRouter(): TransitionRouterState {
  const ctx = useContext(TransitionRouterContext);
  if (!ctx) {
    throw new Error("useTransitionRouter must be used inside <TransitionRouterProvider>");
  }
  return ctx;
}
