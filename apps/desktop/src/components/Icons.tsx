import type { JSX } from "solid-js";

interface IconProps {
  size?: number;
  class?: string;
}

const baseProps = (size = 18) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": 1.65,
  "stroke-linecap": "round" as const,
  "stroke-linejoin": "round" as const,
});

export function PlayIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class} fill="currentColor" stroke="none">
      <path d="M7.2 5.45c0-1.08 1.18-1.74 2.1-1.18l10.55 6.55c.88.54.88 1.82 0 2.36L9.3 19.73c-.92.56-2.1-.1-2.1-1.18V5.45z" />
    </svg>
  );
}

export function PauseIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class} fill="currentColor" stroke="none">
      <rect x="6.25" y="4.75" width="4.25" height="14.5" rx="1.6" />
      <rect x="13.5" y="4.75" width="4.25" height="14.5" rx="1.6" />
    </svg>
  );
}

export function SkipBackIcon(props: IconProps & { seconds?: number }): JSX.Element {
  const size = () => props.size ?? 22;
  return (
    <svg
      width={size()}
      height={size()}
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
          y="19.6"
          text-anchor="middle"
          fill="currentColor"
          stroke="none"
          font-size="9.6"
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

export function SkipForwardIcon(props: IconProps & { seconds?: number }): JSX.Element {
  const size = () => props.size ?? 22;
  return (
    <svg
      width={size()}
      height={size()}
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
          y="19.6"
          text-anchor="middle"
          fill="currentColor"
          stroke="none"
          font-size="9.6"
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

export function RewindIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="M11 17 6 12l5-5" />
      <path d="M18 17 13 12l5-5" />
    </svg>
  );
}

export function ForwardIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="m13 17 5-5-5-5" />
      <path d="m6 17 5-5-5-5" />
    </svg>
  );
}

export function VolumeIcon(props: IconProps & { level: number; muted: boolean }): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="M11 6.5 6.8 10H4a1 1 0 0 0-1 1v2a1 1 0 0 0 1 1h2.8L11 17.5V6.5z" />
      {props.muted || props.level <= 0 ? (
        <>
          <path d="m16 9.5 5 5" />
          <path d="m21 9.5-5 5" />
        </>
      ) : props.level < 50 ? (
        <path d="M15.5 9.2a4.5 4.5 0 0 1 0 5.6" />
      ) : (
        <>
          <path d="M15.2 9.4a4.2 4.2 0 0 1 0 5.2" />
          <path d="M18.2 6.8a8 8 0 0 1 0 10.4" />
        </>
      )}
    </svg>
  );
}

export function SubtitlesIcon(props: IconProps & { active?: boolean }): JSX.Element {
  return (
    <svg {...baseProps(props.size)} stroke-width={1.7} class={props.class}>
      <path
        d="M5.5 5.25h13A2.75 2.75 0 0 1 21.25 8v7.25A2.75 2.75 0 0 1 18.5 18H11l-3.65 2.65a.45.45 0 0 1-.7-.36V18H5.5a2.75 2.75 0 0 1-2.75-2.75V8A2.75 2.75 0 0 1 5.5 5.25Z"
        fill={props.active ? "currentColor" : "none"}
        fill-opacity={props.active ? 0.16 : 0}
      />
      <path d="M6.75 11.25h4.25" />
      <path d="M13.5 11.25h3.75" />
      <path d="M6.75 14.5h6.75" />
      <path d="M15.75 14.5h1.5" />
    </svg>
  );
}

export function FullscreenIcon(props: IconProps & { active: boolean }): JSX.Element {
  return props.active ? (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="M9 4v4a1 1 0 0 1-1 1H4" />
      <path d="M20 9h-4a1 1 0 0 1-1-1V4" />
      <path d="M15 20v-4a1 1 0 0 1 1-1h4" />
      <path d="M4 15h4a1 1 0 0 1 1 1v4" />
    </svg>
  ) : (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="M4 9V5a1 1 0 0 1 1-1h4" />
      <path d="M15 4h4a1 1 0 0 1 1 1v4" />
      <path d="M20 15v4a1 1 0 0 1-1 1h-4" />
      <path d="M9 20H5a1 1 0 0 1-1-1v-4" />
    </svg>
  );
}

export function PinIcon(props: IconProps & { active?: boolean }): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <path
        d="M15 4.5 19.5 9l-2 2-1.5-.5-3.5 3.5.5 2.5-1.5 1.5-3-3-3.5 3.5-1-1 3.5-3.5-3-3L6 9.5 8.5 10 12 6.5 11.5 5l2-2z"
        fill={props.active ? "currentColor" : "none"}
      />
    </svg>
  );
}

export function MiniPlayerIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <rect x="11.5" y="11" width="7" height="5" rx="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function BackIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="m14.5 6.5-5.5 5.5 5.5 5.5" />
    </svg>
  );
}

export function FolderOpenIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.9l2 2.2h7.1A2.5 2.5 0 0 1 21 9.7v7.8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5V7.5z" />
    </svg>
  );
}

export function CloseIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="M6 6 18 18" />
      <path d="M18 6 6 18" />
    </svg>
  );
}

export function MinimizeIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="M5 12h14" />
    </svg>
  );
}

export function MaximizeIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <rect x="5.5" y="5.5" width="13" height="13" rx="1.5" />
    </svg>
  );
}

export function RestoreIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <rect x="5" y="8" width="11" height="11" rx="1.4" />
      <path d="M8.5 8V6.5A1.5 1.5 0 0 1 10 5h7.5A1.5 1.5 0 0 1 19 6.5V14a1.5 1.5 0 0 1-1.5 1.5H16" />
    </svg>
  );
}

export function ExpandIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="M14 5h5v5" />
      <path d="M10 19H5v-5" />
      <path d="M19 5 13 11" />
      <path d="M5 19 11 13" />
    </svg>
  );
}

export function CheckIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}

export function UpscaleIcon(props: IconProps & { active?: boolean }): JSX.Element {
  return (
    <svg {...baseProps(props.size)} stroke-width={1.75} class={props.class}>
      <path d="M4.25 9.25V6.75A2.5 2.5 0 0 1 6.75 4.25h10.5a2.5 2.5 0 0 1 2.5 2.5v10.5a2.5 2.5 0 0 1-2.5 2.5h-2.5" />
      <rect
        x="4.25"
        y="12.25"
        width="7.5"
        height="7.5"
        rx="1.8"
        fill={props.active ? "currentColor" : "none"}
        fill-opacity={props.active ? 0.32 : 0}
      />
      <path d="m12.25 11.75 4.25-4.25" />
      <path d="M13 7.5h3.5V11" />
    </svg>
  );
}

export function PrevTrackIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class} fill="currentColor" stroke="none">
      <rect x="5" y="5.75" width="2.4" height="12.5" rx="1.2" />
      <path d="M18.6 6.45c0-.95-1.08-1.5-1.86-.94l-7.65 5.55a1.15 1.15 0 0 0 0 1.88l7.65 5.55c.78.56 1.86.01 1.86-.94V6.45z" />
    </svg>
  );
}

export function NextTrackIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class} fill="currentColor" stroke="none">
      <rect x="16.6" y="5.75" width="2.4" height="12.5" rx="1.2" />
      <path d="M5.4 6.45c0-.95 1.08-1.5 1.86-.94l7.65 5.55a1.15 1.15 0 0 1 0 1.88l-7.65 5.55c-.78.56-1.86.01-1.86-.94V6.45z" />
    </svg>
  );
}

export function HomeIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="M4 10.5 12 4l8 6.5V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19v-8.5z" />
      <path d="M9.5 20.5v-6h5v6" />
    </svg>
  );
}


export function SettingsIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="M4 7h9" />
      <path d="M17 7h3" />
      <circle cx="15" cy="7" r="2" />
      <path d="M4 17h3" />
      <path d="M11 17h9" />
      <circle cx="9" cy="17" r="2" />
    </svg>
  );
}

export function PluginsIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <rect x="4" y="4" width="6.5" height="6.5" rx="1.6" />
      <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6" />
      <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6" />
      <path d="M16.75 13.5v6.5" />
      <path d="M13.5 16.75H20" />
    </svg>
  );
}

export function CopyIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <rect x="8.5" y="8.5" width="11" height="11" rx="2" />
      <path d="M15.5 8.5V6.5a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />
    </svg>
  );
}

export function ChevronRightIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="m9.5 6.5 5.5 5.5-5.5 5.5" />
    </svg>
  );
}

export function PipIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <rect x="3" y="5" width="18" height="14" rx="2.2" />
      <rect x="11.5" y="11" width="7" height="5.5" rx="1.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function AirplayIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} stroke-width={1.75} class={props.class}>
      <path d="M5.75 16.5H5A2.25 2.25 0 0 1 2.75 14.25v-7A2.25 2.25 0 0 1 5 5h14a2.25 2.25 0 0 1 2.25 2.25v7A2.25 2.25 0 0 1 19 16.5h-.75" />
      <path
        d="M11.35 14.35a.82.82 0 0 1 1.3 0l3.7 4.65a.65.65 0 0 1-.52 1.05H8.17a.65.65 0 0 1-.52-1.05l3.7-4.65Z"
        fill="currentColor"
        stroke="none"
      />
    </svg>
  );
}

export function LockIcon(props: IconProps & { locked?: boolean }): JSX.Element {
  return (
    <svg {...baseProps(props.size)} stroke-width={1.75} class={props.class}>
      <rect
        x="5"
        y="10.75"
        width="14"
        height="9.5"
        rx="2.6"
        fill={props.locked ? "currentColor" : "none"}
        fill-opacity={props.locked ? 0.22 : 0}
      />
      {props.locked ? (
        <path d="M8.5 10.75V7.75a3.5 3.5 0 0 1 7 0v3" />
      ) : (
        <path d="M8.5 10.75V7.75a3.5 3.5 0 0 1 6.55-1.7" />
      )}
    </svg>
  );
}

export function RotateIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} stroke-width={1.75} class={props.class}>
      <rect x="3.5" y="7.5" width="12.5" height="9.5" rx="2.2" />
      <path d="M16.5 4.25a5.5 5.5 0 0 1 4.25 5.35v.65" />
      <path d="m18.5 8.5 2.25 2.25L23 8.5" />
    </svg>
  );
}

export function AspectIcon(props: IconProps & { fill?: boolean }): JSX.Element {
  return (
    <svg {...baseProps(props.size)} stroke-width={1.75} class={props.class}>
      <rect x="3" y="5" width="18" height="14" rx="2.8" />
      {props.fill ? (
        <>
          <path d="M6.75 8.5 10 11.75" />
          <path d="M10 9v2.75H7.25" />
          <path d="M17.25 15.5 14 12.25" />
          <path d="M14 15v-2.75h2.75" />
        </>
      ) : (
        <>
          <path d="M10.25 11.25 7 8" />
          <path d="M7 10.75V8h2.75" />
          <path d="M13.75 12.75 17 16" />
          <path d="M17 13.25V16h-2.75" />
        </>
      )}
    </svg>
  );
}

export function BrightnessIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4" />
    </svg>
  );
}

export function MoreIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <circle cx="6" cy="12" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="18" cy="12" r="1.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function SearchIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <circle cx="10.75" cy="10.75" r="6.25" />
      <path d="m19.5 19.5-4.1-4.1" />
    </svg>
  );
}

export function LinkIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="M10.5 13.5a4 4 0 0 0 5.66 0l2.34-2.34a4 4 0 0 0-5.66-5.66l-1.3 1.3" />
      <path d="M13.5 10.5a4 4 0 0 0-5.66 0L5.5 12.84a4 4 0 0 0 5.66 5.66l1.3-1.3" />
    </svg>
  );
}

export function ServerIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <rect x="3" y="4" width="18" height="6.5" rx="2" />
      <rect x="3" y="13.5" width="18" height="6.5" rx="2" />
      <line x1="7" y1="7.25" x2="7.01" y2="7.25" />
      <line x1="7" y1="16.75" x2="7.01" y2="16.75" />
    </svg>
  );
}

export function ArrowDownIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="M12 5v14" />
      <path d="m6 13 6 6 6-6" />
    </svg>
  );
}

export function ArrowUpIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="M12 19V5" />
      <path d="m6 11 6-6 6 6" />
    </svg>
  );
}

export function RefreshIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="M20 12a8 8 0 1 1-2.34-5.66" />
      <path d="M20 4v5h-5" />
    </svg>
  );
}

export function AlertCircleIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v4.5" />
      <circle cx="12" cy="16" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function MinusIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="M5 12h14" />
    </svg>
  );
}

export function PlusIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </svg>
  );
}

export function StarIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class} fill="currentColor" stroke="none">
      <path d="M12 2.75l2.75 5.57 6.15.9-4.45 4.34 1.05 6.13L12 16.79l-5.5 2.9 1.05-6.13-4.45-4.34 6.15-.9L12 2.75z" />
    </svg>
  );
}
