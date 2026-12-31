import mark from "../../../../docs/brand/buttery/mark.svg";
import toastedMark from "../../../../docs/brand/buttery/mark-toasted.svg";
import menu from "../../../../docs/brand/buttery/menu.svg";
import toastedMenu from "../../../../docs/brand/buttery/menu-toasted.svg";

/** Decorative inside the named home link and alongside the landing page copy.
 * Match the app's theme override, including before hydration. */
export function ButteryLogo({ variant }: { variant: "mark" | "menu" }) {
  if (variant === "mark") {
    return (
      <span className="w-52 shrink-0 self-center sm:w-64">
        <img src={mark} width={320} height={210} alt="" className="dark:hidden" />
        <img src={toastedMark} width={320} height={210} alt="" className="hidden dark:block" />
      </span>
    );
  }
  // Leave room for the sidebar trigger, timers and account menu on small phones.
  return (
    <>
      <span className="block w-11 min-[390px]:hidden">
        <img src={mark} width={320} height={210} alt="" className="dark:hidden" />
        <img src={toastedMark} width={320} height={210} alt="" className="hidden dark:block" />
      </span>
      <span className="hidden w-[119px] min-[390px]:block">
        <img src={menu} width={660} height={144} alt="" className="dark:hidden" />
        <img src={toastedMenu} width={660} height={144} alt="" className="hidden dark:block" />
      </span>
    </>
  );
}
