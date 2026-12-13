const paths = {
  settings:
    'M4 7h9m5 0h2M4 17h2m5 0h9M15.5 4.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5ZM8.5 14.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5Z',
  close: 'M6 6l12 12M18 6 6 18',
  previous: 'M15 6l-6 6 6 6',
  next: 'M9 6l6 6-6 6',
  check: 'm5 12 4 4L19 6',
  copy: 'M8 8h12v12H8zM4 16V4h12',
  panel: 'M4 5h16v14H4zM14 5v14',
  pause: 'M9 6v12M15 6v12',
  resume: 'M8 6l10 6-10 6z',
};

export function Icon({
  name,
  size = 18,
}: {
  name: keyof typeof paths;
  size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

export function Quill() {
  return (
    <svg width="16" height="16" viewBox="28 18 82 98" aria-hidden="true">
      <path
        fill="currentColor"
        d="M102 24C66 25 38 43 35 75c-.5 5-.4 9 .2 13.500C40 72 52 58 72 49 55 61 43 76 37 95l-6 14c-1 3 4 5 5.500 2l6-13c20 2 36-4 44-18l-11 .5 16-8c3-6 5-12 6-18l-13 3 14-10c2-8 3-15 3.500-23.500Z"
      />
    </svg>
  );
}
