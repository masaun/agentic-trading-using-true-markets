"use client";

import { useState } from "react";

/** Asset logo with a letter badge when there is no image or it fails to load. */
export default function AssetLogo({ symbol, icon, size = 40 }: { symbol: string; icon?: string; size?: number }) {
  const [failed, setFailed] = useState<string>();
  const style = { width: size, height: size };
  if (!icon || failed === icon) {
    return <span className="logo-img letter" style={{ ...style, fontSize: size * 0.42 }} aria-hidden>{symbol[0]}</span>;
  }
  return <img className="logo-img" style={style} src={icon} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(icon)} />;
}
