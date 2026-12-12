import { MenuIcon, PanelIcon } from "./icons";

/** Header button(s) that bring the sidebar back: a menu on small screens, and
 *  an expand button on large screens when the sidebar is collapsed. */
export default function NavToggle({
  onMenu,
  onExpand,
}: {
  onMenu: () => void;
  onExpand: () => void;
}) {
  return (
    <>
      <button className="icon-btn menu" onClick={onMenu} aria-label="Open conversations">
        <MenuIcon size={18} />
      </button>
      <button className="icon-btn expand" onClick={onExpand} aria-label="Show sidebar" title="Show sidebar">
        <PanelIcon />
      </button>
    </>
  );
}
