/** Three stacked layers. The favicon draws the same. */
export function Mark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="size-6 shrink-0 fill-primary">
      <path d="M12 2 22 7.5 12 13 2 7.5Z" />
      <path d="m2 11.5 2.5-1.4 7.5 4.2 7.5-4.2 2.5 1.4L12 17Z" className="opacity-70 dark:opacity-85" />
      <path d="m2 15.5 2.5-1.4 7.5 4.2 7.5-4.2 2.5 1.4L12 21Z" className="opacity-40 dark:opacity-70" />
    </svg>
  );
}
