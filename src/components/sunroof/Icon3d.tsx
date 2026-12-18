import bolt from "@/assets/icons3d/bolt.webp";
import clock from "@/assets/icons3d/clock.webp";
import growth from "@/assets/icons3d/growth.webp";
import home from "@/assets/icons3d/home.webp";
import leaf from "@/assets/icons3d/leaf.webp";
import panel from "@/assets/icons3d/panel.webp";
import piggy from "@/assets/icons3d/piggy.webp";
import roofArea from "@/assets/icons3d/roof-area.webp";
import shop from "@/assets/icons3d/shop.webp";
import society from "@/assets/icons3d/society.webp";
import sun from "@/assets/icons3d/sun.webp";
import wallet from "@/assets/icons3d/wallet.webp";
import { cn } from "@/lib/utils";

const ICONS = {
  bolt,
  clock,
  growth,
  home,
  leaf,
  panel,
  piggy,
  roofArea,
  shop,
  society,
  sun,
  wallet,
} as const;

export type Icon3dName = keyof typeof ICONS;

/** Decorative 3D rendered icon; the label next to it carries the meaning. */
export function Icon3d({ name, className }: { name: Icon3dName; className?: string }) {
  return (
    <img
      src={ICONS[name]}
      alt=""
      width={160}
      height={160}
      decoding="async"
      draggable={false}
      className={cn("pointer-events-none shrink-0 select-none object-contain", className)}
    />
  );
}
