const paths = {
  search: '<circle cx="10.5" cy="10.5" r="7.25"/><path d="m16 16 5 5"/>',
  reset: '<path d="M10.5 20H7L2.9 16a2 2 0 0 1 0-2.8l9.7-9.7a2 2 0 0 1 2.8 0l5 5a2 2 0 0 1 0 2.8L11.7 20H21M7.4 8.7l7.8 7.8"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  left: '<path d="m15 6-6 6 6 6"/>',
  heart: '<path d="M12 21 3.8 13C-1.4 7 6.1-.6 12 6.2 17.9-.6 25.4 7 20.2 13Z"/>',
  star: '<path d="m12 2.9 2.88 5.86 6.48.95-4.68 4.55 1.11 6.45L12 17.67l-5.79 3.04 1.11-6.45-4.68-4.55 6.48-.95Z"/>',
  classroom: '<rect x="2" y="3.5" width="20" height="14" rx="2.5"/><path d="M8 21h8m-4-3.5V21M10 7.5v6l5-3Z"/>',
  exit: '<path d="M10 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5M9 12h12m-5-5 5 5-5 5"/>',
  book: '<path d="M12 5.5C8.7 2.8 4.8 3 2 4.5v15c3-1.5 6.4-1.4 10 1 3.6-2.4 7-2.5 10-1v-15c-2.8-1.5-6.7-1.7-10 1Z"/><path d="M12 5.5v15"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M3 16v3a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3"/>',
  refresh: '<path d="M3.5 10a8.65 8.65 0 0 1 14.7-4.1L21 9M21 3.5V9h-5.5M20.5 14a8.65 8.65 0 0 1-14.7 4.1L3 15m0 5.5V15h5.5"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  close: '<path d="m5 5 14 14M5 19 19 5"/>',
  file: '<path d="M14 2H5a1 1 0 0 0-1 1v18a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V8Z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
  video: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="m10 8 6 4-6 4Z"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  arrow: '<path d="M7 17 17 7M7 7h10v10"/>',
  retry: '<path d="M3 11a9 9 0 1 1 2.7 7.4M3 4.5V11h6.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4m0-4v.2"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 3v.1"/>',
  success: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  email: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7 8 6 8-6"/>',
  spin: '<path d="M21 12a9 9 0 1 1-9-9"/>',
  cloud: '<path d="M6 17a5 5 0 0 1-1-9 7 7 0 0 1 12-2M17 9a5 5 0 0 1 3.5 8.5M3 3l18 18"/>',
  stack: '<path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5"/>',
  cancel: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6m-6 0 6-6"/>'
} as const;

export type IconName = keyof typeof paths;

/** Only bundled, constant markup is inserted as HTML. Platform text uses textContent. */
export function icon(name: IconName): string {
  return `<svg class="ui-icon" data-icon="${name}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths[name]}</svg>`;
}
