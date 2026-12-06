import type { JSX } from "solid-js";

interface IconProps {
  size?: number;
  class?: string;
}

function svgProps(props: IconProps): JSX.SvgSVGAttributes<SVGSVGElement> {
  const s = props.size ?? 16;
  return {
    width: s,
    height: s,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": 1.75,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    class: props.class,
    "aria-hidden": true,
  };
}

export function ServerIcon(props: IconProps) {
  return (
    <svg {...svgProps(props)}>
      <rect x="3" y="4" width="18" height="6.5" rx="2" />
      <rect x="3" y="13.5" width="18" height="6.5" rx="2" />
      <circle cx="7.25" cy="7.25" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="7.25" cy="16.75" r="0.9" fill="currentColor" stroke="none" />
      <line x1="11" y1="7.25" x2="17" y2="7.25" />
      <line x1="11" y1="16.75" x2="17" y2="16.75" />
    </svg>
  );
}

export function FolderIcon(props: IconProps) {
  return (
    <svg {...svgProps(props)}>
      <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.3a1.5 1.5 0 0 1 1.15.54l1.1 1.32a1.5 1.5 0 0 0 1.15.54h7.3A1.5 1.5 0 0 1 21 8.9v8.6a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" />
    </svg>
  );
}

export function FilmIcon(props: IconProps) {
  return (
    <svg {...svgProps(props)}>
      <rect x="3" y="5" width="18" height="14" rx="2.2" />
      <polygon points="10 9.2 15.5 12 10 14.8 10 9.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function PlayIcon(props: IconProps) {
  return (
    <svg {...svgProps(props)}>
      <polygon points="6.5 4.8 19 12 6.5 19.2 6.5 4.8" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function ChevronLeftIcon(props: IconProps) {
  return (
    <svg {...svgProps(props)}>
      <polyline points="15 18 9 12 15 6" />
    </svg>
  );
}

export function ChevronRightIcon(props: IconProps) {
  return (
    <svg {...svgProps(props)}>
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

export function ChevronDownIcon(props: IconProps) {
  return (
    <svg {...svgProps(props)}>
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}

export function ArrowUpIcon(props: IconProps) {
  return (
    <svg {...svgProps(props)}>
      <line x1="12" y1="19" x2="12" y2="5" />
      <polyline points="6 11 12 5 18 11" />
    </svg>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <svg {...svgProps(props)}>
      <circle cx="11" cy="11" r="7" />
      <line x1="20" y1="20" x2="16.2" y2="16.2" />
    </svg>
  );
}

export function RefreshIcon(props: IconProps) {
  return (
    <svg {...svgProps(props)}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <polyline points="21 3 21 9 15 9" />
    </svg>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <svg {...svgProps(props)}>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <svg {...svgProps(props)}>
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

export function SidebarCollapseIcon(props: IconProps) {
  return (
    <svg {...svgProps(props)}>
      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
      <path d="M9.5 4.5v15" />
      <path d="M16 9.5L13.5 12l2.5 2.5" />
    </svg>
  );
}

export function SidebarExpandIcon(props: IconProps) {
  return (
    <svg {...svgProps(props)}>
      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
      <path d="M9.5 4.5v15" />
      <path d="M14 9.5l2.5 2.5-2.5 2.5" />
    </svg>
  );
}

export function EditIcon(props: IconProps) {
  return (
    <svg {...svgProps(props)}>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
    </svg>
  );
}

export function TrashIcon(props: IconProps) {
  return (
    <svg {...svgProps(props)}>
      <polyline points="3 6 5 6 21 6" />
      <path d="M8 6V4.5A1.5 1.5 0 0 1 9.5 3h5A1.5 1.5 0 0 1 16 4.5V6" />
      <path d="M18 6l-.8 13a2 2 0 0 1-2 1.9H8.8a2 2 0 0 1-2-1.9L6 6" />
    </svg>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <svg {...svgProps(props)}>
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

export function SubtitlesIcon(props: IconProps) {
  return (
    <svg {...svgProps(props)}>
      <rect x="2.5" y="5" width="19" height="14" rx="2" />
      <line x1="6.5" y1="12.5" x2="11" y2="12.5" />
      <line x1="13.5" y1="12.5" x2="17.5" y2="12.5" />
      <line x1="6.5" y1="15.5" x2="14" y2="15.5" />
    </svg>
  );
}
