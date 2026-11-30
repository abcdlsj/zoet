interface IconProps {
  size?: number;
  class?: string;
}

export function PlayIcon(props: IconProps) {
  const s = () => props.size ?? 16;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="currentColor" class={props.class} aria-hidden="true">
      <path d="M7.5 5.25a1 1 0 0 1 1.51-.86l10.5 6.75a1 1 0 0 1 0 1.72l-10.5 6.75A1 1 0 0 1 7.5 18.75V5.25Z" />
    </svg>
  );
}

export function PauseIcon(props: IconProps) {
  const s = () => props.size ?? 16;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="currentColor" class={props.class} aria-hidden="true">
      <rect x="6" y="4.5" width="4.5" height="15" rx="1.2" />
      <rect x="13.5" y="4.5" width="4.5" height="15" rx="1.2" />
    </svg>
  );
}

interface SkipIconProps extends IconProps {
  seconds?: number;
}

export function SkipBackIcon(props: SkipIconProps) {
  const s = () => props.size ?? 22;
  return (
    <svg
      width={s()}
      height={s()}
      viewBox="0 0 28 28"
      fill="none"
      stroke="currentColor"
      stroke-width="1.85"
      stroke-linecap="round"
      stroke-linejoin="round"
      class={props.class}
      aria-hidden="true"
    >
      <path d="M13.4 6.72a8.9 8.9 0 1 1-5.69 2.59" />
      <path d="M16 4l-3.1 2.72L16 9.44" />
      {props.seconds !== undefined && (
        <text
          x="14"
          y="19.2"
          text-anchor="middle"
          fill="currentColor"
          stroke="none"
          font-size="8.6"
          font-weight="700"
          letter-spacing="-0.3"
          style={{ "font-variant-numeric": "tabular-nums" }}
        >
          {props.seconds}
        </text>
      )}
    </svg>
  );
}

export function SkipForwardIcon(props: SkipIconProps) {
  const s = () => props.size ?? 22;
  return (
    <svg
      width={s()}
      height={s()}
      viewBox="0 0 28 28"
      fill="none"
      stroke="currentColor"
      stroke-width="1.85"
      stroke-linecap="round"
      stroke-linejoin="round"
      class={props.class}
      aria-hidden="true"
    >
      <path d="M14.6 6.72a8.9 8.9 0 1 0 5.69 2.59" />
      <path d="M12 4l3.1 2.72L12 9.44" />
      {props.seconds !== undefined && (
        <text
          x="14"
          y="19.2"
          text-anchor="middle"
          fill="currentColor"
          stroke="none"
          font-size="8.6"
          font-weight="700"
          letter-spacing="-0.3"
          style={{ "font-variant-numeric": "tabular-nums" }}
        >
          {props.seconds}
        </text>
      )}
    </svg>
  );
}

export function NextTrackIcon(props: IconProps) {
  const s = () => props.size ?? 16;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="currentColor" class={props.class} aria-hidden="true">
      <path d="M5.5 5.8a.9.9 0 0 1 1.38-.76l8.4 5.2a.9.9 0 0 1 0 1.52l-8.4 5.2a.9.9 0 0 1-1.38-.76V5.8Z" />
      <rect x="16.5" y="5" width="2.2" height="14" rx="1" />
    </svg>
  );
}

export function QueueIcon(props: IconProps) {
  const s = () => props.size ?? 16;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" class={props.class} aria-hidden="true">
      <path d="M4 6h16" />
      <path d="M4 12h10" />
      <path d="M4 18h10" />
      <path d="M18 13v6" />
      <path d="M15 16h6" />
    </svg>
  );
}

export function CheckIcon(props: IconProps) {
  const s = () => props.size ?? 15;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class={props.class} aria-hidden="true">
      <path d="M5 12.5 9.5 17 19 7.5" />
    </svg>
  );
}

export function RefreshIcon(props: IconProps) {
  const s = () => props.size ?? 15;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" class={props.class} aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-2.64-6.36L21 8" />
      <path d="M21 3v5h-5" />
    </svg>
  );
}

export function SearchIcon(props: IconProps) {
  const s = () => props.size ?? 15;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class={props.class} aria-hidden="true">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

export function ArrowLeftIcon(props: IconProps) {
  const s = () => props.size ?? 16;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class={props.class} aria-hidden="true">
      <path d="M19 12H5" />
      <path d="m11 6-6 6 6 6" />
    </svg>
  );
}

export function CloseIcon(props: IconProps) {
  const s = () => props.size ?? 14;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" class={props.class} aria-hidden="true">
      <path d="M6 6 18 18" />
      <path d="M18 6 6 18" />
    </svg>
  );
}

export function MoonIcon(props: IconProps) {
  const s = () => props.size ?? 15;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" class={props.class} aria-hidden="true">
      <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z" />
    </svg>
  );
}

export function ChaptersIcon(props: IconProps) {
  const s = () => props.size ?? 15;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" class={props.class} aria-hidden="true">
      <path d="M8 6h12" />
      <path d="M8 12h12" />
      <path d="M8 18h12" />
      <circle cx="4" cy="6" r="1" fill="currentColor" stroke="none" />
      <circle cx="4" cy="12" r="1" fill="currentColor" stroke="none" />
      <circle cx="4" cy="18" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function OpmlIcon(props: IconProps) {
  const s = () => props.size ?? 15;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" class={props.class} aria-hidden="true">
      <path d="M12 3v12" />
      <path d="m7 8 5-5 5 5" />
      <path d="M5 17v2a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-2" />
    </svg>
  );
}

export function PlusIcon(props: IconProps) {
  const s = () => props.size ?? 15;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" class={props.class} aria-hidden="true">
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </svg>
  );
}

export function TrashIcon(props: IconProps) {
  const s = () => props.size ?? 15;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" class={props.class} aria-hidden="true">
      <path d="M3 6h18" />
      <path d="M8 6V4h8v2" />
      <path d="M6 6l1 14h10l1-14" />
    </svg>
  );
}

export function ChevronUpIcon(props: IconProps) {
  const s = () => props.size ?? 14;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class={props.class} aria-hidden="true">
      <path d="m6 15 6-6 6 6" />
    </svg>
  );
}

export function ChevronDownIcon(props: IconProps) {
  const s = () => props.size ?? 14;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class={props.class} aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

export function PodcastIcon(props: IconProps) {
  const s = () => props.size ?? 22;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" class={props.class} aria-hidden="true">
      <circle cx="12" cy="11" r="2.2" />
      <path d="M8.5 14.5a5 5 0 1 1 7 0" />
      <path d="M5.6 17.4a9 9 0 1 1 12.8 0" />
      <path d="M12 13.2v7.3" />
      <path d="M9.5 20.5h5" />
    </svg>
  );
}

export function RssIcon(props: IconProps) {
  const s = () => props.size ?? 15;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class={props.class} aria-hidden="true">
      <path d="M4 11a9 9 0 0 1 9 9" />
      <path d="M4 4a16 16 0 0 1 16 16" />
      <circle cx="5" cy="19" r="1.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function GridIcon(props: IconProps) {
  const s = () => props.size ?? 16;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" class={props.class} aria-hidden="true">
      <rect x="4" y="4" width="7" height="7" rx="1.5" />
      <rect x="13" y="4" width="7" height="7" rx="1.5" />
      <rect x="4" y="13" width="7" height="7" rx="1.5" />
      <rect x="13" y="13" width="7" height="7" rx="1.5" />
    </svg>
  );
}

export function CompassIcon(props: IconProps) {
  const s = () => props.size ?? 16;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" class={props.class} aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M15.5 8.5l-2 5-5 2 2-5z" />
    </svg>
  );
}

export function SidebarIcon(props: IconProps) {
  const s = () => props.size ?? 16;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" class={props.class} aria-hidden="true">
      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
      <path d="M9.5 4.5v15" />
    </svg>
  );
}

export function ChevronLeftIcon(props: IconProps) {
  const s = () => props.size ?? 16;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class={props.class} aria-hidden="true">
      <path d="m15 18-6-6 6-6" />
    </svg>
  );
}

export function NotesIcon(props: IconProps) {
  const s = () => props.size ?? 15;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" class={props.class} aria-hidden="true">
      <path d="M5 6h14" />
      <path d="M5 11h14" />
      <path d="M5 16h9" />
    </svg>
  );
}

export function MoreHorizontalIcon(props: IconProps) {
  const s = () => props.size ?? 16;
  return (
    <svg width={s()} height={s()} viewBox="0 0 24 24" fill="currentColor" class={props.class} aria-hidden="true">
      <circle cx="5.5" cy="12" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <circle cx="18.5" cy="12" r="1.75" />
    </svg>
  );
}
