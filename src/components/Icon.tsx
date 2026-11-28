const PATHS: Record<string, string> = {
  search: 'M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15Zm5.3-2.2L21 21',
  settings:
    'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M16 4v4M10 10v4M18 16v4',
  sync: 'M20 11a8 8 0 0 0-14.3-4.6L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.6L20 16M20 20v-4h-4',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  left: 'm14.5 5-7 7 7 7',
  right: 'm9.5 5 7 7-7 7',
  up: 'm5 14.5 7-7 7 7',
  down: 'm5 9.5 7 7 7-7',
  close: 'M6 6l12 12M18 6 6 18',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  grip: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  list: 'M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01',
  upload: 'M12 15V3m0 0 4.5 4.5M12 3 7.5 7.5M4 17v3h16v-3',
  book: 'M3 5.5C6 4 9 4 12 6c3-2 6-2 9-.5V19c-3-1.5-6-1.5-9 .5-3-2-6-2-9-.5V5.5ZM12 6v13.5',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM2.5 20c.6-3.5 3.2-5.5 6.5-5.5s5.9 2 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.8c2 .7 3.2 2.5 3.5 5.2',
  gaps: 'M3 8h3v8H3zM8 8h3v8H8zM13.5 8.5h2.5v7h-2.5zM18 8h3v8h-3z',
  fullscreen: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  exitFullscreen: 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5',
  single: 'M7 3.5h10v17H7z',
  double: 'M2.5 4.5h9v15h-9zM12.5 4.5h9v15h-9z',
  direction: 'M7 7h13m0 0-4-4m4 4-4 4M17 17H4m0 0 4-4m-4 4 4 4',
  fitWidth: 'M3 12h18M6 9l-3 3 3 3M18 9l3 3-3 3M3 4v16M21 4v16',
  fitHeight: 'M12 3v18M9 6l3-3 3 3M9 18l3 3 3-3M4 3h16M4 21h16',
  fitPage: 'M6 3.5h12v17H6zM9 8h6M9 12h6M9 16h4',
  scroll: 'M7 2.5h10v8H7zM7 13.5h10v8H7z',
  copy: 'M8 8h11v12H8zM5 16V4h11',
  download: 'M12 3v12m0 0 4.5-4.5M12 15l-4.5-4.5M4 17v3h16v-3',
  folder: 'M3 6.5h6l2 2.5h10v10H3z',
  plus: 'M12 5v14M5 12h14',
  archive: 'M3 4.5h18v4H3zM5 8.5v11h14v-11M9.5 12.5h5',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  cloudOff: 'M3 3l18 18M8.5 6.6A6 6 0 0 1 18 10a4 4 0 0 1 1.9 7.5M15 19H7a5 5 0 0 1-2-9.6',
  alert: 'M12 3 2 20h20L12 3Zm0 6v5m0 3v.01',
  external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  play: 'M7 4.5v15l12-7.5-12-7.5Z',
  eye: 'M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Zm10 3a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  pages: 'M5 3h9l5 5v13H5zM14 3v5h5',
  menu: 'M4 7h16M4 12h16M4 17h16',
  edit: 'M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4',
  move: 'M3 6.5h6l2 2.5h10v10H3zM8.5 14h7m0 0-3-3m3 3-3 3',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9h.01',
  merge: 'M6 4v4c0 3 6 4 6 8v4M18 4v4c0 3-6 4-6 8M9 17l3 3 3-3',
  sparkle: 'M12 3l1.8 4.7 4.7 1.8-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3ZM18.5 14.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9.9-2.1Z',
  storyline: 'M6.5 20a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM17.5 9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM9 17.5h6.5a3 3 0 0 0 0-6h-7a3 3 0 0 1 0-6H15',
  mask: 'M4 6.5c2.7-1.3 5.3-2 8-2s5.3.7 8 2c0 6.5-3 12.5-8 13.5-5-1-8-7-8-13.5zM8 10.5c.8-.6 1.7-.8 2.5-.5M16 10.5c-.8-.6-1.7-.8-2.5-.5M9.5 15c1.6 1 3.4 1 5 0',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  region: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  bookmark: 'M6.5 3.5h11v17L12 16.6l-5.5 3.9z',
  star: 'M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.85L12 16.9l-5.25 2.75 1-5.85L3.5 9.7l5.9-.9L12 3.5z',
  print: 'M4.5 6.5h15v13h-15zM8 10.5h8M8 14h8M8 3.5h8',
  tick: 'M3 13.5c2.6 1.6 4.7 3.6 6.4 6.6C12.8 12.3 17.5 6.2 21.5 3.6',
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 20, strokeWidth = 1.8, label }: { name: IconName; size?: number; strokeWidth?: number; label?: string }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={label ? undefined : true}
      role={label ? 'img' : undefined}
      aria-label={label}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}

/** The Longbox mark: the end of a comic storage box, with its hand-hole. */
export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect x="2.5" y="5.5" width="27" height="21" rx="1.5" fill="none" stroke="currentColor" strokeWidth="3" />
      <rect x="11" y="10" width="10" height="4" rx="2" fill="currentColor" />
      <path d="M7 20h4M13 20h2M17 20h8" stroke="currentColor" strokeWidth="2.4" strokeLinecap="square" />
    </svg>
  );
}
