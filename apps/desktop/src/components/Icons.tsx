import { createUniqueId, type JSX } from "solid-js";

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

/*
 * Kubai Icons (github.com/kubai087/kubai-icons, Kubai Icons License), line
 * style exported at Zoet's 1.65 stroke with `styles/line/export.mjs`. Icons
 * without a Kubai counterpart (window caption buttons, screen rotate, aspect
 * fit/fill) keep their hand-drawn paths on `baseProps`.
 */
const frame = (size = 18) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  "aria-hidden": "true" as const,
});

export function PlayIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M4.825 9.14C4.825 5.501 4.825 3.613 6.229 2.825C7.632 2.036 9.245 3.02 12.352 4.914L17.043 7.774C19.904 9.518 21.442 10.456 21.442 12C21.442 13.544 19.904 14.482 17.043 16.226L12.352 19.086C9.245 20.98 7.632 21.964 6.229 21.175C4.825 20.387 4.825 18.499 4.825 14.86Z" fill="currentColor" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"/>
    </svg>
  );
}

export function PauseIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M3.825 5.5C3.825 4.86 3.825 3.953 4.389 3.389C4.953 2.825 5.86 2.825 6.5 2.825L6.5 2.825C7.14 2.825 8.047 2.825 8.611 3.389C9.175 3.953 9.175 4.86 9.175 5.5L9.175 18.5C9.175 19.14 9.175 20.047 8.611 20.611C8.047 21.175 7.14 21.175 6.5 21.175L6.5 21.175C5.86 21.175 4.953 21.175 4.389 20.611C3.825 20.047 3.825 19.14 3.825 18.5Z" fill="currentColor" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"/><path d="M14.825 5.5C14.825 4.86 14.825 3.953 15.389 3.389C15.953 2.825 16.86 2.825 17.5 2.825L17.5 2.825C18.14 2.825 19.047 2.825 19.611 3.389C20.175 3.953 20.175 4.86 20.175 5.5L20.175 18.5C20.175 19.14 20.175 20.047 19.611 20.611C19.047 21.175 18.14 21.175 17.5 21.175L17.5 21.175C16.86 21.175 15.953 21.175 15.389 20.611C14.825 20.047 14.825 19.14 14.825 18.5Z" fill="currentColor" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"/>
    </svg>
  );
}

export function SkipBackIcon(props: IconProps & { seconds?: number }): JSX.Element {
  return (
    <svg {...frame(props.size ?? 22)} class={props.class}>
      <path d="M4.565 9.297A8.425 8.425 0 1 0 7.418 5.849" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M11.052 7.118L7.418 5.849L8.687 2.214" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>{props.seconds !== undefined && (
        <text x="12" y="15.6" text-anchor="middle" fill="currentColor" font-size="7.6" font-weight="700" letter-spacing="-0.25" style={{ "font-variant-numeric": "tabular-nums" }}>
          {props.seconds}
        </text>
      )}
    </svg>
  );
}

export function SkipForwardIcon(props: IconProps & { seconds?: number }): JSX.Element {
  return (
    <svg {...frame(props.size ?? 22)} class={props.class}>
      <path d="M19.435 9.297A8.425 8.425 0 1 1 16.582 5.849" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M15.313 2.214L16.582 5.849L12.948 7.118" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>{props.seconds !== undefined && (
        <text x="12" y="15.6" text-anchor="middle" fill="currentColor" font-size="7.6" font-weight="700" letter-spacing="-0.25" style={{ "font-variant-numeric": "tabular-nums" }}>
          {props.seconds}
        </text>
      )}
    </svg>
  );
}

export function RewindIcon(props: IconProps): JSX.Element {
  const uid = createUniqueId();
  return (
    <svg {...frame(props.size)} class={props.class}>
      <defs><mask id={uid + "-rewind-m0"} maskUnits="userSpaceOnUse" x="-6" y="-6" width="36" height="36"><rect x="-6" y="-6" width="36" height="36" fill="#fff"/><path d="M13.175 15.485C13.175 17.421 13.175 18.406 12.438 18.803C11.7 19.199 10.878 18.655 9.264 17.586L3.999 14.101C2.689 13.234 1.961 12.752 1.961 12C1.961 11.248 2.689 10.766 3.999 9.899L9.264 6.414C10.878 5.345 11.7 4.801 12.438 5.197C13.175 5.594 13.175 6.579 13.175 8.515Z" fill="#000" stroke="#000" stroke-width="4.8" stroke-linejoin="round"/></mask></defs><g mask={"url(#" + uid + "-rewind-m0)"}><path d="M17.264 6.414C18.878 5.345 19.7 4.801 20.438 5.197C21.175 5.594 21.175 6.579 21.175 8.515L21.175 15.485C21.175 17.421 21.175 18.406 20.438 18.803C19.7 19.199 18.878 18.655 17.264 17.586" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></g><path d="M13.175 15.485C13.175 17.421 13.175 18.406 12.438 18.803C11.7 19.199 10.878 18.655 9.264 17.586L3.999 14.101C2.689 13.234 1.961 12.752 1.961 12C1.961 11.248 2.689 10.766 3.999 9.899L9.264 6.414C10.878 5.345 11.7 4.801 12.438 5.197C13.175 5.594 13.175 6.579 13.175 8.515Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function ForwardIcon(props: IconProps): JSX.Element {
  const uid = createUniqueId();
  return (
    <svg {...frame(props.size)} class={props.class}>
      <defs><mask id={uid + "-fast-forward-m0"} maskUnits="userSpaceOnUse" x="-6" y="-6" width="36" height="36"><rect x="-6" y="-6" width="36" height="36" fill="#fff"/><path d="M10.825 8.515C10.825 6.579 10.825 5.594 11.562 5.197C12.3 4.801 13.122 5.345 14.736 6.414L20.001 9.899C21.311 10.766 22.039 11.248 22.039 12C22.039 12.752 21.311 13.234 20.001 14.101L14.736 17.586C13.122 18.655 12.3 19.199 11.562 18.803C10.825 18.406 10.825 17.421 10.825 15.485Z" fill="#000" stroke="#000" stroke-width="4.8" stroke-linejoin="round"/></mask></defs><g mask={"url(#" + uid + "-fast-forward-m0)"}><path d="M6.736 17.586C5.122 18.655 4.3 19.199 3.562 18.803C2.825 18.406 2.825 17.421 2.825 15.485L2.825 8.515C2.825 6.579 2.825 5.594 3.562 5.197C4.3 4.801 5.122 5.345 6.736 6.414" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></g><path d="M10.825 8.515C10.825 6.579 10.825 5.594 11.562 5.197C12.3 4.801 13.122 5.345 14.736 6.414L20.001 9.899C21.311 10.766 22.039 11.248 22.039 12C22.039 12.752 21.311 13.234 20.001 14.101L14.736 17.586C13.122 18.655 12.3 19.199 11.562 18.803C10.825 18.406 10.825 17.421 10.825 15.485Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function VolumeIcon(props: IconProps & { level: number; muted: boolean }): JSX.Element {
  return props.muted || props.level <= 0 ? (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M1.825 9.871C1.825 9.508 1.825 8.613 2.381 8.056C2.938 7.5 3.833 7.5 4.196 7.5L4.196 7.5C4.242 7.5 4.373 7.5 4.482 7.456C4.591 7.412 4.685 7.32 4.718 7.288L5.203 6.816C6.843 5.22 7.586 4.496 8.381 4.832C9.175 5.167 9.175 6.205 9.175 8.493L9.175 15.507C9.175 17.795 9.175 18.833 8.381 19.168C7.586 19.504 6.843 18.78 5.203 17.184L4.718 16.712C4.685 16.68 4.591 16.588 4.482 16.544C4.373 16.5 4.242 16.5 4.196 16.5L4.196 16.5C3.833 16.5 2.938 16.5 2.381 15.944C1.825 15.387 1.825 14.492 1.825 14.129Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M16 9L22 15M22 9L16 15" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  ) : props.level < 50 ? (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M1.825 9.871C1.825 9.508 1.825 8.613 2.381 8.056C2.938 7.5 3.833 7.5 4.196 7.5L4.196 7.5C4.242 7.5 4.373 7.5 4.482 7.456C4.591 7.412 4.685 7.32 4.718 7.288L5.203 6.816C6.843 5.22 7.586 4.496 8.381 4.832C9.175 5.167 9.175 6.205 9.175 8.493L9.175 15.507C9.175 17.795 9.175 18.833 8.381 19.168C7.586 19.504 6.843 18.78 5.203 17.184L4.718 16.712C4.685 16.68 4.591 16.588 4.482 16.544C4.373 16.5 4.242 16.5 4.196 16.5L4.196 16.5C3.833 16.5 2.938 16.5 2.381 15.944C1.825 15.387 1.825 14.492 1.825 14.129Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M12.621 9.879A3 3 0 0 1 12.621 14.121" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  ) : (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M1.825 9.871C1.825 9.508 1.825 8.613 2.381 8.056C2.938 7.5 3.833 7.5 4.196 7.5L4.196 7.5C4.242 7.5 4.373 7.5 4.482 7.456C4.591 7.412 4.685 7.32 4.718 7.288L5.203 6.816C6.843 5.22 7.586 4.496 8.381 4.832C9.175 5.167 9.175 6.205 9.175 8.493L9.175 15.507C9.175 17.795 9.175 18.833 8.381 19.168C7.586 19.504 6.843 18.78 5.203 17.184L4.718 16.712C4.685 16.68 4.591 16.588 4.482 16.544C4.373 16.5 4.242 16.5 4.196 16.5L4.196 16.5C3.833 16.5 2.938 16.5 2.381 15.944C1.825 15.387 1.825 14.492 1.825 14.129Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M12.621 9.879A3 3 0 0 1 12.621 14.121" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M15.688 6.812A7.338 7.338 0 0 1 15.688 17.188" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M18.755 3.745A11.675 11.675 0 0 1 18.755 20.255" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function SubtitlesIcon(props: IconProps & { active?: boolean }): JSX.Element {
  return props.active ? (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M1.825 9.99C1.825 7.445 1.825 5.831 2.828 4.828C3.831 3.825 5.445 3.825 7.99 3.825L16.01 3.825C18.555 3.825 20.169 3.825 21.172 4.828C22.175 5.831 22.175 7.445 22.175 9.99L22.175 14.01C22.175 16.555 22.175 18.169 21.172 19.172C20.169 20.175 18.555 20.175 16.01 20.175L7.99 20.175C5.445 20.175 3.831 20.175 2.828 19.172C1.825 18.169 1.825 16.555 1.825 14.01Z" fill="currentColor" fill-opacity="0.2"/><path d="M1.825 9.99C1.825 7.445 1.825 5.831 2.828 4.828C3.831 3.825 5.445 3.825 7.99 3.825L16.01 3.825C18.555 3.825 20.169 3.825 21.172 4.828C22.175 5.831 22.175 7.445 22.175 9.99L22.175 14.01C22.175 16.555 22.175 18.169 21.172 19.172C20.169 20.175 18.555 20.175 16.01 20.175L7.99 20.175C5.445 20.175 3.831 20.175 2.828 19.172C1.825 18.169 1.825 16.555 1.825 14.01Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M5.475 12L10.175 12M14.825 12L18.525 12" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M5.475 16L15.175 16" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  ) : (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M1.825 9.99C1.825 7.445 1.825 5.831 2.828 4.828C3.831 3.825 5.445 3.825 7.99 3.825L16.01 3.825C18.555 3.825 20.169 3.825 21.172 4.828C22.175 5.831 22.175 7.445 22.175 9.99L22.175 14.01C22.175 16.555 22.175 18.169 21.172 19.172C20.169 20.175 18.555 20.175 16.01 20.175L7.99 20.175C5.445 20.175 3.831 20.175 2.828 19.172C1.825 18.169 1.825 16.555 1.825 14.01Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M5.475 12L10.175 12M14.825 12L18.525 12" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M5.475 16L15.175 16" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function FullscreenIcon(props: IconProps & { active: boolean }): JSX.Element {
  return props.active ? (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M3 10L10 10L10 3M10 10L2.825 2.825" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M21 14L14 14L14 21M14 14L21.175 21.175" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  ) : (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M9.825 2.825L2.825 2.825L2.825 9.825M2.825 2.825L10.25 10.25" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M14.175 21.175L21.175 21.175L21.175 14.175M21.175 21.175L13.75 13.75" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function PinIcon(props: IconProps & { active?: boolean }): JSX.Element {
  return props.active ? (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M12 17.175L12 22.175" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.825 4.075C6.825 3.146 6.825 2.557 7.191 2.191C7.557 1.825 8.146 1.825 9.075 1.825L14.925 1.825C15.854 1.825 16.443 1.825 16.809 2.191C17.175 2.557 17.175 3.146 17.175 4.075L17.175 5.65C17.175 6.207 17.175 6.561 16.955 6.78C16.736 7 16.382 7 15.825 7L15 7L15 11L19.537 14.507C19.682 14.619 19.929 14.81 20.052 15.06C20.175 15.31 20.175 15.623 20.175 15.806L20.175 15.806C20.175 16.118 20.175 16.589 19.882 16.882C19.589 17.175 19.118 17.175 18.806 17.175L5.194 17.175C4.882 17.175 4.411 17.175 4.118 16.882C3.825 16.589 3.825 16.118 3.825 15.806L3.825 15.806C3.825 15.623 3.825 15.31 3.948 15.06C4.071 14.81 4.318 14.619 4.463 14.507L9 11L9 7L8.175 7C7.618 7 7.264 7 7.045 6.78C6.825 6.561 6.825 6.207 6.825 5.65Z" fill="currentColor" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"/>
    </svg>
  ) : (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M12 17.175L12 22.175" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.825 4.075C6.825 3.146 6.825 2.557 7.191 2.191C7.557 1.825 8.146 1.825 9.075 1.825L14.925 1.825C15.854 1.825 16.443 1.825 16.809 2.191C17.175 2.557 17.175 3.146 17.175 4.075L17.175 5.65C17.175 6.207 17.175 6.561 16.955 6.78C16.736 7 16.382 7 15.825 7L15 7L15 11L19.537 14.507C19.682 14.619 19.929 14.81 20.052 15.06C20.175 15.31 20.175 15.623 20.175 15.806L20.175 15.806C20.175 16.118 20.175 16.589 19.882 16.882C19.589 17.175 19.118 17.175 18.806 17.175L5.194 17.175C4.882 17.175 4.411 17.175 4.118 16.882C3.825 16.589 3.825 16.118 3.825 15.806L3.825 15.806C3.825 15.623 3.825 15.31 3.948 15.06C4.071 14.81 4.318 14.619 4.463 14.507L9 11L9 7L8.175 7C7.618 7 7.264 7 7.045 6.78C6.825 6.561 6.825 6.207 6.825 5.65Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function MiniPlayerIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M1.825 9.99C1.825 7.445 1.825 5.831 2.828 4.828C3.831 3.825 5.445 3.825 7.99 3.825L16.01 3.825C18.555 3.825 20.169 3.825 21.172 4.828C22.175 5.831 22.175 7.445 22.175 9.99L22.175 14.01C22.175 16.555 22.175 18.169 21.172 19.172C20.169 20.175 18.555 20.175 16.01 20.175L7.99 20.175C5.445 20.175 3.831 20.175 2.828 19.172C1.825 18.169 1.825 16.555 1.825 14.01Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M11.175 13.29C11.175 12.417 11.175 11.863 11.519 11.519C11.863 11.175 12.417 11.175 13.29 11.175L16.41 11.175C17.283 11.175 17.837 11.175 18.181 11.519C18.525 11.863 18.525 12.417 18.525 13.29L18.525 14.41C18.525 15.283 18.525 15.837 18.181 16.181C17.837 16.525 17.283 16.525 16.41 16.525L13.29 16.525C12.417 16.525 11.863 16.525 11.519 16.181C11.175 15.837 11.175 15.283 11.175 14.41Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function BackIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M16 4L8 12L16 20" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function FolderOpenIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M1.825 6.043C1.825 4.714 1.825 3.872 2.349 3.349C2.872 2.825 3.714 2.825 5.043 2.825L7.602 2.825C8.138 2.825 8.521 2.825 8.829 2.973C9.137 3.121 9.376 3.42 9.711 3.838L10.76 5.149C10.983 5.428 11.142 5.628 11.347 5.726C11.553 5.825 11.808 5.825 12.165 5.825L14.968 5.825C16.704 5.825 17.806 5.825 18.49 6.51C19.175 7.194 19.175 8.296 19.175 10.033L19.175 10.825L20.019 10.825C20.909 10.825 21.427 10.825 21.697 11.184C21.967 11.544 21.822 12.041 21.575 12.896L19.961 18.464C19.637 19.583 19.418 20.338 18.861 20.756C18.303 21.175 17.517 21.175 16.352 21.175L7.99 21.175C5.445 21.175 3.831 21.175 2.828 20.172C1.825 19.169 1.825 17.555 1.825 15.01Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M19.175 10.825H4.825L2.309 19.505" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function CloseIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M3.825 3.825L20.175 20.175M20.175 3.825L3.825 20.175" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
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
    <svg {...frame(props.size)} class={props.class}>
      <path d="M10.5 10.5L3 3M3 9.364L3 3L9.364 3" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M13.5 13.5L21 21M21 14.636L21 21L14.636 21" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function CheckIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M2.815 11.786L9.264 18.234L21.165 5.166" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function UpscaleIcon(props: IconProps & { active?: boolean }): JSX.Element {
  return props.active ? (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M2.825 13.64C2.825 11.652 2.825 10.392 3.608 9.608C4.392 8.825 5.652 8.825 7.64 8.825L10.36 8.825C12.348 8.825 13.608 8.825 14.392 9.608C15.175 10.392 15.175 11.652 15.175 13.64L15.175 16.36C15.175 18.348 15.175 19.608 14.392 20.392C13.608 21.175 12.348 21.175 10.36 21.175L7.64 21.175C5.652 21.175 4.392 21.175 3.608 20.392C2.825 19.608 2.825 18.348 2.825 16.36Z" fill="currentColor" fill-opacity="0.2"/><path d="M2.825 13.64C2.825 11.652 2.825 10.392 3.608 9.608C4.392 8.825 5.652 8.825 7.64 8.825L10.36 8.825C12.348 8.825 13.608 8.825 14.392 9.608C15.175 10.392 15.175 11.652 15.175 13.64L15.175 16.36C15.175 18.348 15.175 19.608 14.392 20.392C13.608 21.175 12.348 21.175 10.36 21.175L7.64 21.175C5.652 21.175 4.392 21.175 3.608 20.392C2.825 19.608 2.825 18.348 2.825 16.36Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.403 21.175A9 9 0 0 1 15.175 17.077" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M17.5 6.5L21.175 2.825M15.5 2.825L21.175 2.825L21.175 8.5" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  ) : (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M2.825 13.64C2.825 11.652 2.825 10.392 3.608 9.608C4.392 8.825 5.652 8.825 7.64 8.825L10.36 8.825C12.348 8.825 13.608 8.825 14.392 9.608C15.175 10.392 15.175 11.652 15.175 13.64L15.175 16.36C15.175 18.348 15.175 19.608 14.392 20.392C13.608 21.175 12.348 21.175 10.36 21.175L7.64 21.175C5.652 21.175 4.392 21.175 3.608 20.392C2.825 19.608 2.825 18.348 2.825 16.36Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.403 21.175A9 9 0 0 1 15.175 17.077" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M17.5 6.5L21.175 2.825M15.5 2.825L21.175 2.825L21.175 8.5" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function PrevTrackIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M20.175 13.459C20.175 17.098 20.175 18.987 18.771 19.775C17.368 20.563 15.755 19.58 12.648 17.685L10.256 16.226C7.395 14.482 5.857 13.544 5.857 12C5.857 10.456 7.395 9.518 10.256 7.774L12.648 6.315C15.755 4.42 17.368 3.437 18.771 4.225C20.175 5.013 20.175 6.902 20.175 10.541Z" fill="currentColor" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"/><path d="M1.825 3.825L1.825 20.175" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function NextTrackIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M3.825 10.541C3.825 6.902 3.825 5.013 5.229 4.225C6.632 3.437 8.245 4.42 11.352 6.315L13.744 7.774C16.605 9.518 18.143 10.456 18.143 12C18.143 13.544 16.605 14.482 13.744 16.226L11.352 17.685C8.245 19.58 6.632 20.563 5.229 19.775C3.825 18.987 3.825 17.098 3.825 13.459Z" fill="currentColor" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"/><path d="M22.175 3.825L22.175 20.175" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function HomeIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M9.964 3.861C10.804 3.021 11.337 2.488 12 2.488C12.663 2.488 13.196 3.021 14.036 3.861L20.054 9.879C20.731 10.556 21.187 11.012 20.983 11.506C20.778 12 20.134 12 19.175 12L19.175 12L19.175 16.36C19.175 18.348 19.175 19.608 18.392 20.392C17.608 21.175 16.348 21.175 14.36 21.175L9.64 21.175C7.652 21.175 6.392 21.175 5.608 20.392C4.825 19.608 4.825 18.348 4.825 16.36L4.825 12L4.825 12C3.866 12 3.222 12 3.017 11.506C2.813 11.012 3.269 10.556 3.946 9.879Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M9.825 21.175V17.675A2.175 2.175 0 0 1 14.175 17.675V21.175" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function SettingsIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M9.123 5.053C9.019 5.096 8.914 4.995 8.953 4.89L9.717 2.849C9.817 2.58 9.953 2.217 10.236 2.021C10.519 1.825 10.906 1.825 11.194 1.825L12.806 1.825C13.094 1.825 13.481 1.825 13.764 2.021C14.047 2.217 14.183 2.58 14.283 2.849L15.047 4.89C15.086 4.995 14.981 5.096 14.877 5.053L14.877 5.053C14.774 5.01 14.771 4.865 14.873 4.818L16.856 3.915C17.117 3.796 17.47 3.635 17.809 3.697C18.147 3.758 18.422 4.032 18.625 4.235L19.765 5.375C19.968 5.578 20.242 5.853 20.303 6.191C20.365 6.53 20.204 6.883 20.085 7.144L19.182 9.127C19.135 9.229 18.99 9.226 18.947 9.123L18.947 9.123C18.904 9.019 19.005 8.914 19.11 8.953L21.151 9.717C21.42 9.817 21.783 9.953 21.979 10.236C22.175 10.519 22.175 10.906 22.175 11.194L22.175 12.806C22.175 13.094 22.175 13.481 21.979 13.764C21.783 14.047 21.42 14.183 21.151 14.283L19.11 15.047C19.005 15.086 18.904 14.981 18.947 14.877L18.947 14.877C18.99 14.774 19.135 14.771 19.182 14.873L20.085 16.856C20.204 17.117 20.365 17.47 20.303 17.809C20.242 18.147 19.968 18.422 19.765 18.625L18.625 19.765C18.422 19.968 18.147 20.242 17.809 20.303C17.47 20.365 17.117 20.204 16.856 20.085L14.873 19.182C14.771 19.135 14.774 18.99 14.877 18.947L14.877 18.947C14.981 18.904 15.086 19.005 15.047 19.11L14.283 21.151C14.183 21.42 14.047 21.783 13.764 21.979C13.481 22.175 13.094 22.175 12.806 22.175L11.194 22.175C10.906 22.175 10.519 22.175 10.236 21.979C9.953 21.783 9.817 21.42 9.717 21.151L8.953 19.11C8.914 19.005 9.019 18.904 9.123 18.947L9.123 18.947C9.226 18.99 9.229 19.135 9.127 19.182L7.144 20.085C6.883 20.204 6.53 20.365 6.191 20.303C5.853 20.242 5.578 19.968 5.375 19.765L4.235 18.625C4.032 18.422 3.758 18.147 3.697 17.809C3.635 17.47 3.796 17.117 3.915 16.856L4.818 14.873C4.865 14.771 5.01 14.774 5.053 14.877L5.053 14.877C5.096 14.981 4.995 15.086 4.89 15.047L2.849 14.283C2.58 14.183 2.217 14.047 2.021 13.764C1.825 13.481 1.825 13.094 1.825 12.806L1.825 11.194C1.825 10.906 1.825 10.519 2.021 10.236C2.217 9.953 2.58 9.817 2.849 9.717L4.89 8.953C4.995 8.914 5.096 9.019 5.053 9.123L5.053 9.123C5.01 9.226 4.865 9.229 4.818 9.127L3.915 7.144C3.796 6.883 3.635 6.53 3.697 6.191C3.758 5.853 4.032 5.578 4.235 5.375L5.375 4.235C5.578 4.032 5.853 3.758 6.191 3.697C6.53 3.635 6.883 3.796 7.144 3.915L9.127 4.818C9.229 4.865 9.226 5.01 9.123 5.053Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M8.775 12A3.2249999999999996 3.2249999999999996 0 1 1 15.225 12A3.2249999999999996 3.2249999999999996 0 1 1 8.775 12Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function PluginsIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M14.598 4.825L16.425 4.825C17.154 4.825 17.854 5.115 18.37 5.63C18.885 6.146 19.175 6.846 19.175 7.575L19.175 9.402A0.6 0.6 0 0 0 19.756 10.001A2.5 2.5 0 0 1 19.756 14.999A0.6 0.6 0 0 0 19.175 15.598L19.175 17.425C19.175 18.154 18.885 18.854 18.37 19.37C17.854 19.885 17.154 20.175 16.425 20.175L14.541 20.175A0.6 0.6 0 0 1 13.953 19.691A2.5 2.5 0 0 0 9.047 19.691A0.6 0.6 0 0 1 8.459 20.175L6.575 20.175C5.846 20.175 5.146 19.885 4.63 19.37C4.115 18.854 3.825 18.154 3.825 17.425L3.825 15.541A0.6 0.6 0 0 1 4.309 14.953A2.5 2.5 0 0 0 4.309 10.047A0.6 0.6 0 0 1 3.825 9.459L3.825 7.575C3.825 6.846 4.115 6.146 4.63 5.63C5.146 5.115 5.846 4.825 6.575 4.825L8.402 4.825A0.6 0.6 0 0 0 9.001 4.244A2.5 2.5 0 0 1 13.999 4.244A0.6 0.6 0 0 0 14.598 4.825Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function CopyIcon(props: IconProps): JSX.Element {
  const uid = createUniqueId();
  return (
    <svg {...frame(props.size)} class={props.class}>
      <defs><mask id={uid + "-copy-m0"} maskUnits="userSpaceOnUse" x="-6" y="-6" width="36" height="36"><rect x="-6" y="-6" width="36" height="36" fill="#fff"/><path d="M8.825 13.64C8.825 11.652 8.825 10.392 9.608 9.608C10.392 8.825 11.652 8.825 13.64 8.825L16.36 8.825C18.348 8.825 19.608 8.825 20.392 9.608C21.175 10.392 21.175 11.652 21.175 13.64L21.175 16.36C21.175 18.348 21.175 19.608 20.392 20.392C19.608 21.175 18.348 21.175 16.36 21.175L13.64 21.175C11.652 21.175 10.392 21.175 9.608 20.392C8.825 19.608 8.825 18.348 8.825 16.36Z" fill="#000" stroke="#000" stroke-width="4.8" stroke-linejoin="round"/></mask></defs><g mask={"url(#" + uid + "-copy-m0)"}><path d="M2.825 7.64C2.825 5.652 2.825 4.392 3.608 3.608C4.392 2.825 5.652 2.825 7.64 2.825L10.36 2.825C12.348 2.825 13.608 2.825 14.392 3.608C15.175 4.392 15.175 5.652 15.175 7.64L15.175 10.36C15.175 12.348 15.175 13.608 14.392 14.392C13.608 15.175 12.348 15.175 10.36 15.175L7.64 15.175C5.652 15.175 4.392 15.175 3.608 14.392C2.825 13.608 2.825 12.348 2.825 10.36Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></g><path d="M8.825 13.64C8.825 11.652 8.825 10.392 9.608 9.608C10.392 8.825 11.652 8.825 13.64 8.825L16.36 8.825C18.348 8.825 19.608 8.825 20.392 9.608C21.175 10.392 21.175 11.652 21.175 13.64L21.175 16.36C21.175 18.348 21.175 19.608 20.392 20.392C19.608 21.175 18.348 21.175 16.36 21.175L13.64 21.175C11.652 21.175 10.392 21.175 9.608 20.392C8.825 19.608 8.825 18.348 8.825 16.36Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function ChevronRightIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M8 20L16 12L8 4" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function PipIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M1.825 9.99C1.825 7.445 1.825 5.831 2.828 4.828C3.831 3.825 5.445 3.825 7.99 3.825L16.01 3.825C18.555 3.825 20.169 3.825 21.172 4.828C22.175 5.831 22.175 7.445 22.175 9.99L22.175 14.01C22.175 16.555 22.175 18.169 21.172 19.172C20.169 20.175 18.555 20.175 16.01 20.175L7.99 20.175C5.445 20.175 3.831 20.175 2.828 19.172C1.825 18.169 1.825 16.555 1.825 14.01Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M11.175 13.29C11.175 12.417 11.175 11.863 11.519 11.519C11.863 11.175 12.417 11.175 13.29 11.175L16.41 11.175C17.283 11.175 17.837 11.175 18.181 11.519C18.525 11.863 18.525 12.417 18.525 13.29L18.525 14.41C18.525 15.283 18.525 15.837 18.181 16.181C17.837 16.525 17.283 16.525 16.41 16.525L13.29 16.525C12.417 16.525 11.863 16.525 11.519 16.181C11.175 15.837 11.175 15.283 11.175 14.41Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function AirplayIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M5 16.175L4.5 16.175C3.791 16.175 3.11 15.893 2.608 15.392C2.107 14.89 1.825 14.209 1.825 13.5L1.825 6.5C1.825 5.791 2.107 5.11 2.608 4.608C3.11 4.107 3.791 3.825 4.5 3.825L19.5 3.825C20.209 3.825 20.89 4.107 21.392 4.608C21.893 5.11 22.175 5.791 22.175 6.5L22.175 13.5C22.175 14.209 21.893 14.89 21.392 15.392C20.89 15.893 20.209 16.175 19.5 16.175L19 16.175" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M10.271 15.808C10.985 14.855 11.4 14.302 12 14.302C12.6 14.302 13.015 14.855 13.729 15.808L14.412 16.72C15.48 18.146 16.007 18.849 15.675 19.512C15.343 20.175 14.465 20.175 12.683 20.175L11.317 20.175C9.535 20.175 8.657 20.175 8.325 19.512C7.993 18.849 8.52 18.146 9.588 16.72Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function LockIcon(props: IconProps & { locked?: boolean }): JSX.Element {
  return props.locked ? (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M3.825 14.99C3.825 12.445 3.825 10.831 4.828 9.828C5.831 8.825 7.445 8.825 9.99 8.825L14.01 8.825C16.555 8.825 18.169 8.825 19.172 9.828C20.175 10.831 20.175 12.445 20.175 14.99L20.175 16.01C20.175 18.555 20.175 20.169 19.172 21.172C18.169 22.175 16.555 22.175 14.01 22.175L9.99 22.175C7.445 22.175 5.831 22.175 4.828 21.172C3.825 20.169 3.825 18.555 3.825 16.01Z" fill="currentColor" fill-opacity="0.2"/><path d="M7.825 8.825V6A4.175 4.175 0 0 1 16.175 6V8.825" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M3.825 14.99C3.825 12.445 3.825 10.831 4.828 9.828C5.831 8.825 7.445 8.825 9.99 8.825L14.01 8.825C16.555 8.825 18.169 8.825 19.172 9.828C20.175 10.831 20.175 12.445 20.175 14.99L20.175 16.01C20.175 18.555 20.175 20.169 19.172 21.172C18.169 22.175 16.555 22.175 14.01 22.175L9.99 22.175C7.445 22.175 5.831 22.175 4.828 21.172C3.825 20.169 3.825 18.555 3.825 16.01Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 13.48L12 17.49" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  ) : (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M7.825 8.825V6A4.175 4.175 0 0 1 16.175 6" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M3.825 14.99C3.825 12.445 3.825 10.831 4.828 9.828C5.831 8.825 7.445 8.825 9.99 8.825L14.01 8.825C16.555 8.825 18.169 8.825 19.172 9.828C20.175 10.831 20.175 12.445 20.175 14.99L20.175 16.01C20.175 18.555 20.175 20.169 19.172 21.172C18.169 22.175 16.555 22.175 14.01 22.175L9.99 22.175C7.445 22.175 5.831 22.175 4.828 21.172C3.825 20.169 3.825 18.555 3.825 16.01Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 13.48L12 17.49" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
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
    <svg {...frame(props.size)} class={props.class}>
      <path d="M7.725 12A4.2749999999999995 4.2749999999999995 0 1 1 16.275 12A4.2749999999999995 4.2749999999999995 0 1 1 7.725 12Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M20.675 12L22.175 12M18.134 18.134L19.195 19.195M12 20.675L12 22.175M5.866 18.134L4.805 19.195M3.325 12L1.825 12M5.866 5.866L4.805 4.805M12 3.325L12 1.825M18.134 5.866L19.195 4.805" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function MoreIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M2.35 12A1.65 1.65 0 1 1 5.65 12A1.65 1.65 0 1 1 2.35 12Z" fill="currentColor"/><path d="M10.35 12A1.65 1.65 0 1 1 13.65 12A1.65 1.65 0 1 1 10.35 12Z" fill="currentColor"/><path d="M18.35 12A1.65 1.65 0 1 1 21.65 12A1.65 1.65 0 1 1 18.35 12Z" fill="currentColor"/>
    </svg>
  );
}

export function SearchIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M2.325 11A8.675 8.675 0 1 1 19.675 11A8.675 8.675 0 1 1 2.325 11Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M17.134 17.134L21.175 21.175" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function LinkIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M10.425 5.825H8A6.175 6.175 0 0 0 8 18.175H10.425" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M13.575 5.825H16A6.175 6.175 0 0 1 16 18.175H13.575" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.5 12L16.5 12" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function ServerIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M2.825 9.44C2.825 6.709 2.825 4.978 3.901 3.901C4.978 2.825 6.709 2.825 9.44 2.825L14.56 2.825C17.291 2.825 19.022 2.825 20.099 3.901C21.175 4.978 21.175 6.709 21.175 9.44L21.175 14.56C21.175 17.291 21.175 19.022 20.099 20.099C19.022 21.175 17.291 21.175 14.56 21.175L9.44 21.175C6.709 21.175 4.978 21.175 3.901 20.099C2.825 19.022 2.825 17.291 2.825 14.56Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M3.65 12L20.35 12" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.076 8A0.9239999999999999 0.9239999999999999 0 1 1 8.924 8A0.9239999999999999 0.9239999999999999 0 1 1 7.076 8Z" fill="currentColor"/><path d="M7.076 16A0.9239999999999999 0.9239999999999999 0 1 1 8.924 16A0.9239999999999999 0.9239999999999999 0 1 1 7.076 16Z" fill="currentColor"/><path d="M12 8L17.525 8M12 16L17.525 16" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function ArrowDownIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M12 3.125L12 19.475M19.5 11.975L12 19.475L4.5 11.975" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function ArrowUpIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M12 20.875L12 4.525M4.5 12.025L12 4.525L19.5 12.025" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function RefreshIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M19.435 9.297A8.425 8.425 0 1 1 16.582 5.849" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M15.313 2.214L16.582 5.849L12.948 7.118" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function AlertCircleIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M1.825 12A10.175 10.175 0 1 1 22.175 12A10.175 10.175 0 1 1 1.825 12Z" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 5.9L12 13.275" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/><path d="M10.555 17.525A1.445 1.445 0 1 1 13.445 17.525A1.445 1.445 0 1 1 10.555 17.525Z" fill="currentColor"/>
    </svg>
  );
}

export function MinusIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M2.825 12L21.175 12" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function PlusIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M12 2.825L12 21.175M2.825 12L21.175 12" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function StarIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M10.224 4.063C10.957 2.578 11.316 1.851 12 1.851C12.684 1.851 13.043 2.578 13.776 4.063L15.101 6.749C15.257 7.064 15.367 7.288 15.547 7.418C15.727 7.549 15.973 7.585 16.321 7.635L19.285 8.066C20.924 8.304 21.726 8.421 21.938 9.071C22.149 9.721 21.568 10.287 20.383 11.443L18.238 13.534C17.986 13.779 17.807 13.953 17.739 14.165C17.67 14.376 17.712 14.621 17.772 14.968L18.278 17.92C18.558 19.552 18.695 20.352 18.142 20.754C17.589 21.155 16.871 20.778 15.405 20.008L12.754 18.614C12.443 18.45 12.222 18.334 12 18.334C11.778 18.334 11.557 18.45 11.246 18.614L8.595 20.008C7.129 20.778 6.411 21.155 5.858 20.754C5.305 20.352 5.442 19.552 5.722 17.92L6.228 14.968C6.288 14.621 6.33 14.376 6.261 14.165C6.193 13.953 6.014 13.779 5.762 13.534L3.617 11.443C2.432 10.287 1.851 9.721 2.062 9.071C2.274 8.421 3.076 8.304 4.715 8.066L7.679 7.635C8.027 7.585 8.273 7.549 8.453 7.418C8.633 7.288 8.743 7.064 8.899 6.749Z" fill="currentColor" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round"/>
    </svg>
  );
}
