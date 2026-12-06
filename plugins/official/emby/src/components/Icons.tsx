import type { JSX } from "solid-js";

interface IconProps {
  size?: number;
  class?: string;
  filled?: boolean;
}

const baseProps = (size: number, cls?: string): JSX.SvgSVGAttributes<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": 1.65,
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
  class: cls,
  "aria-hidden": true,
});

export function PlayIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 16, props.class)}>
      <polygon
        points="6.5 4.5 19.5 12 6.5 19.5 6.5 4.5"
        fill="currentColor"
        stroke="none"
      />
    </svg>
  );
}

export function ArrowLeftIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 16, props.class)}>
      <path d="M15 18l-6-6 6-6" />
    </svg>
  );
}

export function ChevronLeftIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 16, props.class)}>
      <path d="M15 18l-6-6 6-6" />
    </svg>
  );
}

export function ChevronRightIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 16, props.class)}>
      <path d="M9 18l6-6-6-6" />
    </svg>
  );
}

export function ChevronDownIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 14, props.class)}>
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 15, props.class)}>
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.6-3.6" />
    </svg>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 14, props.class)}>
      <path d="M18 6L6 18" />
      <path d="M6 6l12 12" />
    </svg>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 15, props.class)}>
      <path d="M5 12.5l4.2 4.2L19 7" />
    </svg>
  );
}

export function HeartIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 15, props.class)}>
      <path
        d="M12 20.4l-1.2-1.1C5.6 14.6 2.5 11.8 2.5 8.3A4.8 4.8 0 017.3 3.5c1.8 0 3.5.9 4.7 2.3 1.2-1.4 2.9-2.3 4.7-2.3a4.8 4.8 0 014.8 4.8c0 3.5-3.1 6.3-8.3 11L12 20.4z"
        fill={props.filled ? "currentColor" : "none"}
      />
    </svg>
  );
}

export function ServerIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 15, props.class)}>
      <rect x="3" y="4" width="18" height="6" rx="2" />
      <rect x="3" y="14" width="18" height="6" rx="2" />
      <circle cx="7" cy="7" r="0.8" fill="currentColor" stroke="none" />
      <circle cx="7" cy="17" r="0.8" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function RefreshIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 15, props.class)}>
      <path d="M20 12a8 8 0 10-2.3 5.6" />
      <path d="M20 4v6h-6" />
    </svg>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 15, props.class)}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </svg>
  );
}

export function LogOutIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 15, props.class)}>
      <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4" />
      <path d="M16 17l5-5-5-5" />
      <path d="M21 12H9" />
    </svg>
  );
}

export function StarIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 13, props.class)}>
      <polygon
        points="12 2.6 14.9 8.5 21.4 9.4 16.7 14 17.8 20.4 12 17.4 6.2 20.4 7.3 14 2.6 9.4 9.1 8.5 12 2.6"
        fill="currentColor"
        stroke="none"
      />
    </svg>
  );
}

export function InfoIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 15, props.class)}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 16v-4" />
      <circle cx="12" cy="8.2" r="0.7" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function SortOrderIcon(props: IconProps & { descending?: boolean }) {
  return (
    <svg {...baseProps(props.size ?? 15, props.class)}>
      <path d="M7 4v16" />
      <path d={props.descending ? "M4 17l3 3 3-3" : "M4 7l3-3 3 3"} />
      <path d="M14 7h6" />
      <path d="M14 12h4" />
      <path d="M14 17h2" />
    </svg>
  );
}

export function EmbyDiamondIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 22, props.class)}>
      <polygon points="12 3 21 12 12 21 3 12 12 3" />
      <polygon points="10.2 8.8 15.8 12 10.2 15.2 10.2 8.8" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function FilmIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 22, props.class)}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M7 5v14M17 5v14M3 9.5h4M17 9.5h4M3 14.5h4M17 14.5h4" />
    </svg>
  );
}

export function HomeIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 16, props.class)}>
      <path d="M4 10.5L12 4l8 6.5V19a1.5 1.5 0 01-1.5 1.5H15v-6h-6v6H5.5A1.5 1.5 0 014 19z" />
    </svg>
  );
}

export function TvIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 16, props.class)}>
      <rect x="3" y="5" width="18" height="12.5" rx="2" />
      <path d="M8.5 21h7" />
      <path d="M12 17.5V21" />
    </svg>
  );
}

export function CollectionIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 16, props.class)}>
      <rect x="3" y="8" width="18" height="12" rx="2" />
      <path d="M5.5 5h13" />
      <path d="M8 2.5h8" />
    </svg>
  );
}

export function VideoIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 16, props.class)}>
      <rect x="3" y="6" width="13" height="12" rx="2" />
      <path d="M16 10.5l5-3v9l-5-3z" />
    </svg>
  );
}

export function MusicIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 16, props.class)}>
      <path d="M9 18V5.5l11-2V16" />
      <circle cx="6.5" cy="18" r="2.5" />
      <circle cx="17.5" cy="16" r="2.5" />
    </svg>
  );
}

export function FolderIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 16, props.class)}>
      <path d="M3 7.5A2.5 2.5 0 015.5 5H9l2 2.5h7.5A2.5 2.5 0 0121 10v7.5a2.5 2.5 0 01-2.5 2.5h-13A2.5 2.5 0 013 17.5z" />
    </svg>
  );
}

export function SidebarCollapseIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 16, props.class)}>
      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
      <path d="M9.5 4.5v15" />
      <path d="M16 9.5L13.5 12l2.5 2.5" />
    </svg>
  );
}

export function SidebarExpandIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 16, props.class)}>
      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
      <path d="M9.5 4.5v15" />
      <path d="M14 9.5l2.5 2.5-2.5 2.5" />
    </svg>
  );
}

export function MediaLibraryIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 16, props.class)}>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.6" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.6" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.6" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.6" />
    </svg>
  );
}

export function FilterIcon(props: IconProps) {
  return (
    <svg {...baseProps(props.size ?? 14, props.class)}>
      <path d="M4 6h16" />
      <path d="M7 12h10" />
      <path d="M10 18h4" />
    </svg>
  );
}
