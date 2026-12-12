import type { ReactNode } from "react";

function Icon({ size = 16, children }: { size?: number; children: ReactNode }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
         strokeWidth="2" strokeLinecap="square" aria-hidden="true">
      {children}
    </svg>
  );
}

type Props = { size?: number };

export const PlusIcon = (p: Props) => <Icon {...p}><path d="M12 5v14M5 12h14" /></Icon>;
export const CloseIcon = (p: Props) => <Icon {...p}><path d="M6 6l12 12M18 6 6 18" /></Icon>;
export const MenuIcon = (p: Props) => <Icon {...p}><path d="M4 6h16M4 12h16M4 18h16" /></Icon>;
export const ArrowIcon = (p: Props) => <Icon {...p}><path d="M4 12h15M13 6l6 6-6 6" /></Icon>;
export const CopyIcon = (p: Props) => (
  <Icon {...p}><path d="M9 9h11v11H9zM5 15H4V4h11v1" /></Icon>
);
export const FileIcon = (p: Props) => (
  <Icon {...p}><path d="M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6" /></Icon>
);
export const ClipIcon = (p: Props) => (
  <Icon {...p}>
    <path d="m21 11-8.5 8.5a5.500 5.500 0 0 1-7.8-7.8l8.5-8.500a3.700 3.700 0 0 1 5.200 5.200l-8.500 8.500a1.800 1.800 0 0 1-2.600-2.600L15 6.500" />
  </Icon>
);
export const PanelIcon = (p: Props) => <Icon {...p}><path d="M4 4h16v16H4zM9.5 4v16" /></Icon>;
export const SearchIcon = (p: Props) => <Icon {...p}><path d="M10.5 4a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zM15.5 15.500 20 20" /></Icon>;
export const CheckIcon = (p: Props) => <Icon {...p}><path d="m5 12.5 4.500 4.500L19 7.500" /></Icon>;
export const DownIcon = (p: Props) => <Icon {...p}><path d="M12 4v15M6 13l6 6 6-6" /></Icon>;
