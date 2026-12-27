import { createUniqueId, type JSX } from "solid-js";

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

/*
 * Kubai Icons (github.com/kubai087/kubai-icons, Kubai Icons License), line style
 * exported at stroke 1.8 with `styles/line/export.mjs`. The -1.2 -1.2 26.4 26.4 viewBox
 * draws them at ~91% so they sit at the optical size of the icons they replaced,
 * and the stroke renders at ~1.65.
 */
function kubai(size: number, cls?: string): JSX.SvgSVGAttributes<SVGSVGElement> {
  return { width: size, height: size, viewBox: "-1.2 -1.2 26.4 26.4", fill: "none", class: cls, "aria-hidden": true };
}

export function PlayIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M4.9 9.222C4.9 5.58 4.9 3.691 6.304 2.903C7.709 2.115 9.321 3.099 12.429 4.997L16.98 7.775C19.836 9.519 21.373 10.457 21.373 12C21.373 13.543 19.836 14.481 16.98 16.225L12.429 19.003C9.321 20.901 7.709 21.885 6.304 21.097C4.9 20.309 4.9 18.42 4.9 14.778Z" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    </svg>
  );
}

export function ArrowLeftIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M20.8 12L4.6 12M12.1 19.5L4.6 12L12.1 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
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
    <svg {...kubai(props.size ?? 14, props.class)}>
      <path d="M4 8L12 16L20 8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function SearchIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 15, props.class)}>
      <path d="M2.4 11A8.6 8.6 0 1 1 19.6 11A8.6 8.6 0 1 1 2.4 11Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M17.081 17.081L21.1 21.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function CloseIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 14, props.class)}>
      <path d="M3.9 3.9L20.1 20.1M20.1 3.9L3.9 20.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function CheckIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 15, props.class)}>
      <path d="M2.891 11.785L9.286 18.181L21.091 5.219" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function HeartIcon(props: IconProps) {
  return props.filled ? (
    <svg {...kubai(props.size ?? 15, props.class)}>
      <path d="M12 21.7L4.93 14.63C3.415 13.115 1.9 11.835 1.9 9.811A5.611 5.611 0 0 1 12 6.444A5.611 5.611 0 0 1 22.1 9.811C22.1 11.835 20.585 13.115 19.07 14.63Z" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    </svg>
  ) : (
    <svg {...kubai(props.size ?? 15, props.class)}>
      <path d="M12 21.7L4.93 14.63C3.415 13.115 1.9 11.835 1.9 9.811A5.611 5.611 0 0 1 12 6.444A5.611 5.611 0 0 1 22.1 9.811C22.1 11.835 20.585 13.115 19.07 14.63Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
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

export function ServerIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 15, props.class)}>
      <path d="M2.9 9.38C2.9 6.705 2.9 5.009 3.954 3.954C5.009 2.9 6.705 2.9 9.38 2.9L14.62 2.9C17.295 2.9 18.991 2.9 20.046 3.954C21.1 5.009 21.1 6.705 21.1 9.38L21.1 14.62C21.1 17.295 21.1 18.991 20.046 20.046C18.991 21.1 17.295 21.1 14.62 21.1L9.38 21.1C6.705 21.1 5.009 21.1 3.954 20.046C2.9 18.991 2.9 17.295 2.9 14.62Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M3.8 12L20.2 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.992 8A1.008 1.008 0 1 1 9.008 8A1.008 1.008 0 1 1 6.992 8Z" fill="currentColor"/><path d="M6.992 16A1.008 1.008 0 1 1 9.008 16A1.008 1.008 0 1 1 6.992 16Z" fill="currentColor"/><path d="M12 8L17.3 8M12 16L17.3 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function RefreshIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 15, props.class)}>
      <path d="M19.475 9.58A8.35 8.35 0 1 1 16.539 5.91" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M15.264 2.277L16.539 5.91L12.907 7.185" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function PlusIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 15, props.class)}>
      <path d="M12 2.9L12 21.1M2.9 12L21.1 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function LogOutIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 15, props.class)}>
      <path d="M11 2.9L7.5 2.9C6.545 2.9 5.63 3.279 4.954 3.954C4.279 4.63 3.9 5.545 3.9 6.5L3.9 17.5C3.9 18.455 4.279 19.37 4.954 20.046C5.63 20.721 6.545 21.1 7.5 21.1L11 21.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 12L22.1 12M16.6 6.5L22.1 12L16.6 17.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function StarIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 13, props.class)}>
      <path d="M10.224 4.138C10.957 2.653 11.316 1.926 12 1.926C12.684 1.926 13.043 2.653 13.776 4.138L15.079 6.779C15.235 7.095 15.345 7.318 15.525 7.449C15.704 7.579 15.951 7.615 16.299 7.666L19.214 8.089C20.853 8.327 21.655 8.444 21.866 9.094C22.078 9.745 21.497 10.31 20.311 11.466L18.202 13.522C17.95 13.768 17.772 13.942 17.703 14.153C17.634 14.364 17.677 14.61 17.736 14.956L18.234 17.86C18.514 19.492 18.651 20.291 18.098 20.693C17.545 21.095 16.827 20.717 15.361 19.947L12.754 18.576C12.443 18.413 12.222 18.297 12 18.297C11.778 18.297 11.557 18.413 11.246 18.576L8.639 19.947C7.173 20.717 6.455 21.095 5.902 20.693C5.349 20.291 5.486 19.492 5.766 17.86L6.264 14.956C6.323 14.61 6.366 14.364 6.297 14.153C6.228 13.942 6.05 13.768 5.798 13.522L3.689 11.466C2.503 10.31 1.922 9.745 2.134 9.094C2.345 8.444 3.147 8.327 4.786 8.089L7.701 7.666C8.049 7.615 8.296 7.579 8.475 7.449C8.655 7.318 8.765 7.095 8.921 6.779Z" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    </svg>
  );
}

export function InfoIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 15, props.class)}>
      <path d="M1.9 12A10.1 10.1 0 1 1 22.1 12A10.1 10.1 0 1 1 1.9 12Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M10.482 6.7A1.518 1.518 0 1 1 13.518 6.7A1.518 1.518 0 1 1 10.482 6.7Z" fill="currentColor"/><path d="M12 10.95L12 17.95" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function SortOrderIcon(props: IconProps & { descending?: boolean }) {
  return props.descending ? (
    <svg {...kubai(props.size ?? 15, props.class)}>
      <path d="M6 2.9L6 21.1M3 18.1L6 21.1L9 18.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M14 3H21L14 10H21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M14 21L17.5 14L21 21M16.5 19L18.5 19" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  ) : (
    <svg {...kubai(props.size ?? 15, props.class)}>
      <path d="M6 2.9L6 21.1M3 18.1L6 21.1L9 18.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M14 10L17.5 3L21 10M16.5 8L18.5 8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M14 14H21L14 21H21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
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
    <svg {...kubai(props.size ?? 22, props.class)}>
      <path d="M2.9 10.28C2.9 7.234 2.9 5.302 4.101 4.101C5.302 2.9 7.234 2.9 10.28 2.9L13.72 2.9C16.766 2.9 18.698 2.9 19.899 4.101C21.1 5.302 21.1 7.234 21.1 10.28L21.1 13.72C21.1 16.766 21.1 18.698 19.899 19.899C18.698 21.1 16.766 21.1 13.72 21.1L10.28 21.1C7.234 21.1 5.302 21.1 4.101 19.899C2.9 18.698 2.9 16.766 2.9 13.72Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M7 2.9L7 21.1M17 2.9L17 21.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M2.9 7L7 7M17 7L21.1 7M2.9 12L7 12M17 12L21.1 12M2.9 17L7 17M17 17L21.1 17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function HomeIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M9.964 3.936C10.804 3.096 11.337 2.563 12 2.563C12.663 2.563 13.196 3.096 14.036 3.936L19.979 9.879C20.656 10.556 21.112 11.012 20.908 11.506C20.703 12 20.059 12 19.1 12L19.1 12L19.1 16.42C19.1 18.352 19.1 19.577 18.338 20.338C17.577 21.1 16.352 21.1 14.42 21.1L9.58 21.1C7.648 21.1 6.423 21.1 5.662 20.338C4.9 19.577 4.9 18.352 4.9 16.42L4.9 12L4.9 12C3.941 12 3.297 12 3.092 11.506C2.888 11.012 3.344 10.556 4.021 9.879Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M9.9 21.1V17.6A2.1 2.1 0 0 1 14.1 17.6V21.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function TvIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M1.9 12.58C1.9 10.648 1.9 9.423 2.662 8.662C3.423 7.9 4.648 7.9 6.58 7.9L17.42 7.9C19.352 7.9 20.577 7.9 21.338 8.662C22.1 9.423 22.1 10.648 22.1 12.58L22.1 16.42C22.1 18.352 22.1 19.577 21.338 20.338C20.577 21.1 19.352 21.1 17.42 21.1L6.58 21.1C4.648 21.1 3.423 21.1 2.662 20.338C1.9 19.577 1.9 18.352 1.9 16.42Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.5 1.9L12 7.9L16.5 1.9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function CollectionIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M3 17.04L12 20.82L21 17.04" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M3 12.44L12 16.22L21 12.44" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.265 9.211C4.308 8.389 3.423 8.018 3.423 7.22C3.423 6.422 4.308 6.051 6.265 5.229L10.954 3.259C11.386 3.078 11.698 2.947 12 2.947C12.302 2.947 12.614 3.078 13.046 3.259L17.735 5.229C19.692 6.051 20.577 6.422 20.577 7.22C20.577 8.018 19.692 8.389 17.735 9.211L13.046 11.181C12.614 11.362 12.302 11.493 12 11.493C11.698 11.493 11.386 11.362 10.954 11.181Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function VideoIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M1.9 11.48C1.9 9.177 1.9 7.716 2.808 6.808C3.716 5.9 5.177 5.9 7.48 5.9L7.52 5.9C9.823 5.9 11.284 5.9 12.192 6.808C13.1 7.716 13.1 9.177 13.1 11.48L13.1 12.52C13.1 14.823 13.1 16.284 12.192 17.192C11.284 18.1 9.823 18.1 7.52 18.1L7.48 18.1C5.177 18.1 3.716 18.1 2.808 17.192C1.9 16.284 1.9 14.823 1.9 12.52Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M16.9 10.122C16.9 9.869 16.9 9.66 16.987 9.496C17.074 9.331 17.246 9.214 17.455 9.071L17.455 9.071C19.207 7.875 20.234 7.174 21.167 7.666C22.1 8.159 22.1 9.403 22.1 11.524L22.1 12.476C22.1 14.597 22.1 15.841 21.167 16.334C20.234 16.826 19.207 16.125 17.455 14.929L17.455 14.929C17.246 14.786 17.074 14.669 16.987 14.504C16.9 14.34 16.9 14.131 16.9 13.878Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function MusicIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <path d="M8.1 18L8.1 5.5L20.1 2.9L20.1 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M1.9 18A3.1 3.1 0 1 1 8.1 18A3.1 3.1 0 1 1 1.9 18Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M13.9 16A3.1 3.1 0 1 1 20.1 16A3.1 3.1 0 1 1 13.9 16Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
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

export function MediaLibraryIcon(props: IconProps) {
  const uid = createUniqueId();
  return (
    <svg {...kubai(props.size ?? 16, props.class)}>
      <defs><mask id={uid + "-library-m0"} maskUnits="userSpaceOnUse" x="-6" y="-6" width="36" height="36"><rect x="-6" y="-6" width="36" height="36" fill="#fff"/><path d="M15.951 18.646C16.104 19.556 16.209 20.184 16.664 20.509C17.119 20.833 17.746 20.728 18.657 20.576L18.657 20.576C19.567 20.424 20.195 20.319 20.519 19.863C20.844 19.408 20.739 18.781 20.587 17.87L18.936 8.007C18.784 7.097 18.679 6.47 18.224 6.145C17.768 5.82 17.141 5.925 16.231 6.078L16.231 6.078C15.32 6.23 14.693 6.335 14.368 6.79C14.043 7.245 14.148 7.873 14.301 8.783Z" fill="#000" stroke="#000" stroke-width="5.1" stroke-linejoin="round"/></mask><mask id={uid + "-library-m1"} maskUnits="userSpaceOnUse" x="-6" y="-6" width="36" height="36"><rect x="-6" y="-6" width="36" height="36" fill="#fff"/><path d="M15.951 18.646C16.104 19.556 16.209 20.184 16.664 20.509C17.119 20.833 17.746 20.728 18.657 20.576L18.657 20.576C19.567 20.424 20.195 20.319 20.519 19.863C20.844 19.408 20.739 18.781 20.587 17.87L18.936 8.007C18.784 7.097 18.679 6.47 18.224 6.145C17.768 5.82 17.141 5.925 16.231 6.078L16.231 6.078C15.32 6.23 14.693 6.335 14.368 6.79C14.043 7.245 14.148 7.873 14.301 8.783Z" fill="#000" stroke="#000" stroke-width="5.1" stroke-linejoin="round"/></mask></defs><g mask={"url(#" + uid + "-library-m0)"}><path d="M2.9 5C2.9 4.327 2.9 3.691 3.295 3.295C3.691 2.9 4.327 2.9 5 2.9L5 2.9C5.673 2.9 6.309 2.9 6.705 3.295C7.1 3.691 7.1 4.327 7.1 5L7.1 21.1L5.33 21.1C4.327 21.1 3.691 21.1 3.295 20.705C2.9 20.309 2.9 19.673 2.9 18.67Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></g><g mask={"url(#" + uid + "-library-m1)"}><path d="M7.1 6.9L9.67 6.9C10.673 6.9 11.309 6.9 11.705 7.295C12.1 7.691 12.1 8.327 12.1 9.33L12.1 18.67C12.1 19.673 12.1 20.309 11.705 20.705C11.309 21.1 10.673 21.1 9.67 21.1L7.1 21.1Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></g><path d="M15.951 18.646C16.104 19.556 16.209 20.184 16.664 20.509C17.119 20.833 17.746 20.728 18.657 20.576L18.657 20.576C19.567 20.424 20.195 20.319 20.519 19.863C20.844 19.408 20.739 18.781 20.587 17.87L18.936 8.007C18.784 7.097 18.679 6.47 18.224 6.145C17.768 5.82 17.141 5.925 16.231 6.078L16.231 6.078C15.32 6.23 14.693 6.335 14.368 6.79C14.043 7.245 14.148 7.873 14.301 8.783Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function FilterIcon(props: IconProps) {
  return (
    <svg {...kubai(props.size ?? 14, props.class)}>
      <path d="M2.9 5L21.1 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M5.9 13L18.1 13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M8.9 21L15.1 21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}
