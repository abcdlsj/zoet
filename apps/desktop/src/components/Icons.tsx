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
      <path d="M7.5 5.4c0-.9.98-1.45 1.75-.98l10.2 6.6c.72.46.72 1.5 0 1.96l-10.2 6.6c-.77.47-1.75-.08-1.75-.98V5.4z" />
    </svg>
  );
}

export function PauseIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class} fill="currentColor" stroke="none">
      <rect x="6.5" y="5" width="4" height="14" rx="1.2" />
      <rect x="13.5" y="5" width="4" height="14" rx="1.2" />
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

export function SubtitlesIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <rect x="3" y="5.5" width="18" height="13" rx="2.5" />
      <path d="M7 13h4" />
      <path d="M13 13h4" />
      <path d="M7 15.8h7" />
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
    <svg {...baseProps(props.size)} class={props.class}>
      <path
        d="M10 6.2Q10.6 11.9 16.3 12.5Q10.6 13.1 10 18.8Q9.4 13.1 3.7 12.5Q9.4 11.9 10 6.2Z"
        fill={props.active ? "currentColor" : "none"}
        stroke-width={props.active ? 1.35 : 1.6}
      />
      <path
        d="M18.2 4.4Q18.5 6.9 21 7.2Q18.5 7.5 18.2 10Q17.9 7.5 15.4 7.2Q17.9 6.9 18.2 4.4Z"
        fill={props.active ? "currentColor" : "none"}
        stroke-width={props.active ? 1.15 : 1.45}
      />
      <circle
        cx="18.2"
        cy="17.6"
        r={props.active ? 1.15 : 0.95}
        fill="currentColor"
        stroke="none"
        opacity={props.active ? 0.95 : 0.72}
      />
    </svg>
  );
}

export function PrevTrackIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="M6 6v12" />
      <path d="M18 6.5 10.5 12 18 17.5V6.5z" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function NextTrackIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="M18 6v12" />
      <path d="M6 6.5 13.5 12 6 17.5V6.5z" fill="currentColor" stroke="none" />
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
    <svg {...baseProps(props.size)} class={props.class}>
      <path d="M5 17H4a1.5 1.5 0 0 1-1.5-1.5v-9A1.5 1.5 0 0 1 4 5h16a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 20 17h-1" />
      <path d="M12 14.5 16.5 20h-9L12 14.5z" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function LockIcon(props: IconProps & { locked?: boolean }): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <rect x="5" y="10.5" width="14" height="9.5" rx="2.2" />
      {props.locked ? (
        <path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 7 0v3" />
      ) : (
        <path d="M8.5 10.5V7.5a3.5 3.5 0 0 1 6.6-1.6" />
      )}
    </svg>
  );
}

export function RotateIcon(props: IconProps): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <rect x="4" y="7" width="12" height="10" rx="2" />
      <path d="M18.5 5.5a5 5 0 0 1 1.5 3.5v1" />
      <path d="m17.5 8 2.5 2 2-2.5" />
    </svg>
  );
}

export function AspectIcon(props: IconProps & { fill?: boolean }): JSX.Element {
  return (
    <svg {...baseProps(props.size)} class={props.class}>
      <rect x="3" y="5.5" width="18" height="13" rx="2" />
      {props.fill ? (
        <rect x="6" y="8" width="12" height="8" rx="1" fill="currentColor" stroke="none" />
      ) : (
        <path d="M8 9.5H6.5V11M16 9.5h1.5V11M8 14.5H6.5V13M16 14.5h1.5V13" />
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
