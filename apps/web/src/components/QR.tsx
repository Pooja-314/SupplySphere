"use client";
import { useEffect, useState } from "react";
import QRCode from "qrcode";

export function QR({ value }: { value: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => { QRCode.toDataURL(value, { margin: 1, width: 140 }).then(setSrc).catch(() => setSrc("")); }, [value]);
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt={`QR code for ${value}`} width={140} height={140} /> : null;
}
