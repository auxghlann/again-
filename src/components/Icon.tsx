import { ICONS } from './icons';

export interface IconProps {
  name: string;
  size?: number;
  class?: string;
}

export function Icon(props: IconProps) {
  return (
    <svg
      width={props.size ?? 16}
      height={props.size ?? 16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      class={props.class}
      innerHTML={ICONS[props.name] || ''}
    />
  );
}
