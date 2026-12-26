import { createUniqueId, type JSX } from "solid-js";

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
const frame = (size = 18) => ({
  width: size,
  height: size,
  viewBox: "-1.2 -1.2 26.4 26.4",
  fill: "none",
  "aria-hidden": "true" as const,
});

export function PlayIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M4.9 9.222C4.9 5.58 4.9 3.691 6.304 2.903C7.709 2.115 9.321 3.099 12.429 4.997L16.98 7.775C19.836 9.519 21.373 10.457 21.373 12C21.373 13.543 19.836 14.481 16.98 16.225L12.429 19.003C9.321 20.901 7.709 21.885 6.304 21.097C4.9 20.309 4.9 18.42 4.9 14.778Z" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    </svg>
  );
}

export function PauseIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M3.9 5.5C3.9 4.855 3.9 3.984 4.442 3.442C4.984 2.9 5.855 2.9 6.5 2.9L6.5 2.9C7.145 2.9 8.016 2.9 8.558 3.442C9.1 3.984 9.1 4.855 9.1 5.5L9.1 18.5C9.1 19.145 9.1 20.016 8.558 20.558C8.016 21.1 7.145 21.1 6.5 21.1L6.5 21.1C5.855 21.1 4.984 21.1 4.442 20.558C3.9 20.016 3.9 19.145 3.9 18.5Z" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M14.9 5.5C14.9 4.855 14.9 3.984 15.442 3.442C15.984 2.9 16.855 2.9 17.5 2.9L17.5 2.9C18.145 2.9 19.016 2.9 19.558 3.442C20.1 3.984 20.1 4.855 20.1 5.5L20.1 18.5C20.1 19.145 20.1 20.016 19.558 20.558C19.016 21.1 18.145 21.1 17.5 21.1L17.5 21.1C16.855 21.1 15.984 21.1 15.442 20.558C14.9 20.016 14.9 19.145 14.9 18.5Z" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    </svg>
  );
}

export function SkipBackIcon(props: IconProps & { seconds?: number }): JSX.Element {
  return (
    <svg {...frame(props.size ?? 22)} class={props.class}>
      <path d="M4.525 9.58A8.35 8.35 0 1 0 7.461 5.91" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M11.093 7.185L7.461 5.91L8.736 2.277" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
      {props.seconds !== undefined && (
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
      <path d="M19.475 9.58A8.35 8.35 0 1 1 16.539 5.91" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M15.264 2.277L16.539 5.91L12.907 7.185" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
      {props.seconds !== undefined && (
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
      <defs><mask id={uid + "-rewind-m0"} maskUnits="userSpaceOnUse" x="-6" y="-6" width="36" height="36"><rect x="-6" y="-6" width="36" height="36" fill="#fff"/><path d="M13.1 15.402C13.1 17.341 13.1 18.328 12.362 18.724C11.624 19.12 10.802 18.574 9.186 17.501L4.062 14.099C2.757 13.233 2.031 12.751 2.031 12C2.031 11.249 2.757 10.767 4.062 9.901L9.186 6.499C10.802 5.426 11.624 4.88 12.362 5.276C13.1 5.672 13.1 6.659 13.1 8.598Z" fill="#000" stroke="#000" stroke-width="5.1" stroke-linejoin="round"/></mask></defs><g mask={"url(#" + uid + "-rewind-m0)"}><path d="M17.186 6.499C18.802 5.426 19.624 4.88 20.362 5.276C21.1 5.672 21.1 6.659 21.1 8.598L21.1 15.402C21.1 17.341 21.1 18.328 20.362 18.724C19.624 19.12 18.802 18.574 17.186 17.501" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></g><path d="M13.1 15.402C13.1 17.341 13.1 18.328 12.362 18.724C11.624 19.12 10.802 18.574 9.186 17.501L4.062 14.099C2.757 13.233 2.031 12.751 2.031 12C2.031 11.249 2.757 10.767 4.062 9.901L9.186 6.499C10.802 5.426 11.624 4.88 12.362 5.276C13.1 5.672 13.1 6.659 13.1 8.598Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function ForwardIcon(props: IconProps): JSX.Element {
  const uid = createUniqueId();
  return (
    <svg {...frame(props.size)} class={props.class}>
      <defs><mask id={uid + "-fast-forward-m0"} maskUnits="userSpaceOnUse" x="-6" y="-6" width="36" height="36"><rect x="-6" y="-6" width="36" height="36" fill="#fff"/><path d="M10.9 8.598C10.9 6.659 10.9 5.672 11.638 5.276C12.376 4.88 13.198 5.426 14.814 6.499L19.938 9.901C21.243 10.767 21.969 11.249 21.969 12C21.969 12.751 21.243 13.233 19.938 14.099L14.814 17.501C13.198 18.574 12.376 19.12 11.638 18.724C10.9 18.328 10.9 17.341 10.9 15.402Z" fill="#000" stroke="#000" stroke-width="5.1" stroke-linejoin="round"/></mask></defs><g mask={"url(#" + uid + "-fast-forward-m0)"}><path d="M6.814 17.501C5.198 18.574 4.376 19.12 3.638 18.724C2.9 18.328 2.9 17.341 2.9 15.402L2.9 8.598C2.9 6.659 2.9 5.672 3.638 5.276C4.376 4.88 5.198 5.426 6.814 6.499" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></g><path d="M10.9 8.598C10.9 6.659 10.9 5.672 11.638 5.276C12.376 4.88 13.198 5.426 14.814 6.499L19.938 9.901C21.243 10.767 21.969 11.249 21.969 12C21.969 12.751 21.243 13.233 19.938 14.099L14.814 17.501C13.198 18.574 12.376 19.12 11.638 18.724C10.9 18.328 10.9 17.341 10.9 15.402Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function VolumeIcon(props: IconProps & { level: number; muted: boolean }): JSX.Element {
  return props.muted || props.level <= 0 ? (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M1.9 9.808C1.9 9.508 1.9 8.613 2.456 8.056C3.013 7.5 3.908 7.5 4.208 7.5L4.208 7.5C4.246 7.5 4.375 7.5 4.483 7.457C4.59 7.414 4.684 7.324 4.711 7.298L5.143 6.885C6.776 5.323 7.522 4.61 8.311 4.947C9.1 5.284 9.1 6.316 9.1 8.576L9.1 15.424C9.1 17.684 9.1 18.716 8.311 19.053C7.522 19.39 6.776 18.677 5.143 17.115L4.711 16.702C4.684 16.676 4.59 16.586 4.483 16.543C4.375 16.5 4.246 16.5 4.208 16.5L4.208 16.5C3.908 16.5 3.013 16.5 2.456 15.944C1.9 15.387 1.9 14.492 1.9 14.192Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M16 9L22 15M22 9L16 15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  ) : props.level < 50 ? (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M1.9 9.808C1.9 9.508 1.9 8.613 2.456 8.056C3.013 7.5 3.908 7.5 4.208 7.5L4.208 7.5C4.246 7.5 4.375 7.5 4.483 7.457C4.59 7.414 4.684 7.324 4.711 7.298L5.143 6.885C6.776 5.323 7.522 4.61 8.311 4.947C9.1 5.284 9.1 6.316 9.1 8.576L9.1 15.424C9.1 17.684 9.1 18.716 8.311 19.053C7.522 19.39 6.776 18.677 5.143 17.115L4.711 16.702C4.684 16.676 4.59 16.586 4.483 16.543C4.375 16.5 4.246 16.5 4.208 16.5L4.208 16.5C3.908 16.5 3.013 16.5 2.456 15.944C1.9 15.387 1.9 14.492 1.9 14.192Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M12.621 9.879A3 3 0 0 1 12.621 14.121" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  ) : (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M1.9 9.808C1.9 9.508 1.9 8.613 2.456 8.056C3.013 7.5 3.908 7.5 4.208 7.5L4.208 7.5C4.246 7.5 4.375 7.5 4.483 7.457C4.59 7.414 4.684 7.324 4.711 7.298L5.143 6.885C6.776 5.323 7.522 4.61 8.311 4.947C9.1 5.284 9.1 6.316 9.1 8.576L9.1 15.424C9.1 17.684 9.1 18.716 8.311 19.053C7.522 19.39 6.776 18.677 5.143 17.115L4.711 16.702C4.684 16.676 4.59 16.586 4.483 16.543C4.375 16.5 4.246 16.5 4.208 16.5L4.208 16.5C3.908 16.5 3.013 16.5 2.456 15.944C1.9 15.387 1.9 14.492 1.9 14.192Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M12.621 9.879A3 3 0 0 1 12.621 14.121" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M15.662 6.838A7.3 7.3 0 0 1 15.662 17.162" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M18.702 3.798A11.6 11.6 0 0 1 18.702 20.202" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function SubtitlesIcon(props: IconProps & { active?: boolean }): JSX.Element {
  return props.active ? (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M1.9 9.93C1.9 7.441 1.9 5.862 2.881 4.881C3.862 3.9 5.441 3.9 7.93 3.9L16.07 3.9C18.559 3.9 20.138 3.9 21.119 4.881C22.1 5.862 22.1 7.441 22.1 9.93L22.1 14.07C22.1 16.559 22.1 18.138 21.119 19.119C20.138 20.1 18.559 20.1 16.07 20.1L7.93 20.1C5.441 20.1 3.862 20.1 2.881 19.119C1.9 18.138 1.9 16.559 1.9 14.07Z" fill="currentColor" fill-opacity="0.2"/><path d="M1.9 9.93C1.9 7.441 1.9 5.862 2.881 4.881C3.862 3.9 5.441 3.9 7.93 3.9L16.07 3.9C18.559 3.9 20.138 3.9 21.119 4.881C22.1 5.862 22.1 7.441 22.1 9.93L22.1 14.07C22.1 16.559 22.1 18.138 21.119 19.119C20.138 20.1 18.559 20.1 16.07 20.1L7.93 20.1C5.441 20.1 3.862 20.1 2.881 19.119C1.9 18.138 1.9 16.559 1.9 14.07Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M5.7 12L10.1 12M14.9 12L18.3 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M5.7 16L15.1 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  ) : (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M1.9 9.93C1.9 7.441 1.9 5.862 2.881 4.881C3.862 3.9 5.441 3.9 7.93 3.9L16.07 3.9C18.559 3.9 20.138 3.9 21.119 4.881C22.1 5.862 22.1 7.441 22.1 9.93L22.1 14.07C22.1 16.559 22.1 18.138 21.119 19.119C20.138 20.1 18.559 20.1 16.07 20.1L7.93 20.1C5.441 20.1 3.862 20.1 2.881 19.119C1.9 18.138 1.9 16.559 1.9 14.07Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M5.7 12L10.1 12M14.9 12L18.3 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M5.7 16L15.1 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function FullscreenIcon(props: IconProps & { active: boolean }): JSX.Element {
  return props.active ? (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M3 10L10 10L10 3M10 10L2.9 2.9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M21 14L14 14L14 21M14 14L21.1 21.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  ) : (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M9.9 2.9L2.9 2.9L2.9 9.9M2.9 2.9L10.25 10.25" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M14.1 21.1L21.1 21.1L21.1 14.1M21.1 21.1L13.75 13.75" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function PinIcon(props: IconProps & { active?: boolean }): JSX.Element {
  return props.active ? (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M12 17.1L12 22.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.9 4.15C6.9 3.221 6.9 2.632 7.266 2.266C7.632 1.9 8.221 1.9 9.15 1.9L14.85 1.9C15.779 1.9 16.368 1.9 16.734 2.266C17.1 2.632 17.1 3.221 17.1 4.15L17.1 5.65C17.1 6.207 17.1 6.561 16.88 6.78C16.661 7 16.307 7 15.75 7L15 7L15 11L19.491 14.522C19.614 14.619 19.858 14.81 19.979 15.059C20.1 15.307 20.1 15.617 20.1 15.774L20.1 15.774C20.1 16.043 20.1 16.514 19.807 16.807C19.514 17.1 19.043 17.1 18.774 17.1L5.226 17.1C4.957 17.1 4.486 17.1 4.193 16.807C3.9 16.514 3.9 16.043 3.9 15.774L3.9 15.774C3.9 15.617 3.9 15.307 4.021 15.059C4.142 14.81 4.386 14.619 4.509 14.522L9 11L9 7L8.25 7C7.693 7 7.339 7 7.12 6.78C6.9 6.561 6.9 6.207 6.9 5.65Z" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    </svg>
  ) : (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M12 17.1L12 22.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.9 4.15C6.9 3.221 6.9 2.632 7.266 2.266C7.632 1.9 8.221 1.9 9.15 1.9L14.85 1.9C15.779 1.9 16.368 1.9 16.734 2.266C17.1 2.632 17.1 3.221 17.1 4.15L17.1 5.65C17.1 6.207 17.1 6.561 16.88 6.78C16.661 7 16.307 7 15.75 7L15 7L15 11L19.491 14.522C19.614 14.619 19.858 14.81 19.979 15.059C20.1 15.307 20.1 15.617 20.1 15.774L20.1 15.774C20.1 16.043 20.1 16.514 19.807 16.807C19.514 17.1 19.043 17.1 18.774 17.1L5.226 17.1C4.957 17.1 4.486 17.1 4.193 16.807C3.9 16.514 3.9 16.043 3.9 15.774L3.9 15.774C3.9 15.617 3.9 15.307 4.021 15.059C4.142 14.81 4.386 14.619 4.509 14.522L9 11L9 7L8.25 7C7.693 7 7.339 7 7.12 6.78C6.9 6.561 6.9 6.207 6.9 5.65Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function MiniPlayerIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M1.9 9.93C1.9 7.441 1.9 5.862 2.881 4.881C3.862 3.9 5.441 3.9 7.93 3.9L16.07 3.9C18.559 3.9 20.138 3.9 21.119 4.881C22.1 5.862 22.1 7.441 22.1 9.93L22.1 14.07C22.1 16.559 22.1 18.138 21.119 19.119C20.138 20.1 18.559 20.1 16.07 20.1L7.93 20.1C5.441 20.1 3.862 20.1 2.881 19.119C1.9 18.138 1.9 16.559 1.9 14.07Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M11.1 13.08C11.1 12.263 11.1 11.744 11.422 11.422C11.744 11.1 12.263 11.1 13.08 11.1L16.32 11.1C17.137 11.1 17.656 11.1 17.978 11.422C18.3 11.744 18.3 12.263 18.3 13.08L18.3 14.32C18.3 15.137 18.3 15.656 17.978 15.978C17.656 16.3 17.137 16.3 16.32 16.3L13.08 16.3C12.263 16.3 11.744 16.3 11.422 15.978C11.1 15.656 11.1 15.137 11.1 14.32Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function BackIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M16 4L8 12L16 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function FolderOpenIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M1.9 6.05C1.9 4.75 1.9 3.925 2.413 3.413C2.925 2.9 3.75 2.9 5.05 2.9L7.602 2.9C8.138 2.9 8.521 2.9 8.829 3.048C9.137 3.196 9.376 3.495 9.711 3.913L10.76 5.224C10.983 5.503 11.142 5.703 11.347 5.801C11.553 5.9 11.808 5.9 12.165 5.9L14.96 5.9C16.669 5.9 17.753 5.9 18.426 6.574C19.1 7.247 19.1 8.331 19.1 10.04L19.1 10.9L19.935 10.9C20.829 10.9 21.348 10.9 21.618 11.261C21.888 11.622 21.741 12.12 21.489 12.977L19.879 18.451C19.557 19.545 19.34 20.283 18.794 20.691C18.248 21.1 17.479 21.1 16.339 21.1L7.93 21.1C5.441 21.1 3.862 21.1 2.881 20.119C1.9 19.138 1.9 17.559 1.9 15.07Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M19.1 10.9H4.9L2.378 19.475" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function CloseIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M3.9 3.9L20.1 20.1M20.1 3.9L3.9 20.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function MinimizeIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M2.9 12L21.1 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function MaximizeIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M2.9 10.28C2.9 7.234 2.9 5.302 4.101 4.101C5.302 2.9 7.234 2.9 10.28 2.9L13.72 2.9C16.766 2.9 18.698 2.9 19.899 4.101C21.1 5.302 21.1 7.234 21.1 10.28L21.1 13.72C21.1 16.766 21.1 18.698 19.899 19.899C18.698 21.1 16.766 21.1 13.72 21.1L10.28 21.1C7.234 21.1 5.302 21.1 4.101 19.899C2.9 18.698 2.9 16.766 2.9 13.72Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function RestoreIcon(props: IconProps): JSX.Element {
  const uid = createUniqueId();
  return (
    <svg {...frame(props.size)} class={props.class}>
      <defs><mask id={uid + "-copy-m0"} maskUnits="userSpaceOnUse" x="-6" y="-6" width="36" height="36"><rect x="-6" y="-6" width="36" height="36" fill="#fff"/><path d="M8.9 13.58C8.9 11.648 8.9 10.423 9.662 9.662C10.423 8.9 11.648 8.9 13.58 8.9L16.42 8.9C18.352 8.9 19.577 8.9 20.338 9.662C21.1 10.423 21.1 11.648 21.1 13.58L21.1 16.42C21.1 18.352 21.1 19.577 20.338 20.338C19.577 21.1 18.352 21.1 16.42 21.1L13.58 21.1C11.648 21.1 10.423 21.1 9.662 20.338C8.9 19.577 8.9 18.352 8.9 16.42Z" fill="#000" stroke="#000" stroke-width="5.1" stroke-linejoin="round"/></mask></defs><g mask={"url(#" + uid + "-copy-m0)"}><path d="M2.9 7.58C2.9 5.648 2.9 4.423 3.662 3.662C4.423 2.9 5.648 2.9 7.58 2.9L10.42 2.9C12.352 2.9 13.577 2.9 14.338 3.662C15.1 4.423 15.1 5.648 15.1 7.58L15.1 10.42C15.1 12.352 15.1 13.577 14.338 14.338C13.577 15.1 12.352 15.1 10.42 15.1L7.58 15.1C5.648 15.1 4.423 15.1 3.662 14.338C2.9 13.577 2.9 12.352 2.9 10.42Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></g><path d="M8.9 13.58C8.9 11.648 8.9 10.423 9.662 9.662C10.423 8.9 11.648 8.9 13.58 8.9L16.42 8.9C18.352 8.9 19.577 8.9 20.338 9.662C21.1 10.423 21.1 11.648 21.1 13.58L21.1 16.42C21.1 18.352 21.1 19.577 20.338 20.338C19.577 21.1 18.352 21.1 16.42 21.1L13.58 21.1C11.648 21.1 10.423 21.1 9.662 20.338C8.9 19.577 8.9 18.352 8.9 16.42Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function ExpandIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M10.5 10.5L3 3M3 9.364L3 3L9.364 3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M13.5 13.5L21 21M21 14.636L21 21L14.636 21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function CheckIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M2.891 11.785L9.286 18.181L21.091 5.219" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function UpscaleIcon(props: IconProps & { active?: boolean }): JSX.Element {
  return props.active ? (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M2.9 13.58C2.9 11.648 2.9 10.423 3.662 9.662C4.423 8.9 5.648 8.9 7.58 8.9L10.42 8.9C12.352 8.9 13.577 8.9 14.338 9.662C15.1 10.423 15.1 11.648 15.1 13.58L15.1 16.42C15.1 18.352 15.1 19.577 14.338 20.338C13.577 21.1 12.352 21.1 10.42 21.1L7.58 21.1C5.648 21.1 4.423 21.1 3.662 20.338C2.9 19.577 2.9 18.352 2.9 16.42Z" fill="currentColor" fill-opacity="0.2"/><path d="M2.9 13.58C2.9 11.648 2.9 10.423 3.662 9.662C4.423 8.9 5.648 8.9 7.58 8.9L10.42 8.9C12.352 8.9 13.577 8.9 14.338 9.662C15.1 10.423 15.1 11.648 15.1 13.58L15.1 16.42C15.1 18.352 15.1 19.577 14.338 20.338C13.577 21.1 12.352 21.1 10.42 21.1L7.58 21.1C5.648 21.1 4.423 21.1 3.662 20.338C2.9 19.577 2.9 18.352 2.9 16.42Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.451 21.1A9 9 0 0 1 15.1 17.067" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M17.5 6.5L21.1 2.9M15.5 2.9L21.1 2.9L21.1 8.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  ) : (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M2.9 13.58C2.9 11.648 2.9 10.423 3.662 9.662C4.423 8.9 5.648 8.9 7.58 8.9L10.42 8.9C12.352 8.9 13.577 8.9 14.338 9.662C15.1 10.423 15.1 11.648 15.1 13.58L15.1 16.42C15.1 18.352 15.1 19.577 14.338 20.338C13.577 21.1 12.352 21.1 10.42 21.1L7.58 21.1C5.648 21.1 4.423 21.1 3.662 20.338C2.9 19.577 2.9 18.352 2.9 16.42Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.451 21.1A9 9 0 0 1 15.1 17.067" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M17.5 6.5L21.1 2.9M15.5 2.9L21.1 2.9L21.1 8.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function PrevTrackIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M20.1 13.376C20.1 17.019 20.1 18.908 18.695 19.696C17.291 20.484 15.678 19.499 12.57 17.601L10.316 16.224C7.461 14.481 5.926 13.543 5.926 12C5.926 10.457 7.461 9.519 10.316 7.776L12.57 6.399C15.678 4.501 17.291 3.516 18.695 4.304C20.1 5.092 20.1 6.981 20.1 10.624Z" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M1.9 3.9L1.9 20.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function NextTrackIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M3.9 10.624C3.9 6.981 3.9 5.092 5.305 4.304C6.709 3.516 8.322 4.501 11.43 6.399L13.684 7.776C16.539 9.519 18.074 10.457 18.074 12C18.074 13.543 16.539 14.481 13.684 16.224L11.43 17.601C8.322 19.499 6.709 20.484 5.305 19.696C3.9 18.908 3.9 17.019 3.9 13.376Z" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M22.1 3.9L22.1 20.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function HomeIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M9.964 3.936C10.804 3.096 11.337 2.563 12 2.563C12.663 2.563 13.196 3.096 14.036 3.936L19.979 9.879C20.656 10.556 21.112 11.012 20.908 11.506C20.703 12 20.059 12 19.1 12L19.1 12L19.1 16.42C19.1 18.352 19.1 19.577 18.338 20.338C17.577 21.1 16.352 21.1 14.42 21.1L9.58 21.1C7.648 21.1 6.423 21.1 5.662 20.338C4.9 19.577 4.9 18.352 4.9 16.42L4.9 12L4.9 12C3.941 12 3.297 12 3.092 11.506C2.888 11.012 3.344 10.556 4.021 9.879Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M9.9 21.1V17.6A2.1 2.1 0 0 1 14.1 17.6V21.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function SettingsIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M9.152 5.124C9.038 5.171 8.922 5.059 8.965 4.944L9.717 2.929C9.818 2.657 9.954 2.293 10.236 2.096C10.519 1.9 10.907 1.9 11.198 1.9L12.802 1.9C13.093 1.9 13.481 1.9 13.764 2.096C14.046 2.293 14.182 2.657 14.283 2.929L15.035 4.944C15.078 5.059 14.962 5.171 14.848 5.124L14.848 5.124C14.734 5.076 14.731 4.916 14.844 4.865L16.8 3.971C17.064 3.85 17.417 3.689 17.756 3.75C18.095 3.811 18.369 4.086 18.574 4.291L19.709 5.426C19.914 5.631 20.189 5.905 20.25 6.244C20.311 6.583 20.15 6.936 20.029 7.2L19.135 9.156C19.084 9.269 18.924 9.266 18.876 9.152L18.876 9.152C18.829 9.038 18.941 8.922 19.056 8.965L21.071 9.717C21.343 9.818 21.707 9.954 21.904 10.236C22.1 10.519 22.1 10.907 22.1 11.198L22.1 12.802C22.1 13.093 22.1 13.481 21.904 13.764C21.707 14.046 21.343 14.182 21.071 14.283L19.056 15.035C18.941 15.078 18.829 14.962 18.876 14.848L18.876 14.848C18.924 14.734 19.084 14.731 19.135 14.844L20.029 16.8C20.15 17.064 20.311 17.417 20.25 17.756C20.189 18.095 19.914 18.369 19.709 18.574L18.574 19.709C18.369 19.914 18.095 20.189 17.756 20.25C17.417 20.311 17.064 20.15 16.8 20.029L14.844 19.135C14.731 19.084 14.734 18.924 14.848 18.876L14.848 18.876C14.962 18.829 15.078 18.941 15.035 19.056L14.283 21.071C14.182 21.343 14.046 21.707 13.764 21.904C13.481 22.1 13.093 22.1 12.802 22.1L11.198 22.1C10.907 22.1 10.519 22.1 10.236 21.904C9.954 21.707 9.818 21.343 9.717 21.071L8.965 19.056C8.922 18.941 9.038 18.829 9.152 18.876L9.152 18.876C9.266 18.924 9.269 19.084 9.156 19.135L7.2 20.029C6.936 20.15 6.583 20.311 6.244 20.25C5.905 20.189 5.631 19.914 5.426 19.709L4.291 18.574C4.086 18.369 3.811 18.095 3.75 17.756C3.689 17.417 3.85 17.064 3.971 16.8L4.865 14.844C4.916 14.731 5.076 14.734 5.124 14.848L5.124 14.848C5.171 14.962 5.059 15.078 4.944 15.035L2.929 14.283C2.657 14.182 2.293 14.046 2.096 13.764C1.9 13.481 1.9 13.093 1.9 12.802L1.9 11.198C1.9 10.907 1.9 10.519 2.096 10.236C2.293 9.954 2.657 9.818 2.929 9.717L4.944 8.965C5.059 8.922 5.171 9.038 5.124 9.152L5.124 9.152C5.076 9.266 4.916 9.269 4.865 9.156L3.971 7.2C3.85 6.936 3.689 6.583 3.75 6.244C3.811 5.905 4.086 5.631 4.291 5.426L5.426 4.291C5.631 4.086 5.905 3.811 6.244 3.75C6.583 3.689 6.936 3.85 7.2 3.971L9.156 4.865C9.269 4.916 9.266 5.076 9.152 5.124Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M8.925 12A3.075 3.075 0 1 1 15.075 12A3.075 3.075 0 1 1 8.925 12Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function PluginsIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M14.598 4.9L16.35 4.9C17.079 4.9 17.779 5.19 18.295 5.705C18.81 6.221 19.1 6.921 19.1 7.65L19.1 9.402A0.6 0.6 0 0 0 19.681 10.001A2.5 2.5 0 0 1 19.681 14.999A0.6 0.6 0 0 0 19.1 15.598L19.1 17.35C19.1 18.079 18.81 18.779 18.295 19.295C17.779 19.81 17.079 20.1 16.35 20.1L14.541 20.1A0.6 0.6 0 0 1 13.953 19.616A2.5 2.5 0 0 0 9.047 19.616A0.6 0.6 0 0 1 8.459 20.1L6.65 20.1C5.921 20.1 5.221 19.81 4.705 19.295C4.19 18.779 3.9 18.079 3.9 17.35L3.9 15.541A0.6 0.6 0 0 1 4.384 14.953A2.5 2.5 0 0 0 4.384 10.047A0.6 0.6 0 0 1 3.9 9.459L3.9 7.65C3.9 6.921 4.19 6.221 4.705 5.705C5.221 5.19 5.921 4.9 6.65 4.9L8.402 4.9A0.6 0.6 0 0 0 9.001 4.319A2.5 2.5 0 0 1 13.999 4.319A0.6 0.6 0 0 0 14.598 4.9Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function CopyIcon(props: IconProps): JSX.Element {
  const uid = createUniqueId();
  return (
    <svg {...frame(props.size)} class={props.class}>
      <defs><mask id={uid + "-copy-m0"} maskUnits="userSpaceOnUse" x="-6" y="-6" width="36" height="36"><rect x="-6" y="-6" width="36" height="36" fill="#fff"/><path d="M8.9 13.58C8.9 11.648 8.9 10.423 9.662 9.662C10.423 8.9 11.648 8.9 13.58 8.9L16.42 8.9C18.352 8.9 19.577 8.9 20.338 9.662C21.1 10.423 21.1 11.648 21.1 13.58L21.1 16.42C21.1 18.352 21.1 19.577 20.338 20.338C19.577 21.1 18.352 21.1 16.42 21.1L13.58 21.1C11.648 21.1 10.423 21.1 9.662 20.338C8.9 19.577 8.9 18.352 8.9 16.42Z" fill="#000" stroke="#000" stroke-width="5.1" stroke-linejoin="round"/></mask></defs><g mask={"url(#" + uid + "-copy-m0)"}><path d="M2.9 7.58C2.9 5.648 2.9 4.423 3.662 3.662C4.423 2.9 5.648 2.9 7.58 2.9L10.42 2.9C12.352 2.9 13.577 2.9 14.338 3.662C15.1 4.423 15.1 5.648 15.1 7.58L15.1 10.42C15.1 12.352 15.1 13.577 14.338 14.338C13.577 15.1 12.352 15.1 10.42 15.1L7.58 15.1C5.648 15.1 4.423 15.1 3.662 14.338C2.9 13.577 2.9 12.352 2.9 10.42Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></g><path d="M8.9 13.58C8.9 11.648 8.9 10.423 9.662 9.662C10.423 8.9 11.648 8.9 13.58 8.9L16.42 8.9C18.352 8.9 19.577 8.9 20.338 9.662C21.1 10.423 21.1 11.648 21.1 13.58L21.1 16.42C21.1 18.352 21.1 19.577 20.338 20.338C19.577 21.1 18.352 21.1 16.42 21.1L13.58 21.1C11.648 21.1 10.423 21.1 9.662 20.338C8.9 19.577 8.9 18.352 8.9 16.42Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function ChevronRightIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M8 20L16 12L8 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function PipIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M1.9 9.93C1.9 7.441 1.9 5.862 2.881 4.881C3.862 3.9 5.441 3.9 7.93 3.9L16.07 3.9C18.559 3.9 20.138 3.9 21.119 4.881C22.1 5.862 22.1 7.441 22.1 9.93L22.1 14.07C22.1 16.559 22.1 18.138 21.119 19.119C20.138 20.1 18.559 20.1 16.07 20.1L7.93 20.1C5.441 20.1 3.862 20.1 2.881 19.119C1.9 18.138 1.9 16.559 1.9 14.07Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M11.1 13.08C11.1 12.263 11.1 11.744 11.422 11.422C11.744 11.1 12.263 11.1 13.08 11.1L16.32 11.1C17.137 11.1 17.656 11.1 17.978 11.422C18.3 11.744 18.3 12.263 18.3 13.08L18.3 14.32C18.3 15.137 18.3 15.656 17.978 15.978C17.656 16.3 17.137 16.3 16.32 16.3L13.08 16.3C12.263 16.3 11.744 16.3 11.422 15.978C11.1 15.656 11.1 15.137 11.1 14.32Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function AirplayIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M5 16.1L4.5 16.1C3.81 16.1 3.149 15.826 2.662 15.338C2.174 14.851 1.9 14.19 1.9 13.5L1.9 6.5C1.9 5.81 2.174 5.149 2.662 4.662C3.149 4.174 3.81 3.9 4.5 3.9L19.5 3.9C20.19 3.9 20.851 4.174 21.338 4.662C21.826 5.149 22.1 5.81 22.1 6.5L22.1 13.5C22.1 14.19 21.826 14.851 21.338 15.338C20.851 15.826 20.19 16.1 19.5 16.1L19 16.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M10.278 15.773C10.989 14.835 11.404 14.287 12 14.287C12.596 14.287 13.011 14.835 13.722 15.773L14.376 16.636C15.459 18.066 15.991 18.768 15.66 19.434C15.329 20.1 14.448 20.1 12.654 20.1L11.346 20.1C9.552 20.1 8.671 20.1 8.34 19.434C8.009 18.768 8.541 18.066 9.624 16.636Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function LockIcon(props: IconProps & { locked?: boolean }): JSX.Element {
  return props.locked ? (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M3.9 14.93C3.9 12.441 3.9 10.862 4.881 9.881C5.862 8.9 7.441 8.9 9.93 8.9L14.07 8.9C16.559 8.9 18.138 8.9 19.119 9.881C20.1 10.862 20.1 12.441 20.1 14.93L20.1 16.07C20.1 18.559 20.1 20.138 19.119 21.119C18.138 22.1 16.559 22.1 14.07 22.1L9.93 22.1C7.441 22.1 5.862 22.1 4.881 21.119C3.9 20.138 3.9 18.559 3.9 16.07Z" fill="currentColor" fill-opacity="0.2"/><path d="M7.9 8.9V6A4.1 4.1 0 0 1 16.1 6V8.9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M3.9 14.93C3.9 12.441 3.9 10.862 4.881 9.881C5.862 8.9 7.441 8.9 9.93 8.9L14.07 8.9C16.559 8.9 18.138 8.9 19.119 9.881C20.1 10.862 20.1 12.441 20.1 14.93L20.1 16.07C20.1 18.559 20.1 20.138 19.119 21.119C18.138 22.1 16.559 22.1 14.07 22.1L9.93 22.1C7.441 22.1 5.862 22.1 4.881 21.119C3.9 20.138 3.9 18.559 3.9 16.07Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 13.66L12 17.355" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  ) : (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M7.9 8.9V6A4.1 4.1 0 0 1 16.1 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M3.9 14.93C3.9 12.441 3.9 10.862 4.881 9.881C5.862 8.9 7.441 8.9 9.93 8.9L14.07 8.9C16.559 8.9 18.138 8.9 19.119 9.881C20.1 10.862 20.1 12.441 20.1 14.93L20.1 16.07C20.1 18.559 20.1 20.138 19.119 21.119C18.138 22.1 16.559 22.1 14.07 22.1L9.93 22.1C7.441 22.1 5.862 22.1 4.881 21.119C3.9 20.138 3.9 18.559 3.9 16.07Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 13.66L12 17.355" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function RotateIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M21.947 11.772A10.1 5.6 0 1 0 17.05 15.65M12.21 13.157L17.05 15.65L14.557 20.49" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function AspectIcon(props: IconProps & { fill?: boolean }): JSX.Element {
  return props.fill ? (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M10.5 10.5L3 3M3 9.364L3 3L9.364 3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M13.5 13.5L21 21M21 14.636L21 21L14.636 21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  ) : (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M3 3L10 10M10 3.636L10 10L3.636 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M21 21L14 14M14 20.364L14 14L20.364 14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function BrightnessIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M7.8 12A4.199999999999999 4.199999999999999 0 1 1 16.2 12A4.199999999999999 4.199999999999999 0 1 1 7.8 12Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M20.75 12L22.1 12M18.187 18.187L19.142 19.142M12 20.75L12 22.1M5.813 18.187L4.858 19.142M3.25 12L1.9 12M5.813 5.813L4.858 4.858M12 3.25L12 1.9M18.187 5.813L19.142 4.858" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function MoreIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M2.2 12A1.8 1.8 0 1 1 5.8 12A1.8 1.8 0 1 1 2.2 12Z" fill="currentColor"/><path d="M10.2 12A1.8 1.8 0 1 1 13.8 12A1.8 1.8 0 1 1 10.2 12Z" fill="currentColor"/><path d="M18.2 12A1.8 1.8 0 1 1 21.8 12A1.8 1.8 0 1 1 18.2 12Z" fill="currentColor"/>
    </svg>
  );
}

export function SearchIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M2.4 11A8.6 8.6 0 1 1 19.6 11A8.6 8.6 0 1 1 2.4 11Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M17.081 17.081L21.1 21.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function LinkIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M10.35 5.9H8A6.1 6.1 0 0 0 8 18.1H10.35" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M13.65 5.9H16A6.1 6.1 0 0 1 16 18.1H13.65" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.5 12L16.5 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function ServerIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M2.9 9.38C2.9 6.705 2.9 5.009 3.954 3.954C5.009 2.9 6.705 2.9 9.38 2.9L14.62 2.9C17.295 2.9 18.991 2.9 20.046 3.954C21.1 5.009 21.1 6.705 21.1 9.38L21.1 14.62C21.1 17.295 21.1 18.991 20.046 20.046C18.991 21.1 17.295 21.1 14.62 21.1L9.38 21.1C6.705 21.1 5.009 21.1 3.954 20.046C2.9 18.991 2.9 17.295 2.9 14.62Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M3.8 12L20.2 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.992 8A1.008 1.008 0 1 1 9.008 8A1.008 1.008 0 1 1 6.992 8Z" fill="currentColor"/><path d="M6.992 16A1.008 1.008 0 1 1 9.008 16A1.008 1.008 0 1 1 6.992 16Z" fill="currentColor"/><path d="M12 8L17.3 8M12 16L17.3 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function ArrowDownIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M12 3.2L12 19.4M19.5 11.9L12 19.4L4.5 11.9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function ArrowUpIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M12 20.8L12 4.6M4.5 12.1L12 4.6L19.5 12.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function RefreshIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M19.475 9.58A8.35 8.35 0 1 1 16.539 5.91" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M15.264 2.277L16.539 5.91L12.907 7.185" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function AlertCircleIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M1.9 12A10.1 10.1 0 1 1 22.1 12A10.1 10.1 0 1 1 1.9 12Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 6.05L12 13.05" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M10.482 17.3A1.518 1.518 0 1 1 13.518 17.3A1.518 1.518 0 1 1 10.482 17.3Z" fill="currentColor"/>
    </svg>
  );
}

export function MinusIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M2.9 12L21.1 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function PlusIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M12 2.9L12 21.1M2.9 12L21.1 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>
  );
}

export function StarIcon(props: IconProps): JSX.Element {
  return (
    <svg {...frame(props.size)} class={props.class}>
      <path d="M10.224 4.138C10.957 2.653 11.316 1.926 12 1.926C12.684 1.926 13.043 2.653 13.776 4.138L15.079 6.779C15.235 7.095 15.345 7.318 15.525 7.449C15.704 7.579 15.951 7.615 16.299 7.666L19.214 8.089C20.853 8.327 21.655 8.444 21.866 9.094C22.078 9.745 21.497 10.31 20.311 11.466L18.202 13.522C17.95 13.768 17.772 13.942 17.703 14.153C17.634 14.364 17.677 14.61 17.736 14.956L18.234 17.86C18.514 19.492 18.651 20.291 18.098 20.693C17.545 21.095 16.827 20.717 15.361 19.947L12.754 18.576C12.443 18.413 12.222 18.297 12 18.297C11.778 18.297 11.557 18.413 11.246 18.576L8.639 19.947C7.173 20.717 6.455 21.095 5.902 20.693C5.349 20.291 5.486 19.492 5.766 17.86L6.264 14.956C6.323 14.61 6.366 14.364 6.297 14.153C6.228 13.942 6.05 13.768 5.798 13.522L3.689 11.466C2.503 10.31 1.922 9.745 2.134 9.094C2.345 8.444 3.147 8.327 4.786 8.089L7.701 7.666C8.049 7.615 8.296 7.579 8.475 7.449C8.655 7.318 8.765 7.095 8.921 6.779Z" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
    </svg>
  );
}
