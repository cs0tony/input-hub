export default function HubMark({ height = 28 }: { height?: number }) {
  return (
    <svg width={height} height={height} viewBox="0 0 32 32" fill="currentColor" aria-hidden>
      <rect x="2" y="5" width="8" height="8" rx="2.5" />
      <rect x="12" y="5" width="8" height="8" rx="2.5" />
      <rect x="22" y="5" width="8" height="8" rx="2.5" />
      <rect x="2" y="16" width="28" height="10" rx="3" />
    </svg>
  );
}
