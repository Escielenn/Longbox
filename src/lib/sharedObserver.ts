/**
 * One IntersectionObserver for every cover on the page, instead of one per
 * cover: a long run of a thousand issues stays cheap to scroll.
 */
type Callback = (visible: boolean) => void;

const callbacks = new WeakMap<Element, Callback>();
let io: IntersectionObserver | null = null;

function observer(): IntersectionObserver {
  return (io ??= new IntersectionObserver(
    (entries) => {
      for (const e of entries) callbacks.get(e.target)?.(e.isIntersecting);
    },
    // Start a little before a cover scrolls into view.
    { rootMargin: '300px' },
  ));
}

/** Call `fn` as `el` comes near the viewport and leaves it. Returns the way to stop. */
export function watchVisibility(el: Element, fn: Callback): () => void {
  callbacks.set(el, fn);
  observer().observe(el);
  return () => {
    io?.unobserve(el);
    callbacks.delete(el);
  };
}
