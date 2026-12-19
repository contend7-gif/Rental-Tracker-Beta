'use client';

import { useEffect, useRef } from 'react';

// Keep temporary preview URLs in the browser and release each one with its file.
export function LocalPhoto({ file, alt }: { file: File; alt: string }) {
  const image = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const node = image.current;
    if (!node) return;
    const url = URL.createObjectURL(file);
    node.src = url;
    return () => {
      node.removeAttribute('src');
      URL.revokeObjectURL(url);
    };
  }, [file]);
  // eslint-disable-next-line @next/next/no-img-element -- Local blob URLs cannot be served by the image optimizer.
  return <img ref={image} alt={alt} />;
}
