import type { JSX } from "solid-js";

interface IconProps {
  size?: number;
  class?: string;
}

/*
 * Kubai Icons (github.com/kubai087/kubai-icons, Kubai Icons License), line style
 * exported at stroke 1.8 with `styles/line/export.mjs`. The -1.2 -1.2 26.4 26.4 viewBox
 * draws them at ~91% so they sit at the optical size of the icons they replaced,
 * and the stroke renders at ~1.65.
 */
function kubai(size: number, cls?: string): JSX.SvgSVGAttributes<SVGSVGElement> {
  return { width: size, height: size, viewBox: "-1.2 -1.2 26.4 26.4", fill: "none", class: cls, "aria-hidden": true };
}

export function ServerIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M2.9 9.38C2.9 6.705 2.9 5.009 3.954 3.954C5.009 2.9 6.705 2.9 9.38 2.9L14.62 2.9C17.295 2.9 18.991 2.9 20.046 3.954C21.1 5.009 21.1 6.705 21.1 9.38L21.1 14.62C21.1 17.295 21.1 18.991 20.046 20.046C18.991 21.1 17.295 21.1 14.62 21.1L9.38 21.1C6.705 21.1 5.009 21.1 3.954 20.046C2.9 18.991 2.9 17.295 2.9 14.62Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M3.8 12L20.2 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.992 8A1.008 1.008 0 1 1 9.008 8A1.008 1.008 0 1 1 6.992 8Z" fill="currentColor"/><path d="M6.992 16A1.008 1.008 0 1 1 9.008 16A1.008 1.008 0 1 1 6.992 16Z" fill="currentColor"/><path d="M12 8L17.3 8M12 16L17.3 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function FolderIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M1.9 6.05C1.9 4.75 1.9 3.925 2.413 3.413C2.925 2.9 3.75 2.9 5.05 2.9L7.602 2.9C8.138 2.9 8.521 2.9 8.829 3.048C9.137 3.196 9.376 3.495 9.711 3.913L10.76 5.224C10.983 5.503 11.142 5.703 11.347 5.801C11.553 5.9 11.808 5.9 12.165 5.9L16.97 5.9C19.088 5.9 20.431 5.9 21.265 6.735C22.1 7.569 22.1 8.912 22.1 11.03L22.1 15.07C22.1 17.559 22.1 19.138 21.119 20.119C20.138 21.1 18.559 21.1 16.07 21.1L7.93 21.1C5.441 21.1 3.862 21.1 2.881 20.119C1.9 19.138 1.9 17.559 1.9 15.07Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.55 9.7L17.45 9.7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function FilmIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M2.9 10.28C2.9 7.234 2.9 5.302 4.101 4.101C5.302 2.9 7.234 2.9 10.28 2.9L13.72 2.9C16.766 2.9 18.698 2.9 19.899 4.101C21.1 5.302 21.1 7.234 21.1 10.28L21.1 13.72C21.1 16.766 21.1 18.698 19.899 19.899C18.698 21.1 16.766 21.1 13.72 21.1L10.28 21.1C7.234 21.1 5.302 21.1 4.101 19.899C2.9 18.698 2.9 16.766 2.9 13.72Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M7 2.9L7 21.1M17 2.9L17 21.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M2.9 7L7 7M17 7L21.1 7M2.9 12L7 12M17 12L21.1 12M2.9 17L7 17M17 17L21.1 17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function PlayIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M4.9 9.222C4.9 5.58 4.9 3.691 6.304 2.903C7.709 2.115 9.321 3.099 12.429 4.997L16.98 7.775C19.836 9.519 21.373 10.457 21.373 12C21.373 13.543 19.836 14.481 16.98 16.225L12.429 19.003C9.321 20.901 7.709 21.885 6.304 21.097C4.9 20.309 4.9 18.42 4.9 14.778Z" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    </svg>
  );
}

export function ChevronLeftIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M16 4L8 12L16 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function ChevronRightIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M8 20L16 12L8 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function ChevronDownIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M4 8L12 16L20 8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function ArrowUpIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M12 20.8L12 4.6M4.5 12.1L12 4.6L19.5 12.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M2.4 11A8.6 8.6 0 1 1 19.6 11A8.6 8.6 0 1 1 2.4 11Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M17.081 17.081L21.1 21.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function RefreshIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M19.475 9.58A8.35 8.35 0 1 1 16.539 5.91" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M15.264 2.277L16.539 5.91L12.907 7.185" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M12 2.9L12 21.1M2.9 12L21.1 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M2.891 11.785L9.286 18.181L21.091 5.219" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function SidebarCollapseIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M1.9 9.93C1.9 7.441 1.9 5.862 2.881 4.881C3.862 3.9 5.441 3.9 7.93 3.9L16.07 3.9C18.559 3.9 20.138 3.9 21.119 4.881C22.1 5.862 22.1 7.441 22.1 9.93L22.1 14.07C22.1 16.559 22.1 18.138 21.119 19.119C20.138 20.1 18.559 20.1 16.07 20.1L7.93 20.1C5.441 20.1 3.862 20.1 2.881 19.119C1.9 18.138 1.9 16.559 1.9 14.07Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 4.8L9 19.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M17 9L14 12L17 15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function SidebarExpandIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M1.9 9.93C1.9 7.441 1.9 5.862 2.881 4.881C3.862 3.9 5.441 3.9 7.93 3.9L16.07 3.9C18.559 3.9 20.138 3.9 21.119 4.881C22.1 5.862 22.1 7.441 22.1 9.93L22.1 14.07C22.1 16.559 22.1 18.138 21.119 19.119C20.138 20.1 18.559 20.1 16.07 20.1L7.93 20.1C5.441 20.1 3.862 20.1 2.881 19.119C1.9 18.138 1.9 16.559 1.9 14.07Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 4.8L9 19.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M14 15L17 12L14 9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function EditIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M4.691 21.38C3.361 21.855 2.723 22.083 2.32 21.68C1.917 21.277 2.145 20.639 2.62 19.309L3.591 16.59L16.984 3.198C17.548 2.634 18.148 2.034 18.893 2.034C19.639 2.034 20.238 2.634 20.802 3.198L20.802 3.198C21.366 3.762 21.966 4.361 21.966 5.107C21.966 5.852 21.366 6.452 20.802 7.016L7.41 20.409Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M15.683 4.499L19.501 8.317" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function TrashIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M4.9 8.8L4.9 19.5C4.9 20.19 5.174 20.851 5.662 21.338C6.149 21.826 6.81 22.1 7.5 22.1L16.5 22.1C17.19 22.1 17.851 21.826 18.338 21.338C18.826 20.851 19.1 20.19 19.1 19.5L19.1 8.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M9.97 11.6L9.97 18.3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M14.03 11.6L14.03 18.3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M9 5L9 2.9C9 2.635 9.105 2.38 9.293 2.193C9.48 2.005 9.735 1.9 10 1.9L14 1.9C14.265 1.9 14.52 2.005 14.707 2.193C14.895 2.38 15 2.635 15 2.9L15 5M3.9 5L20.1 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M3.9 3.9L20.1 20.1M20.1 3.9L3.9 20.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function SubtitlesIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M1.9 9.93C1.9 7.441 1.9 5.862 2.881 4.881C3.862 3.9 5.441 3.9 7.93 3.9L16.07 3.9C18.559 3.9 20.138 3.9 21.119 4.881C22.1 5.862 22.1 7.441 22.1 9.93L22.1 14.07C22.1 16.559 22.1 18.138 21.119 19.119C20.138 20.1 18.559 20.1 16.07 20.1L7.93 20.1C5.441 20.1 3.862 20.1 2.881 19.119C1.9 18.138 1.9 16.559 1.9 14.07Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M5.7 12L10.1 12M14.9 12L18.3 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M5.7 16L15.1 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}
